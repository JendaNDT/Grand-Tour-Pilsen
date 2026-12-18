// Dělníci na pracovních místech (E146, krok 6). Pravidla (pracovní doba, počty, místa, střídání
// činností) jsou čisté funkce v game/roadworks.js; tady je jejich napojení na PedManager. Dělníci jsou
// chodci: počítají se do QUALITY.peds, uskočí před autem, leknou se klaksonu, po srážce padají
// a odpovídají na zamávání. Bez modelu profesí nebo bez míst (?prace=0) se nic z toho nespustí.
import * as THREE from 'three/webgpu';
import {
  CREW_KEEP,
  CREW_NEAR,
  CREW_RADIUS,
  WORKER_WALK,
  activityTime,
  crewProfession,
  crewQuota,
  crewSites,
  crewStart,
  returnSpeed,
  rotateCrew,
  workHours,
  workerStand,
} from '../game/roadworks.js';
import { simulationRandom } from '../game/random.js';
import { visibleFromOverhead } from '../game/camera-view.js';
import { DIG_CYCLE, shovelPlacement } from './character-skeleton.js';
import { makeProfessionMesh, professionTuning } from './models.js';
import { wrapAngle } from './vehicles.js';
import { QUALITY } from '../config.js';
import { clamp } from '../util/math.js';

/** Náběh a odeznění pózy s lopatou a činnosti (váha za sekundu). */
const BLEND_RATE = 2.5;
/** Otáčení dělníka na místě (rad/s) a kdy už hledí správně (rad). */
const TURN_RATE = 3,
  FACING = 0.15;
/** Lopata na zemi leží 2,5 cm nad terénem (poloměr násady). */
const LYING = 0.025;

/** Je dělník mimo záběr kamery a dál než 85 m od hráče (stejně jako policisté u služeben)? */
function offscreen(p, player, cam) {
  if ((p.x - player.x) ** 2 + (p.z - player.z) ** 2 <= 85 ** 2 || !cam) return false;
  return cam.frustum
    ? !visibleFromOverhead(cam, p.x, p.y + 1, p.z, 1)
    : (p.x - cam.x) * cam.fx + (p.z - cam.z) * cam.fz < 0;
}

const approach = (value, target, step) => value + clamp(target - value, -step, step);

/**
 * Matice lopaty ve světě z polohy lopaty v souřadnicích postavy (shovelPlacement) a polohy postavy
 * (x, y, z, natočení yaw jako mesh.rotation.y). Model lopaty má násadu podél −y a vydutou stranu listu
 * k +z, proto y = −osa, z = list.
 */
export function shovelWorldMatrix(placement, x, y, z, yaw, out = new THREE.Matrix4()) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const turn = ([vx, vy, vz]) => [vx * c + vz * s, vy, -vx * s + vz * c];
  const Y = turn(placement.osa.map((v) => -v)),
    Z = turn(placement.list),
    X = [Y[1] * Z[2] - Y[2] * Z[1], Y[2] * Z[0] - Y[0] * Z[2], Y[0] * Z[1] - Y[1] * Z[0]];
  const o = turn(placement.origin);
  return out.set(X[0], Y[0], Z[0], x + o[0], X[1], Y[1], Z[1], y + o[1], X[2], Y[2], Z[2], z + o[2], 0, 0, 0, 1);
}

/**
 * Lopata puštěná z rukou (útěk před autem): leží naplocho rukojetí tam, kde ji dělník držel, násadou
 * ve směru, kam mířila, vydutou stranou listu nahoru. groundAt(x, z) = výška terénu.
 */
export function droppedShovel(hand, groundAt, out = new THREE.Matrix4()) {
  const e = hand.elements;
  const gx = e[12],
    gz = e[14];
  // osa násady je −y matice; vodorovný průmět, a když míří svisle, směr podle osy z
  let ax = -e[4],
    az = -e[6];
  if (Math.hypot(ax, az) < 0.2) {
    ax = e[8];
    az = e[10];
  }
  const l = Math.hypot(ax, az) || 1;
  ax /= l;
  az /= l;
  // y = −osa (vodorovně), z = nahoru, x = y × z
  return out.set(az, -ax, 0, gx, 0, 0, 1, groundAt(gx, gz) + LYING, -ax, -az, 0, gz, 0, 0, 0, 1);
}

export class RoadworksCrew {
  constructor(manager) {
    this.m = manager;
    /** Skupiny podle indexu místa: { index, layout, members, acts, gone }. */
    this.crews = new Map();
    this.frustum = new THREE.Frustum();
    this.projection = new THREE.Matrix4();
    this.sphere = new THREE.Sphere(new THREE.Vector3(), 2);
    /** Kolik dělníků je na místech nebo na cestě k nim (pro součet s pošťákem, E147). */
    this.wanted = 0;
  }

