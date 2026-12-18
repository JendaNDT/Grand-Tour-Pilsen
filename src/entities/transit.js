import {
  appendTraffic,
  beginTrafficQueries,
  endTrafficQueries,
  nearbyTraffic,
  refreshTraffic,
} from '../game/traffic-grid.js';
import { boardingDoor, CABIN_SERVICES } from '../game/tram-cabin.js';
import { Vector3 } from 'three/webgpu';
import { boxesOverlap } from '../util/math.js';
import { STOP_DWELL, Timetable } from '../game/timetable.js';
import { installTransitStops } from '../world/transit-stops.js';
import { nextLaneOffset, canYieldAtPullout, pulloutGap, stopBerth } from '../game/bus-departure.js';
import { sectionPose, TRANSIT_STOP_DECELERATION } from '../game/transit-path.js';
import { pathClearance } from '../game/ai-turn.js';
import { DAY_SECONDS } from '../game/clock.js';
import { DRIVABLE_MAX, RF } from '../config.js';
import { addDepartureIndicator, addTransitDisplay } from './transit-details.js';
import { releaseTransit } from './transit-damage.js';
import { TransitDrivers } from './transit-drivers.js';
import {
  BUS_SECTION,
  makeSorBus,
  makeTatraCar,
  makeTatraCoupler,
  makeTramJoint,
  makeTramSection,
  makeTrolleybus,
  TROLLEY_SECTION,
  setModelDoors,
  TATRA_SECTIONS,
  TRAM_SECTIONS,
  updateTransitLevel,
} from './transit-models.js';

export const TRANSIT_NAME = { tram: 'tramvaj', trolleybus: 'trolejbus', bus: 'autobus' };

const frontPoint = { x: 0, z: 0, tx: 0, tz: 1 };
const trailerPoint = { x: 0, z: 0, tx: 0, tz: 1 };
const aheadPoint = { x: 0, z: 0, tx: 0, tz: 1 };
const entryPoint = { x: 0, z: 0, tx: 0, tz: 1 };
const roadPoint = {};
const jointFront = new Vector3();
const jointRear = new Vector3();
const jointAxis = new Vector3();
export const SECTIONS = { tram: TRAM_SECTIONS, bus: [BUS_SECTION], trolleybus: [TROLLEY_SECTION] };
const VIEW_DISTANCE = 520;
const DOOR_SPEED = 3;
const ARRIVE_DISTANCE = 0.55;
const SPAWN_GRACE_SECONDS = 80;

export class Route {
  constructor({ type, ref, from, to, path, stops }) {
    this.type = type;
    this.ref = ref;
    this.from = from;
    this.to = to;
    this.stops = stops;
    const n = path.length;
    this.pts = new Float32Array(n * 2);
    this.cum = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.pts[i * 2] = path[i][0];
      this.pts[i * 2 + 1] = path[i][1];
      if (i) this.cum[i] = this.cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    }
    this.length = this.cum[n - 1];
    this.laneNormals = new Float32Array(2 * n);
    // Posunuté sousední úseky sdílejí jeden vrchol i v zatáčce. Každá náprava
    // tak dojede na začátek dalšího úseku bez bočního skoku.
    let nx = 0,
      nz = 0,
      previous = 0;
    for (let i = 1; i < n; i++) {
      const length = this.cum[i] - this.cum[previous];
      if (!length) continue;
      const x = -(this.pts[2 * i + 1] - this.pts[2 * previous + 1]) / length;
      const z = (this.pts[2 * i] - this.pts[2 * previous]) / length;
      if (!previous) {
        nx = x;
        nz = z;
      }
      const scale = 1 / Math.max(0.5, 1 + nx * x + nz * z);
      for (let j = previous; j < i; j++) {
        this.laneNormals[2 * j] = (nx + x) * scale;
        this.laneNormals[2 * j + 1] = (nz + z) * scale;
      }
      previous = i;
      nx = x;
      nz = z;
    }
    for (let j = previous; j < n; j++) {
      this.laneNormals[2 * j] = nx;
      this.laneNormals[2 * j + 1] = nz;
    }
  }

  posAt(s, side, out) {
    const cum = this.cum;
    s = Math.min(s, this.length);
    let lo = 0,
      hi = cum.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= s) lo = m;
      else hi = m;
    }
    const x = this.pts[lo * 2],
      z = this.pts[lo * 2 + 1];
    const dx = this.pts[hi * 2] - x,
      dz = this.pts[hi * 2 + 1] - z;
    const length = cum[hi] - cum[lo] || 1;
    const along = (s - cum[lo]) / length;
    const tx = dx / length,
      tz = dz / length;
    const normals = this.laneNormals;
    out.x = x + dx * along + side * (normals[lo * 2] + along * (normals[hi * 2] - normals[lo * 2]));
    out.z = z + dz * along + side * (normals[lo * 2 + 1] + along * (normals[hi * 2 + 1] - normals[lo * 2 + 1]));
    out.tx = tx;
    out.tz = tz;
    return out;
  }
}

