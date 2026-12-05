import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

async function openPilot(page, mobile = false) {
  await page.goto(gameUrl('/?debug&quality=low&hour=10'));
  await waitForGame(page);
  const play = page.getByRole('button', { name: 'Hrát', exact: true });
  if (mobile) await play.tap();
  else await play.click();
  await page.evaluate(() => {
    __freeze(true);
    __game.vehicles.spawnTimer = __game.peds.timer = 100_000;
    const { player, world, colliders, bikes } = __game,
      a = bikes.stations.find((station) => station.id === '43');
    player.place(a.x - 4.5, a.z - 1.5);
    for (let i = 0; i < 25; i++) colliders.update(player.x, player.z);
    for (let i = 0; i < 120; i++) {
      const x = a.x - player.x,
        z = a.z - player.z,
        d = Math.hypot(x, z);
      if (d < 1.5) break;
      player.update(0.035, x / d, z / d, false, false);
    }
    if (world.onCarriageway(player.x, player.z, player.y)) throw new Error('Pěší příchod zasahuje do vozovky.');
    __step(0.16);
  });
  await expect(page.locator('#prompt')).toContainText('Půjčit elektrokolo');
}

test('E55 – obě skutečná stanoviště na mapě, jízda, sesednutí a přesun kola do druhého stanoviště', async ({
  page,
}) => {
  await openPilot(page);
  await page.evaluate(() => __game.toggleMap(true));
  await page.getByRole('searchbox').fill('Pilsen Bike');
  await expect(page.locator('#bigmap-results li').first()).toHaveText('Západočeské muzeum · Pilsen Bike');
  for (const name of ['Západočeské muzeum', 'DEPO 2015', 'Křimice (Zámecké náměstí)']) {
    await page.getByRole('searchbox').fill('Pilsen Bike ' + name);
    await page.getByRole('button', { name: `${name} · Pilsen Bike` }).click();
    await expect(page.locator('#map-name')).toHaveText(`${name} · Pilsen Bike`);
    await expect(page.locator('#map-access')).toContainText('ve hře 1 /');
    await page.getByRole('searchbox').fill('Pilsen Bike');
  }
  await page.getByRole('button', { name: 'Navigovat sem' }).click();
  expect(
    await page.evaluate(() => {
      const { bikes, jobs } = __game,
        station = bikes.stations.find((point) => point.id === '165');
      return Math.hypot(jobs.waypoint.x - station.x, jobs.waypoint.z - station.z);
    }),
  ).toBeLessThan(0.01);
  await page.keyboard.press('f');
  const riding = await page.evaluate(() => {
    __step(1 / 60);
    const g = __game,
      p = g.player,
      old = { x: p.x, z: p.z };
    __setInput(0, 1);
    __step(1 / 60, 96);
    const speed = g.bikes.speed;
    const moved = Math.hypot(p.x - old.x, p.z - old.z);
    __setInput(0.35, -1);
    __step(1 / 60, 100);
    __setInput(undefined, undefined);
    return { mode: g.mode, speed, moved, grounded: p.grounded, stopped: g.bikes.speed, stock: g.bikes.stock };
  });
  expect(riding).toMatchObject({ mode: 'bike', grounded: true, stopped: 0, stock: { 43: 0, 57: 1 } });
  expect(riding.speed).toBeGreaterThan(2);
  expect(riding.moved).toBeGreaterThan(3.7);
  await page.keyboard.press('f');
  await page.evaluate(() => __step(0.16));
  expect(await page.evaluate(() => __game.mode)).toBe('foot');
  await expect(page.locator('#prompt')).toContainText('Nasednout na vypůjčené elektrokolo');
  await page.keyboard.press('f');
  await page.evaluate(() => {
    __step(1 / 60);
    const g = __game,
      b = g.bikes.stations.find((station) => station.id === '57');
    for (let i = 0; i < 25; i++) g.colliders.update(b.x, b.z);
    g.player.place(b.x, b.z, g.colliders.exitHeight(b.x, b.z, b.y));
    __step(1 / 60, 60);
  });
  await expect(page.locator('#prompt')).toContainText('Vrátit elektrokolo');
  const failed = await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    try {
      Storage.prototype.setItem = () => {
        throw new Error('Zkušební chyba uložení');
      };
      __game.doAction();
      return { mode: __game.mode, count: __game.bikes.stock['57'], origin: __game.bikes.rental?.origin };
    } finally {
      Storage.prototype.setItem = original;
    }
  });
  expect(failed).toEqual({ mode: 'bike', count: 1, origin: '43' });
  await page.keyboard.press('f');
  await page.evaluate(() => __step(0.16));
  await expect(page.locator('#toast')).toContainText('Elektrokolo vráceno · DEPO 2015');
  expect(
    await page.evaluate(() => ({
      mode: __game.mode,
      saved: JSON.parse(localStorage.getItem('plzen-naplno-v1')).bikeShare,
    })),
  ).toMatchObject({ mode: 'foot', saved: { stock: { 43: 0, 57: 2, 165: 1 }, origin: null } });
  await page.reload();
  await waitForGame(page);
  const stock = await page.evaluate(() => __game.bikes.stock);
  expect(stock).toMatchObject({ 43: 0, 57: 2, 165: 1 });
  expect(Object.keys(stock)).toHaveLength(152);
});

