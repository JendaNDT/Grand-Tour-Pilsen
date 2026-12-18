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
 * Před snímkem se vymaže historie vyhlazování, aby se snímky s řidičem a bez něj nemíchaly. Časové
 * efekty obrazu (vyhlazování, mraky, jas oblohy) se ustálí asi po 8 vykresleních (měření na Macu:
 * mezi 4. a 8. vykreslením obraz ztmavne o 9 z 255, od 16. se liší jen jednotlivé pixely), proto 20.
 */
async function frame(page, trip, hidden) {
  await page.evaluate(
    async ({ trip, hidden }) => {
      const g = __game;
      const v = g.ride ?? g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
      g.transit.drivers.driverOf(v).mesh.visible = !hidden;
      g.postfx?.resetHistory();
      for (let i = 0; i < 20; i++) {
        g.render();
        await g.renderer.backend.device?.queue.onSubmittedWorkDone();
      }
    },
    { trip, hidden },
  );
  return (await page.screenshot({ type: 'png', style: HIDE })).toString('base64');
}

/**
 * Porovnání snímků v obdélníku box (NDC: [x0, y0, x1, y1]): pixel se liší, když součet rozdílů R, G a B
 * přesáhne 36. pixels = liší se snímek s řidičem a bez něj a neliší se dva stejné snímky (šum se
 * nepočítá), noise = liší se dva stejné snímky.
 */