class TransitVehicle {
  constructor(event, state) {
    const { trip } = event;
    this.event = event;
    this.route = trip.route;
    this.destination = trip.destination;
    this.stops = trip.stops.map(({ target }) => target);
    this.isTram = this.route.type === 'tram';
    // Herní střídání na spojích linek 1 a 2, stálé pro konkrétní spoj.
    this.isTatra = this.isTram && ['1', '2'].includes(this.route.ref) && Number(trip.id) % 2 === 0;
    this.demoService = CABIN_SERVICES.find(
      (service) => service.trip === trip.id && service.type === this.route.type && service.ref === this.route.ref,
    );
    this.sections = this.isTatra ? TATRA_SECTIONS : SECTIONS[this.route.type];
    this.footprints = this.sections.map(() => ({}));
    this.len = this.sections.reduce((sum, { length }) => sum + length, 0);
    this.halfLen = this.len / 2;
    this.radius = 1.4;
    this.side = this.isTram ? 0 : 1.7;
    this.visible = false;
    this.meshes = null;
    this.v = 0;
    this.vx = 0;
    this.vz = 0;
    this.yaw = 0;
    this.y = 0;
    this.doorFraction = 0;
    this.waitingForSpace = false;
    this.stopTarget = null;
    this.passengerCount = state.index > 0 ? 2 : 0;
    this.followSchedule(state);
  }

  followSchedule({ s, index, wait }) {
    this.departureLane = null;
    this.berth = null;
    this.berthIndex = -1;
    this.pulloutBerth = null;
    this.enteredSignal = null;
    this.stoppedInTraffic = 0;
    this.s = s;
    this.stopIndex = index;
    this.wait = wait;
    this.doorsOpen = wait > 0;
    this.stopTarget = this.doorsOpen ? this.stops[index] : null;
  }

  cabinDoorAt(x, z, y) {
    if (!this.visible || !this.canBoard || this.doorFraction < 0.85) return null;
    for (let index = 0; index < this.sections.length; index++) {
      const mesh = this.meshes[index],
        dx = x - mesh.position.x,
        dz = z - mesh.position.z;
      if (Math.abs(mesh.position.y - y) > 2.5) continue;
      const sin = Math.sin(mesh.rotation.y),
        cos = Math.cos(mesh.rotation.y);
      const door = boardingDoor(dz * sin - dx * cos, dx * sin + dz * cos, this.sections[index].doors);
      if (door === null) continue;
      if (this.route.type === 'trolleybus' && door !== this.sections[index].doors[0]) continue;
      return { index, door };
    }
    return null;
  }

  get canBoard() {
    return (
      this.doorsOpen && this.stopIndex < this.stops.length - 1 && this.event.trip.times[this.stopIndex * 2 + 1] >= 0
    );
  }

  get canAlight() {
    return (
      this.doorsOpen && (this.stopIndex === this.stops.length - 1 || this.event.trip.times[this.stopIndex * 2] >= 0)
    );
  }
}

