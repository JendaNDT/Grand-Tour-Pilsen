// Pošťák (E147, krok 8) ve skutečné hře: ve všední den v 10:00 chodí jeden a aspoň jednou doručí u domu
// (stojí čelem ke zdi, paže natažená ke zdi ve výšce podání), v sobotu a ve 13:00 nechodí, na telefonu
// v nízké předvolbě bez chyb. Pravidla ověřují testy v Node (tests/post-round.test.js,
// tests/drivers-post-switches.test.js).
import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';
import { testTimeout } from './test-timeout.js';

const WEDNESDAY = '2026-11-11';
const SATURDAY = '2026-11-14';
// Strop chodců QUALITY.peds (graphics-quality.js): pošťák, policisté a dělníci nejvýš polovina.
const PEDS = { high: 32, low: 10 };

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  return errors;
}

async function start(page, query) {
  await page.goto(gameUrl('/?debug&adapt=0&' + query));
  await waitForGame(page);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.evaluate(() => window.__freeze(true));
}

/**
 * Běh hry (krok 1/30 s) s hráčem na chodníku u Lochotína (bod simulace z post-round.test.js). follow:
 * hráč jde za pošťákem asi 20 m za ním, aby pošťák zůstal v dosahu pózy. Skončí po prvním doručení
 * se změřenou pózou, nejpozději po seconds herního času.
 */
