import { expect, test } from '@playwright/test';
import { prepareCollisionLab } from './collision-lab.js';
import { gameUrl } from './game-url.js';
import { layers } from '../../src/physics/world.js';

// E143: skřípění a drhnutí plechu ve skutečné hře, na zkušební desce nad městem.
async function start(page) {
  await page.goto(gameUrl('/?debug&quality=high&adapt=0&hour=12'));
  await page.waitForFunction(() => window.__ready);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.waitForFunction(() => {
    const audio = __game.audio;
    return audio.ctx?.state === 'running' && audio.destructionReady && audio.effectsReady;
  });
}

test('E143 – auto u zdi skřípe a po odjetí dozní, náboj bez kola drhne @webgpu', async ({ page }) => {
  await start(page);
  await prepareCollisionLab(page);
  const result = await page.evaluate((layer) => {
    const g = __game,
      audio = g.audio,
      car = g.player.lastCar,
      y = 1024;
    // Zeď 3 m vysoká podél osy z na x = −43,5, trojúhelníky z obou stran. Auto míří po (sin yaw, cos yaw),
    // s natočením −0,12 rad tedy jede k menšímu x, ke zdi.
    const [a, b, c, d] = [
      [-43.5, y, 10],
      [-43.5, y + 3, 10],
      [-43.5, y, 90],
      [-43.5, y + 3, 90],
    ];
    const wall = g.colliders.roadFurniture.meshBody(
      g.physics,
      Float32Array.from([...a, ...b, ...c, ...b, ...d, ...c, ...a, ...c, ...b, ...b, ...c, ...d]),
      layer,
    );
    g.colliders.tiles.get(g.world.chunkIndex(0, 0)).push(wall);
    const scrapes = [];
    const onScrape = g.physics.onScrape;
    g.physics.onScrape = (body, kind, speed, ...point) => {
      scrapes.push([kind, +speed.toFixed(1)]);
      onScrape(body, kind, speed, ...point);
    };
    const voice = (kind) => {
      const source = car.scrapeSound?.[kind];
      const loop = source && audio.loops.get(source);
      return loop?.kind === kind ? source.env : 0;
    };
    // Jízda 12 m/s, auto natočené 7° ke zdi a mírný plyn: bok a nárožík se o zeď otřou.
    const yaw = -0.12;
    car.place(-42, 20, yaw);
    g._enterCar(car);
    g.paused = false;
    __setInput(0, 0.4);
    g.update(1 / 60);
    car.place(-42, 20, yaw);
    g.driver.teleport();
    car.vx = 12 * Math.sin(yaw);
    car.vz = 12 * Math.cos(yaw);
    car.speed = 12;
    g.driver.teleport();
    let loudest = 0,
      frames = 0;
    for (let i = 0; i < 120; i++) {
      g.update(1 / 60);
      const level = voice('scrape');
      loudest = Math.max(loudest, level);
      if (level > 0) frames++;
    }
    const along = {
      loudest,
      frames,
      reports: scrapes.length,
      x: +car.x.toFixed(2),
      health: car.health,
      kinds: [...new Set(scrapes.map(([k]) => k))],
    };
    // Odjede od zdi: skřípění do půl sekundy dozní a smyčka zmizí.
    __setInput(0, 0);
    car.place(-60, 20, 0);
    g.driver.teleport();
    car.vx = car.vz = car.speed = 0;
    g.driver.teleport();
    for (let i = 0; i < 30; i++) g.update(1 / 60);
    const away = { loop: voice('scrape'), source: Boolean(car.scrapeSound?.scrape) };
    // Upadlé levé přední kolo: auto jede po náboji a drhne.
    scrapes.length = 0;
    car.mesh.userData.wheels.userData.lost = 1;
    g.driver.syncWheels();
    car.place(-60, 20, 0);
    g.driver.teleport();
    car.vz = car.speed = 8;
    g.driver.teleport();
    __setInput(0, 0.4);
    let grind = 0;
    for (let i = 0; i < 60; i++) {
      g.update(1 / 60);
      grind = Math.max(grind, voice('grind'));
    }
    __setInput(0, 0);
    g.physics.onScrape = onScrape;
    return { along, away, grind, scrapes: scrapes.slice(0, 5) };
  }, layers.STATIC);
  const text = JSON.stringify(result);
  expect(result.along.kinds, text).toEqual(['scrape']);
  expect(result.along.loudest, text).toBeGreaterThan(0.4);
  // Auto se o zeď otře a odrazí: i jediný dotyk zní, než za čtvrt sekundy dozní (alespoň 10 snímků).
  expect(result.along.frames, text).toBeGreaterThan(10);
  expect(result.along.x, text).toBeGreaterThan(-43.5);
  expect(result.away, text).toEqual({ loop: 0, source: false });
  expect(result.grind, text).toBeGreaterThan(0.2);
});

test('E143 – běžná jízda po desce neskřípe a promáčknutý autobus zazní plechem @webgpu', async ({ page }) => {
  await start(page);
  const vehicleType = await page.evaluateHandle(() => __game.transit.vehicles[0].constructor);
  await prepareCollisionLab(page);
  const result = await page.evaluate((TransitVehicle) => {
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
    const step = (n) => {
      for (let i = 0; i < n; i++) {
        g.update(1 / 60);
        for (const e of [...audio.effects]) audio.stopEffect(e);
      }
    };
    // Jízda s plynem a zatáčením po rovné desce: žádné dření.
    const scrapes = [];
    const onScrape = g.physics.onScrape;
    g.physics.onScrape = (...args) => {
      scrapes.push(args[1]);
      onScrape(...args);
    };
    car.place(-42, 20, 0);
    g._enterCar(car);
    g.paused = false;
    __setInput(0, 0);
    g.update(1 / 60);
    car.place(-42, 20, 0);
    g.driver.teleport();
    __setInput(0, 1);
    step(120);
    __setInput(0.6, 1);
    step(90);
    __setInput(0, 0);
    const driving = { scrapes: scrapes.length, speed: car.speed };
    g.physics.onScrape = onScrape;
    // Autobus na zkušební trati, auto do něj narazí bokem v 50 km/h.
    const { transit, transitBodies } = g;
    const Route = transit.routes[0].constructor;
    const route = new Route({
      type: 'bus',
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
    g.update(1 / 60);
    const m = v.meshes[0];
    m.updateMatrixWorld(true);
    const side = m.localToWorld(m.position.clone().set(0, 1, 0));
    car.place(side.x + 14, side.z, -Math.PI / 2);
    car.health = 100;
    g.driver.teleport();
    car.vx = -14;
    car.vz = 0;
    car.speed = 14;
    g.driver.teleport();
    played.length = 0;
    step(90);
    audio.effect = effect;
    return { driving, played, damaged: Boolean(m.userData.transitDamage) };
  }, vehicleType);
  await vehicleType.dispose();
  const text = JSON.stringify(result);
  expect(result.driving.scrapes, text).toBe(0);
  expect(result.driving.speed, text).toBeGreaterThan(5);
  expect(result.damaged, text).toBe(true);
  expect(result.played.filter((name) => /^plech-/.test(name)).length, text).toBeGreaterThanOrEqual(1);
});