export class TransitManager {
  constructor(scene, world, game, schedule, survey) {
    this.scene = scene;
    this.world = world;
    this.game = game;
    // Starší lokální balík může ještě odkazovat na původní trasy v metadatech.
    const source =
      schedule.version === 1
        ? world.meta.transit.map((route, i) => {
            const key = [route.type, route.ref, route.from, route.to, route.length];
            return !route.gaps && route.path.length >= 2 && key.every((value, k) => value === schedule.routes[i]?.[k])
              ? route
              : null;
          })
        : schedule.routes;
    const routes = source.map((route) => route && new Route(route));
    this.routes = routes.filter(Boolean);
    this.vehicles = [];
    this.active = new Map();
    this.heavy = [];
    this.obstacles = [];
    this.nearbyVehicles = [];
    this.ruleObstacles = [];
    this.drivingPath = Array.from({ length: 7 }, () => ({}));
    this.timetable = new Timetable(schedule, routes);
    world.transitStops = installTransitStops(world, schedule, routes, survey);
    this.seen = new Map();
    this.serviceDay = null;
    // Řidiči ve vozech (E147): postavy profesí na stanovišti prvního článku.
    this.drivers = new TransitDrivers(this);
  }

  reset(clock, player) {
    for (const vehicle of this.vehicles) this._dispose(vehicle);
    this.vehicles = [];
    this.active.clear();
    this.seen.clear();
    this.serviceDay = null;
    this.update(0, player, [], true, clock);
  }

  _dispatch(clock) {
    const now = clock.now;
    if (clock.day !== this.serviceDay) {
      this.serviceDay = clock.day;
      this.events = this.timetable.events(clock.day);
      this.eventIndex = 0;
      for (const [key, end] of this.seen) {
        if (end <= clock.day * DAY_SECONDS && !this.active.has(key)) this.seen.delete(key);
      }
    }
    while (this.eventIndex < this.events.length && this.events[this.eventIndex].start <= now) {
      const event = this.events[this.eventIndex++];
      if (now >= event.end || this.seen.has(event.key)) continue;
      this.seen.set(event.key, event.end);
      const v = new TransitVehicle(event, this.timetable.state(event, now));
      v.justDispatched = now - event.start < 0.5;
      v.route.posAt(v.s, v.side, entryPoint);
      v.x = entryPoint.x;
      v.z = entryPoint.z;
      this.vehicles.push(v);
      this.active.set(event.key, v);
    }
  }

  placeAtStop(event, index) {
    let v = this.active.get(event.key);
    if (!v) {
      v = new TransitVehicle(event, { s: event.trip.stops[index].target[0], index, wait: STOP_DWELL });
      this.active.set(event.key, v);
      this.vehicles.push(v);
      this.seen.set(event.key, event.end);
    }
    v.followSchedule({ s: v.stops[index][0], index, wait: STOP_DWELL });
    v.stopTarget = v.stops[index];
    v.v = 0;
    v.waitingForSpace = false;
    v.trafficStop = null;
    v.route.posAt(v.s, v.side, frontPoint);
    v.y = this._routeSurface(v, frontPoint);
    this._show(v, true);
    this._pose(v, 1);
    return v;
  }

  _show(v, on) {
    if (on === v.visible) return;
    v.visible = on;
    if (on) {
      if (!v.meshes) {
        v.meshes = v.sections.map((section) => this._body(v, section, false));
        for (const mesh of v.meshes) mesh.userData.bodyParts = [...mesh.children];
        v.joints = v.isTatra ? [makeTatraCoupler()] : v.meshes.slice(1).map(() => makeTramJoint());
        if (!v.isTram) v.indicator = addDepartureIndicator(v.meshes[0], v.len);
        v.display = addTransitDisplay(v.meshes[0], v.sections[0].length, v.route.ref, v.destination);
      }
      for (const mesh of v.meshes) this.scene.add(mesh);
      for (const joint of v.joints) this.scene.add(joint);
    } else {
      this.game.audio.remove(v);
      for (const mesh of v.meshes) this.scene.remove(mesh);
      for (const joint of v.joints) this.scene.remove(joint);
    }
  }

  _body(v, section, interior) {
    if (v.isTatra) return makeTatraCar(interior);
    if (v.isTram) return makeTramSection(section, interior);
    return v.route.type === 'bus' ? makeSorBus(interior) : makeTrolleybus(interior);
  }

