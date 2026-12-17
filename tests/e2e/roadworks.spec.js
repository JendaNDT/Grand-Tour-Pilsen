// Pracovní místa s dělníky (E146, krok 8) ve skutečné hře: dělníci jen ve všední den, kužel po nárazu
// auta se ve 4:00 vrátí, chodec projde kolem místa a hráč pěšky do ohrazení nevejde. Pravidla ověřují
// testy v Node (tests/roadworks-*.test.js).
import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';
import { testTimeout } from './test-timeout.js';

const WEDNESDAY = '2026-11-11';
const THURSDAY = '2026-11-12';
const SATURDAY = '2026-11-14';

async function start(page, query) {
  await page.goto(gameUrl('/?debug&adapt=0&' + query));
  await waitForGame(page);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.evaluate(() => window.__freeze(true));
  await page.evaluate(() => {
    const g = window.__game;
    // Načte fyziku dlaždic kolem bodu a vytvoří tělesa dílů pracovních míst.
    window.__loadSite = (x, z) => {
      for (let i = 0; i < 28; i++) g.colliders.update(x, z);
      for (let i = 0; i < 20 && g.roadworksBodies.pending.size; i++) g.roadworksBodies.step(g.clock.now, 50);
    };
    // Překážky místa (výkop, hlína a díly v jejich současné poloze) jako [x, z, r].
    window.__siteObstacles = (layout) => {
      const rb = g.roadworksBodies,
        site = g.roadworksLayouts.indexOf(layout),
        out = [];
      const add = (list) => {
        for (let i = 0; i < list.length; i += 3) out.push([list[i], list[i + 1], list[i + 2]]);
      };
      for (const fixture of rb.fixtures.values())
        if (fixture.site === site) add(rb.moved.get(fixture.id) ?? fixture.obstacles);
      const near = [];
      add(rb.staticObstacles);
      for (const o of out) if (Math.hypot(o[0] - layout.site.x, o[1] - layout.site.z) < 25) near.push(o);
      return near;
    };
  });
}

/**
 * Hráč 60 m od místa (výchozí Lochotín, 'male' = první místo pro dva) na straně od vozovky, kamera hledí
 * od místa; běh hry po sekundách.
 */
async function crewRun(page, seconds, site = 'lochotin') {
  return page.evaluate(
    async ([seconds, site]) => {
      const g = window.__game;
      const professions = await g.professions.ready;
      const layout = g.roadworksLayouts.find((l) => (site === 'male' ? l.crew.length === 2 : l.site.id === site));
      const { ox, oz } = layout.frame;
      g.player.place(layout.site.x + ox * 60, layout.site.z + oz * 60);
      g.player.yaw = Math.atan2(ox, oz);
      g.camYaw = g.player.yaw;
      const log = { professions, site: layout.site.id, first: null, max: 0, crews: 0, end: null };
      for (let k = 0; k < seconds * 60; k++) {
        g.update(1 / 60);
        // pózy s lopatou se po načtení profesí počítají po kouscích v dalších úlohách
        if (k % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        const workers = g.peds.peds.filter((p) => p.worker);
        log.max = Math.max(log.max, workers.length);
        log.crews = Math.max(log.crews, g.peds.crew?.crews.size ?? 0);
        if (workers.length && log.first === null) log.first = k / 60;
      }
      // Dělníci se po činnosti střídají a asi 2 s přecházejí na nová místa (nikdo nekope). Stav místa se
      // proto čte, až všichni aspoň 1 s stojí na svých místech; čekání nesmí přesáhnout 10 s.
      const settled = () => g.peds.peds.every((p) => !p.worker || p.worker.layout !== layout || p.settled);
      let calm = 0,
        extra = 0;
      while (calm < 60 && extra < 600) {
        g.update(1 / 60);
        if (++extra % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        calm = settled() ? calm + 1 : 0;
      }
      log.waitS = extra / 60;
      const workers = g.peds.peds.filter((p) => p.worker);
      log.end = {
        hour: g.clock.hour,
        workers: workers.length,
        atSite: workers.filter((p) => p.worker.layout === layout).length,
        digging: workers.filter((p) => p.digW > 0.5).length,
        leaning: workers.filter((p) => p.leanW > 0.5).length,
        // lopatu v ruce má póza (do sítě místa ji zapíše až vykreslení, které zkouška nevolá)
        holding: workers.filter((p) => p.lastPose?.lopata).length,
        roles: [...new Set(workers.map((p) => p.mesh.userData.geo.role))],
      };
      return log;
    },
    [seconds, site],
  );
}

test('E146 – dělníci pracují ve všední den v 9:00', async ({ page }) => {
  test.setTimeout(testTimeout(180_000));
  await start(page, `quality=high&date=${WEDNESDAY}&hour=9`);
  const weekday = await crewRun(page, 90);
  expect(weekday.professions, 'model profesí se načetl').toBe(true);
  expect(weekday.first, JSON.stringify(weekday)).not.toBeNull();
  expect(weekday.end).toMatchObject({ atSite: 3, digging: 1, roles: ['delnik'] });
  expect(weekday.end.leaning).toBeLessThanOrEqual(1);
  expect(weekday.end.holding).toBeGreaterThanOrEqual(1);
  expect(weekday.max).toBeLessThanOrEqual(6);
  expect(weekday.waitS, 'dělníci stojí na místech do 10 s').toBeLessThan(10);
});

test('E146 – v sobotu v 9:00 dělníci nejsou', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  await start(page, `quality=high&date=${SATURDAY}&hour=9`);
  const saturday = await crewRun(page, 60);
  expect(saturday.professions).toBe(true);
  expect(saturday).toMatchObject({ first: null, max: 0, crews: 0 });
});

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });

  test('E146 – telefon v nízké předvolbě: dva dělníci u malého místa, bez světel a stínů, bez chyb', async ({
    page,
  }) => {
    test.setTimeout(testTimeout(180_000));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await start(page, `quality=low&date=${WEDNESDAY}&hour=9`);
    const crew = await crewRun(page, 90, 'male');
    // kamera k místu: vykreslí se vybavení i dělníci
    const view = await page.evaluate((site) => {
      const g = window.__game;
      const layout = g.roadworksLayouts.find((l) => l.site.id === site);
      const { x, z } = layout.site;
      const { tx, tz, ox, oz } = layout.frame;
      g.player.place(x + tx * 12 + ox * 2, z + tz * 12 + oz * 2);
      g.player.yaw = g.camYaw = Math.atan2(-tx, -tz);
      window.__step(1 / 60, 60);
      const rv = g.roadworksView;
      return {
        lights: rv.lights,
        shadows: rv.mesh.castShadow,
        sites: rv.stats.sites,
        visible: rv.mesh.visible,
        workers: g.peds.peds.filter((p) => p.worker && p.mesh.visible).length,
      };
    }, crew.site);
    expect(crew.professions).toBe(true);
    expect(crew.end, JSON.stringify(crew)).toMatchObject({ atSite: 2, digging: 1 });
    expect(crew.max).toBeLessThanOrEqual(2);
    expect(crew.waitS, 'dělníci stojí na místech do 10 s').toBeLessThan(10);
    expect(view).toMatchObject({ lights: false, shadows: false, visible: true });
    expect(view.sites).toBeGreaterThanOrEqual(1);
    expect(view.workers).toBe(2);
    expect(errors).toEqual([]);
  });
});

