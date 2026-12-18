// Řidiči MHD (E147, krok 8) ve skutečné hře: řidič sedí ve všech čtyřech typech vozů na prvním článku
// čelem vpřed, je vidět do 60 m a ve 100 m není; při svezení ho cestující vidí a na jeho místo nedojde.
// Pravidla, pózu a počty ověřují testy v Node (tests/transit-drivers*.test.js, tests/transit-model.test.js).
import { expect, test } from '@playwright/test';
import { action, approach, boot } from './transit-steps.js';
import { testTimeout } from './test-timeout.js';
import { ARTICULATED_TRIP, BUS_TRIP, PILOT_TRIP, TROLLEY_TRIP } from '../../src/game/tram-cabin.js';

const DATE = '2026-11-09';
// Spoje z mhd-models.spec.js a CABIN_SERVICES: všechny čtyři se dají i svézt.
const SERVICES = [
  { title: 'článková tramvaj', trip: ARTICULATED_TRIP, station: 'Náměstí Republiky', name: 'tram-predni' },
  { title: 'Tatra', trip: PILOT_TRIP, station: 'Náměstí Republiky', name: 'tatra' },
  { title: 'autobus', trip: BUS_TRIP, station: 'Náměstí Republiky', name: 'bus' },
  { title: 'trolejbus', trip: TROLLEY_TRIP, station: 'Hlavní nádraží', name: 'trolejbus' },
];
const HIDE = '#hud, #toast, #prompt { visibility: hidden !important; }';

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  return errors;
}