  setPassengerView(v, interior) {
    // Vyměníme jen karoserii. Poloha vozu, cedule i směrovky patří jejímu rodiči.
    for (const [i, mesh] of v.meshes.entries()) {
      const body = this._body(v, v.sections[i], interior);
      setModelDoors(body, v.doorFraction);
      releaseTransit(mesh);
      mesh.remove(...mesh.userData.bodyParts);
      mesh.userData.doors.mesh.dispose();
      mesh.userData.bodyParts = [...body.children];
      mesh.add(...mesh.userData.bodyParts);
      mesh.userData.doors = body.userData.doors;
      mesh.userData.transitModel = body.userData.transitModel;
    }
    if (v.isTram && !v.isTatra) {
      const geometry = makeTramJoint(interior).geometry;
      for (const joint of v.joints) joint.geometry = geometry;
    }
  }

  _dispose(v) {
    this.drivers.release(v);
    this._show(v, false);
    // Poškození článků (E141) končí s jízdou.
    for (const mesh of v.meshes ?? []) releaseTransit(mesh);
    v.display?.map.dispose();
    v.display?.dispose();
    for (const mesh of v.meshes ?? []) mesh.userData.doors.mesh.dispose();
  }

  _spawnSpace(v, nearby, cars) {
    const { x, z, tx, tz } = frontPoint;
    const centerX = x - tx * v.halfLen,
      centerZ = z - tz * v.halfLen;
    for (const car of cars) {
      if (Math.abs(car.y - v.y) > 3) continue;
      const dx = car.x - centerX,
        dz = car.z - centerZ;
      if (
        boxesOverlap(
          dx,
          dz,
          tx,
          tz,
          v.halfLen,
          v.radius,
          Math.sin(car.yaw),
          Math.cos(car.yaw),
          car.halfLen,
          car.radius,
          1,
        )
      )
        return false;
    }
    return !nearby.some((other) => {
      if (other === v || !other.visible || Math.abs(other.y - v.y) > 3) return false;
      const dx = other.x - centerX,
        dz = other.z - centerZ;
      const across = Math.abs(dx * tz - dz * tx);
      const along = Math.abs(dx * tx + dz * tz);
      return (
        across < 2.6 &&
        along < (v.len + other.len) / 2 + 1.5 &&
        dx * dx + dz * dz < (v.halfLen + other.halfLen + 2) ** 2
      );
    });
  }

  _routeSurface(v, point) {
    const { x, z } = point;
    const ground = this.world.heightAt(x, z) + 0.05;
    const deck = this.world.deckAt(x, z, Infinity, v.isTram ? 1 : 0);
    if (v.isTram || deck < ground + 2.5) return Math.max(ground, deck);
    const road = this.world.nearestRoad(x, z, 9, DRIVABLE_MAX, 0, roadPoint, undefined, false, point);
    return road ? this.world.roadSurfaceY(road.road, road.seg, road.t, road.x, road.z) : Math.max(ground, deck);
  }

  _arrive(v, index, now) {
    v.s = v.stops[index][0];
    v.v = 0;
    v.stopTarget = v.stops[index];
    v.doorsOpen = true;
    const { trip, day } = v.event;
    const time = trip.times[index * 2 + 1];
    const planned = day * DAY_SECONDS + (time >= 0 ? time : -time - 1);
    v.wait = Math.max(STOP_DWELL, now === undefined ? 0 : planned - now);
  }