test('E55 – půjčení a brzdění při zatáčení na dotyku, obnovení vrátí rozjeté kolo', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await openPilot(page, true);
    await page.getByRole('button', { name: 'Půjčit elektrokolo' }).tap();
    await page.evaluate(() => __step(1 / 60, 3));
    const stick = await page.locator('#stick').boundingBox(),
      brake = await page.getByRole('button', { name: 'Brzdit', exact: true }).boundingBox();
    const session = await context.newCDPSession(page);
    const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const ahead = { x: stick.x + stick.width / 2, y: stick.y + stick.height * 0.1, id: 1 };
    await touch('touchStart', [ahead]);
    const start = await page.evaluate(() => {
      __step(1 / 60, 105);
      return { speed: __game.bikes.speed, yaw: __game.player.yaw };
    });
    await touch('touchMove', [{ ...ahead, x: stick.x + stick.width * 0.89 }]);
    await touch('touchStart', [
      { ...ahead, x: stick.x + stick.width * 0.89 },
      { x: brake.x + brake.width / 2, y: brake.y + brake.height / 2, id: 2 },
    ]);
    const end = await page.evaluate(() => {
      __step(1 / 60, 50);
      return { speed: __game.bikes.speed, yaw: __game.player.yaw };
    });
    await touch('touchEnd', []);
    expect(start.speed).toBeGreaterThan(2.5);
    expect(end.speed).toBeLessThan(start.speed);
    expect(Math.abs(end.yaw - start.yaw)).toBeGreaterThan(0.1);
    await page.reload();
    await waitForGame(page);
    await page.getByRole('button', { name: 'Pokračovat', exact: true }).tap();
    await expect(page.locator('#toast')).toContainText('Půjčené elektrokolo se vrátilo na výchozí stanoviště.');
    expect(
      await page.evaluate(() => ({ mode: __game.mode, stock: __game.bikes.stock, rental: __game.bikes.rental })),
    ).toMatchObject({ mode: 'foot', stock: { 43: 1, 57: 1, 165: 1 }, rental: null });
  } finally {
    await context.close();
  }
});

