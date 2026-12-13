import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';
import { findSpot, heroStats, heroView } from './hero-light.js';

// E144, krok 9: materiál realistických postav s atlasem, světlem oblohy a stíny (od kroku 11 výchozí hra,
// do kroku 10 ?postava=realisticka).
// Referenční pohled: hrdina zepředu ze 2,4 m, obličejem ke slunci, náměstí Republiky 10. 6. 2026 v 10 h,
// předvolba vysoká. Jas je průměrný jas pixelů (sRGB po tónování) bundy, kalhot a obličeje; porovnává se
// s postavou E137 (?postava=stylizovana, do kroku 10 výchozí hra) ve stejném pohledu. Snímky jdou do výstupu testu; s proměnnou
// NAHLEDY_POSTAV=<adresář> (např. data-raw/kandidat/nahledy) i tam jako material-*.jpg.

const NAHLEDY = process.env.NAHLEDY_POSTAV;
const ATLAS = /\/textures\/postavy\/atlas(-pul)?\.webp$/;
const PARTS = ['obliceje', 'bundy', 'kalhot'];

async function start(page, query = '', { atlas = false } = {}) {
  const errors = [],
    warnings = [],
    requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
    if (message.type() === 'warning') warnings.push(message.text());
  });
  page.on('request', (request) => requests.push(request.url()));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(gameUrl(`/?debug&adapt=0&quality=high&view=350&date=2026-06-10&hour=10${query}`));
  await waitForGame(page);
  await page.locator('#btn-play').click();
  await page.evaluate(() => {
    __freeze(true);
    __step(1 / 60);
    __game.peds.timer = Infinity;
    // chodci ze startu by mohli vejít do záběru
    while (__game.peds.peds.length) __game.peds.remove(0);
  });
  // atlas se stahuje souběžně se startem; snímky s texturou až po jeho načtení
  if (atlas) await page.waitForFunction(atlasName, 'postavy-atlas', { timeout: 60_000 });
  return { errors, warnings, requests };
}

/** Jméno textury v uzlu atlasu materiálu hrdiny (postavy-atlas | postavy-neutralni), u E137 null. */
const atlasName = (expected) => {
  const name = __game.player.mesh.material.userData.atlas?.value.name ?? null;
  return expected ? name === expected : name;
};

async function save(page, name) {
  const path = NAHLEDY ? `${NAHLEDY}/${name}.jpg` : test.info().outputPath(`${name}.jpg`);
  await page.screenshot({ path, type: 'jpeg', quality: 82 });
}

const round = (stats) =>
  Object.fromEntries(
    PARTS.map((k) => [k, { luma: +stats[k].luma.toFixed(3), hsv: stats[k].hsv.map((v) => +v.toFixed(2)) }]),
  );

/** Žlutá bunda (odstín 38–55°, sytost > 0,45) a tmavomodré džíny. */
function expectHeroColors(stats) {
  const [hue, saturation] = stats.bundy.hsv;
  expect(stats.bundy.n).toBeGreaterThan(2000);
  expect(hue).toBeGreaterThanOrEqual(38);
  expect(hue).toBeLessThanOrEqual(55);
  expect(saturation).toBeGreaterThan(0.45);
  const [jeansHue, jeansSaturation, jeansValue] = stats.kalhot.hsv;
  expect(stats.kalhot.n).toBeGreaterThan(1000);
  expect(jeansHue).toBeGreaterThan(200);
  expect(jeansHue).toBeLessThan(235);
  expect(jeansSaturation).toBeGreaterThan(0.3);
  expect(jeansValue).toBeLessThan(0.5);
}

test('E144 – barvy a jas hrdiny na slunci do ±15 % proti E137', { tag: '@webgpu' }, async ({ browser }) => {
  test.setTimeout(900_000);
  const measured = {};
  for (const [style, query] of [
    ['e137', '&postava=stylizovana'],
    ['mh', ''],
  ]) {
    const page = await browser.newPage();
    const { errors } = await start(page, query, { atlas: style === 'mh' });
    const sun = await findSpot(page, true),
      shade = await findSpot(page, false);
    expect(sun, 'místo na slunci').toBeTruthy();
    expect(shade, 'místo ve stínu domu').toBeTruthy();
    measured[style] = { sun: await heroStats(page, sun), shade: await heroStats(page, shade) };
    await heroView(page, sun);
    await save(page, style === 'mh' ? 'material-hrdina-po' : 'material-hrdina-pred');
    expect(errors).toEqual([]);
    await page.close();
  }
  const ratios = {};
  for (const where of ['sun', 'shade'])
    ratios[where] = Object.fromEntries(
      PARTS.map((k) => [k, +(measured.mh[where][k].luma / measured.e137[where][k].luma).toFixed(3)]),
    );
  console.log(
    'E144 jas',
    JSON.stringify({ e137: round(measured.e137.sun), mh: round(measured.mh.sun), ratios }),
    'stín',
    JSON.stringify({ e137: round(measured.e137.shade), mh: round(measured.mh.shade) }),
  );
  expectHeroColors(measured.mh.sun);
  expectHeroColors(measured.mh.shade);
  // na slunci každá část do ±15 % proti E137; E137 stín nepřijímá, ve stínu domu je realistická tmavší
  for (const k of PARTS) {
    expect(ratios.sun[k], k).toBeGreaterThanOrEqual(0.85);
    expect(ratios.sun[k], k).toBeLessThanOrEqual(1.15);
    expect(ratios.shade[k], k).toBeLessThan(ratios.sun[k]);
  }
});

