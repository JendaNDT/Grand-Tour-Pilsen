import { beginTrafficQueries, endTrafficQueries } from './traffic-grid.js';
import { allowed, currentActivity } from './player-state.js';
import { gameplayPad, padActions, padCamera } from './gamepad-actions.js';
import { activityPad } from './gamepad-activities.js';
import { PAD } from './gamepad.js';
import { toggleCameraView } from './camera-rig.js';
import { HelicopterBody } from '../physics/heli.js';
import { PlayerVehicle } from '../physics/vehicle.js';
import { QUALITY, DEBUG } from '../config.js';
import { env } from '../world/materials.js';
import { travelBounds } from '../world/travel-bounds.js';
import { input, pollInput, endFrame } from './input.js';
import { HOUR_SECONDS } from './clock.js';
import { latestWaterRipple, waterRipples } from '../world/water-optics.js';
import { updateCharacterLevels } from '../entities/models.js';

export function stepSimulation(game, dt) {
  const { physics } = game;
  beginTrafficQueries(game.vehicles.cars);
  game.transit.update(dt, game.focus, game.vehicles.cars, game.mode === 'foot', game.clock, input);
  const start = DEBUG ? performance.now() : 0;
  game.cabin?.walk(dt, input.moveX, input.moveY);
  game.transitBodies.update(game.transit.vehicles, game.focus, dt);
  beginTrafficQueries(game.vehicles.obstacles);
  game.trafficBodies.drive(game, dt);
  endTrafficQueries(game.vehicles.obstacles);
  endTrafficQueries(game.vehicles.cars);
  for (const h of game.helis) {
    if (!h.physical) continue;
    h.spinRotor(dt);
    h.physical.drive(dt, input.moveY, input.moveX, input.lift, game.heliAssist);
  }
  game.driver?.drive(
    dt,
    input.moveY,
    input.moveX,
    input.handbrake,
    game.steering === 'arcade',
    game.tireSurface,
    game.wheelGround,
  );
  if (allowed(game, 'walk')) {
    const heading = game.camInfo?.heading ?? game.camYaw;
    const fx = Math.sin(heading),
      fz = Math.cos(heading);
    const dx = fx * input.moveY - fz * input.moveX,
      dz = fz * input.moveY + fx * input.moveX;
    const { player } = game;
    const wasWet = player.waterContact;
    const speed = Math.hypot(player.vx, player.vy, player.vz);
    game.fallDamage += player.update(dt, dx, dz, input.runAmount, input.handbrake);
    if (!wasWet && player.waterContact && speed > 1.25) {
      game.splashWater(player, player.water.level, Math.min(0.85, speed / 8));
    }
    // Virtuální kapsle může ustoupit před kapotou ještě před dotykem vnitřního tělesa.
    const contacts = game.player.character.character.GetActiveContacts();
    for (let i = 0; i < contacts.size(); i++) {
      const contact = contacts.at(i);
      if (!contact.mHadCollision) continue;
      const car = game.trafficBodies.carForBody(contact.mBodyB.GetIndexAndSequenceNumber());
      if (car) game.queuePedHit(game.player, car, contact.mLinearVelocity);
    }
  }
  if (game.mode === 'bike') game.bikes.step(dt, input);
  if (game.driver) game.stepWater(game.driver, dt);
  for (const vehicle of game.trafficBodies.dynamic.values()) game.stepWater(vehicle, dt);
  physics.stepEngine(dt);
  game.activities.golf.ball?.step(dt);
  const budget = physics.debris.step(20);
  const roadBudget = game.colliders.roadFurniture.step(game.clock.now, budget);
  const remaining = game.trafficFurniture.step(game.clock.now, roadBudget);
  const panelBudget = game.lampBodies.step(game.clock.now, remaining);
  const worksBudget = game.roadworksBodies?.step(game.clock.now, panelBudget) ?? panelBudget;
  game.fragments.step(worksBudget, game.focus, game.time);
  game.driver?.read();
  game.driver?.keepInside(travelBounds(game.world, 'car'));
  game.trafficBodies.read(game);
  for (const h of game.helis)
    if (h.physical) {
      h.physical.read();
      const impact = h.physical.impact;
      h.physical.impact = 0;
      if (h === game.heli && impact > 5 && !h.physical.impactCooldown) {
        h.physical.impactCooldown = 0.45;
        game.audio.crash(impact, h);
        game._hurt(impact * 3);
      }
    }
  game.falls.step(dt);
  if (DEBUG) physics.lastStepMs = performance.now() - start;
}

