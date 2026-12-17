// Policisté mezi chodci (E145, krok 9): pěší hlídky po dvou a policisté u služeben. Pravidla
// (oblasti, časy, počty, místa) jsou čisté funkce v game/police-patrols.js; tady je jejich napojení na
// PedManager. Policisté jsou chodci: počítají se do QUALITY.peds, uskočí před autem, leknou se
// klaksonu a po srážce padají. Bez modelu profesí se nic z toho nespustí a chodci jsou jako E144.
import {
  PATROL_GAP,
  PATROL_SPAWN,
  PATROL_SPEED,
  POST_KEEP,
  POST_RADIUS,
  freeSpot,
  inPatrolZone,
  nearPatrolZone,
  partnerSide,
  patrolCrew,
  patrolHours,
  patrolPairs,
  patrolPause,
  policeQuota,
  stationPosts,
} from '../game/police-patrols.js';
import { simulationRandom } from '../game/random.js';
import { visibleFromOverhead } from '../game/camera-view.js';
import { makeProfessionMesh } from './models.js';
import { wrapAngle } from './vehicles.js';
import { QUALITY, RC, RF } from '../config.js';
import { clamp } from '../util/math.js';

const _pt = { x: 0, z: 0, tx: 0, tz: 1 };
const _partner = { x: 0, z: 0, tx: 0, tz: 1 };
const _probe = { x: 0, z: 0, tx: 0, tz: 1 };
/** Kde se hledá volný chodník: 1 m za, v místě a 1,5 m před policistou. */
const LOOK = [-1, 0, 1.5];
/** Vedoucí hlídky počká, když je druhý člen dál než 1,5 m od svého místa, nejvýš však 4 s. */
const PARTNER_LAG = 1.5,
  PARTNER_WAIT = 4;
/** Nejmenší odstup policisty od okraje vozovky (m). */
const CURB_GAP = 0.4;
/** Otáčení policisty na místě (rad/s). */
const TURN_RATE = 3;

/** Je chodec mimo záběr kamery a dál než 85 m od hráče (stejné pravidlo jako u běžných chodců)? */
function offscreen(p, player, cam) {
  if ((p.x - player.x) ** 2 + (p.z - player.z) ** 2 <= 85 ** 2 || !cam) return false;
  return cam.frustum
    ? !visibleFromOverhead(cam, p.x, p.y + 1, p.z, 1)
    : (p.x - cam.x) * cam.fx + (p.z - cam.z) * cam.fz < 0;
}

/**
 * Posune policistu k bodu (x, z) nejvýš o step; vrací ušlou vzdálenost. Do půdorysu domu nevkročí
 * (raději chvíli počká, než se cíl posune); kdo už v domě je (po pádu), z něj vyjde.
 */
function walkTo(world, p, x, z, step, dt) {
  const dx = x - p.x,
    dz = z - p.z,
    d = Math.hypot(dx, dz);
  if (d < 0.02) return 0;
  const s = Math.min(d, step);
  const nx = p.x + (dx / d) * s,
    nz = p.z + (dz / d) * s;
  if (world.buildingAt(nx, nz) >= 0 && world.buildingAt(p.x, p.z) < 0) return 0;
  p.x = nx;
  p.z = nz;
  p.yaw += clamp(wrapAngle(Math.atan2(dx, dz) - p.yaw), -6 * dt, 6 * dt);
  return s;
}

function turnTo(p, yaw, dt) {
  p.yaw += clamp(wrapAngle(yaw - p.yaw), -TURN_RATE * dt, TURN_RATE * dt);
}

export class PoliceWalkers {
  constructor(manager) {
    this.m = manager;
    /** Policisté u služeben podle klíče místa (služebna#pořadí). */
    this.posts = new Map();
    /** Hlídky { n, leader, follower, walk, stand, count, gone }. */
    this.patrols = [];
    this.patrolSeq = 0;
    this.wanted = 0;
    /** Průchodnost hran pro hlídky (budovy a voda se nemění). */
    this.clearEdges = new Map();
  }