  get layouts() {
    return this.m.game.roadworksLayouts ?? [];
  }

  /** Počet dělníků na místech. */
  get count() {
    let n = 0;
    for (const crew of this.crews.values()) n += crew.members.length;
    return n;
  }

  /**
   * Jednou za takt správy chodců: odchody a příchody celých skupin. streetTarget je počet chodců, který
   * správa chce, police počet policistů, které chce hra (s pošťákem mezi chodci o jednoho víc, E147). Vrací počet míst, která běžní chodci nechají
   * volná pro dělníky, kteří ještě nepřišli.
   */
  tick(player, cam, streetTarget, police = 0) {
    const layouts = this.layouts,
      { clock, roadworksMode } = this.m.game;
    if (!layouts.length) return (this.wanted = 0);
    const quota = workHours(clock.day, clock.hour, roadworksMode) ? crewQuota(streetTarget, police, QUALITY.name) : 0;
    const keep = new Set(crewSites(player.x, player.z, layouts, quota, CREW_KEEP));
    for (const crew of [...this.crews.values()])
      if (!keep.has(crew.index) && crew.members.every((p) => offscreen(p, player, cam))) this._dissolve(crew);
    const missing = crewSites(player.x, player.z, layouts, quota, CREW_RADIUS).filter((i) => !this.crews.has(i));
    let reserved = missing.reduce((sum, i) => sum + layouts[i].crew.length, 0);
    const next = missing[0];
    if (next !== undefined && this._ready(next) && this._hidden(next, player, cam)) {
      const size = layouts[next].crew.length;
      if (this.m.peds.length + size <= streetTarget && this.count + size <= quota) {
        this._spawn(next);
        reserved -= size;
      }
    }
    this.wanted = this.count + Math.max(0, reserved);
    return Math.max(0, reserved);
  }

  /** Jsou pózy s lopatou všech dělníků místa spočítané? Jinak spočítá další kousek (asi 7 ms). */
  _ready(index) {
    return this.layouts[index].crew.every((_, slot) => professionTuning(crewProfession(index, slot))?.prepareShovel());
  }

  /**
   * Neuvidí hráč, jak skupina vzniká? Všechna místa dělníků dál než CREW_NEAR a mimo záběr: shora mimo
   * výřez kamery, ze země mimo výseč ±60° před kamerou v jakékoli vzdálenosti (běžný chodec smí vzniknout
   * před kamerou za 70 m, skupina u výkopu by tam byla vidět).
   */
  _hidden(index, player, cam) {
    const layout = this.layouts[index];
    return layout.crew.every((spot) => {
      const { x, z } = workerStand(layout, spot, 'kopani', true);
      if (Math.hypot(x - player.x, z - player.z) < CREW_NEAR || !this.m._spawnHidden(cam, player, x, z)) return false;
      if (!cam || cam.frustum) return true;
      return (x - cam.x) * cam.fx + (z - cam.z) * cam.fz <= 0.5 * Math.hypot(x - cam.x, z - cam.z);
    });
  }

  _spawn(index) {
    const layout = this.layouts[index];
    const crew = { index, layout, members: [], acts: crewStart(layout.crew.length, simulationRandom()), gone: false };
    layout.crew.forEach((spot, slot) => {
      const faceRoad = simulationRandom() < 0.5;
      const stand = workerStand(layout, spot, crew.acts[slot], faceRoad);
      const p = this.m._person(stand.x, stand.z, makeProfessionMesh(crewProfession(index, slot)));
      Object.assign(p, {
        worker: crew,
        slot,
        spot: slot,
        faceRoad,
        yaw: stand.yaw,
        speed: WORKER_WALK,
        workTimer: activityTime(simulationRandom()),
        digTime: simulationRandom() * DIG_CYCLE,
        digW: 0,
        leanW: 0,
        restW: 0,
        settled: false,
        shovel: { state: null, matrix: new THREE.Matrix4() },
      });
      crew.members.push(p);
    });
    this.crews.set(index, crew);
    return crew;
  }

  /** Odebere celou skupinu přes PedManager. */
  _dissolve(crew) {
    for (const p of [...crew.members]) {
      const i = this.m.peds.indexOf(p);
      if (i >= 0) this.m.remove(i);
    }
  }

  /** PedManager.remove odebral dělníka: zapomeň ho, a když odešel poslední, i skupinu. */
  forget(p) {
    const crew = p.worker;
    if (!crew) return;
    this.m.game.roadworksView?.setShovel(crew.index, p.slot, null);
    crew.members = crew.members.filter((q) => q !== p);
    if (!crew.members.length) {
      crew.gone = true;
      if (this.crews.get(crew.index) === crew) this.crews.delete(crew.index);
    }
  }

