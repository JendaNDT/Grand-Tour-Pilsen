// Scéna zatčení (E145, krok 10) ve skutečné hře: policista z hlídky, zámek ovládání, ztmavení, přeskočení,
// útěk a srážka. Výsledek zatčení se musí shodovat s ?zatykani=puvodni. Čistý automat ověřuje
// tests/arrest-scene.test.js.
import { expect, test } from '@playwright/test';
import { waitForGame } from './ready.js';
import { gameUrl } from './game-url.js';
import { action, approach, boot } from './transit-steps.js';
import { testTimeout } from './test-timeout.js';

const PLACE = [-42, 52];

/** Počká na model profesí a předvýpočet póz zatčení; vrací, zda se scéna hraje. */
async function sceneReady(page) {
  return page.evaluate(async () => {
    const g = window.__game;
    const ok = await g.professions.ready;
    await new Promise((resolve) => setTimeout(resolve, 100));
    return ok && g.arrest.enabled;
  });
}

/** Nainstaluje do stránky pomocníky: hlídku u hráče a krokování hry s průběhem scény. */
async function installRunner(page) {
  await page.evaluate(() => {
    const g = window.__game;
    window.__patrol = (dx, dz, yaw) => {
      let patrol;
      for (let i = 0; i < 60 && !patrol; i++) patrol = g.vehicles.spawnPolice(g.focus, null);
      if (!patrol) throw new Error('Nepodařilo se vypravit hlídku.');
      patrol.place(g.focus.x + dx, g.focus.z + dz, yaw);
      return patrol;
    };
    window.__run = (seconds, stop = null) => {
      const log = (window.__arrestLog ??= {
        t: 0,
        stopped: null,
        exit: null,
        reached: null,
        scene: null,
        busted: null,
        end: null,
        maxUpdate: 0,
        maxFade: 0,
        maxHands: 0,
        maxStuj: 0,
        hint: false,
        officer: null,
        goal: null,
        before: g.stats.busted || 0,
      });
      const dt = 1 / 60;
      for (let i = 0; i < seconds * 60; i++) {
        const start = performance.now();
        g.update(dt);
        const took = performance.now() - start;
        log.t += dt;
        const s = g.arrest,
          o = s.officer,
          car = s.car;
        // přesun ke služebně po zatčení staví dlaždice: to dělá i původní zatčení
        if (log.busted === null) log.maxUpdate = Math.max(log.maxUpdate, took);
        if (log.stopped === null && car && g.bust > 0 && Math.hypot(car.vx, car.vz) < 1.5) log.stopped = log.t;
        if (o && log.exit === null) {
          log.exit = log.t;
          log.officer = o.police;
        }
        if (o?.arrestGoal) {
          log.goal = { x: o.arrestGoal.x, z: o.arrestGoal.z };
          const d = Math.hypot(o.x - o.arrestGoal.x, o.z - o.arrestGoal.z);
          if (log.reached === null && d < 0.25 && s.state !== 'navrat') log.reached = log.t;
        }
        if (s.state === 'zatceni' && log.scene === null) log.scene = log.t;
        if ((g.stats.busted || 0) > log.before && log.busted === null) log.busted = log.t;
        if (log.busted !== null && log.end === null && s.state === 'klid') log.end = log.t;
        log.maxFade = Math.max(log.maxFade, Number(document.getElementById('arrest-curtain')?.style.opacity || 0));
        log.maxHands = Math.max(log.maxHands, g.player.handsUp || 0);
        log.maxStuj = Math.max(log.maxStuj, o?.stuj ?? 0);
        if (s.locked && document.getElementById('arrest-skip')?.hidden === false) log.hint = true;
        if (stop && log[stop] !== null) break;
      }
      return { ...log, state: g.arrest.state, mode: g.mode, bust: g.bust, wanted: g.wanted };
    };
  });
}

/** Pěší hráč na volném místě v centru, jedna hvězda a hlídka 8,5 m od něj čelem k němu. */
async function footArrest(page, query = '') {
  await page.goto(gameUrl('/?debug&quality=low' + query));
  await waitForGame(page);
  await page.click('#btn-play');
  await page.evaluate(() => window.__freeze(true));
  const enabled = await sceneReady(page);
  await installRunner(page);
  await page.evaluate(([x, z]) => {
    const g = window.__game;
    g.player.place(x, z);
    g.addWanted(1, 'Zkušební pátrání');
    window.__patrol(8.5, 0, -Math.PI / 2);
  }, PLACE);
  return enabled;
}

