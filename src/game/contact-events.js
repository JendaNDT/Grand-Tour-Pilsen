import { DebrisBudget } from '../physics/debris.js';
import * as THREE from 'three/webgpu';
import { QUALITY } from '../config.js';
import { recordScrape, scrapeLevel } from './scrape-sound.js';
import { coneThud } from '../physics/roadworks-bodies.js';

export function attachContactEvents(game, physics) {
  game.pedHits = new Map();
  physics.onPedContact = (walker, vehicle) => {
    const id = walker.GetID().GetIndexAndSequenceNumber();
    const inner = game.player.character?.character.GetInnerBodyID().GetIndexAndSequenceNumber();
    const ped = id === inner ? game.player : game.trafficBodies.owners.get(id);
    const carID = vehicle.GetID().GetIndexAndSequenceNumber();
    const car =
      carID === game.driver?.body.GetID().GetIndexAndSequenceNumber() ? game.car : game.trafficBodies.carForBody(carID);
    if (ped && car) game.queuePedHit(ped, car, vehicle.GetLinearVelocity());
  };
  physics.onBreakableHit = (fixture, vehicle, impulse) =>
    game.lampBodies.contact(fixture, vehicle, impulse) ?? game.trafficFurniture.contact(fixture, vehicle, impulse);
  physics.onImpact = (first, second, impulse, manifold) => {
    game.colliders.roadFurniture.bump(first, second, impulse);
    game.roadworksBodies?.bump(first, second, impulse);
    game.driver?.recordImpact(first, second, impulse, manifold);
    game.trafficBodies.recordImpact(first, second, impulse, manifold);
    const flight = game.heli?.physical;
    if (flight) {
      const id = flight.body.GetID().GetIndexAndSequenceNumber();
      if (first.GetID().GetIndexAndSequenceNumber() === id || second.GetID().GetIndexAndSequenceNumber() === id) {
        flight.impact = Math.max(flight.impact, impulse / 2500);
      }
    }
  };
}

export function attachDamageEvents(game, physics) {
  const view = new THREE.Frustum(),
    matrix = new THREE.Matrix4(),
    sphere = new THREE.Sphere();
  physics.debris = new DebrisBudget(
    () => QUALITY.debris,
    (body) => {
      const p = body.GetPosition();
      sphere.center.set(p.GetX(), p.GetY(), p.GetZ());
      sphere.radius = body.GetShape().GetInnerRadius() + 3;
      return view.intersectsSphere(sphere);
    },
    () => {
      matrix.multiplyMatrices(game.camera.projectionMatrix, game.camera.matrixWorldInverse);
      view.setFromProjectionMatrix(matrix, game.camera.coordinateSystem, game.camera.reversedDepth);
    },
  );

  let nextSparks = 0;
  physics.onMetalScrape = (x, y, z) => {
    if (game.time < nextSparks || Math.hypot(x - game.focus.x, z - game.focus.z) > 90) return;
    nextSparks = game.time + 0.08;
    game.particles.emit('sparks', x, y, z, 4);
  };
  // E143: dření karoserie skřípe nebo drhne. Dření dál než 90 m od hráče se neozvučí.
  physics.onScrape = (body, kind, speed, x, y, z) => {
    if (Math.hypot(x - game.focus.x, z - game.focus.z) > 90) return;
    const id = body.GetID().GetIndexAndSequenceNumber();
    const car =
      id === game.driver?.body.GetID().GetIndexAndSequenceNumber() ? game.car : game.trafficBodies.carForBody(id);
    if (car) recordScrape(car, kind, scrapeLevel(speed), x, y, z);
  };
  game.propertyHits = new Set();
  game.lastPropertyHit = -Infinity;
  physics.onFurnitureDamage = (fixture, hit, material) => {
    // Plastový kužel pracovního místa (E146) nejiskří, jen lehce ťukne a nepočítá se jako škoda na majetku.
    if (material === 'plast') {
      game.audio.effect('dil', fixture, coneThud(hit.impulse));
      return;
    }
    game.particles.emit(
      material === 'metal' ? 'sparks' : material === 'stone' ? 'dust' : 'glass',
      fixture.x,
      fixture.y + 0.6,
      fixture.z,
      12,
    );
    game.audio.crash(Math.max(4, hit.impulse / 900), fixture, material);
    if (hit.car !== game.driver?.body.GetID().GetIndexAndSequenceNumber()) return;
    if (game.time - game.lastPropertyHit > 5) game.propertyHits.clear();
    game.lastPropertyHit = game.time;
    if (game.propertyHits.has(fixture.id)) return;
    game.propertyHits.add(fixture.id);
    if (game.propertyHits.size === 1 || game.propertyHits.size % 3 === 0) {
      game.addWanted(1, 'Poškození veřejného majetku', { separateEvent: true });
    }
  };
}

