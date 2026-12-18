// Pošťák a pošťačka mezi chodci (E147, krok 6). Pravidla (doba, počty, podoba podle dne, hledání
// domu, délky) jsou čisté funkce v game/post-round.js; tady je jejich napojení na PedManager. Pošťák
// je chodec: počítá se do QUALITY.peds, uskočí před autem, lekne se klaksonu, zamává a po srážce padá.
// Každá taková reakce přeruší doručování a pošťák pak jde dál. Bez modelu profesí nevznikne.
import {
  POST_SPAWN,
  awayFromSquare,
  deliveryStand,
  deliveryTime,
  houseBeside,
  nextDelivery,
  postHours,
  postQuota,
  postReady,
  postVariant,
} from '../game/post-round.js';
import { simulationRandom } from '../game/random.js';
import { visibleFromOverhead } from '../game/camera-view.js';
import { makePostaMesh, postDeliveryFit, preparePostman } from './models.js';
import { wrapAngle } from './vehicles.js';
import { RC, RF } from '../config.js';
import { clamp } from '../util/math.js';

const _pt = { x: 0, z: 0, tx: 0, tz: 1 };
/** Otáčení k domu (rad/s) a kdy už hledí správně (rad). */
const TURN_RATE = 3,
  FACING = 0.15;
/** Konec pózy doručování po přerušení (váha za sekundu). */
const BLEND_RATE = 4;
/** Dlaň natažené ruky se zastaví 5 cm před zdí. */
const WALL_GAP = 0.05;
/** Úsek ulice se kontroluje po 10 m, jestli nevede blíž k náměstí. */
const EDGE_STEP = 10;

/** Je pošťák mimo záběr kamery a dál než 85 m od hráče (stejně jako policisté a dělníci)? */
function offscreen(p, player, cam) {
  if ((p.x - player.x) ** 2 + (p.z - player.z) ** 2 <= 85 ** 2 || !cam) return false;
  return cam.frustum
    ? !visibleFromOverhead(cam, p.x, p.y + 1, p.z, 1)
    : (p.x - cam.x) * cam.fx + (p.z - cam.z) * cam.fz < 0;
}

/** Posune pošťáka k bodu (x, z) nejvýš o step a natočí ho směrem chůze; vrací ušlou vzdálenost. */
function walkTo(p, x, z, step, dt) {
  const dx = x - p.x,
    dz = z - p.z,
    d = Math.hypot(dx, dz);
  if (d < 0.02) return 0;
  const s = Math.min(d, step);
  p.x += (dx / d) * s;
  p.z += (dz / d) * s;
  p.yaw += clamp(wrapAngle(Math.atan2(dx, dz) - p.yaw), -6 * dt, 6 * dt);
  return s;
}

export class PostWalker {
  constructor(manager) {
    this.m = manager;
    /** Pošťák mezi chodci (nejvýš jeden), jinak null. */
    this.walker = null;
    /** Kdy (clock.now) naposledy zmizel; další přijde nejdřív za POST_PAUSE. */
    this.goneAt = -Infinity;
    /** Kolik pošťáků hra právě chce (0 nebo 1, pro součet s policisty a dělníky). */
    this.wanted = 0;
    /** Počty pro testy a měření: doručení a přerušená doručování. */
    this.delivered = 0;
    this.interrupted = 0;
    /** Úseky ulic, které vedou dost daleko od náměstí (budovy a ulice se nemění). */
    this.awayEdges = new Map();
  }

  get mode() {
    return this.m.game.postMode ?? 'zapnuto';
  }

  /**
   * Jednou za takt správy chodců: odchod a příchod pošťáka. streetTarget je počet chodců, který správa
   * chce, police a crew počty policistů a dělníků, které chce hra. Vrací počet míst, která běžní chodci
   * nechají volná pro pošťáka, který ještě nepřišel.
   */
  tick(player, cam, streetTarget, police = 0, crew = 0) {
    const { clock } = this.m.game;
    const quota = postHours(clock.day, clock.hour, this.mode) ? postQuota(streetTarget, police, crew) : 0;
    if (this.walker && !quota && offscreen(this.walker, player, cam)) this._remove(this.walker);
    if (this.walker || !quota || !postReady(clock.now, this.goneAt)) {
      this.wanted = this.walker ? 1 : 0;
      return 0;
    }
    this.wanted = 1;
    const variant = postVariant(clock.day);
    // síť a úhly doručování se připraví po kouscích v několika taktech
    if (!preparePostman(variant)) return 1;
    if (this.m.peds.length + 1 <= streetTarget && this._spawn(player, cam, variant)) return 0;
    return 1;
  }

