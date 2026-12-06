import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';

test('E17 – hra rozloží světlo z oblohy a po západu svítí měsíc', { tag: '@webgpu' }, async ({ page, baseURL }) => {
  const address = new URL(gameUrl(baseURL));
  address.searchParams.set('debug', '');
  address.searchParams.set('quality', 'low');
  address.searchParams.set('date', '2026-10-19');
  address.searchParams.set('hour', 10);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(address.href);
  await page.waitForFunction(() => window.__ready);

  const result = await page.evaluate(() => {
    const { __game: game, __setClock: setClock } = window;
    const { env, scene } = game;
    const ready = Boolean(scene.environment);
    const minute = env.skyLight.lastMinute;
    setClock('2026-10-19', 10 + 2 / 60);
    game.render();
    const firstMinute = env.skyLight.lastMinute;
    const resting = env.skyLight.face;
    setClock('2026-10-19', 10 + 12 / 60);
    const states = [];
    for (let i = 0; i < 7; i++) {
      game.render();
      states.push(env.skyLight.lastMinute !== minute);
    }
    setClock('2026-10-19', 18 + 9 / 60);
    const dusk = env.day;
    const duskDate = env.date;
    env.setHour(22);
    return {
      ready,
      states,
      minute,
      firstMinute,
      resting,
      dusk,
      duskDate,
      nightDate: env.date,
      sky: env.sky.isSkyMesh,
      sun: env.sun.intensity,
      moon: env.moon.intensity,
    };
  });

  expect(result.sky).toBe(true);
  expect(result.ready).toBe(true);
  expect(result.states).toEqual([false, false, false, false, false, false, true]);
  expect(result.firstMinute).toBe(result.minute);
  expect(result.resting).toBe(-1);
  expect(result.dusk).toBeGreaterThan(0.12);
  expect(result.dusk).toBeLessThan(0.75);
  expect(result.nightDate).toBe(result.duskDate);
  expect(result.sun).toBe(0);
  expect(result.moon).toBeGreaterThan(0.5);
  expect(errors).toEqual([]);
});

test('barvy oblohy a mlhy se po návratu ke stejné hodině obnoví i při změně počasí @webgpu', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 280 });
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&fog=0&date=2026-11-17&hour=12&weather=rain'));
  await page.waitForFunction(() => window.__ready);
  const samples = await page.evaluate(() => {
    const game = window.__game;
    const { top, sun, cloud, shade } = game.env.skyColors;
    function sample(hour) {
      game.env.setHour(hour);
      return [game.scene.fog.color, top.value, sun.value, cloud.value, shade.value].map((c) => c.getHexString());
    }
    const dawn = sample(7.25);
    const noon = sample(12);
    const midnight = sample(0);
    const dawnAgain = sample(7.25);
    game.setWeatherMode('clear');
    return [dawn, noon, midnight, dawnAgain, sample(7.25)];
  });
  const dawn = ['73564a', '204b7e', 'ff9a4a', '9b7f6e', '5a5257'];
  expect(samples).toEqual([
    dawn,
    ['b5cbda', '3a7fd0', 'fff4e0', 'ffffff', 'aab6c6'],
    ['181f2f', '050915', '817b71', '1b2338', '0c1120'],
    dawn,
    ['8d6855', '204b7e', 'ff9a4a', '9b7f6e', '5a5257'],
  ]);
});
