import { expect, test } from '@playwright/test';
import { prepareCollisionLab } from './collision-lab.js';
import { gameUrl } from './game-url.js';

// E141: ničení aut a MHD ve skutečné hře, na zkušební desce nad městem.
async function start(page) {
  await page.goto(gameUrl('/?debug&quality=high&adapt=0&hour=12'));
  await page.waitForFunction(() => window.__ready);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
}

test('E141 – náraz v 90 km/h utrhne nárazník, rozbije sklo a světla; vrak hoří, nevybuchne a jde opravit @webgpu', async ({
  page,
}) => {
  await start(page);
  await prepareCollisionLab(page);
  const result = await page.evaluate(() => {
    const g = __game,
      car = g.player.lastCar;
    car.place(-42, 20, 0);
    const parked = g.vehicles.add(new car.constructor('sedan', 0x2a5caa));
    parked.place(-42, 34, 0);
    g._enterCar(car);
    g.paused = false;
    __setInput(0, 0);
    g.update(1 / 60);
    // rozjezd 90 km/h do zaparkovaného auta
    car.place(-42, 22, 0);
    g.driver.teleport();
    car.vx = 0;
    car.vz = car.speed = 25;
    g.driver.teleport();
    for (let i = 0; i < 150; i++) g.update(1 / 60);
    const crash = {
      health: car.health,
      bumper: car.damage.frontBumper,
      glass: car.brokenGlass?.size ?? 0,
      lamps: car.brokenLamps?.size ?? 0,
      headlightsOut: car.headlightsOut,
    };
    // zaparkované auto jako vrak: 8 s kouř, pak oheň, auto zůstane ve hře
    const wreckCar = parked;
    wreckCar.health = 0;
    let bright = 0;
    for (let i = 0; i < 60 * 12; i++) {
      g.update(1 / 60);
      if (i % 30) continue;
      const p = g.particles;
      for (let k = 0; k < Math.min(p.cursor, p.capacity); k++) bright = Math.max(bright, p.tint.getX(k));
    }
    const wreck = {
      burn: wreckCar.burn,
      char: wreckCar.damage.burn,
      glass: wreckCar.brokenGlass.size,
      headlightsOut: wreckCar.headlightsOut,
      bright,
      inGame: g.vehicles.cars.includes(wreckCar),
      paint: wreckCar.mesh.userData.batches.body.userData.burn,
    };
    // oprava v garáži uloží prázdné poškození; nově vyjeté auto je jako nové
    const fresh = new car.constructor('sedan', 0x397f70);
    g.vehicles.add(fresh);
    fresh.place(-30, 20, 0);
    fresh.health = 100;
    g.update(1 / 60);
    const repaired = {
      burn: fresh.mesh.userData.batches.body.userData.burn ?? 0,
      phaseFree: fresh.burn === undefined,
      glass: fresh.brokenGlass?.size ?? 0,
    };
    return { crash, wreck, repaired };
  });
  expect(result.crash.bumper, JSON.stringify(result)).toBeGreaterThanOrEqual(1);
  expect(result.crash.health).toBeLessThan(70);
  expect(result.crash.glass + result.crash.lamps).toBeGreaterThan(0);
  expect(result.wreck.burn).toBeGreaterThan(8);
  expect(result.wreck.glass).toBeGreaterThanOrEqual(4);
  expect(result.wreck.headlightsOut).toBe(true);
  expect(result.wreck.bright, 'plameny svítí').toBeGreaterThan(1.5);
  expect(result.wreck.inGame, 'vrak nevybuchne ani nezmizí').toBe(true);
  expect(result.wreck.paint).toBeGreaterThan(0);
  expect(result.repaired).toEqual({ burn: 0, phaseFree: true, glass: 0 });
});