test('E146 – kužel rozhozený autem zůstane do 4:00 dalšího dne, pak se vrátí', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  await start(page, `quality=low&date=${WEDNESDAY}&hour=20`);
  const result = await page.evaluate(
    ([nextDay]) => {
      const g = window.__game,
        rb = g.roadworksBodies,
        registry = g.world.breakables;
      const layout = g.roadworksLayouts.find((l) => l.site.druh === 'silnice' && l.sign);
      const site = g.roadworksLayouts.indexOf(layout);
      const { tx, tz, ox, oz } = layout.frame;
      // kužel nejblíž vozovce
      const cone = [...rb.fixtures.values()]
        .filter((f) => f.site === site && f.druh === 'kuzel')
        .sort((a, b) => (a.x - b.x) * ox + (a.z - b.z) * oz)[0];
      window.__loadSite(cone.x, cone.z);
      const loaded = rb.bodies.has(cone.id);
      const car = g.player.lastCar;
      for (const other of [...g.vehicles.cars]) if (other !== car) g.vehicles.remove(other);
      g.vehicles.spawnTimer = g.peds.timer = Infinity;
      g._enterCar(car);
      // auto jede po vozovce podél místa (+t) a pravým bokem zasáhne kužel
      const x = cone.x - tx * 9 - ox * 0.8,
        z = cone.z - tz * 9 - oz * 0.8;
      car.place(x, z, Math.atan2(tx, tz));
      car.gPitch = car.gRoll = 0;
      car.speed = 30 / 3.6;
      car.vx = tx * car.speed;
      car.vz = tz * car.speed;
      for (let i = 0; i < 150; i++) g.update(1 / 60);
      const hit = registry.state(cone.id);
      const position = () => {
        const p = rb.bodies.get(cone.id)?.body.GetPosition();
        return p ? Math.hypot(p.GetX() - cone.x, p.GetZ() - cone.z) : null;
      };
      const away = position();
      g.vehicles.remove?.(car);
      g.setClock(nextDay, 3.99);
      for (let i = 0; i < 5; i++) rb.step(g.clock.now, 50);
      const early = registry.state(cone.id);
      g.setClock(nextDay, 4);
      for (let i = 0; i < 5; i++) rb.step(g.clock.now, 50);
      return {
        loaded,
        hit,
        away,
        early,
        repaired: registry.state(cone.id),
        back: position(),
        moved: rb.moved.has(cone.id),
      };
    },
    [THURSDAY],
  );
  expect(result.loaded, JSON.stringify(result)).toBe(true);
  expect(result.hit, JSON.stringify(result)).toBe('moved');
  expect(result.away).toBeGreaterThan(0.3);
  expect(result.early).toBe('moved');
  expect(result).toMatchObject({ repaired: 'intact', moved: false });
  expect(result.back).toBeLessThan(0.02);
});