/** Výsledek zatčení: pokuta, cíl, hláška, statistika a uložená hra. */
const outcome = (page) =>
  page.evaluate(() => {
    const g = window.__game;
    const saved = JSON.parse(localStorage.getItem('plzen-naplno-v1'));
    return {
      money: g.money,
      place: [Math.round(g.player.x * 10) / 10, Math.round(g.player.z * 10) / 10],
      mode: g.mode,
      wanted: g.wanted,
      toast: [...document.querySelectorAll('#toast div')].map((el) => el.textContent).find((t) => t.includes('Zatčen')),
      stats: g.stats,
      saved: { money: saved.money, stats: saved.stats },
    };
  });

test('pěšky: policista vystoupí, doběhne, ukáže stůj, ruce jdou nahoru, obraz ztmavne a zatčení je jako dřív', async ({
  page,
  browser,
}) => {
  test.setTimeout(testTimeout(150_000));
  expect(await footArrest(page)).toBe(true);
  const log = await page.evaluate(() => window.__run(10, 'end'));
  expect(log.exit).not.toBeNull();
  expect(log.exit - log.stopped).toBeLessThanOrEqual(0.5);
  expect(log.officer).toMatch(/^polici/);
  expect(log.reached - log.exit).toBeLessThanOrEqual(3);
  expect(log.maxStuj).toBe(1);
  expect(log.scene).toBeCloseTo(2.2, 1);
  expect(log.hint).toBe(true);
  expect(log.maxHands).toBe(1);
  expect(log.maxFade).toBe(1);
  expect(log.busted - log.scene).toBeLessThanOrEqual(4);
  expect(log.end - log.scene).toBeLessThanOrEqual(4.05);
  expect(log.maxUpdate).toBeLessThan(50);
  expect(log.mode).toBe('foot');
  expect(log.state).toBe('klid');
  await expect(page.locator('#arrest-curtain')).toBeHidden();
  const scene = await outcome(page);
  expect(scene.toast).toContain('Zatčen!');

  // stejné zatčení s původním chováním: okamžitě po 2,2 s a se stejným výsledkem; nová stránka bez
  // uložené hry z prvního zatčení
  const context = await browser.newContext({ viewport: page.viewportSize() });
  const fresh = await context.newPage();
  expect(await footArrest(fresh, '&zatykani=puvodni')).toBe(false);
  const original = await fresh.evaluate(() => window.__run(6, 'busted'));
  expect(original.exit).toBeNull();
  expect(original.busted).toBeCloseTo(2.2, 1);
  expect(await outcome(fresh)).toEqual(scene);
  await context.close();
});

test('ve scéně se nedá hýbat a klávesa nebo klepnutí ji přeskočí', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  expect(await footArrest(page)).toBe(true);
  await page.evaluate(() => window.__run(6, 'scene'));
  const still = await page.evaluate(() => {
    const g = window.__game,
      { x, z } = g.player;
    // držená klávesa (opakování) scénu nepřeskočí a hráče nepohne
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', repeat: true }));
    window.__run(0.5);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    return { moved: Math.hypot(g.player.x - x, g.player.z - z), locked: g.arrest.locked };
  });
  expect(still.moved).toBeLessThan(0.05);
  expect(still.locked).toBe(true);
  await page.keyboard.press('KeyX');
  const skipped = await page.evaluate(() => window.__run(1 / 60));
  expect(skipped.busted).not.toBeNull();
  expect(skipped.busted - skipped.scene).toBeLessThan(0.6);

  // klepnutí
  expect(await footArrest(page)).toBe(true);
  await page.evaluate(() => window.__run(6, 'scene'));
  const { width, height } = page.viewportSize();
  await page.mouse.click(width / 2, height / 2);
  expect((await page.evaluate(() => window.__run(1 / 60))).busted).not.toBeNull();
});

test('v autě běží policista ke dveřím řidiče', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  await page.goto(gameUrl('/?debug&quality=low'));
  await waitForGame(page);
  await page.click('#btn-play');
  await page.evaluate(() => window.__freeze(true));
  expect(await sceneReady(page)).toBe(true);
  await installRunner(page);
  const door = await page.evaluate(([x, z]) => {
    const g = window.__game;
    const car = g.vehicles.cars.find((c) => c.mode === 'parked');
    // auto stojí na stejném volném místě jako pěší hráč, čelem na jih: dveře řidiče jsou na východě
    car.place(x, z, 0);
    g._enterCar(car);
    g.addWanted(1, 'Zkušební pátrání');
    window.__patrol(8.5, 0, -Math.PI / 2);
    const out = car.type.wid / 2 + 0.7;
    return { x: car.x + out, z: car.z + 0.35 };
  }, PLACE);
  const log = await page.evaluate(() => window.__run(10, 'end'));
  expect(log.exit).not.toBeNull();
  // auto po usazení na zem popojede nejvýš o pár centimetrů
  expect(Math.hypot(log.goal.x - door.x, log.goal.z - door.z)).toBeLessThan(0.3);
  expect(log.reached).not.toBeNull();
  expect(log.maxHands).toBe(0);
  expect(log.busted - log.scene).toBeLessThanOrEqual(4);
  expect(log.mode).toBe('foot');
});