  _roadLane(v, dt) {
    if (v.isTram) return;
    v.limitTimer = (v.limitTimer ?? 0) - dt;
    if (v.limitTimer <= 0) {
      const x = frontPoint.x + frontPoint.tz * v.side,
        z = frontPoint.z - frontPoint.tx * v.side;
      const road = this.world.nearestRoad(x, z, 7, DRIVABLE_MAX, 0, roadPoint, v.y);
      const forward = road && road.dx * frontPoint.tx + road.dz * frontPoint.tz >= 0;
      v.roadLimit = road ? this.world.roadSpeed(road.road, forward) / 3.6 : 10.5;
      const { lanes, w, flags } = this.world.r;
      const contraflow = road && this.world.busContraflow.has(road.road);
      const oneWay = road && flags[road.road] & RF.ONEWAY && !contraflow;
      const count = road && Math.max(oneWay ? 1 : 2, lanes[road.road]);
      v.lane = road ? Math.min(2.5, (w[road.road] * (1 - 1 / count)) / 2) : 1.7;
      if (contraflow) v.lane = Math.min(2.5, Math.max(v.lane, w[road.road] / 2 - 1.3));
      v.limitTimer = 0.5;
    }
    if (v.berthIndex !== v.stopIndex && (!v.berth || v.s >= v.berth.s + 17)) {
      v.berthIndex = v.stopIndex;
      v.berth = stopBerth(v, this.timetable);
    }
    v.side = nextLaneOffset(v.side, v.lane, v.berth, v.s, dt);
    if (v.berth && v.stopIndex > v.berth.index) v.pulloutBerth = v.berth;
    else if (v.berth || Math.abs(v.side - v.lane) < 0.02) v.pulloutBerth = null;
  }

  _drive(v, dt, now, nearby, cars, playerOnFoot, player) {
    const { trip } = v.event;
    this._roadLane(v, dt);
    if (v.wait > 0) {
      v.wait = Math.max(0, v.wait - dt);
      if (v.wait > 0) return;
      if (v.stopIndex === v.stops.length - 1 && this.game.ride === v) this.game._alight(true);
      if (v.berth && v.stopIndex < v.stops.length - 1) {
        v.pulloutBerth = v.berth;
        v.departureLane = v.berth.lane;
        v.releaseS = v.s + 17;
      }
      v.stopIndex++;
      v.stopTarget = null;
      v.doorsOpen = false;
      if (v.stopIndex >= v.stops.length && !trip.exit) return;
    }

    if (v.departureLane) {
      if (v.s >= v.releaseS) v.departureLane = null;
      else if (
        v.v < 0.25 &&
        cars.some((car) => {
          const gap = pulloutGap(v, v.departureLane, car);
          return gap < 45 && !canYieldAtPullout(gap, car.speed);
        })
      )
        return;
    }

    // Zkušební průjezdy podél trasy mohou nastavit polohu bez posunu hodin.
    if (now === undefined) {
      const index = v.stops.findIndex((stop) => stop[0] >= v.s - ARRIVE_DISTANCE);
      v.stopIndex = index < 0 ? v.stops.length : index;
    }
    const stop = v.stops[v.stopIndex];
    const remaining = stop ? stop[0] - v.s : trip.endS - v.s;
    if (stop && remaining <= ARRIVE_DISTANCE && v.v <= 0.8) {
      this._arrive(v, v.stopIndex, now);
      return;
    }

    let limit = v.isTram ? 11.5 : Math.min(10.5, v.roadLimit);
    if (stop) limit = Math.min(limit, Math.sqrt(2 * TRANSIT_STOP_DECELERATION * Math.max(0, remaining)) + 0.2);
    const { tx, tz } = frontPoint;
    const dx = player.x - frontPoint.x,
      dz = player.z - frontPoint.z;
    const inLane = dx * tx + dz * tz;
    const blocking =
      playerOnFoot &&
      remaining > 8 &&
      v.v < 1 &&
      Math.abs(player.y - v.y) < 2 &&
      inLane > 0.5 &&
      inLane < 9 &&
      Math.abs(dx * tz - dz * tx) < 1.55;
    v.hornWait = blocking ? (v.hornWait ?? 0) + dt : 0;
    if (v.hornWait >= 1.2) {
      if (v.isTram) this.game.audio.bell(v);
      else this.game.audio.horn(v);
      v.hornWait = -6;
    }
    let sampled = false,
      blocker = null;
    const check = (other) => {
      if (other === v || Math.abs((other.y ?? v.y) - v.y) > 3) return;
      const dx = other.x - frontPoint.x,
        dz = other.z - frontPoint.z;
      if (dx * dx + dz * dz > 32 ** 2) return;
      const along = dx * tx + dz * tz;
      if (along < 0.2) return;
      if (!sampled) {
        for (let i = 0; i < this.drivingPath.length; i++) v.route.posAt(v.s + 4 * (i + 1), v.side, this.drivingPath[i]);
        sampled = true;
      }
      const gap = pathClearance(frontPoint.x, frontPoint.z, Math.atan2(tx, tz), 0, 1.25, other, this.drivingPath);
      const speed = (other.vx || 0) * tx + (other.vz || 0) * tz;
      const allowed = Math.min(
        Math.max(0, speed + (gap - 2.5 - v.v) * 1.2),
        Math.sqrt(Math.max(0, speed) ** 2 + 4 * Math.max(0, gap - 2.5)),
      );
      if (allowed < limit) {
        limit = allowed;
        blocker = other;
      }
    };
    this.ruleObstacles.length = 0;
    for (const other of nearbyTraffic(nearby, v.x, v.z, 65)) {
      if (other === v || !other.visible || Math.hypot(other.x - v.x, other.z - v.z) > 65) continue;
      for (const section of other.footprints) {
        this.ruleObstacles.push(section);
        check(section);
      }
    }
    for (const car of nearbyTraffic(cars, frontPoint.x, frontPoint.z, 32)) check(car);
    if (playerOnFoot) check(player);

    if (limit < 0.4 && blocker) this.onObstacle?.(v, blocker);
    const acceleration = v.v < limit ? 1.1 : 2.6;
    v.v += Math.sign(limit - v.v) * Math.min(Math.abs(limit - v.v), acceleration * dt);
    v.route.posAt(v.s + Math.max(16, v.v ** 2 / 5 + 5), v.side, aheadPoint);
    const surfaceGrip = this.game.weather?.surfaceGrip(v.x, v.z) ?? 1;
    v.v = this.world.traffic.transitLimit(v, frontPoint, aheadPoint, dt, v.v, cars, this.ruleObstacles, surfaceGrip);
    const advance = v.v * dt;
    if (stop && advance >= remaining && v.v < 2.3) this._arrive(v, v.stopIndex, now);
    else v.s = Math.min(trip.endS, v.s + advance);
  }