  /**
   * Jednou za takt správy chodců: odchody a příchody policistů. streetTarget je počet chodců, který
   * správa chce. Vrací počet míst, která běžní chodci nechají volná pro policisty, kteří ještě
   * nepřišli.
   */
  tick(player, cam, streetTarget) {
    const { world, game } = this.m;
    const isFree = (x, z) => freeSpot(world, x, z);
    const posts = stationPosts(player.x, player.z, isFree, { radius: POST_KEEP });
    const pairsWanted =
      patrolHours(game.clock.hour) && nearPatrolZone(player.x, player.z) ? patrolPairs(QUALITY.name) : 0;
    const quota = policeQuota(streetTarget, posts.length, pairsWanted);
    /** Kolik policistů hra právě chce (dělníci E146 dostanou jen zbytek poloviny chodců). */
    this.wanted = quota.posts + 2 * quota.pairs;
    const keep = new Set(posts.slice(0, quota.posts).map((post) => post.key));
    // odchody mimo záběr: místa za POST_KEEP nebo nad kvótou, hlídky nad kvótou (i po 22:00)
    for (const [key, p] of this.posts) if (!keep.has(key) && offscreen(p, player, cam)) this._remove(p);
    for (let k = this.patrols.length - 1; k >= quota.pairs; k--) {
      const { leader, follower } = this.patrols[k];
      if (offscreen(leader, player, cam) && offscreen(follower, player, cam)) this._remove(leader);
    }
    // příchody: policista u služebny do POST_RADIUS, jinak hlídka
    const missing = posts
      .slice(0, quota.posts)
      .filter(
        (post) => !this.posts.has(post.key) && (post.x - player.x) ** 2 + (post.z - player.z) ** 2 <= POST_RADIUS ** 2,
      );
    let reserved = missing.length + 2 * Math.max(0, quota.pairs - this.patrols.length);
    const peds = this.m.peds;
    const post = missing.find((spot) => this.m._spawnHidden(cam, player, spot.x, spot.z));
    if (post && peds.length < streetTarget) {
      this._spawnPost(post);
      reserved--;
    } else if (this.patrols.length < quota.pairs && peds.length + 2 <= streetTarget) {
      if (this._spawnPatrol(player, cam)) reserved -= 2;
    }
    return Math.max(0, reserved);
  }

  _spawnPost(post) {
    const p = this.m._person(post.x, post.z, makeProfessionMesh(post.profession));
    p.police = post.profession;
    p.post = post;
    p.yaw = post.yaw;
    p.speed = PATROL_SPEED;
    this.posts.set(post.key, p);
    return p;
  }