test('E141 – autobus, trolejbus a tramvaj se po nárazu promáčknou, ztratí zrcátko a jedou dál @webgpu', async ({
  page,
}) => {
  await start(page);
  const vehicleType = await page.evaluateHandle(() => __game.transit.vehicles[0].constructor);
  await prepareCollisionLab(page);
  const results = [];
  for (const type of ['bus', 'trolleybus', 'tram']) {
    results.push(
      await page.evaluate(
        ({ TransitVehicle, type }) => {
          const g = __game,
            { transit, transitBodies } = g,
            car = g.player.lastCar;
          for (const old of transit.vehicles) transit._dispose(old);
          const Route = transit.routes[0].constructor;
          const route = new Route({
            type,
            ref: 'Z',
            from: 'Zkušebna',
            to: 'Konec',
            path: [
              [-42, -100],
              [-42, 300],
            ],
            stops: [],
          });
          const trip = { id: 1, route, destination: 'Konec', stops: [], times: [], endS: route.length };
          const v = new TransitVehicle({ trip, end: Infinity }, { s: 100, index: 0, wait: 0 });
          transit.vehicles = [v];
          Object.assign(v, { s: 100, v: 0, wait: 1e9, doorsOpen: false, stopTarget: null, y: car.y });
          transit._show(v, true);
          transit._pose(v, 0);
          transitBodies.update([v], g.focus, 1 / 60);
          if (!g.driver) g._enterCar(car);
          g.paused = false;
          __setInput(0, 0);
          g.update(1 / 60);
          // auto narazí v 50 km/h levým okrajem do levého rohu čela (malé překrytí)
          const m = v.meshes[0];
          m.updateMatrixWorld(true);
          const corner = m.localToWorld(m.position.clone().set(-1.3, 1, 7));
          car.place(corner.x, corner.z + 14, Math.PI);
          car.health = 100;
          g.driver.teleport();
          car.vx = 0;
          car.vz = -14;
          car.speed = 14;
          g.driver.teleport();
          window.__hits = [];
          const onHit = g.physics.onTransitHit;
          g.physics.onTransitHit = (body, point, push, speed) => {
            const local = m.worldToLocal(point.clone());
            window.__hits.push([local.x, local.y, local.z, speed].map((n) => +n.toFixed(2)));
            onHit(body, point, push, speed);
          };
          for (let i = 0; i < 120; i++) g.update(1 / 60);
          g.physics.onTransitHit = onHit;
          const damage = m.userData.transitDamage;
          // vůz se znovu rozjede
          car.place(corner.x + 30, corner.z + 30, 0);
          g.driver.teleport();
          Object.assign(v, { wait: 0, v: 6 });
          const s0 = v.s;
          for (let i = 0; i < 120; i++) g.update(1 / 60);
          return {
            type,
            damaged: Boolean(damage),
            torn: damage ? [...damage.torn] : [],
            levels: damage?.levels,
            hits: window.__hits,
            level: m.userData.transitModel?.level,
            advance: v.s - s0,
          };
        },
        { TransitVehicle: vehicleType, type },
      ),
    );
  }
  await vehicleType.dispose();
  for (const r of results) {
    expect(r.damaged, JSON.stringify(r)).toBe(true);
    expect(r.torn, JSON.stringify(r)).toContain('zrcatkal');
    expect(r.level).toBe('plna');
    expect(r.advance, 'vůz jede dál').toBeGreaterThan(3);
  }
});

// E142: zvuky ničení ve skutečné hře. Hra zaznamená, které nahrávky opravdu zazněly.
test('E142 – rozbité sklo, dopad odpadlého dílu, vzplanutí a oheň vraku jsou slyšet @webgpu', async ({ page }) => {
  await start(page);
  await page.waitForFunction(() => {
    const audio = __game.audio;
    return audio.ctx?.state === 'running' && audio.destructionReady && audio.effectsReady;
  });
  await prepareCollisionLab(page);
  const result = await page.evaluate(() => {
    const g = __game,
      audio = g.audio,
      car = g.player.lastCar;
    const played = [];
    const effect = audio.effect.bind(audio);
    audio.effect = (kind, ...rest) => {
      audio.lastEffect = null;
      effect(kind, ...rest);
      if (audio.lastEffect) played.push(audio.lastEffect);
    };
    // Efekty v synchronní smyčce nedohrají; uvolní se, aby se nové vešly do limitu.
    const step = (n) => {
      for (let i = 0; i < n; i++) {
        g.update(1 / 60);
        for (const e of [...audio.effects]) audio.stopEffect(e);
      }
    };
    car.place(-42, 20, 0);
    const parked = g.vehicles.add(new car.constructor('sedan', 0x2a5caa));
    parked.place(-42, 34, 0);
    g._enterCar(car);
    g.paused = false;
    __setInput(0, 0);
    g.update(1 / 60);
    car.place(-42, 22, 0);
    g.driver.teleport();
    car.vx = 0;
    car.vz = car.speed = 25;
    g.driver.teleport();
    step(150);
    const crash = { played: [...played], torn: car.damage.frontBumper === 1, fragments: g.fragments.active.size };
    // zaparkované auto jako vrak: 8 s kouř, pak vzplanutí a oheň
    played.length = 0;
    parked.health = 0;
    step(60 * 6);
    const smoke = {
      fire: audio.loops.has(parked.fireSound),
      played: [...played],
      glass: parked.brokenGlass?.size ?? 0,
    };
    step(60 * 6);
    const fire = audio.loops.get(parked.fireSound);
    const burning = { kind: fire?.kind, played: [...played], glass: parked.brokenGlass?.size ?? 0 };
    // vychladlý vrak už nehoří ani nezní
    parked.burn = 200;
    step(10);
    const cold = audio.loops.has(parked.fireSound);
    audio.effect = effect;
    return { crash, smoke, burning, cold };
  });
  const text = JSON.stringify(result);
  expect(
    result.crash.played.some((name) => /^(okno|svetlo)-/.test(name)),
    text,
  ).toBe(true);
  expect(result.crash.torn, text).toBe(true);
  expect(
    result.crash.played.some((name) => /^dil-/.test(name)),
    text,
  ).toBe(true);
  expect(result.smoke.fire, 'při kouři oheň nezní').toBe(false);
  expect(result.smoke.played.some((name) => /^vzplanuti-/.test(name))).toBe(false);
  expect(result.burning.played.filter((name) => /^vzplanuti-/.test(name)).length, text).toBe(1);
  // oheň rozbije zbylá okna naráz: jeden zvuk skla, ne jeden za každou tabuli
  expect(result.burning.glass - result.smoke.glass, text).toBeGreaterThanOrEqual(2);
  expect(result.burning.played.filter((name) => /^okno-/.test(name)).length, text).toBe(1);
  expect(result.burning.kind, text).toBe('fire');
  expect(result.cold, 'vychladlý vrak je zticha').toBe(false);
});