test('ve voze MHD běží policista k předním dveřím', async ({ page }) => {
  test.setTimeout(testTimeout(180_000));
  await boot(page, 'quality=low&adapt=0&date=2026-11-09&hour=10.2166667&seed=1729', true);
  expect(await sceneReady(page)).toBe(true);
  expect((await approach(page, '685463', 'Náměstí Republiky')).boardable).toBe(true);
  await action(page);
  await installRunner(page);
  const door = await page.evaluate(() => {
    const g = window.__game;
    if (g.mode !== 'transit') throw new Error('Hráč nenastoupil.');
    // vůz počká na zastávce, aby zkouška nezávisela na době stání
    g.ride.wait = Math.max(g.ride.wait, 60);
    g.addWanted(1, 'Zkušební pátrání');
    // hlídka stojí 6 m bokem od středu vozu na straně dveří, rovnoběžně s ním
    const v = g.ride,
      p = g.transit.exitPoint(v, {});
    const fx = Math.sin(v.yaw),
      fz = Math.cos(v.yaw);
    const along = (p.x - v.x) * fx + (p.z - v.z) * fz;
    const sx = p.x - v.x - fx * along,
      sz = p.z - v.z - fz * along,
      side = Math.hypot(sx, sz);
    window.__patrol((sx / side) * 6, (sz / side) * 6, v.yaw);
    return { x: p.x, z: p.z };
  });
  const log = await page.evaluate(() => window.__run(10, 'end'));
  expect(log.exit).not.toBeNull();
  expect(Math.hypot(log.goal.x - door.x, log.goal.z - door.z)).toBeLessThan(0.3);
  expect(log.busted - log.scene).toBeLessThanOrEqual(4);
  expect(log.mode).toBe('foot');
});

test('ve vrtulníku se nezatýká a policista nevystoupí', async ({ page }) => {
  test.setTimeout(testTimeout(120_000));
  await page.goto(gameUrl('/?debug&quality=low'));
  await waitForGame(page);
  await page.click('#btn-play');
  await page.evaluate(() => window.__freeze(true));
  expect(await sceneReady(page)).toBe(true);
  await installRunner(page);
  const log = await page.evaluate(() => {
    const g = window.__game;
    g._enterHeli(g.helis[0]);
    g.addWanted(1, 'Zkušební pátrání');
    window.__patrol(6, 0, 0);
    return window.__run(4);
  });
  expect(log.exit).toBeNull();
  expect(log.busted).toBeNull();
  expect(log.bust).toBe(0);
  expect(log.mode).toBe('heli');
});

test('útěk: policista se vrátí do hlídky a ta do 4 s pokračuje', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  expect(await footArrest(page)).toBe(true);
  const log = await page.evaluate(([x, z]) => {
    const g = window.__game;
    window.__run(3, 'exit');
    window.__run(0.4);
    const officer = g.arrest.officer,
      patrol = g.arrest.car;
    if (!officer) throw new Error('Policista nevystoupil.');
    g.player.place(x - 60, z);
    let gone = null,
      held = 0,
      t = 0;
    for (let i = 0; i < 8 * 60 && gone === null; i++) {
      window.__run(1 / 60);
      t += 1 / 60;
      if (patrol.arrestHold) held = t;
      if (!g.peds.peds.includes(officer) || !officer.arrest) gone = t;
    }
    return { gone, held, hold: patrol.arrestHold, busted: g.stats.busted || 0, state: g.arrest.state };
  }, PLACE);
  expect(log.gone).not.toBeNull();
  expect(log.held).toBeLessThanOrEqual(4 + 1.5);
  expect(log.hold).toBe(false);
  expect(log.busted).toBe(0);
});

test('srážka policisty: scéna skončí a zatčení přijde jako dřív po 2,2 s', async ({ page }) => {
  test.setTimeout(testTimeout(150_000));
  expect(await footArrest(page)).toBe(true);
  const log = await page.evaluate(() => {
    const g = window.__game;
    window.__run(3, 'exit');
    window.__run(0.3);
    const officer = g.arrest.officer,
      patrol = g.arrest.car;
    g.applyPedHit(officer, { car: patrol, vx: 0, vz: 10, speed: 10 });
    const down = officer.state;
    // po pádu se policista zvedne a uteče jako chodec
    const result = window.__run(4, 'busted');
    return { ...result, down, arrest: officer.arrest, sceneOfficer: g.arrest.officer };
  });
  expect(log.down).toBe('down');
  expect(log.arrest).toBe(false);
  expect(log.sceneOfficer).toBeNull();
  expect(log.scene).toBeNull();
  expect(log.busted).toBeCloseTo(2.2, 1);
});