  /** Hlídka vzniká jako chodec 30–170 m od hráče na chodníku v oblasti hlídek. */
  _spawnPatrol(player, cam) {
    const w = this.m.world;
    const a = simulationRandom() * Math.PI * 2,
      d = 35 + simulationRandom() * 110;
    const ci = w.chunkIndex(player.x + Math.cos(a) * d, player.z + Math.sin(a) * d);
    const list = ci < 0 ? null : w.trafficEdges[ci];
    if (!list?.length) return false;
    const e = list[Math.floor(simulationRandom() * list.length)];
    const road = w.eRoad[e],
      cls = w.r.cls[road];
    if (cls < RC.PRIMARY || cls > RC.LIVING || w.r.flags[road] & (RF.BRIDGE | RF.TUNNEL) || !this._edgeClear(e))
      return false;
    const s = simulationRandom() * w.eLen[e];
    const side = this.m._sideFor(e);
    w.edgePoint(e, s, side, _pt);
    w.edgePoint(e, s, partnerSide(side), _partner);
    const dd = Math.hypot(_pt.x - player.x, _pt.z - player.z);
    if (dd < PATROL_SPAWN[0] || dd > PATROL_SPAWN[1] || !inPatrolZone(_pt.x, _pt.z)) return false;
    for (const spot of [_pt, _partner]) {
      if (!this.m._spawnHidden(cam, player, spot.x, spot.z)) return false;
      if (w.blocked(spot.x, spot.z, 0.5) || w.isWater(spot.x, spot.z) || w.buildingAt(spot.x, spot.z) >= 0)
        return false;
    }
    const n = this.patrolSeq++;
    const [first, second] = patrolCrew(n);
    const yaw = Math.atan2(_pt.tx, _pt.tz);
    const leader = this.m._person(_pt.x, _pt.z, makeProfessionMesh(first));
    const follower = this.m._person(_partner.x, _partner.z, makeProfessionMesh(second));
    const patrol = { n, leader, follower, walk: patrolPause(n, 0).walk, stand: 0, count: 0, gone: false };
    for (const [p, profession] of [
      [leader, first],
      [follower, second],
    ]) {
      p.police = profession;
      p.patrol = patrol;
      p.edge = e;
      p.s = s;
      p.side = side;
      p.yaw = yaw;
      p.speed = PATROL_SPEED;
    }
    this.patrols.push(patrol);
    return true;
  }

  /** Odebere policistu (u hlídky oba členy) přes PedManager. */
  _remove(p) {
    const peds = this.m.peds;
    const i = peds.indexOf(p);
    if (i >= 0) this.m.remove(i);
    const partner = p.patrol && (p.patrol.leader === p ? p.patrol.follower : p.patrol.leader);
    const j = partner ? peds.indexOf(partner) : -1;
    if (j >= 0) this.m.remove(j);
  }

  /** PedManager.remove odebral policistu: zapomeň ho a hlídku označ k rozpuštění. */
  forget(p) {
    if (p.post && this.posts.get(p.post.key) === p) this.posts.delete(p.post.key);
    if (p.patrol) {
      p.patrol.gone = true;
      const k = this.patrols.indexOf(p.patrol);
      if (k >= 0) this.patrols.splice(k, 1);
    }
  }

  /**
   * Krok policisty ve stavu 'walk'. Vrací skutečnou rychlost (m/s) pro krokování a pózu, nebo -1,
   * když se má policista odebrat (druhý člen hlídky zmizel). p.policeWait = stojí a rozhlíží se.
   */
  step(p, dt) {
    if (p.arrest) return this._stepArrest(p, dt);
    if (p.post) return this._stepPost(p, dt);
    const patrol = p.patrol;
    if (!patrol || patrol.gone) return -1;
    return p === patrol.leader ? this._stepLeader(p, patrol, dt) : this._stepFollower(p, patrol, dt);
  }

  /**
   * Policista ze scény zatčení (game/arrest-scene.js) běží k p.arrestGoal rychlostí p.speed a obíhá
   * překážky; na místě se otočí k p.arrestFace (hráči).
   */
  _stepArrest(p, dt) {
    const w = this.m.world,
      goal = p.arrestGoal,
      face = p.arrestFace;
    let moved = 0;
    if (goal) {
      const dx = goal.x - p.x,
        dz = goal.z - p.z,
        d = Math.hypot(dx, dz);
      if (d > 0.02) {
        moved = Math.min(d, p.speed * dt);
        p.x += (dx / d) * moved;
        p.z += (dz / d) * moved;
        p.yaw += clamp(wrapAngle(Math.atan2(dx, dz) - p.yaw), -8 * dt, 8 * dt);
        if (w.collideCircle(p.x, p.z, 0.31, p.y + 0.24, p.y + 1.6)) {
          p.x = w.hit.x;
          p.z = w.hit.z;
        }
      }
    }
    if (moved === 0 && face) p.yaw += clamp(wrapAngle(Math.atan2(face.x - p.x, face.z - p.z) - p.yaw), -6 * dt, 6 * dt);
    p.policeWait = false;
    return moved / dt;
  }