export function onCrash(game, car, impact, other) {
  const mine = !!game.car && (car === game.car || other === game.car);
  const f = game.focus;
  if ((car.x - f.x) ** 2 + (car.z - f.z) ** 2 < 70 * 70 && game.crashCool <= 0) {
    game.particles.emit('sparks', car.x, car.y + 0.35, car.z, 6);
    game.audio.crash(impact * (mine ? 1 : 0.5), car);
    game.crashCool = 0.18;
  }
  if (!mine) return;
  game.jobs.onCrash(impact);
  game.shake = Math.min(1, game.shake + impact / 25);
  if (impact > 13) game._hurt((impact - 13) * 2.2);
  const o = car === game.car ? other : car;
  if (o && o.typeId === 'police') game.addWanted(1, 'Náraz do policejního vozu');
  else if (o && o.wasAI && impact > 6) {
    game.vehicles.crashPoints++;
    if (game.vehicles.crashPoints >= 3) {
      game.vehicles.crashPoints = 0;
      game.addWanted(1, 'Nebezpečná jízda');
    }
  }
  if (game.car && game.car.health <= 0 && !game.car.deadToast) {
    game.car.deadToast = true;
    game.hud.toast('Auto je na odpis. Najdi si jiné.', 'bad');
  }
}

export function queuePedHit(game, ped, car, velocity) {
  const vx = velocity.GetX(),
    vz = velocity.GetZ(),
    speed = Math.hypot(vx, vz);
  if (ped.state === 'down' || ped.stun > 0 || speed < 0.1) return;
  if ((game.pedHits.get(ped)?.speed ?? 0) < speed) game.pedHits.set(ped, { car, vx, vz, speed });
}

export function applyPedHit(game, ped, { car, vx, vz, speed }) {
  if (ped === game.player) {
    if ((game.mode !== 'foot' && game.mode !== 'bike') || speed <= 4) return;
    if (game.mode === 'bike') {
      const safePoint = game.falls.enabled ? null : (game.bikes.leavePoint() ?? game.bikes.lastDry);
      game.bikes.leave(safePoint);
    }
    ped.stun = 2;
    ped.vx = vx * 0.5;
    ped.vz = vz * 0.5;
    game.audio.crash(speed, car, 'body');
    game.shake = 0.6;
    game.falls.start(ped, vx * 0.9, Math.min(3, speed * 0.16), vz * 0.9);
    game._hurt(speed * 2.4);
    return;
  }
  if (speed <= 4) {
    const fx = Math.sin(car.yaw),
      fz = Math.cos(car.yaw);
    const side = (ped.x - car.x) * fz - (ped.z - car.z) * fx >= 0 ? 1 : -1;
    ped.x += fz * side * 0.08;
    ped.z -= fx * side * 0.08;
    return;
  }
  game.world.traffic.leaveCrossing(ped);
  ped.crossing = null;
  ped.state = 'down';
  ped.timer = 7;
  ped.vx = vx * 0.9;
  ped.vz = vz * 0.9;
  game.falls.start(ped, ped.vx, Math.min(3, speed * 0.16), ped.vz);
  game.onPedHit(ped, car, speed);
}

export function onPedHit(game, ped, car, speed) {
  game.audio.crash(5, ped, 'body');
  if (car === game.car) {
    game.jobs.onCrash(speed);
    game.addWanted(1, 'Srazil jsi chodce', { serious: true });
  }
}