  /** Dělník dokončil činnost: nová podle pravidel, kopáč si s nástupcem vymění místa. */
  _rotate(crew, p) {
    const { acts, swap } = rotateCrew(crew.acts, p.slot, simulationRandom());
    crew.acts = acts;
    p.workTimer = activityTime(simulationRandom());
    p.faceRoad = simulationRandom() < 0.5;
    if (!swap) return;
    const other = crew.members.find((q) => q.slot === swap[1]);
    if (!other) return;
    [p.spot, other.spot] = [other.spot, p.spot];
    other.workTimer = activityTime(simulationRandom());
  }

  /**
   * Krok dělníka ve stavu 'walk': dojde na své místo (po útěku svižně), otočí se a dělá svou činnost.
   * Vrací skutečnou rychlost (m/s) pro krokování a pózu, nebo -1, když se má odebrat.
   */
  step(p, dt) {
    const crew = p.worker;
    if (!crew || crew.gone) return -1;
    const act = crew.acts[p.slot];
    const stand = workerStand(crew.layout, crew.layout.crew[p.spot], act, p.faceRoad);
    const dx = stand.x - p.x,
      dz = stand.z - p.z,
      d = Math.hypot(dx, dz);
    let moved = 0;
    if (d > 0.02) {
      moved = Math.min(d, returnSpeed(d) * dt);
      p.x += (dx / d) * moved;
      p.z += (dz / d) * moved;
      p.yaw += clamp(wrapAngle(Math.atan2(dx, dz) - p.yaw), -6 * dt, 6 * dt);
    } else p.yaw += clamp(wrapAngle(stand.yaw - p.yaw), -TURN_RATE * dt, TURN_RATE * dt);
    p.settled = moved === 0 && Math.abs(wrapAngle(stand.yaw - p.yaw)) < FACING;
    if (p.settled && (p.workTimer -= dt) <= 0) this._rotate(crew, p);
    // při mávání hráči lopatu odloží (pózy s lopatou by zakryly mávání)
    const busy = p.settled && p.waveTime === undefined;
    const now = crew.acts[p.slot];
    p.digW = approach(p.digW, busy && now === 'kopani' ? 1 : 0, BLEND_RATE * dt);
    p.leanW = approach(p.leanW, busy && now === 'opirani' ? 1 : 0, BLEND_RATE * dt);
    p.restW = approach(p.restW, p.settled && (now === 'rozhled' || now === 'bok') ? 1 : 0, BLEND_RATE * dt);
    if (p.digW > 0) p.digTime += dt;
    if (now === 'rozhled' || now === 'bok') p.restActivity = now;
    return moved / dt;
  }

  /** Doplní stav pózy dělníka (s.kopani, s.opirani, s.digTime a činnost čekajícího chodce). */
  pose(p, pose) {
    const walking = p.state === 'walk';
    pose.kopani = walking ? p.digW : 0;
    pose.opirani = walking ? p.leanW : 0;
    pose.digTime = p.digTime;
    pose.waiting = walking && p.restW > 0;
    pose.cinnost = p.restActivity;
    pose.cinnostVaha = p.restW;
  }

  /**
   * Před vykreslením: lopaty v dlaních dělníků na dohled (poloha z kostry a pózy dělníka), puštěné
   * lopaty na zemi. view = RoadworksView, camera = kamera three.js.
   */
  placeShovels(view, camera) {
    if (!view || !this.crews.size) return;
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection);
    const world = this.m.world,
      falls = this.m.game.falls;
    for (const crew of this.crews.values())
      for (const p of crew.members) {
        const shovel = p.shovel;
        const fleeing = p.state !== 'walk' || falls.active.has(p);
        if (fleeing) {
          // při útěku dělník lopatu pustí; leží u výkopu, dokud se nevrátí
          if (shovel.state === 'ruka') {
            droppedShovel(shovel.matrix, (x, z) => world.heightAt(x, z), shovel.matrix);
            shovel.state = 'zem';
          }
        } else if (shovel.state !== 'zem' || p.settled) shovel.state = p.lastPose?.lopata ? 'ruka' : null;
        if (shovel.state === 'ruka') {
          this.sphere.center.set(p.x, p.y + 1, p.z);
          if (!this.frustum.intersectsSphere(this.sphere)) continue;
          const { kostra, tuning } = p.mesh.userData.geo;
          const placement = shovelPlacement(kostra, p.lastPose, tuning);
          if (!placement) continue;
          shovelWorldMatrix(placement, p.x, p.y, p.z, p.yaw, shovel.matrix);
        }
        view.setShovel(crew.index, p.slot, shovel.state ? shovel.matrix : null);
      }
  }
}
