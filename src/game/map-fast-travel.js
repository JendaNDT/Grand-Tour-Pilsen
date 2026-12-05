// Pravidla rychlého přesunu z 2D mapy a výběr bezpečného pěšího bodu přistání.
import { QUALITY } from '../config.js';
import { ACTIVITY_SITES } from './activity-sites.js';
import { GARAGE } from './garage.js';
import { insideMap } from './map-view.js';
import { travelBounds } from '../world/travel-bounds.js';

function matchLandmark(place, landmarks = []) {
  if (!place) return null;
  if (place.landmark) return landmarks.find((lm) => lm.name === place.name) ?? place;
  return landmarks.find((lm) => lm.name === place.name && Math.hypot(lm.x - place.x, lm.z - place.z) < 60) ?? null;
}

function resolveCandidate(place, { landmarks = [], activities = ACTIVITY_SITES, garage = null } = {}) {
  if (!place) return null;
  if (place.activity) {
    const site = activities.find((s) => (place.id && s.id === place.id) || s.name === place.name) ?? place;
    const pt = site.returnPoint ?? { x: site.x, z: site.z };
    return {
      kind: 'activity',
      name: site.name ?? place.name,
      x: pt.x,
      z: pt.z,
      yaw: pt.yaw,
      direct: Boolean(site.returnPoint),
    };
  }
  if (place.garage) {
    return { kind: 'garage', name: GARAGE.name, x: GARAGE.x, z: GARAGE.z, yaw: GARAGE.yaw, direct: false };
  }
  if (place.ownedCar) {
    const active = garage?.active;
    if (!active) return null;
    return { kind: 'ownedCar', name: 'Moje auto', x: active.x, z: active.z, yaw: active.yaw, direct: false };
  }
  if (place.stop || place.transitVehicle || place.bike || place.heli || place.police || place.street) return null;
  const landmark = matchLandmark(place, landmarks);
  if (!landmark) return null;
  return {
    kind: 'landmark',
    name: landmark.name,
    x: landmark.x,
    z: landmark.z,
    found: Boolean(landmark.found),
    direct: false,
  };
}

export function fastTravelState(
  place,
  {
    allowed = true,
    wanted = 0,
    mode = 'foot',
    car = null,
    landmarks = [],
    activities = ACTIVITY_SITES,
    garage = null,
    hasActiveJob = false,
    hasActiveShift = false,
    hasActiveRide = false,
    hasActiveActivity = false,
    hasActiveBike = false,
  } = {},
) {
  if (!allowed || !place) {
    return { supported: false, allowed: false, locked: false, reason: '', confirm: '', target: null };
  }
  const candidate = resolveCandidate(place, { landmarks, activities, garage });
  if (!candidate) {
    return { supported: false, allowed: false, locked: false, reason: '', confirm: '', target: null };
  }
  if (candidate.kind === 'ownedCar' && mode === 'car' && car && car === garage?.active) {
    return {
      supported: true,
      allowed: false,
      locked: true,
      reason: 'V tomhle autě už právě sedíš.',
      confirm: '',
      target: null,
    };
  }
  if (candidate.kind === 'landmark' && !candidate.found) {
    return {
      supported: true,
      allowed: false,
      locked: true,
      reason: 'Pro rychlý přesun místo nejdřív objev.',
      confirm: '',
      target: null,
    };
  }
  if (Number.isFinite(wanted) && wanted > 0) {
    return {
      supported: true,
      allowed: false,
      locked: true,
      reason: 'Během policejního pátrání se nelze rychle přesunout.',
      confirm: '',
      target: null,
    };
  }
  const confirm =
    hasActiveShift || hasActiveJob || hasActiveRide || hasActiveActivity || hasActiveBike
      ? hasActiveBike && !hasActiveShift && !hasActiveJob && !hasActiveRide && !hasActiveActivity
        ? 'Rychlý přesun ukončí současnou jízdu na elektrokole.'
        : 'Rychlý přesun ukončí současnou jízdu, zakázku nebo aktivitu.'
      : '';
  return { supported: true, allowed: true, locked: false, reason: '', confirm, target: candidate };
}

function nearWater(world, x, z) {
  if (!world.isWater) return false;
  if (world.isWater(x, z)) return true;
  for (const [dx, dz] of [
    [1.4, 0],
    [-1.4, 0],
    [0, 1.4],
    [0, -1.4],
  ]) {
    if (world.isWater(x + dx, z + dz)) return true;
  }
  return false;
}

export function findSafeFootSpot(world, point, bounds, isClear, { minRadius = 0, maxRadius = 1200 } = {}) {
  const usable = (x, z) => {
    if (!insideMap(bounds, x, z)) return false;
    const y = world.groundY(x, z, world.heightAt(x, z) + 1);
    return isClear({ x, y, z }, 0.9) && !nearWater(world, x, z) && !world.onCarriageway(x, z, y, 0.5);
  };
  if (minRadius <= 0 && usable(point.x, point.z)) return { x: point.x, z: point.z };
  const startRadius = Math.max(2, minRadius);
  for (let radius = startRadius; radius <= maxRadius; radius += Math.max(2, radius * 0.15)) {
    const count = Math.min(96, Math.ceil(Math.PI * radius));
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count;
      const x = point.x + radius * Math.cos(angle),
        z = point.z + radius * Math.sin(angle);
      if (usable(x, z)) return { x, z };
    }
  }
  return null;
}