async function postRun(page, { seconds, follow = true }) {
  return page.evaluate(
    async ([seconds, follow]) => {
      const g = __game,
        w = g.world,
        pt = {};
      const professions = await g.professions.ready;
      g.player.place(900, 600);
      const log = {
        professions,
        hour: g.clock.hour,
        maxPosts: 0,
        maxShare: 0,
        maxPeds: 0,
        firstSeen: null,
        stops: [],
        facing: { n: 0, max: 0 },
        reach: null,
        delivered: 0,
        frames: 0,
      };
      let lastStop = null;
      for (let k = 0; k < seconds * 30; k++) {
        g.update(1 / 30);
        log.frames = k + 1;
        if (k % 15 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        // občas vykreslit: chyba při kreslení pošťáka se ukáže v konzoli
        if (k % 150 === 0) g.render();
        const peds = g.peds.peds;
        const posts = peds.filter((p) => p.postman);
        log.maxPosts = Math.max(log.maxPosts, posts.length);
        log.maxShare = Math.max(log.maxShare, peds.filter((p) => p.postman || p.police || p.worker).length);
        log.maxPeds = Math.max(log.maxPeds, peds.length);
        const p = posts[0];
        if (!p) continue;
        if (log.firstSeen === null) log.firstSeen = Math.round(k / 3) / 10;
        if (follow && k % 60 === 0 && p.edge >= 0 && Math.hypot(g.player.x - p.x, g.player.z - p.z) > 35) {
          w.edgePoint(p.edge, Math.max(0, p.s - 20), p.side, pt);
          g.player.place(pt.x, pt.z);
          g.player.yaw = g.camYaw = Math.atan2(p.x - pt.x, p.z - pt.z);
        }
        const stop = p.postman.stop;
        if (stop && stop !== lastStop) {
          const { house } = stop;
          log.stops.push({
            t: Math.round(k / 3) / 10,
            distance: Math.round(house.distance * 100) / 100,
            behind: w.buildingAt(house.x + house.nx * 0.05, house.z + house.nz * 0.05),
            stand: w.buildingAt(stop.stand.x, stop.stand.z),
            length: stop.length,
          });
        }
        lastStop = stop;
        if (stop?.phase !== 'dorucuje') continue;
        if (stop.time > 1) {
          const off = Math.abs(Math.atan2(Math.sin(p.yaw - stop.stand.yaw), Math.cos(p.yaw - stop.stand.yaw)));
          log.facing = { n: log.facing.n + 1, max: Math.max(log.facing.max, off) };
        }
        const t = p.postman.pose.t;
        if (!log.reach && t > 0.62 && t < 0.74 && p.pose?.dorucovani) {
          // zápěstí paže s dopisem (levá, DELIVERY.strana = 1) proti zdi domu a nad chodníkem
          const geo = p.mesh.userData.geo,
            body = geo.kostra.body;
          p.mesh.updateMatrixWorld(true);
          const V = p.mesh.position.constructor;
          const bone = p.mesh.skeleton.bones.find((b) => b.name === 'predlokti1');
          const wrist = bone.localToWorld(new V(...body.zapesti1.map((c, i) => c - body.loket1[i])));
          const { house } = stop;
          log.reach = {
            t,
            wall: (house.x - wrist.x) * house.nx + (house.z - wrist.z) * house.nz,
            height: wrist.y - p.y,
            level: p.mesh.userData.level,
            player: Math.hypot(g.player.x - p.x, g.player.z - p.z),
          };
        }
        log.delivered = g.peds.post.delivered;
        if (log.delivered >= 1 && log.reach) break;
      }
      log.delivered = g.peds.post?.delivered ?? 0;
      log.walker = !!g.peds.post?.walker;
      log.variant = g.peds.peds.find((p) => p.postman)?.postman.variant ?? null;
      return log;
    },
    [seconds, follow],
  );
}

function expectDelivery(run, peds) {
  const text = JSON.stringify(run);
  expect(run.professions, 'model profesí se načetl').toBe(true);
  expect(run.firstSeen, text).not.toBeNull();
  expect(run.maxPosts, text).toBe(1);
  expect(run.maxPeds, text).toBeLessThanOrEqual(peds);
  expect(run.maxShare, text).toBeLessThanOrEqual(Math.floor(peds / 2));
  expect(run.delivered, text).toBeGreaterThanOrEqual(1);
  for (const stop of run.stops) {
    expect(stop.distance, text).toBeLessThanOrEqual(6);
    expect(stop.behind, 'za zdí je dům ' + text).toBeGreaterThanOrEqual(0);
    expect(stop.stand, 'stojí před domem ' + text).toBe(-1);
  }
  // čelem ke zdi a paže natažená ke zdi (dlaň 5 cm před zdí, zápěstí kousek za ní) ve výšce podání
  expect(run.facing.n, text).toBeGreaterThan(10);
  expect(run.facing.max, text).toBeLessThan(0.15);
  expect(run.reach, text).not.toBeNull();
  expect(run.reach.wall, text).toBeGreaterThan(0);
  expect(run.reach.wall, text).toBeLessThan(0.35);
  expect(run.reach.height, text).toBeGreaterThan(0.9);
  expect(run.reach.height, text).toBeLessThan(1.4);
}

test('E147 – pošťák ve všední den v 10:00 chodí a doručí u domu', async ({ page }, info) => {
  test.setTimeout(testTimeout(300_000));
  const errors = watchErrors(page);
  await start(page, `quality=high&date=${WEDNESDAY}&hour=10`);
  const run = await postRun(page, { seconds: 300 });
  await info.attach('pošťák', { body: JSON.stringify(run, null, 1), contentType: 'application/json' });
  expectDelivery(run, PEDS.high);
  expect(errors).toEqual([]);
});

for (const [title, query] of [
  ['v sobotu v 10:00', `date=${SATURDAY}&hour=10`],
  ['ve všední den ve 13:00', `date=${WEDNESDAY}&hour=13`],
])
  test(`E147 – ${title} pošťák nechodí`, async ({ page }) => {
    test.setTimeout(testTimeout(150_000));
    await start(page, `quality=high&${query}`);
    const run = await postRun(page, { seconds: 90, follow: false });
    expect(run.professions).toBe(true);
    expect(run, JSON.stringify(run)).toMatchObject({ firstSeen: null, maxPosts: 0, walker: false, delivered: 0 });
  });

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });

  test('E147 – telefon v nízké předvolbě: pošťák chodí a doručí, bez chyb', async ({ page }, info) => {
    test.setTimeout(testTimeout(300_000));
    const errors = watchErrors(page);
    await start(page, `quality=low&date=${WEDNESDAY}&hour=10`);
    const run = await postRun(page, { seconds: 300 });
    await info.attach('pošťák', { body: JSON.stringify(run, null, 1), contentType: 'application/json' });
    expectDelivery(run, PEDS.low);
    // kamera u pošťáka: vykreslí se bez chyby
    await page.evaluate(() => {
      const g = __game,
        p = g.peds.peds.find((ped) => ped.postman);
      if (p) g.player.place(p.x - Math.sin(p.yaw) * 6, p.z - Math.cos(p.yaw) * 6);
      __step(1 / 60, 30);
    });
    expect(errors).toEqual([]);
  });
});