  /**
   * Po zatčení (hráč stojí u služebny a obraz je tmavý) postaví policisty u nejbližších služeben hned,
   * v mezích kvóty a počtu chodců. Vrací počet postavených.
   */
  placePosts(player) {
    const { world, game } = this.m;
    const density = game.trafficRhythm.pedestrianWeight(player.x, player.z, game.clock);
    const target = Math.ceil(QUALITY.peds * (0.1 + 0.9 * density));
    const posts = stationPosts(player.x, player.z, (x, z) => freeSpot(world, x, z), { radius: POST_RADIUS });
    const quota = policeQuota(target, posts.length, 0);
    let placed = 0;
    for (const post of posts.slice(0, quota.posts)) {
      if (this.posts.has(post.key) || this.m.peds.length >= target) continue;
      this._spawnPost(post);
      placed++;
    }
    return placed;
  }

  /** Policista u služebny stojí na svém místě; po úskoku nebo pádu se na něj vrátí. */
  _stepPost(p, dt) {
    const { post } = p;
    const moved = walkTo(this.m.world, p, post.x, post.z, p.speed * dt, dt);
    if (moved === 0) turnTo(p, post.yaw, dt);
    p.policeWait = moved === 0;
    return moved / dt;
  }

  _stepLeader(p, patrol, dt) {
    const w = this.m.world,
      f = patrol.follower;
    const partnerReady = f.state === 'walk' && !this.m.game.falls.active.has(f) && (f.lag ?? 0) < PARTNER_LAG;
    patrol.waited = partnerReady ? 0 : (patrol.waited ?? 0) + dt;
    let walking = false;
    if (patrol.stand > 0) patrol.stand -= dt;
    else if (partnerReady || patrol.waited > PARTNER_WAIT) {
      walking = true;
      if ((patrol.walk -= dt) <= 0) {
        // po chvíli chůze spolu postojí a rozhlédnou se (délky ze semínka, bez náhody simulace)
        patrol.stand = patrolPause(patrol.n, patrol.count).stand;
        patrol.walk = patrolPause(patrol.n, ++patrol.count).walk;
      }
    }
    if (walking) {
      p.s += p.speed * dt;
      if (p.s >= w.eLen[p.edge]) {
        const nxt = this._nextEdge(p.edge);
        if (nxt < 0) return -1;
        p.edge = nxt;
        p.s = 0;
        p.side = this.m._sideFor(nxt);
      }
    }
    // po chodníku jako běžný chodec, bez srážek se zdmi (za rohem by se zasekl); kde chodník vede
    // domem (podloubí, úzká ulice), jde blíž k vozovce
    p.offset = this._clearPoint(p.edge, p.s, p.side, _pt);
    const moved = walkTo(w, p, _pt.x, _pt.z, (p.speed + 1.2) * dt, dt);
    p.policeWait = !walking && moved === 0;
    return moved / dt;
  }

  /**
   * Druhý člen jde vedle vedoucího o PATROL_GAP blíž k vozovce. Kde u vozovky není místo, jde
   * za vedoucím, a když ani tam ne (dům nebo voda), z druhé strany. Když vedoucí utíká nebo leží,
   * počká.
   */
  _stepFollower(p, patrol, dt) {
    const w = this.m.world,
      leader = patrol.leader;
    p.edge = leader.edge;
    if (leader.state !== 'walk' || this.m.game.falls.active.has(leader) || leader.offset === undefined) {
      p.lag = 0;
      p.policeWait = true;
      return 0;
    }
    const e = leader.edge,
      curb = w.r.w[w.eRoad[e]] / 2;
    const inner = partnerSide(leader.offset);
    if (
      !(inner >= curb + CURB_GAP && this._free(e, leader.s, inner, _pt)) &&
      !this._free(e, Math.max(0, leader.s - PATROL_GAP), leader.offset, _pt) &&
      !this._free(e, leader.s, 2 * leader.offset - inner, _pt)
    )
      w.edgePoint(e, leader.s, inner, _pt);
    const moved = walkTo(w, p, _pt.x, _pt.z, (p.speed + 1.2) * dt, dt);
    if (moved === 0) turnTo(p, leader.yaw, dt);
    p.lag = Math.hypot(_pt.x - p.x, _pt.z - p.z);
    p.policeWait = moved === 0 && !!leader.policeWait;
    return moved / dt;
  }