  /** Vede úsek e ulicí, po které pošťák chodí (obytná až hlavní, ne most a tunel), dost daleko od náměstí? */
  _edgeOk(e) {
    const w = this.m.world,
      road = w.eRoad[e],
      cls = w.r.cls[road];
    if (cls < RC.PRIMARY || cls > RC.LIVING || w.r.flags[road] & (RF.BRIDGE | RF.TUNNEL)) return false;
    let away = this.awayEdges.get(e);
    if (away === undefined) {
      const len = w.eLen[e],
        steps = Math.max(1, Math.ceil(len / EDGE_STEP));
      away = true;
      // chodník leží do side od osy ulice: kontrolují se oba okraje
      const side = this.m._sideFor(e);
      for (let k = 0; k <= steps && away; k++)
        for (const offset of [side, -side]) {
          w.edgePoint(e, (len * k) / steps, offset, _pt);
          if (!awayFromSquare(_pt.x, _pt.z)) away = false;
        }
      this.awayEdges.set(e, away);
    }
    return away;
  }

  /** Pošťák vzniká jako chodec 30–170 m od hráče na chodníku, mimo dohled a dost daleko od náměstí. */
  _spawn(player, cam, variant) {
    const w = this.m.world;
    const a = simulationRandom() * Math.PI * 2,
      d = 35 + simulationRandom() * 110;
    const ci = w.chunkIndex(player.x + Math.cos(a) * d, player.z + Math.sin(a) * d);
    const list = ci < 0 ? null : w.trafficEdges[ci];
    if (!list?.length) return false;
    const e = list[Math.floor(simulationRandom() * list.length)];
    if (!this._edgeOk(e)) return false;
    const s = simulationRandom() * w.eLen[e];
    const side = this.m._sideFor(e);
    w.edgePoint(e, s, side, _pt);
    const dd = Math.hypot(_pt.x - player.x, _pt.z - player.z);
    if (dd < POST_SPAWN[0] || dd > POST_SPAWN[1] || !this.m._spawnHidden(cam, player, _pt.x, _pt.z)) return false;
    if (w.blocked(_pt.x, _pt.z, 0.5) || w.isWater(_pt.x, _pt.z) || w.buildingAt(_pt.x, _pt.z) >= 0) return false;
    const mesh = makePostaMesh(variant);
    if (!mesh) return false;
    const p = this.m._person(_pt.x, _pt.z, mesh);
    const round = {
      variant,
      fit: postDeliveryFit(variant),
      walked: 0,
      next: nextDelivery(simulationRandom()),
      stop: null,
      delivered: 0,
      gone: false,
      pose: { fit: null, t: 0, w: 0 },
    };
    round.pose.fit = round.fit;
    Object.assign(p, { postman: round, edge: e, s, side, yaw: Math.atan2(_pt.tx, _pt.tz) });
    this.walker = p;
    return true;
  }

  /** Odebere pošťáka přes PedManager. */
  _remove(p) {
    const i = this.m.peds.indexOf(p);
    if (i >= 0) this.m.remove(i);
  }

  /** PedManager.remove odebral pošťáka: zapomeň ho a odměř pauzu do příchodu dalšího. */
  forget(p) {
    if (!p.postman) return;
    p.postman.gone = true;
    if (this.walker === p) {
      this.walker = null;
      this.goneAt = this.m.game.clock.now;
    }
  }

  /**
   * Každý snímek před krokem chodce: uskočení, pád, leknutí a mávání přeruší doručování (pošťák pak
   * pokračuje v chůzi a příští dům hledá za 30–60 m) a póza doručování plynule odezní.
   */
  watch(p, dt) {
    const round = p.postman;
    const disturbed =
      p.state !== 'walk' || this.m.game.falls.active.has(p) || p.startleTime !== undefined || p.waveTime !== undefined;
    if (disturbed && round.stop) {
      round.stop = null;
      round.walked = 0;
      round.next = nextDelivery(simulationRandom());
      this.interrupted++;
    }
    if (round.stop?.phase !== 'dorucuje') round.pose.w = Math.max(0, round.pose.w - BLEND_RATE * dt);
  }