export function updateFrame(game, dt, elapsed) {
  game.logicMs = game.physicsMs = null;
  if (!allowed(game, 'runFrame')) return;
  try {
    const logicStart = DEBUG ? performance.now() : 0;
    const initial = currentActivity(game);
    let pad = gameplayPad(game.padFrame, initial);
    const readMotion = () => pollInput(game.shifts.active ? 'shift' : game.cabin ? 'foot' : game.mode, pad);
    readMotion();
    let padKeys = null;
    if (pad) {
      if (!activityPad(game, initial, pad, dt)) padKeys = padActions(input, pad);
      if (currentActivity(game) !== initial) {
        pad = null;
        readMotion();
      }
    }
    // scéna zatčení (E145): ovládání zamčené, tlačítko ovladače ji přeskočí
    game.arrest?.lockInput(input, pad);
    if (game.activities.playingTargets) {
      game.activities.targets.update(dt);
      return;
    }
    if (game.activities.playingBowling) {
      if (!game.mapOpen) {
        if (input.pressed.has('action')) game.doAction();
        if (input.pressed.has('reset')) game.activities.end('cancelled');
        if (game.activities.playingBowling) {
          const bowling = game.activities.bowling;
          const physicsStart = DEBUG ? performance.now() : 0;
          (bowling.pool.table ?? bowling.lane).world.update(elapsed);
          if (DEBUG) game.physicsMs = performance.now() - physicsStart;
          bowling.update(dt, input);
          if (DEBUG) game.logicMs = performance.now() - logicStart - game.physicsMs;
        }
      }
      return;
    }
    if (input.pressed.has('map') && allowed(game, 'openMap')) {
      game.toggleMap();
      if (game.mapOpen && pad?.pressed & PAD.view) game.areaMap.focusPad();
    }
    if (game.mapOpen) return;

    game.time += dt;
    game.postfx?.exposure?.update(dt);
    game.crashCool -= dt;
    game.wantedCool -= dt;
    const p = game.player;
    if (input.pressed.has('action')) {
      game.doAction();
      if (pad && currentActivity(game) !== initial) {
        for (const key of padKeys ?? []) input.pressed.delete(key);
        pad = null;
        readMotion();
      }
    }
    if (!allowed(game, 'updateCity')) return;
    if (input.pressed.has('job')) game.jobs.toggle();
    if (input.pressed.has('camera')) toggleCameraView(game);
    if (input.pressed.has('reset') || (game.mode === 'car' && input.pressed.has('recoverCar'))) game.unstuck();
    if (input.pressed.has('beams') && game.mode === 'car') game.car.highBeam = !game.car.highBeam;
    if (input.pressed.has('horn') && game.mode === 'car') {
      game.audio.horn(game.car);
      game.peds.hearHorn(game.car);
    }
    // pěšky klávesa H, pravé tlačítko ovladače a dotykové 👋 mávají; chodci, kteří hráče vidí, zamávají zpět (E137)
    if (input.pressed.has('horn') && allowed(game, 'walk') && !game.shifts.active && game.player.wave()) {
      game.peds.answerWave(game.player);
    }
    if (input.pressed.has('horn') && game.shifts.active) {
      if (game.ride.isTram) game.audio.bell(game.ride);
      else game.audio.horn(game.ride);
      if (Number.isFinite(game.ride?.x)) game.peds.hearHorn(game.ride);
    }
    const previousDay = game.clock.day,
      previousTime = game.clock.now;
    if (game.clock.followsPrague) game.clock.setPrague();
    else game.clock.tick(elapsed);
    const clockAdvance = game.clock.now - previousTime;
    // Při prvním pohledu z vozu může příprava obrazu trvat několik sekund.
    // Hodiny za tu dobu běží dál, cestující ale pořád patří ke stejnému spoji.
    const expectedAdvance = game.cabin ? elapsed : dt;
    const jump = input.pressed.has('time');
    if (jump && game.shifts.active) game.hud.toast('Během směny platí její herní rozpis.');
    if (jump && allowed(game, 'timeJump')) {
      game.clock.setTime(game.clock.now + 3 * HOUR_SECONDS);
      game.syncClock(true);
    } else if (!game.shifts.active && (clockAdvance < 0 || clockAdvance > expectedAdvance + 2)) {
      game.syncClock(true);
    } else {
      game.envTimer -= dt;
      if (game.envTimer <= 0 || game.clock.day !== previousDay) game.syncClock();
      else game.hud.clock(game.clock, game.clockVisible);
    }
    game.world.traffic.tick(dt, game.mode === 'foot' ? game.player : null);
    env.time.value = game.time;

    if (game.driver && (game.mode !== 'car' || game.car !== game.driver.car)) {
      if (game.vehicles.cars.includes(game.driver.car)) game.trafficBodies.keepCar(game.driver);
      else game.driver.dispose();
      game.driver = null;
    }
    game.colliders.update(game.focus.x, game.focus.z);
    game.player.setWalking(
      (game.mode === 'bike' || (game.mode === 'foot' && !game.activities.golf.ball)) &&
        !game.falls.active.has(game.player),
    );
    if (game.activities.golf.ball) game.activities.golf.input(dt, input.moveX, input.moveY);
    if (game.mode === 'car' && !game.driver)
      game.driver = game.trafficBodies.takeCar(game.car) ?? new PlayerVehicle(game.physics, game.car);
    if (game.car?.physicsTeleport && game.driver) {
      game.driver.teleport();
      game.car.physicsTeleport = false;
    }
    for (const h of game.helis) {
      const near = h === game.heli || Math.hypot(h.x - game.focus.x, h.z - game.focus.z) <= 150;
      if (near && game.colliders.tiles.has(game.world.chunkIndex(h.x, h.z))) {
        if (!h.physical) h.physical = new HelicopterBody(game.physics, h);
      } else if (h.physical) {
        h.physical.dispose();
        h.physical = null;
      }
    }
    game.trafficBodies.update(game, dt);
    game.fallDamage = 0;
    const physicsStart = DEBUG ? performance.now() : 0;
    game.physics.update(elapsed);
    const physicsEnd = DEBUG ? performance.now() : 0;
    for (const [ped, hit] of game.pedHits) game.applyPedHit(ped, hit);
    game.pedHits.clear();
    if (game.driver?.impactSpeed > 0) {
      const other = game.trafficBodies.carForBody(game.driver.impactBody);
      const impact = game.driver.applyImpact();
      game.onCrash(game.driver.car, impact, other);
    }

    if (game.car?.floodTime >= 4) game._exitCar();
    for (const car of game.water.sunk) {
      if (p.lastCar === car) {
        p.lastCar = null;
        game.hud.toast('Auto se potopilo.', 'bad');
      }
      if (car === game.garage.active) car.health = 0;
      game.vehicles.remove(car);
      game.save();
    }
    game.water.sunk.clear();

    // pohyb podle režimu
    if (game.mode === 'foot') {
      if (game.fallDamage > 0) {
        game.falls.start(p, p.vx, -3, p.vz);
        game.audio.crash(8, p, 'fall');
        game._hurt(game.fallDamage);
      }
      if (p.health < 100) p.health = Math.min(100, p.health + dt * 0.8);
    } else if (game.mode === 'car') {
      const car = game.car;
      car.reverseTime = car.speed < -1 ? (car.reverseTime || 0) + dt : 0;
    }

    // svět
    const onFoot = game.mode === 'foot';
    const obs = game.vehicles.obstacles;
    obs.length = 0;
    for (const o of game.transit.obstacles) obs.push(o);
    if (onFoot || game.mode === 'bike') obs.push(p);
    // stojící vrtulníky jsou pro auta pevná překážka
    const heavy = game.heavyObstacles;
    heavy.length = 0;
    for (const obstacle of game.transit.heavy) heavy.push(obstacle);
    for (const h of game.helis) {
      if (!h.landed) continue;
      obs.push(h);
      const hx = Math.sin(h.yaw),
        hz = Math.cos(h.yaw);
      let points = game.heliObstacles.get(h);
      if (!points) {
        points = [{ r: 1.5 }, { r: 0.8 }];
        game.heliObstacles.set(h, points);
      }
      for (let i = 0; i < points.length; i++) {
        const point = points[i];
        const offset = i === 0 ? 0.6 : -2.6;
        point.x = h.x + hx * offset;
        point.z = h.z + hz * offset;
        point.y = h.y;
        point.vx = h.vx;
        point.vz = h.vz;
        heavy.push(point);
      }
    }
    beginTrafficQueries(game.vehicles.cars);
    beginTrafficQueries(obs);
    game.vehicles.update(dt, game.focus, game.camInfo, heavy);
    endTrafficQueries(obs);
    game.driver?.render(game.physics.clock.alpha);
    game.peds.update(dt, game.focus, game.camInfo, game.vehicles.cars);
    endTrafficQueries(game.vehicles.cars);
    game.jobs.update(dt);
    game.shifts.show();
    game.activities.update(dt);
    game.bikes.update();
    game._updateWanted(dt);
    if (DEBUG) {
      game.logicMs = physicsStart - logicStart + (performance.now() - physicsEnd);
      game.physicsMs = physicsEnd - physicsStart;
    }
    if (pad && allowed(game, 'cameraGesture')) padCamera(input, pad, dt, game.cameraLook.invertY);
    game._updateCamera(dt);
    // úrovně podrobnosti realistických postav podle vzdálenosti od kamery (E144)
    updateCharacterLevels(game.peds.peds, game.player.mesh, game.camera.position);
    game.chunks.heritage.updateTime(game.hour, dt);
    game.particles.update(dt, game.vehicles.cars, game.focus, QUALITY.waterDetail);
    game.skidMarks?.update(game.vehicles.cars, game.focus, game.time, game.weather.snow, QUALITY.shadowCascades > 0);
    game.audio.update(dt);
    game.env.update(game.camera);
    const fast = Math.hypot(game.focus.vx || 0, game.focus.vz || 0) > 18;
    const treeViewY = game.camInfo.heading === undefined ? game.focus.y : game.camera.position.y;
    game.chunks.update(game.focus.x, game.focus.z, QUALITY.view, fast ? 2 : 1, game.focus.y, false, treeViewY);
    game._updateHud(dt);

    game.saveTimer -= dt;
    if (game.saveTimer <= 0) {
      game.saveTimer = 20;
      game.save();
    }
  } finally {
    endFrame();
  }
}

export function stepWater(game, vehicle, dt) {
  if (!game.water.step(vehicle, game.world, dt)) return;
  const { car } = vehicle;
  game.audio.splash(car);
  const speed = Math.hypot(car.vx, car.vz, vehicle.body.GetLinearVelocity().GetY());
  if (speed > 0.5) game.splashWater(car, game.water.surface.level, Math.min(1, 0.3 + speed / 14));
}

export function splashWater(game, entity, level, strength) {
  const { x, z } = entity;
  if (!QUALITY.waterDetail || !game.world.improvedWater) return;
  waterRipples[game.waterRipple % waterRipples.length].set(x, z, game.time, strength);
  game.waterRipple++;
  latestWaterRipple.value = game.time;
  game.particles.emit('spray', x, level + 0.05, z, Math.ceil(13 * strength));
}