test('E144 – hrdina a chodci přijímají stín domu jako dlažba', { tag: '@webgpu' }, async ({ page }) => {
  test.setTimeout(900_000);
  const { errors } = await start(page, '', { atlas: true });
  const sun = await findSpot(page, true),
    shade = await findSpot(page, false);
  // poměr jasu s příjmem stínu a bez něj na stejném místě
  const ratio = async (spot) => {
    const on = await heroStats(page, spot);
    await page.evaluate(() => (__game.player.mesh.receiveShadow = false));
    const off = await heroStats(page, spot);
    await page.evaluate(() => (__game.player.mesh.receiveShadow = true));
    return { on, off, ratio: Object.fromEntries(PARTS.map((k) => [k, +(on[k].luma / off[k].luma).toFixed(3)])) };
  };
  const inSun = await ratio(sun),
    inShade = await ratio(shade);
  const ground = inShade.on.zeme / inSun.on.zeme;
  console.log('E144 stín', JSON.stringify({ slunce: inSun.ratio, stin: inShade.ratio, zeme: ground, sun, shade }));
  // hrudník (bunda) na slunci ≥ 85 % jasu bez stínů; ve stínu domu ztmavne aspoň jako dlažba vedle
  expect(inSun.ratio.bundy).toBeGreaterThanOrEqual(0.85);
  expect(inShade.ratio.bundy).toBeLessThanOrEqual(Math.min(0.92, ground + 0.05));
  expect(inShade.ratio.kalhot).toBeLessThanOrEqual(Math.min(0.92, ground + 0.05));
  await heroView(page, shade);
  await save(page, 'material-stin');

  // skupina chodců na slunci: textilie, obličeje a stíny pod nimi
  const group = await page.evaluate(async (spot) => {
    const g = __game,
      p = g.player;
    p.place(spot.x - 30, spot.z);
    const peds = [];
    for (let i = 0; i < 7; i++) {
      const angle = spot.yaw + (i - 3) * 0.35,
        d = 3 + (i % 3);
      peds.push(g.peds.spawnAt(spot.x + Math.sin(angle) * d, spot.z + Math.cos(angle) * d, angle + Math.PI));
    }
    for (let i = 0; i < 20; i++) g.update(1 / 60);
    return peds.map((ped) => ({
      mh: ped.mesh.userData.geo.mh === true,
      receive: ped.mesh.receiveShadow,
      cast: ped.mesh.castShadow,
      material: ped.mesh.material.name,
    }));
  }, sun);
  expect(group.every((ped) => ped.mh && ped.receive && ped.cast && ped.material === 'postava-L1')).toBe(true);
  await page.evaluate(async (spot) => {
    const y = __game.world.heightAt(spot.x, spot.z),
      s = Math.sin(spot.yaw),
      c = Math.cos(spot.yaw);
    const cam = [spot.x - s * 2.5, y + 2.2, spot.z - c * 2.5];
    for (let i = 0; i < 6; i++) {
      __view(...cam, spot.x + s * 3.5, y + 0.9, spot.z + c * 3.5);
      await new Promise(requestAnimationFrame);
    }
    await __game.renderer.backend.device?.queue.onSubmittedWorkDone();
  }, sun);
  await save(page, 'material-chodci');
  expect(errors).toEqual([]);
});

test('E144 – atlas postav 404: barvy palety a bez chyby', { tag: '@webgpu' }, async ({ page }) => {
  test.setTimeout(600_000);
  await page.route(ATLAS, (route) => route.fulfill({ status: 404, body: '' }));
  const { errors, warnings, requests } = await start(page);
  expect(requests.some((url) => /atlas\.webp$/.test(url))).toBe(true);
  await expect.poll(() => warnings.some((text) => text.includes('Atlas postav'))).toBe(true);
  expect(await page.evaluate(atlasName)).toBe('postavy-neutralni');
  expectHeroColors(await heroStats(page, await findSpot(page, true)));
  // 404 hlásí prohlížeč jako chybu načtení prostředku; jiné chyby být nesmějí
  expect(errors.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
});

test('E144 – ?textury-postav=0 a ?stiny-postav=0 bez chyb', { tag: '@webgpu' }, async ({ page }) => {
  test.setTimeout(600_000);
  const { errors, requests } = await start(page, '&textury-postav=0&stiny-postav=0');
  const result = await page.evaluate(async () => {
    const g = __game,
      p = g.player;
    const ped = g.peds.spawnAt(p.x + 3, p.z + 1, 0);
    for (let i = 0; i < 10; i++) g.update(1 / 60);
    g.render();
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    return {
      mh: p.mesh.userData.geo.mh === true,
      receive: [p.mesh.receiveShadow, ped.mesh.receiveShadow],
      cast: [p.mesh.castShadow, ped.mesh.castShadow],
      material: ped.mesh.material.name,
    };
  });
  expect(result.mh).toBe(true);
  expect(result.receive).toEqual([false, false]);
  expect(result.cast).toEqual([true, true]);
  expect(result.material).toBe('postava-L1');
  expect(await page.evaluate(atlasName)).toBe('postavy-neutralni');
  expect(requests.some((url) => ATLAS.test(url))).toBe(false);
  expectHeroColors(await heroStats(page, await findSpot(page, true)));
  expect(errors).toEqual([]);
});