  _pose(v, dt) {
    v.stoppedInTraffic = !v.doorsOpen && Math.abs(v.v) < 0.02 ? v.stoppedInTraffic + dt : 0;
    const brakingDistance = Math.min(v.v ** 2 / (2 * TRANSIT_STOP_DECELERATION), Math.max(0, v.event.trip.endS - v.s));
    let referenceY = v.y,
      end = v.s;
    for (const [index, mesh] of v.meshes.entries()) {
      const section = v.sections[index];
      const { length } = section;
      const center = end - length / 2;
      end -= length;
      const axle = section.axle ?? (v.isTram ? 2.6 : 3.5);
      const footprint = v.footprints[index];
      sectionPose(v.route, center, v.side, axle, frontPoint, trailerPoint, footprint);
      const { x, z, yaw } = footprint;
      const fy = this.world.groundY(frontPoint.x, frontPoint.z, referenceY);
      const ry = this.world.groundY(trailerPoint.x, trailerPoint.z, referenceY);
      const y = (fy + ry) / 2;
      referenceY = y;
      mesh.position.set(x, y, z);
      mesh.rotation.set(Math.atan2(ry - fy, axle * 2), yaw, 0, 'YXZ');
      const fx = Math.sin(yaw),
        fz = Math.cos(yaw);
      const vx = fx * v.v,
        vz = fz * v.v;
      const collisionSpan = v.isTatra ? length / 2 - 1.35 : axle;
      const collisionPoints = v.isTatra ? [-collisionSpan, -axle, 0, axle, collisionSpan] : [-axle, 0, axle];
      for (const k of collisionPoints) this.heavy.push({ x: x + fx * k, y, z: z + fz * k, r: 1.35, vx, vz });
      Object.assign(footprint, {
        route: v.route,
        center,
        side: v.side,
        axle,
        brakingDistance,
        y,
        vx,
        vz,
        halfLen: length / 2,
        radius: 1.4,
        pulloutBerth: v.pulloutBerth,
        lane: v.lane,
        frontS: v.s,
        routeEnd: v.event.trip.endS,
        stoppedInTraffic: v.stoppedInTraffic,
        trafficStop: v.trafficStop,
        control: v.enteredSignal,
        departureLane: v.departureLane,
      });
      this.obstacles.push(footprint);
      if (index === (v.isTram ? 1 : 0)) Object.assign(v, { x, y, z, yaw, vx, vz });
    }
    // Spřáhlo nebo měch překrývá konce sousedních skříní i v oblouku.
    for (const [index, joint] of v.joints.entries()) {
      const a = v.meshes[index],
        b = v.meshes[index + 1];
      const height = v.isTatra ? 0.62 : 1.75;
      jointFront
        .set(0, height, -v.sections[index].length / 2)
        .applyQuaternion(a.quaternion)
        .add(a.position);
      jointRear
        .set(0, height, v.sections[index + 1].length / 2)
        .applyQuaternion(b.quaternion)
        .add(b.position);
      joint.position.copy(jointFront).lerp(jointRear, 0.5);
      if (v.isTatra) {
        jointAxis.copy(jointFront).sub(jointRear);
        joint.scale.z = jointAxis.length() + 0.23;
        joint.rotation.set(
          -Math.atan2(jointAxis.y, Math.hypot(jointAxis.x, jointAxis.z)),
          Math.atan2(jointAxis.x, jointAxis.z),
          0,
          'YXZ',
        );
        const yaw = Math.atan2(
          Math.sin(a.rotation.y) + Math.sin(b.rotation.y),
          Math.cos(a.rotation.y) + Math.cos(b.rotation.y),
        );
        Object.assign(v, {
          x: joint.position.x,
          y: (a.position.y + b.position.y) / 2,
          z: joint.position.z,
          yaw,
          vx: Math.sin(yaw) * v.v,
          vz: Math.cos(yaw) * v.v,
        });
        continue;
      }
      joint.quaternion.copy(a.quaternion).slerp(b.quaternion, 0.5);
      jointAxis.set(0, 0, 1).applyQuaternion(joint.quaternion);
      joint.scale.z = Math.abs(jointFront.sub(jointRear).dot(jointAxis)) + 0.63;
    }
    const cabin = this.game.ride === v && this.game.cabin;
    if (cabin && v.canAlight && cabin.stop !== v.stopIndex) {
      // Pokud jsou u tohoto článku dveře zablokované, může bezpečné nástupiště
      // ležet u jiného průchozího článku stejného vozu.
      const count = v.isTatra ? 1 : cabin.layout.length;
      for (let i = 0; i < count; i++) {
        const index = (cabin.section + i) % cabin.layout.length;
        const point = {};
        const clear = v.sections[index].doors.some((door) =>
          this.game._platformClear(this.exitPoint(v, point, door, index)),
        );
        if (clear) {
          cabin.platform = { ...point, y: v.meshes[index].position.y };
          break;
        }
      }
      cabin.stop = v.stopIndex;
    }
    if (v.indicator) v.indicator.visible = !!v.departureLane && this.world.traffic.time % 0.8 < 0.4;
    const target = Number(v.doorsOpen);
    if (v.doorFraction !== target) {
      v.doorFraction +=
        Math.sign(target - v.doorFraction) * Math.min(Math.abs(target - v.doorFraction), dt * DOOR_SPEED);
      for (const mesh of v.meshes) setModelDoors(mesh, v.doorFraction);
    }
  }