/** Počká na model profesí a na posazení řidiče ve voze spoje trip (počítá se po jednom v dalších úlohách). */
async function seatDriver(page, trip) {
  return page.evaluate(async (trip) => {
    const g = __game;
    const professions = await g.professions.ready;
    const v = g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
    for (let i = 0; i < 150 && !g.transit.drivers.driverOf(v); i++) {
      g.transit.update(0, g.focus, g.vehicles.cars, true);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return { professions, seated: !!g.transit.drivers.driverOf(v) };
  }, trip);
}

/**
 * Snímek hry beze změny simulace (jen vykreslení) jako PNG v base64; hidden skryje řidiče vozu v.
 * Před snímkem se vymaže historie vyhlazování, aby se snímky s řidičem a bez něj nemíchaly.
 */
async function frame(page, trip, hidden) {
  await page.evaluate(
    async ({ trip, hidden }) => {
      const g = __game;
      const v = g.ride ?? g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
      g.transit.drivers.driverOf(v).mesh.visible = !hidden;
      g.postfx?.resetHistory();
      for (let i = 0; i < 4; i++) {
        g.render();
        await g.renderer.backend.device?.queue.onSubmittedWorkDone();
      }
    },
    { trip, hidden },
  );
  return (await page.screenshot({ type: 'png', style: HIDE })).toString('base64');
}

/**
 * Počet pixelů v obdélníku box (NDC: [x0, y0, x1, y1]), které se ve dvou snímcích liší o víc než 36
 * (součet rozdílů R, G a B).
 */
async function changed(page, a, b, box) {
  return page.evaluate(
    async ({ a, b, box }) => {
      const decode = async (base64) => {
        const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [x, y] = await Promise.all([decode(a), decode(b)]);
      const W = x.width,
        H = x.height;
      const left = Math.max(0, Math.floor(((box[0] + 1) / 2) * W)),
        right = Math.min(W, Math.ceil(((box[2] + 1) / 2) * W)),
        top = Math.max(0, Math.floor(((1 - box[3]) / 2) * H)),
        bottom = Math.min(H, Math.ceil(((1 - box[1]) / 2) * H));
      let n = 0;
      for (let row = top; row < bottom; row++)
        for (let col = left; col < right; col++) {
          const i = (row * W + col) * 4;
          const d =
            Math.abs(x.data[i] - y.data[i]) +
            Math.abs(x.data[i + 1] - y.data[i + 1]) +
            Math.abs(x.data[i + 2] - y.data[i + 2]);
          if (d > 36) n++;
        }
      return { n, area: Math.max(0, right - left) * Math.max(0, bottom - top) };
    },
    { a, b, box },
  );
}

/**
 * Kolik pixelů řidič ve snímku zabírá: rozdíl snímku s ním a bez něj v obdélníku kolem jeho kostí
 * (průmět do obrazovky, 6 % okraj) a šum dvou stejných snímků ve stejném obdélníku.
 */
async function driverPixels(page, trip) {
  const box = await page.evaluate((trip) => {
    const g = __game;
    const v = g.ride ?? g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
    const mesh = g.transit.drivers.driverOf(v).mesh;
    mesh.updateMatrixWorld(true);
    g.camera.updateMatrixWorld(true);
    const V = mesh.position.constructor;
    const out = [Infinity, Infinity, -Infinity, -Infinity];
    for (const bone of mesh.skeleton.bones) {
      const p = bone.getWorldPosition(new V()).project(g.camera);
      if (p.z > 1) continue;
      out[0] = Math.min(out[0], p.x);
      out[1] = Math.min(out[1], p.y);
      out[2] = Math.max(out[2], p.x);
      out[3] = Math.max(out[3], p.y);
    }
    return [out[0] - 0.06, out[1] - 0.06, out[2] + 0.06, out[3] + 0.06].map((c) => Math.max(-1, Math.min(1, c)));
  }, trip);
  const first = await frame(page, trip, false);
  const again = await frame(page, trip, false);
  const without = await frame(page, trip, true);
  await page.evaluate((trip) => {
    const g = __game;
    const v = g.ride ?? g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
    g.transit.drivers.driverOf(v).mesh.visible = true;
  }, trip);
  const seen = await changed(page, first, without, box);
  const noise = await changed(page, first, again, box);
  return { pixels: seen.n, noise: noise.n, area: seen.area, box: box.map((c) => Math.round(c * 100) / 100) };
}

test('E147 – řidič sedí v tramvajích, autobusu a trolejbusu, je vidět do 60 m a ve 100 m není', async ({
  page,
}, info) => {
  test.setTimeout(testTimeout(300_000));
  const errors = watchErrors(page);
  await boot(page, `quality=high&adapt=0&date=${DATE}&hour=10&seed=1729`);
  for (const service of SERVICES) {
    expect((await approach(page, service.trip, service.station)).boardable, service.title).toBe(true);
    expect(await seatDriver(page, service.trip), service.title).toEqual({ professions: true, seated: true });
    const result = await page.evaluate((trip) => {
      const g = __game,
        drivers = g.transit.drivers;
      const v = g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
      const mesh = v.meshes[0];
      const V = mesh.position.constructor;
      const camera = { x: g.camInfo.x, z: g.camInfo.z };
      mesh.updateMatrixWorld(true);
      const front = mesh.localToWorld(new V(0, 0, 0));
      const fwd = new V(0, 0, 1).transformDirection(mesh.matrixWorld);
      // kamera ve vzdálenosti d před prvním článkem (osa vozu), pak výběr úrovně a řidičů jako ve hře
      const at = (d) => {
        Object.assign(g.camInfo, { x: front.x + fwd.x * d, z: front.z + fwd.z * d });
        g.transit.update(0, g.focus, g.vehicles.cars, true);
        const driver = drivers.driverOf(v);
        const others = v.meshes.slice(1).some((m) => m.children.some((c) => c.name === 'ridic'));
        const out = {
          d,
          level: mesh.userData.transitModel.level,
          driver: driver?.level ?? null,
          others,
          count: drivers.stats.count,
        };
        if (!driver) return { ...out, inScene: mesh.children.some((c) => c.name === 'ridic') };
        driver.mesh.updateMatrixWorld(true);
        const pelvis = driver.mesh.skeleton.bones.find((bone) => bone.name === 'panev');
        const local = mesh.worldToLocal(pelvis.getWorldPosition(new V()));
        const look = new V(0, 0, 1).transformDirection(driver.mesh.matrixWorld);
        return {
          ...out,
          parent: driver.mesh.parent === mesh,
          visible: driver.mesh.visible,
          shadow: driver.mesh.castShadow,
          id: driver.id,
          pelvis: [local.x, local.y, local.z].map((c) => Math.round(c * 100) / 100),
          facing: look.dot(fwd),
        };
      };
      const runs = [5, 20, 45, 58, 100].map(at);
      // zpět blízko a ke dveřím: další snímek je zblízka čelním sklem
      at(5);
      Object.assign(g.camInfo, camera);
      return { name: mesh.userData.transitModel.name, length: v.meshes.length, runs };
    }, service.trip);
    await info.attach(service.title, { body: JSON.stringify(result, null, 1), contentType: 'application/json' });
    expect(result.name, service.title).toBe(service.name);
    for (const run of result.runs) {
      const text = `${service.title} ${JSON.stringify(run)}`;
      expect(run.others, text).toBe(false);
      expect(run.count, text).toBeLessThanOrEqual(8);
      if (run.d >= 100) {
        expect(run, text).toMatchObject({ level: 'lehka', driver: null, inScene: false });
        continue;
      }
      expect(run, text).toMatchObject({
        level: 'plna',
        driver: run.d < 30 ? 'L1' : 'L2',
        parent: true,
        visible: true,
        shadow: false,
      });
      expect(['ridic', 'ridicka'], text).toContain(run.id);
      // sedí vpředu ve voze nad podlahou čelem vpřed
      expect(run.pelvis[2], text).toBeGreaterThan(2);
      expect(Math.abs(run.pelvis[0]), text).toBeLessThan(1.1);
      expect(run.pelvis[1], text).toBeGreaterThan(0.6);
      expect(run.pelvis[1], text).toBeLessThan(2);
      expect(run.facing, text).toBeGreaterThan(0.97);
    }
    // zblízka z chodníku čelním sklem (pohled jako náhled zblizka z kroku 5): řidiče je vidět
    await page.evaluate((trip) => {
      const g = __game;
      const v = g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
      const mesh = v.meshes[0];
      const driver = g.transit.drivers.driverOf(v);
      const V = mesh.position.constructor;
      mesh.updateMatrixWorld(true);
      driver.mesh.updateMatrixWorld(true);
      const head = driver.mesh.skeleton.bones.find((bone) => bone.name === 'hlava').getWorldPosition(new V());
      const side = new V(1, 0, 0).transformDirection(mesh.matrixWorld),
        fwd = new V(0, 0, 1).transformDirection(mesh.matrixWorld);
      const eye = head.clone().addScaledVector(side, -0.7).addScaledVector(fwd, 2.4);
      eye.y += 0.35;
      const target = head.clone().addScaledVector(fwd, 0.2);
      target.y -= 0.45;
      g.player.mesh.visible = false;
      __view(eye.x, eye.y, eye.z, target.x, target.y, target.z);
    }, service.trip);
    const seen = await driverPixels(page, service.trip);
    await info.attach(service.title + ' pixely', { body: JSON.stringify(seen), contentType: 'application/json' });
    expect(seen.pixels, `${service.title} ${JSON.stringify(seen)}`).toBeGreaterThan(Math.max(1500, seen.noise * 3));
    await page.evaluate(() => (__game.player.mesh.visible = true));
  }
  expect(errors).toEqual([]);
});

/**
 * Svezení: nastoupit, čekat na L0 řidiče, postavit se dopředu a dívat se na řidiče; pak zkoušet dojít
 * na jeho místo (vpřed u obou stěn vozu a vpředu do strany). Vrací měření.
 */
async function ride(page, service) {
  expect((await approach(page, service.trip, service.station)).boardable, service.title).toBe(true);
  await seatDriver(page, service.trip);
  await action(page);
  const boarded = await page.evaluate(async () => {
    const g = __game;
    for (let i = 0; i < 60 && g.transit.drivers.driverOf(g.ride)?.level !== 'L0'; i++) {
      __step(1 / 60);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    const driver = g.transit.drivers.driverOf(g.ride);
    return { trip: g.ride?.event.trip.id, level: driver?.level ?? null, stats: { ...g.transit.drivers.stats } };
  });
  // pohled cestujícího na řidiče (místa ze schválených náhledů kroku 5)
  await page.evaluate(() => {
    const g = __game,
      c = g.cabin,
      section = c.layout[0];
    c.section = 0;
    if (section.driver) Object.assign(c, { x: -0.3, z: section.driver.z - 0.9, yaw: 0.25, pitch: -0.05 });
    // tramvaje: řidiče je vidět oknem ve dveřích kabiny u kraje vozu
    else Object.assign(c, { x: 0.75, z: section.max - 1.0, yaw: -0.4, pitch: -0.08 });
    __step(1 / 60);
  });
  const seen = await driverPixels(page, service.trip);
  // zkouška chůze uličkou mimo sedadla: 4 s vpřed na straně řidiče (+x), pak 4 s vpřed na straně dveří
  // a 2 s vpředu do strany řidiče
  const walk = [];
  for (const [x, keys] of [
    [0.3, [['w', 240]]],
    [
      -0.3,
      [
        ['w', 240],
        ['a', 120],
      ],
    ],
  ]) {
    await page.evaluate((x) => {
      const c = __game.cabin,
        section = c.layout[0];
      Object.assign(c, { section: 0, x, z: (section.driver?.z ?? section.max) - 2, yaw: 0, pitch: 0, seat: null });
    }, x);
    for (const [key, steps] of keys)
      for (let done = 0; done < steps; done += 20) {
        await page.keyboard.down(key);
        await page.evaluate(() => __step(1 / 60, 20));
        await page.keyboard.up(key);
        walk.push(
          await page.evaluate(() => {
            const g = __game,
              c = g.cabin,
              mesh = g.ride.meshes[0],
              driver = g.transit.drivers.driverOf(g.ride);
            const V = mesh.position.constructor;
            mesh.updateMatrixWorld(true);
            driver.mesh.updateMatrixWorld(true);
            const pelvis = driver.mesh.skeleton.bones.find((bone) => bone.name === 'panev');
            const p = mesh.worldToLocal(pelvis.getWorldPosition(new V()));
            const eye = mesh.worldToLocal(g.camera.position.clone());
            return {
              section: c.section,
              x: Math.round(c.x * 100) / 100,
              z: Math.round(c.z * 100) / 100,
              gap: Math.hypot(eye.x - p.x, eye.z - p.z),
              partition: c.layout[0].driver ?? null,
            };
          }),
        );
      }
  }
  await page.evaluate(() => __game._alight(true));
  return { boarded, seen, walk };
}

test('E147 – při svezení je řidič vidět a hráč na jeho místo nedojde', async ({ page }, info) => {
  test.setTimeout(testTimeout(300_000));
  const errors = watchErrors(page);
  await boot(page, `quality=high&adapt=0&date=${DATE}&hour=10&seed=1729`);
  for (const service of SERVICES) {
    const result = await ride(page, service);
    await info.attach(service.title, { body: JSON.stringify(result, null, 1), contentType: 'application/json' });
    const text = `${service.title} ${JSON.stringify({ boarded: result.boarded, seen: result.seen })}`;
    expect(result.boarded.trip, text).toBe(service.trip);
    expect(result.boarded.level, text).toBe('L0');
    expect(result.seen.pixels, text).toBeGreaterThan(Math.max(1500, result.seen.noise * 3));
    const front = Math.max(...result.walk.map((step) => step.z));
    expect(front, `${service.title}: hráč došel dopředu`).toBeGreaterThan(result.walk[0].z);
    for (const step of result.walk) {
      const where = `${service.title} ${JSON.stringify(step)}`;
      expect(step.section, where).toBe(0);
      // oči hráče nejsou blíž než 0,5 m od pánve řidiče
      expect(step.gap, where).toBeGreaterThan(0.5);
      // za přepážkou autobusu a trolejbusu: na straně řidiče (+x) jen před ní
      if (step.partition && step.x > step.partition.x) expect(step.z, where).toBeLessThan(step.partition.z);
    }
  }
  expect(errors).toEqual([]);
});

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });

  test('E147 – telefon v nízké předvolbě: venku bez řidičů, při svezení autobusem řidič, bez chyb', async ({
    page,
  }) => {
    test.setTimeout(testTimeout(180_000));
    const errors = watchErrors(page);
    await boot(page, `quality=low&adapt=0&date=${DATE}&hour=10&seed=1729`);
    const service = SERVICES.find((s) => s.trip === BUS_TRIP);
    expect((await approach(page, service.trip, service.station)).boardable).toBe(true);
    const outside = await page.evaluate(async (trip) => {
      const g = __game;
      const professions = await g.professions.ready;
      const v = g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
      for (let i = 0; i < 30; i++) {
        g.transit.update(0, g.focus, g.vehicles.cars, true);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      __step(1 / 60, 2);
      return {
        professions,
        level: v.meshes[0].userData.transitModel.level,
        driver: !!g.transit.drivers.driverOf(v),
        count: g.transit.drivers.stats.count,
      };
    }, service.trip);
    expect(outside).toEqual({ professions: true, level: 'lehka', driver: false, count: 0 });
    const result = await ride(page, service);
    expect(result.boarded).toMatchObject({ trip: BUS_TRIP, level: 'L0', stats: { count: 1, L0: 1 } });
    expect(result.seen.pixels, JSON.stringify(result.seen)).toBeGreaterThan(Math.max(300, result.seen.noise * 3));
    for (const step of result.walk) expect(step.gap, JSON.stringify(step)).toBeGreaterThan(0.5);
    expect(errors).toEqual([]);
  });
});