  /** Bod hrany e ve vzdálenosti s a posunu side do out; je mimo dům a mimo vodu (kromě mostů)? */
  _free(e, s, side, out) {
    const w = this.m.world;
    w.edgePoint(e, s, side, out);
    if (w.buildingAt(out.x, out.z) >= 0) return false;
    return !!(w.r.flags[w.eRoad[e]] & RF.BRIDGE) || !w.isWater(out.x, out.z);
  }

  /** Největší volný posun od side po 0,45 m k vozovce (nejvýš CURB_GAP od ní), nebo -1. */
  _clearOffset(e, s, side) {
    const curb = this.m.world.r.w[this.m.world.eRoad[e]] / 2;
    for (let offset = side; offset >= curb + CURB_GAP - 1e-6; offset -= 0.45)
      if (this._free(e, s, offset, _probe)) return offset;
    return -1;
  }

  /**
   * Bod chodníku do out: v posunu side, a kde chodník vede domem nebo vodou, blíž k vozovce. Uhne
   * včas: posun platí i pro 1 m za a 1,5 m před bodem, aby policista cestou nepřešel roh domu.
   * Vrací použitý posun; když volno není, zůstane side jako u běžných chodců.
   */
  _clearPoint(e, s, side, out) {
    const len = this.m.world.eLen[e];
    let offset = side;
    for (const ahead of LOOK) {
      const clear = this._clearOffset(e, clamp(s + ahead, 0, len), side);
      if (clear >= 0) offset = Math.min(offset, clear);
    }
    this.m.world.edgePoint(e, s, offset, out);
    return offset;
  }

  /** Dá se hranou projít po chodníku (každý metr volný posun)? Výsledek se pamatuje. */
  _edgeClear(e) {
    let clear = this.clearEdges.get(e);
    if (clear === undefined) {
      const len = this.m.world.eLen[e],
        side = this.m._sideFor(e),
        steps = Math.max(1, Math.ceil(len));
      clear = true;
      for (let k = 0; k <= steps && clear; k++) clear = this._clearOffset(e, (len * k) / steps, side) >= 0;
      this.clearEdges.set(e, clear);
    }
    return clear;
  }

  /**
   * Další ulice hlídky: náhodně z průchozích ulic, které vedou do oblasti hlídek, jinak zpět, jinak
   * průchozí ulicí ven z oblasti (hlídka se pak vrátí). Kde není nic průchozího, zpět.
   */
  _nextEdge(edge) {
    const w = this.m.world;
    const node = w.eTo[edge],
      rev = w.reverseEdge(edge);
    const inside = [],
      outside = [];
    for (let q = w.outStart[node], qe = w.outStart[node + 1]; q < qe; q++) {
      const f = w.outEdges[q];
      const cls = w.r.cls[w.eRoad[f]];
      if (f === rev || cls < RC.PRIMARY || cls > RC.LIVING || !this._edgeClear(f)) continue;
      const end = w.eTo[f];
      (inPatrolZone(w.nodeX[end], w.nodeZ[end]) ? inside : outside).push(f);
    }
    if (inside.length) return inside[Math.floor(simulationRandom() * inside.length)];
    if (rev >= 0 && this._edgeClear(rev)) return rev;
    if (outside.length) return outside[Math.floor(simulationRandom() * outside.length)];
    return rev;
  }
}