  update(dt, player, cars, playerOnFoot, clock, controls) {
    const now = clock?.now;
    if (clock) this._dispatch(clock);
    this.heavy.length = 0;
    this.obstacles.length = 0;
    const px = player.x,
      pz = player.z;
    const nearby = this.nearbyVehicles;
    nearby.length = 0;
    for (const vehicle of this.vehicles) if (vehicle.visible) nearby.push(vehicle);
    beginTrafficQueries(nearby);
    for (let index = this.vehicles.length - 1; index >= 0; index--) {
      const v = this.vehicles[index],
        { trip } = v.event;
      const manual = this.game.shifts?.active?.vehicle === v;
      if (now !== undefined && !v.visible && !v.waitingForSpace && now < v.event.end) {
        v.followSchedule(this.timetable.state(v.event, now));
      }
      v.route.posAt(v.s, v.side, frontPoint);
      const near = player === v || (frontPoint.x - px) ** 2 + (frontPoint.z - pz) ** 2 < VIEW_DISTANCE ** 2;
      const finished = v.stopIndex >= v.stops.length && v.s >= trip.endS - 0.02;
      const grace = near && v.waitingForSpace ? SPAWN_GRACE_SECONDS : 0;
      if (!manual && (finished || (now >= v.event.end + grace && (!near || !v.visible)))) {
        if (this.game.ride === v) this.game._alight(true);
        this._dispose(v);
        this.vehicles.splice(index, 1);
        this.active.delete(v.event.key);
        continue;
      }
      if (!near) {
        this._show(v, false);
        v.stoppedInTraffic = 0;
        v.waitingForSpace = false;
        v.trafficStop = null;
        v.x = frontPoint.x;
        v.z = frontPoint.z;
        continue;
      }
      const wasVisible = v.visible,
        wasOpen = v.doorsOpen;
      if (!v.visible) {
        v.y = this._routeSurface(v, frontPoint);
        if (!this._spawnSpace(v, nearby, cars)) {
          v.waitingForSpace = true;
          continue;
        }
        v.waitingForSpace = false;
        if (v.wait > 0) v.wait = Math.max(v.wait, STOP_DWELL * 0.7);
        v.v = v.wait > 0 ? 0 : 6.5;
        this._show(v, true);
        nearby.push(v);
        appendTraffic(nearby, v);
      }
      if (manual) {
        this._roadLane(v, dt);
        v.route.posAt(v.s, v.side, frontPoint);
        const limit = v.isTram ? 40 / 3.6 : v.roadLimit;
        v.shiftLimit = Math.round(limit * 3.6);
        this.game.shifts.drive(v, dt, controls, limit, frontPoint, nearby, cars);
      } else this._drive(v, dt, now, nearby, cars, playerOnFoot, player);
      this._pose(v, dt);
      // Vozy z Blenderu (E139): zblízka plný model, dál od kamery lehký.
      const cam = this.game.camInfo;
      const far = Number.isFinite(cam?.x) ? (v.x - cam.x) ** 2 + (v.z - cam.z) ** 2 : (v.x - px) ** 2 + (v.z - pz) ** 2;
      updateTransitLevel(v.meshes, far);
      refreshTraffic(nearby, v);
      if (dt > 0 && (v.doorsOpen !== wasOpen || (!wasVisible && v.doorsOpen && v.justDispatched))) {
        this.game.audio.transitDoors(v, v.doorsOpen, v.stopTarget?.[1]);
        if (!v.doorsOpen && v.isTram && v.stopIndex < v.stops.length) this.game.audio.bell(v);
      }
      v.justDispatched = false;
    }
    endTrafficQueries(nearby);
    const cam = this.game.camInfo;
    this.drivers.update(dt, Number.isFinite(cam?.x) ? cam : player);
  }