async function compare(page, first, again, without, box) {
  return page.evaluate(
    async ({ first, again, without, box }) => {
      const decode = async (base64) => {
        const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [a, b, c] = await Promise.all([decode(first), decode(again), decode(without)]);
      const W = a.width,
        H = a.height;
      const left = Math.max(0, Math.floor(((box[0] + 1) / 2) * W)),
        right = Math.min(W, Math.ceil(((box[2] + 1) / 2) * W)),
        top = Math.max(0, Math.floor(((1 - box[3]) / 2) * H)),
        bottom = Math.min(H, Math.ceil(((1 - box[1]) / 2) * H));
      const differs = (x, y, i) =>
        Math.abs(x.data[i] - y.data[i]) +
          Math.abs(x.data[i + 1] - y.data[i + 1]) +
          Math.abs(x.data[i + 2] - y.data[i + 2]) >
        36;
      let pixels = 0,
        noise = 0;
      for (let row = top; row < bottom; row++)
        for (let col = left; col < right; col++) {
          const i = (row * W + col) * 4;
          if (differs(a, b, i)) noise++;
          else if (differs(a, c, i)) pixels++;
        }
      return { pixels, noise, area: Math.max(0, right - left) * Math.max(0, bottom - top) };
    },
    { first, again, without, box },
  );
}

/**
 * Kolik pixelů řidič ve snímku zabírá: rozdíl snímku s ním a bez něj v obdélníku kolem jeho kloubů
 * a temene hlavy (průmět do obrazovky, 6 % okraj) bez pixelů, které se liší i ve dvou stejných snímcích
 * (šum).
 * Snímky s řidičem a bez něj se přiloží k výsledku zkoušky jako name.
 */
async function driverPixels(page, trip, info, name) {
  const box = await page.evaluate((trip) => {
    const g = __game;
    const v = g.ride ?? g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
    const mesh = g.transit.drivers.driverOf(v).mesh;
    mesh.updateMatrixWorld(true);
    g.camera.updateMatrixWorld(true);
    const V = mesh.position.constructor;
    const body = mesh.userData.geo.kostra.body;
    // kost hlava začíná v krku, temeno je bod na ní
    const head = mesh.skeleton.bones.find((bone) => bone.name === 'hlava');
    const points = mesh.skeleton.bones.map((bone) => bone.getWorldPosition(new V()));
    points.push(head.localToWorld(new V(...body.temeno.map((c, i) => c - body.krk[i]))));
    const out = [Infinity, Infinity, -Infinity, -Infinity];
    for (const point of points) {
      const p = point.project(g.camera);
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
  await info.attach(name + ' s řidičem', { body: Buffer.from(first, 'base64'), contentType: 'image/png' });
  await info.attach(name + ' bez řidiče', { body: Buffer.from(without, 'base64'), contentType: 'image/png' });
  const seen = await compare(page, first, again, without, box);
  return { ...seen, box: box.map((c) => Math.round(c * 100) / 100) };
}

/**
 * Rozpočet řidiče (E147): volání a trojúhelníky řidiče vozu a průhledného skla jeho kabiny ve všech
 * průchodech snímku, rozdíl snímků s nimi a bez nich (jako crowdCost v crowd.js).
 */
async function driverCost(page, trip) {
  return page.evaluate(async (trip) => {
    const g = __game;
    const v = g.ride ?? g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
    const driver = g.transit.drivers.driverOf(v);
    const glass = v.meshes[0].userData.transitModel.cabGlass;
    // Část obrazu se kreslí jen v některých snímcích: průměr ze 4 snímků a třikrát střídavě s řidičem
    // (sklem) a bez něj, výsledek je prostřední rozdíl (stejně jako tools/measure_map.mjs --ridici).
    const frame = async () => {
      g.render();
      await g.renderer.backend.device?.queue.onSubmittedWorkDone();
      return __perf.renderStats();
    };
    const frames = async () => {
      await frame();
      const sum = { calls: 0, triangles: 0 };
      for (let i = 0; i < 4; i++) {
        const stats = await frame();
        sum.calls += stats.calls / 4;
        sum.triangles += stats.triangles / 4;
      }
      return sum;
    };
    const cost = async (mesh) => {
      const calls = [],
        triangles = [];
      for (let k = 0; mesh?.visible && k < 3; k++) {
        const shown = await frames();
        mesh.visible = false;
        const without = await frames();
        mesh.visible = true;
        calls.push(shown.calls - without.calls);
        triangles.push(shown.triangles - without.triangles);
      }
      calls.sort((a, b) => a - b);
      triangles.sort((a, b) => a - b);
      return { calls: calls[1] ?? 0, triangles: triangles[1] ?? 0 };
    };
    const driverCost = await cost(driver.mesh);
    const glassCost = await cost(glass);
    await frame();
    return { level: driver.level, model: driver.mesh.geometry.index.count / 3, driver: driverCost, glass: glassCost };
  }, trip);
}
// Stanoviště v karoserii přidá nejvýš 300 trojúhelníků (tests/transit-model.test.js), sklo kabiny se jen
// přesune z karoserie do vlastní sítě (+1 volání, trojúhelníky stejné). Na vůz s řidičem smí přibýt nejvýš
// 2 volání a 3 000 trojúhelníků, při svezení 5 500: na řidiče tedy zbývá 2 700 a 5 200.
const STATION_MAX = 300;

// každý vůz zvlášť s vlastním limitem: jeden vůz i s načtením hry trvá na Macu (M4) 79–101 s
for (const service of SERVICES)
  test(`E147 – řidič sedí (${service.title}), je vidět do 60 m, ve 100 m není a vejde se do rozpočtu`, async ({
    page,
  }, info) => {
    test.setTimeout(testTimeout(180_000));
    const errors = watchErrors(page);
    await boot(page, `quality=high&adapt=0&date=${DATE}&hour=10&seed=1729`);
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
    const seen = await driverPixels(page, service.trip, info, service.title + ' zblízka');
    await info.attach(service.title + ' pixely', { body: JSON.stringify(seen), contentType: 'application/json' });
    expect(seen.pixels, `${service.title} ${JSON.stringify(seen)}`).toBeGreaterThan(Math.max(1500, seen.noise * 3));
    const cost = await driverCost(page, service.trip);
    await info.attach(service.title + ' rozpočet', { body: JSON.stringify(cost), contentType: 'application/json' });
    const text = `${service.title} ${JSON.stringify(cost)}`;
    expect(cost.level, text).toBe('L1');
    expect(cost.driver.triangles, text).toBeGreaterThan(0);
    expect(cost.driver.calls + cost.glass.calls, text).toBeLessThanOrEqual(2);
    expect(cost.driver.triangles, text).toBeLessThanOrEqual(3000 - STATION_MAX);
    await page.evaluate(() => (__game.player.mesh.visible = true));
    expect(errors).toEqual([]);
  });

/**
 * Svezení: nastoupit, čekat na L0 řidiče, postavit se dopředu a dívat se na řidiče; pak zkoušet dojít
 * na jeho místo (vpřed u obou stěn vozu a vpředu do strany). Vrací měření.
 */
async function ride(page, service, info) {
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
  // pohled cestujícího na řidiče z míst schválených náhledů kroku 5, natočený na jeho hlavu
  await page.evaluate(() => {
    const g = __game,
      c = g.cabin,
      section = c.layout[0];
    c.section = 0;
    if (section.driver) Object.assign(c, { x: -0.3, z: section.driver.z - 0.9 });
    // tramvaje: řidiče je vidět oknem ve dveřích kabiny u kraje vozu
    else Object.assign(c, { x: 0.75, z: section.max - 1.0 });
    __step(1 / 60);
    const mesh = g.ride.meshes[0],
      driver = g.transit.drivers.driverOf(g.ride);
    const V = mesh.position.constructor;
    mesh.updateMatrixWorld(true);
    driver.mesh.updateMatrixWorld(true);
    // cíl: oči řidiče (bod na kosti hlava, která začíná v krku)
    const body = driver.mesh.userData.geo.kostra.body;
    const bone = driver.mesh.skeleton.bones.find((b) => b.name === 'hlava');
    const face = mesh.worldToLocal(bone.localToWorld(new V(...body.oko1.map((c, i) => c - body.krk[i]))));
    const eye = mesh.worldToLocal(g.camera.position.clone());
    // cabinCamera: pohled (sin yaw, cos yaw) v osách článku, kladný pitch dolů
    c.yaw = Math.atan2(face.x - eye.x, face.z - eye.z);
    c.pitch = Math.atan2(eye.y - face.y, Math.hypot(face.x - eye.x, face.z - eye.z));
    __step(1 / 60);
  });
  const seen = await driverPixels(page, service.trip, info, service.title + ' svezení');
  const cost = await driverCost(page, service.trip);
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
  return { boarded, seen, cost, walk };
}

// každý vůz zvlášť: svezení jedním vozem i s načtením hry trvá na Macu (M4) 112–139 s
for (const service of SERVICES)
  test(`E147 – při svezení (${service.title}) je řidič vidět, vejde se do rozpočtu a hráč na jeho místo nedojde`, async ({
    page,
  }, info) => {
    test.setTimeout(testTimeout(240_000));
    const errors = watchErrors(page);
    await boot(page, `quality=high&adapt=0&date=${DATE}&hour=10&seed=1729`);
    const result = await ride(page, service, info);
    await info.attach(service.title, { body: JSON.stringify(result, null, 1), contentType: 'application/json' });
    const text = `${service.title} ${JSON.stringify({ boarded: result.boarded, seen: result.seen })}`;
    expect(result.boarded.trip, text).toBe(service.trip);
    expect(result.boarded.level, text).toBe('L0');
    // v tramvajích je řidič vidět jen oknem ve dveřích kabiny (hlava a rameno)
    expect(result.seen.pixels, text).toBeGreaterThan(Math.max(400, result.seen.noise));
    // rozpočet svezení: řidič L0 se stanovištěm nejvýš 5 500 trojúhelníků navíc, sklo kabiny je v karoserii;
    // volání jako u vozu na ulici nejvýš 2 (na Macu 1 volání a 4 998–5 000 trojúhelníků)
    const cost = `${service.title} ${JSON.stringify(result.cost)}`;
    expect(result.cost.level, cost).toBe('L0');
    expect(result.cost.driver.triangles, cost).toBeGreaterThan(0);
    expect(result.cost.glass.calls, cost).toBe(0);
    expect(result.cost.driver.calls, cost).toBeLessThanOrEqual(2);
    expect(result.cost.driver.triangles, cost).toBeLessThanOrEqual(5500 - STATION_MAX);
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
    expect(errors).toEqual([]);
  });

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });

  test('E147 – telefon v nízké předvolbě: venku bez řidičů, při svezení autobusem řidič, bez chyb', async ({
    page,
  }, info) => {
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
    const result = await ride(page, service, info);
    // nízká předvolba nemá postavy L0 (E144, L0_CACHE_LIMIT.low = 0): řidič vozu, kterým hráč jede, je L1
    expect(result.boarded).toMatchObject({ trip: BUS_TRIP, level: 'L1', stats: { count: 1, L1: 1 } });
    expect(result.seen.pixels, JSON.stringify(result.seen)).toBeGreaterThan(Math.max(300, result.seen.noise));
    for (const step of result.walk) expect(step.gap, JSON.stringify(step)).toBeGreaterThan(0.5);
    expect(errors).toEqual([]);
  });
});