test('E128 – přední kolo zastaví o auto, sklouzne podél zábradlí a ve svahu se nakloní i s jezdcem', async ({
  page,
}) => {
  await openPilot(page);
  const result = await page.evaluate(() => {
    const game = __game;
    const { physics, bikes, player } = game;
    const { Jolt, bodies } = physics;
    const box = (x, y, z, sizes, layer = 0, tilt = 0) => {
      const half = new Jolt.Vec3(...sizes);
      const pos = new Jolt.RVec3(x, y, z);
      const rot = new Jolt.Quat(Math.sin(tilt / 2), 0, 0, Math.cos(tilt / 2));
      const motion = layer === 1 ? Jolt.EMotionType_Kinematic : Jolt.EMotionType_Static;
      const settings = new Jolt.BodyCreationSettings(new Jolt.BoxShape(half), pos, rot, motion, layer);
      bodies.CreateAndAddBody(settings, Jolt.EActivation_DontActivate);
      for (const temporary of [settings, rot, pos, half]) Jolt.destroy(temporary);
    };
    const pedal = { moveX: 0, moveY: 1, handbrake: false };
    const frames = (count) => {
      for (let i = 0; i < count; i++) bikes.step(1 / 60, pedal);
    };
    const floor = 84;
    box(60, floor - 0.3, -70, [17, 0.3, 35]);
    box(60, floor + 0.75, -74, [0.95, 0.75, 1], 1);
    box(69, floor + 0.5, -75, [0.1, 0.5, 14], 3);
    bikes.mount({ x: 60, y: floor, z: -80, yaw: 0 });
    frames(160);
    const stopped = { z: player.z, speed: bikes.speed, mode: game.mode };

    bikes.mount({ x: 66.7, y: floor, z: -82, yaw: Math.PI / 6 });
    bikes.speed = 3;
    frames(120);
    const slid = { x: player.x, z: player.z, speed: bikes.speed };

    const tilt = -Math.atan(0.18);
    box(100, floor - 0.3 / Math.cos(tilt), -80, [10, 0.3, 25], 0, tilt);
    bikes.mount({ x: 100, y: floor, z: -80, yaw: 0 });
    frames(110);
    const climbed = {
      y: player.y - floor,
      pitch: bikes.visual.rotation.x,
      riderPitch: player.mesh.rotation.x,
      grounded: player.grounded,
    };
    return { stopped, slid, climbed };
  });
  expect(result.stopped.mode).toBe('bike');
  expect(result.stopped.z).toBeGreaterThan(-77);
  expect(result.stopped.z).toBeLessThan(-75.5);
  expect(result.stopped.speed).toBeLessThan(0.15);
  expect(result.slid.x).toBeLessThan(68.9);
  expect(result.slid.z).toBeGreaterThan(-77);
  expect(result.slid.speed).toBeGreaterThan(1.5);
  expect(result.climbed.grounded).toBe(true);
  expect(result.climbed.y).toBeGreaterThan(0.35);
  expect(result.climbed.pitch).toBeLessThan(-0.15);
  expect(result.climbed.riderPitch).toBeCloseTo(result.climbed.pitch, 4);
});

test('E128 – sražený jezdec spadne na místě bez mezikroku chůze', async ({ page }) => {
  await openPilot(page);
  await page.keyboard.press('f');
  const result = await page.evaluate(() => {
    __step(1 / 60);
    const g = __game;
    const { player } = g;
    const start = { x: player.x, y: player.y, z: player.z };
    const walking = player.setWalking.bind(player);
    const walkingCalls = [];
    player.setWalking = (enabled) => {
      walkingCalls.push(enabled);
      walking(enabled);
    };
    const fall = g.falls.start.bind(g.falls);
    let launchDistance = null;
    g.falls.start = (actor, ...speed) => {
      launchDistance = Math.hypot(actor.x - start.x, actor.y - start.y, actor.z - start.z);
      fall(actor, ...speed);
    };
    g.applyPedHit(player, { car: player.lastCar, vx: 8, vz: 0, speed: 8 });
    return {
      mode: g.mode,
      fall: g.falls.active.has(player),
      launchDistance,
      walkingCalls,
      capsule: !!player.character,
    };
  });
  expect(result).toEqual({ mode: 'foot', fall: true, launchDistance: 0, walkingCalls: [false], capsule: false });
});