  boardable(x, z, y) {
    let best = null,
      distance = Infinity;
    const point = {};
    for (const v of this.vehicles) {
      const at = v.cabinDoorAt(x, z, y);
      if (!at) continue;
      this.exitPoint(v, point, at.door, at.index);
      const d = (point.x - x) ** 2 + (point.z - z) ** 2;
      if (d < distance) {
        distance = d;
        best = v;
      }
    }
    return best;
  }

  /** Výstup u pravých předních dveří, podle natočení předního článku. */
  exitPoint(v, out, longitudinal = v.sections[0].doors[0], section = 0) {
    const mesh = v.meshes?.[section];
    const yaw = mesh?.rotation.y ?? v.yaw;
    const fx = Math.sin(yaw),
      fz = Math.cos(yaw);
    let offset = 0;
    if (v.isTatra) offset = v.sections[0].length / 2;
    else if (v.isTram) offset = (v.sections[0].length + v.sections[1].length) / 2;
    const x = mesh?.position.x ?? v.x + fx * offset;
    const z = mesh?.position.z ?? v.z + fz * offset;
    out.y = mesh?.position.y ?? v.y;
    out.x = x + fx * longitudinal - fz * 2.6;
    out.z = z + fz * longitudinal + fx * 2.6;
    return out;
  }
}