  /**
   * Krok pošťáka ve stavu 'walk': chůze po chodníku, a po 30–60 m zastavení u domu (k domu, doručení,
   * zpět na chodník). Vrací skutečnou rychlost (m/s) pro krokování a pózu, nebo -1, když se má odebrat.
   */
  step(p, dt) {
    const round = p.postman;
    if (!round || round.gone) return -1;
    const stop = round.stop;
    if (stop) return this._stepStop(p, round, stop, dt) / dt;
    const w = this.m.world;
    p.s += p.speed * dt;
    round.walked += p.speed * dt;
    if (p.s >= w.eLen[p.edge]) {
      const nxt = this._nextEdge(p.edge);
      if (nxt < 0) return -1;
      p.edge = nxt;
      p.s = 0;
      p.side = this.m._sideFor(nxt);
    }
    w.edgePoint(p.edge, p.s, p.side, _pt);
    const moved = walkTo(p, _pt.x, _pt.z, (p.speed + 1.2) * dt, dt);
    if (round.walked >= round.next) this._findHouse(p, round);
    return moved / dt;
  }

  /** Hledá dům u chodníku v místě pošťáka (_pt); když je, zastaví se u něj. */
  _findHouse(p, round) {
    const w = this.m.world;
    round.walked = 0;
    round.next = nextDelivery(simulationRandom());
    // chodník leží vpravo od směru úseku (side > 0), dům se hledá dál od vozovky
    const house = houseBeside(w, _pt.x, _pt.z, -_pt.tz, _pt.tx);
    if (!house) return;
    const stand = deliveryStand(house, round.fit.cile.podani[2] + WALL_GAP);
    if (w.buildingAt(stand.x, stand.z) >= 0 || w.isWater(stand.x, stand.z) || w.blocked(stand.x, stand.z, 0.25)) return;
    round.stop = {
      phase: 'k-domu',
      house,
      stand,
      back: { x: _pt.x, z: _pt.z },
      time: 0,
      length: deliveryTime(simulationRandom()),
    };
  }

  /** Zastavení u domu: dojde před dům, otočí se k němu, doručí a vrátí se na chodník. Vrací ušlou dráhu. */
  _stepStop(p, round, stop, dt) {
    if (stop.phase === 'dorucuje') {
      p.yaw += clamp(wrapAngle(stop.stand.yaw - p.yaw), -TURN_RATE * dt, TURN_RATE * dt);
      stop.time = Math.min(stop.length, stop.time + dt);
      round.pose.t = stop.time / stop.length;
      round.pose.w = 1;
      if (stop.time >= stop.length) {
        stop.phase = 'zpet';
        round.delivered++;
        this.delivered++;
      }
      return 0;
    }
    const target = stop.phase === 'k-domu' ? stop.stand : stop.back;
    const moved = walkTo(p, target.x, target.z, p.speed * dt, dt);
    if (moved > 0) return moved;
    if (stop.phase === 'zpet') {
      round.stop = null;
      return 0;
    }
    p.yaw += clamp(wrapAngle(stop.stand.yaw - p.yaw), -TURN_RATE * dt, TURN_RATE * dt);
    if (Math.abs(wrapAngle(stop.stand.yaw - p.yaw)) < FACING) {
      stop.phase = 'dorucuje';
      round.pose.t = 0;
    }
    return 0;
  }

  /**
   * Další ulice: náhodně z navazujících ulic, po kterých pošťák chodí a které nevedou k náměstí, jinak
   * zpět; když nejde ani to, -1 (pošťák zmizí jako chodec ve slepé ulici).
   */
  _nextEdge(edge) {
    const w = this.m.world;
    const node = w.eTo[edge],
      rev = w.reverseEdge(edge);
    const options = [];
    for (let q = w.outStart[node], qe = w.outStart[node + 1]; q < qe; q++) {
      const f = w.outEdges[q];
      if (f !== rev && this._edgeOk(f)) options.push(f);
    }
    if (options.length) return options[Math.floor(simulationRandom() * options.length)];
    return rev >= 0 && this._edgeOk(rev) ? rev : -1;
  }

  /** Doplní stav pózy pošťáka (s.dorucovani, viz deliveryPose v character-pose.js). */
  pose(p, pose) {
    const r = p.postman.pose;
    pose.dorucovani = r.w > 0 ? r : undefined;
  }
}