test('E146 – chodec projde po chodníku kolem místa a nevejde do vybavení', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  await start(page, `quality=low&date=${WEDNESDAY}&hour=20`);
  const result = await page.evaluate(() => {
    const g = window.__game,
      w = g.world,
      pt = {};
    // hrana chodníku nejblíž místu u silnice, s 15 m před místem a 10 m za ním
    let best = null;
    for (const layout of g.roadworksLayouts.filter((l) => l.site.druh === 'silnice')) {
      const { x, z } = layout.site;
      for (const e of w.trafficEdges[w.chunkIndex(x, z)] ?? []) {
        const side = g.peds._sideFor(e);
        for (let s = 15; s <= w.eLen[e] - 10; s += 0.5) {
          w.edgePoint(e, s, side, pt);
          const d = Math.hypot(pt.x - x, pt.z - z);
          if (d < 12 && (!best || d < best.d)) best = { layout, e, s, side, d, tx: pt.tx, tz: pt.tz };
        }
      }
      if (best) break;
    }
    if (!best) return { found: false };
    const { layout, e, s, side, tx, tz } = best;
    const { x: sx, z: sz } = layout.site;
    const { ox, oz } = layout.frame;
    // hráč stojí opodál, aby se dlaždice načetly a chodec zůstal v dosahu
    g.player.place(sx + ox * 25, sz + oz * 25);
    window.__loadSite(sx, sz);
    g.peds.timer = g.vehicles.spawnTimer = Infinity;
    w.edgePoint(e, s - 15, side, pt);
    const p = g.peds._person(pt.x, pt.z);
    Object.assign(p, { edge: e, s: s - 15, side, speed: 1.4, yaw: Math.atan2(pt.tx, pt.tz) });
    // bez přecházení na této ulici: chodec má jít podél místa
    p.planEdge = e;
    p.plan = null;
    const obstacles = window.__siteObstacles(layout);
    const along = () => (p.x - sx) * tx + (p.z - sz) * tz;
    const log = { found: true, site: layout.site.id, start: along(), clearance: Infinity, nearest: Infinity };
    for (let i = 0; i < 25 * 60 && !p.removed; i++) {
      g.update(1 / 60);
      for (const [x, z, r] of obstacles) log.clearance = Math.min(log.clearance, Math.hypot(p.x - x, p.z - z) - r);
      log.nearest = Math.min(log.nearest, Math.hypot(p.x - sx, p.z - sz));
    }
    return { ...log, end: along(), state: p.state, removed: !!p.removed, obstacles: obstacles.length };
  });
  expect(result.found, 'místo u chodníku').toBe(true);
  expect(result.removed, JSON.stringify(result)).toBe(false);
  expect(result.start).toBeLessThan(-10);
  expect(result.end, JSON.stringify(result)).toBeGreaterThan(8);
  expect(result.nearest).toBeLessThan(12);
  expect(result.obstacles).toBeGreaterThan(5);
  expect(result.clearance, JSON.stringify(result)).toBeGreaterThanOrEqual(0);
});

test('E146 – hráč pěšky nevejde do výkopu ani za zábrany z žádné strany', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  await start(page, `quality=low&date=${WEDNESDAY}&hour=20`);
  const result = await page.evaluate(() => {
    const g = window.__game,
      p = g.player;
    const layout = g.roadworksLayouts.find((l) => l.site.id === 'lochotin');
    const pit = layout.pieces.find((piece) => piece.druh === 'vykop');
    const { tx, tz, ox, oz } = layout.frame;
    window.__loadSite(pit.x, pit.z);
    g.peds.timer = g.vehicles.spawnTimer = Infinity;
    const obstacles = window.__siteObstacles(layout);
    const runs = [];
    // z vozovky (−o), zezadu (+o) a z obou boků (±t), vždy 5 s rovně na střed výkopu
    for (const [dx, dz, name] of [
      [-ox, -oz, 'z vozovky'],
      [ox, oz, 'zezadu'],
      [tx, tz, 'bok +t'],
      [-tx, -tz, 'bok −t'],
    ]) {
      p.place(pit.x + dx * 5, pit.z + dz * 5);
      let inside = 0,
        clearance = Infinity;
      for (let i = 0; i < 5 * 60; i++) {
        const ax = pit.x - p.x,
          az = pit.z - p.z,
          d = Math.hypot(ax, az) || 1;
        p.update(1 / 60, ax / d, az / d, 0, false);
        for (const [x, z, r] of obstacles) {
          const c = Math.hypot(p.x - x, p.z - z) - r;
          clearance = Math.min(clearance, c);
          if (c < -0.02) inside++;
        }
      }
      runs.push({ name, inside, clearance, pit: Math.hypot(p.x - pit.x, p.z - pit.z) });
    }
    return { obstacles: obstacles.length, runs };
  });
  expect(result.obstacles).toBeGreaterThan(5);
  for (const run of result.runs) {
    expect(run.inside, JSON.stringify(run)).toBe(0);
    expect(run.pit, JSON.stringify(run)).toBeGreaterThan(0.6);
  }
});