export function resolveFastTravelSpot(game, target) {
  if (!target) return null;
  const world = game.world;
  const bounds = travelBounds(world, 'foot');
  const isClear = (pt, r) => game._platformClear(pt, r);
  if (target.direct && insideMap(bounds, target.x, target.z)) {
    const y = world.groundY(target.x, target.z, world.heightAt(target.x, target.z) + 1);
    if (!world.isWater(target.x, target.z, y)) {
      return { x: target.x, z: target.z, yaw: target.yaw };
    }
  }
  if (target.kind === 'landmark') {
    const approach = world.meta?.walkingApproaches?.[target.name];
    const road = !approach && world.nearestRoad?.(target.x, target.z, 80);
    const anchor = approach ? { x: approach.at(-2), z: approach.at(-1) } : road ? { x: road.x, z: road.z } : null;
    const spot =
      (anchor && findSafeFootSpot(world, anchor, bounds, isClear, { maxRadius: 40 })) ||
      findSafeFootSpot(world, target, bounds, isClear);
    if (!spot) return null;
    const dx = target.x - spot.x,
      dz = target.z - spot.z;
    return { x: spot.x, z: spot.z, yaw: dx || dz ? Math.atan2(dx, dz) : target.yaw };
  }
  const minRadius = target.kind === 'ownedCar' ? 2.5 : 0;
  const spot = findSafeFootSpot(world, target, bounds, isClear, { minRadius });
  return spot ? { x: spot.x, z: spot.z, yaw: target.yaw } : null;
}

export function gameFastTravelContext(game, allowed = true) {
  return {
    allowed,
    wanted: game.wanted,
    mode: game.mode,
    car: game.car,
    landmarks: game.jobs?.landmarks ?? [],
    garage: game.garage,
    hasActiveJob: Boolean(game.jobs?.job),
    hasActiveShift: Boolean(game.shifts?.active),
    hasActiveRide: Boolean(game.ride),
    hasActiveActivity: Boolean(game.activities?.active),
    hasActiveBike: Boolean(game.bikes?.rental),
  };
}

export async function performFastTravel(game, place, { onStatus, confirmFn } = {}) {
  if (game.fastTravelBusy) return false;
  let state = fastTravelState(place, gameFastTravelContext(game));
  if (!state.allowed || !state.target) return false;
  game.fastTravelBusy = true;
  try {
    if (state.confirm) {
      const question = state.confirm;
      if (!(await confirmFn?.(question))) return false;
      state = fastTravelState(place, gameFastTravelContext(game));
      if (!state.allowed || !state.target || (state.confirm && state.confirm !== question)) return false;
    }
    const spot = resolveFastTravelSpot(game, state.target);
    if (!spot) {
      if (game.areaMap?.notify) game.areaMap.notify('U tohoto místa se nepodařilo najít schůdné místo.', 'bad');
      else game.hud?.toast('U tohoto místa se nepodařilo najít schůdné místo.', 'bad');
      return false;
    }
    const dist = Math.hypot(spot.x - game.focus.x, spot.z - game.focus.z);
    if (game.shifts?.active) game.shifts.end('interrupted', 'Rychlý přesun', false);
    if (game.jobs?.job) game.jobs.interrupt('Rychlý přesun', false);
    game._toFoot(spot.x, spot.z);
    if (Number.isFinite(spot.yaw)) game.player.yaw = game.camYaw = spot.yaw;
    const wp = game.jobs?.waypoint;
    if (wp && Math.hypot(wp.x - spot.x, wp.z - spot.z) < 45) {
      game.jobs.waypoint = null;
      game.jobs.walking?.clear();
      game.jobs.cycling?.clear();
      if (!game.jobs.job) game.jobs.route = null;
    }
    if (dist > 400 && game.chunks?.prepareStart) {
      onStatus?.('Připravuji okolí…');
      await game.chunks.prepareStart(game.focus, QUALITY.view);
    }
    game.colliders?.update(game.focus.x, game.focus.z);
    if (!game._platformClear({ x: game.player.x, y: game.player.y, z: game.player.z }, 0.9)) {
      const refined = resolveFastTravelSpot(game, state.target);
      if (refined) {
        game.player.place(refined.x, refined.z);
        if (Number.isFinite(refined.yaw)) game.player.yaw = game.camYaw = refined.yaw;
      }
    } else {
      game.player.place(game.player.x, game.player.z);
    }
    game.player.setWalking?.(true);
    game.exploration?.markCircle(game.focus.x, game.focus.z, 260);
    game.placeTimer = 0;
    game._updateCamera?.(0);
    game.postfx?.resetHistory?.();
    game.env?.update?.(game.camera);
    game.hud?.update?.(game, 0);
    game.render?.();
    game._resumeAfterMap = true;
    game.toggleMap?.(false);
    const saved = game.save?.() ?? true;
    game.hud?.toast(saved ? `Přenesl ses k místu: ${state.target.name}.` : game.saveError, saved ? '' : 'bad', 4800);
    return true;
  } finally {
    game.fastTravelBusy = false;
  }
}
