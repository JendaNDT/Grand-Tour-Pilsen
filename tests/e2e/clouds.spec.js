import { expect, test } from '@playwright/test';
import { waitForGame } from './ready.js';
import { gameUrl } from './game-url.js';

test('E24 – vysoká předvolba přeprojektuje čtvrtinový obraz oblaků @webgpu', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (/invalid shader module|validation error|error.*shader|shader.*error/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 400, height: 280 });
  // Pevné datum: poloha slunce a barva oblohy se mění podle dne. Počasí je vynucené.
  await page.goto(gameUrl('/?debug&quality=high&view=300&adapt=0&weather=cloudy&date=2026-11-09&hour=12'));
  await waitForGame(page);
  const result = await page.evaluate(async () => {
    __freeze(true);
    const g = __game,
      cloud = g.env.clouds,
      cam = g.camera;
    __view(0, 4, 5, 5, 80, -30);
    g.render();
    const first = cloud.image.value;
    cam.position.x += 1;
    g.render();
    const reuse = cloud.weight.value;
    const image = cloud.image.value;
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    const target = cloud.targets.find((t) => t.texture === image);
    const data = await g.renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height);
    const opaque = data instanceof Uint16Array ? 0x3c00 : 1;
    let partial = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0 && data[i] < opaque) partial++;
    }
    // Pod horizontem musí zůstat celá vrstva průhledná.
    __view(101, 100, 5, 101, 0, 5);
    g.render();
    const groundTarget = cloud.targets.find((t) => t.texture === cloud.image.value);
    const below = await g.renderer.readRenderTargetPixelsAsync(
      groundTarget,
      0,
      0,
      groundTarget.width,
      groundTarget.height,
    );
    let belowClouds = 0;
    for (let i = 3; i < below.length; i += 4) if (below[i] !== 0) belowClouds++;
    cam.position.x += 100;
    g.render();
    const size = g.renderer.getDrawingBufferSize(cloud.size);
    const reset = cloud.weight.value,
      frame = cloud.frame;
    g.setWeatherMode('clear');
    g.render();
    const bypass = !cloud.enabled.value && !cloud.valid && cloud.frame === frame;
    g.setWeatherMode('variable');
    g.render();
    const resumed = cloud.enabled.value && cloud.frame === frame + 1 && cloud.weight.value === 0;
    return {
      reuse,
      swapped: first !== image,
      reset,
      partial,
      belowClouds,
      bypass,
      resumed,
      dimensions: target.width === Math.ceil(size.x / 4) && target.height === Math.ceil(size.y / 4),
    };
  });
  expect(result.reuse).toBeGreaterThan(0);
  expect(result.reset).toBe(0);
  expect(result.bypass && result.resumed).toBe(true);
  expect(result.partial).toBeGreaterThan(0);
  expect(result.belowClouds).toBe(0);
  expect(result.swapped && result.dimensions).toBe(true);
  expect(errors).toEqual([]);
});

test('E102 – sluneční paprsky fungují proti nízkému slunci a reagují na přepínač i ?paprsky=0 @webgpu', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (/invalid shader module|validation error|error.*shader|shader.*error/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 400, height: 280 });
  await page.goto(gameUrl('/?debug&quality=medium&view=300&adapt=0&weather=clear&date=2026-07-15&hour=20.2'));
  await waitForGame(page);
  const state = await page.evaluate(async () => {
    __freeze(true);
    const g = __game;
    const eye = g.camera.position,
      d = g.env.sunDir;
    __view(eye.x, eye.y + 4, eye.z, eye.x + d.x * 120, eye.y + 4 + d.y * 120, eye.z + d.z * 120);
    g.render();
    const activeGain = g.postfx?.sunBeams?.gain.value ?? 0;
    const toggle = document.getElementById('sun-beams');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    g.render();
    const disabledGain = g.postfx?.sunBeams?.gain.value ?? -1;
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    return { activeGain, disabledGain, enabled: g.sunBeamsEnabled };
  });
  expect(state.activeGain).toBeGreaterThan(0.02);
  expect(state.disabledGain).toBe(0);
  expect(state.enabled).toBe(false);
  await page.goto(gameUrl('/?debug&quality=medium&view=300&adapt=0&paprsky=0'));
  await waitForGame(page);
  expect(await page.evaluate(() => Boolean(window.__game.postfx?.sunBeams))).toBe(false);
  expect(errors).toEqual([]);
});

test('E130 – paprsky se v polovičním rozlišení promítnou do aktuálního vstupu časového vyhlazení', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|THREE\.TSL:/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 481, height: 321 });
  // Izolujeme světlo paprsků od stínů, mlhy a odrazů, které také upravují vstup do TRAA.
  await page.goto(gameUrl('/?debug&quality=high&adapt=0&ao=0&kontakty=0&fog=0&date=2026-07-15&hour=20.2'));
  await waitForGame(page);
  test.skip(
    !(await page.evaluate(() => !!window.__game.postfx.temporal)),
    'Na tomto adaptéru hra používá jiné vyhlazení.',
  );
  async function measure(facing) {
    return page.evaluate(async (facing) => {
      window.__freeze(true);
      const g = window.__game,
        fx = g.postfx,
        d = g.env.sunDir;
      window.__view(45, 5, 55, 45 + facing * d.x * 100, 5 + d.y * 100, 55 + facing * d.z * 100);
      const original = fx.scenePass.renderTarget,
        lit = fx.temporal.beautyNode.renderTarget;
      const mask = fx.sunBeams.visibility.renderTarget;
      async function pixels(t) {
        const bytes = await g.renderer.readRenderTargetPixelsAsync(t, 0, 0, t.width, t.height);
        return new Float16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
      }
      const [before, after] = await Promise.all([pixels(original), pixels(lit)]);
      let brighter = 0;
      for (let i = 0; i < before.length; i += 4) {
        if (after[i] - before[i] > 0.01) brighter++;
      }
      return {
        brighter,
        size: [mask.width, mask.height],
        full: [original.width, original.height],
        gain: fx.sunBeams.gain.value,
      };
    }, facing);
  }
  const first = await measure(1);
  expect(first.gain).toBeGreaterThan(0.02);
  expect(first.size).toEqual(first.full.map((side) => Math.floor(side / 2)));
  expect(first.brighter).toBeGreaterThan(200);
  expect((await measure(-1)).brighter).toBe(0);
  await page.setViewportSize({ width: 397, height: 263 });
  const returned = await measure(1);
  expect(returned.full).not.toEqual(first.full);
  expect(returned.size).toEqual(returned.full.map((side) => Math.floor(side / 2)));
  expect(returned.brighter).toBeGreaterThan(200);
  await page.evaluate(() => {
    const toggle = document.getElementById('sun-beams');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
  });
  expect((await measure(1)).brighter).toBe(0);
  expect(errors).toEqual([]);
});

test('E130 – hustý mrak zakryje oblohu a jeho světlý okraj dál propouští světlo', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto(gameUrl('/?debug&quality=ultra&adapt=0&weather=cloudy&seed=1729&date=2026-07-15&hour=17.5'));
  await waitForGame(page);
  const { core, edge } = await page.evaluate(async () => {
    window.__freeze(true);
    const g = window.__game,
      cloud = g.env.clouds,
      sun = g.env.sunDir;
    window.__view(45, 150, 55, 45 + sun.x * 100, 150 + sun.y * 100, 55 + sun.z * 100);
    // Stejná posloupnost vzorků i historie jako v referenčním pohledu proti slunci.
    cloud.valid = false;
    cloud.frame = 0;
    for (let i = 0; i < 8; i++) cloud.render(g.camera);
    const t = cloud.targets.find((target) => target.texture === cloud.image.value);
    async function patch(x) {
      // Souřadnice výřezů v referenční vrstvě oblaků 320 × 180.
      const bytes = await g.renderer.readRenderTargetPixelsAsync(
        t,
        Math.floor((x * t.width) / 320),
        Math.floor((120 * t.height) / 180),
        Math.max(1, Math.round((12 * t.width) / 320)),
        Math.max(1, Math.round((12 * t.height) / 180)),
      );
      const pixels = new Float16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
      let light = 0,
        opacity = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        light += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
        opacity += pixels[i + 3];
      }
      const count = pixels.length / 4;
      return { light: light / count, opacity: opacity / count };
    }
    return { core: await patch(152), edge: await patch(244) };
  });
  // Původní úplný výpočet v těchto výřezech pokryl 99,95 % a 82,2 % pozadí.
  expect(core.opacity).toBeGreaterThan(0.988);
  // Po posledním započteném kroku v tomto místě ještě prosvítá zlomek procenta pozadí.
  expect(core.opacity).toBeLessThan(0.999);
  expect(edge.opacity).toBeGreaterThan(0.7);
  expect(edge.opacity).toBeLessThan(0.95);
  expect(core.light).toBeGreaterThan(0.25);
  expect(edge.light).toBeGreaterThan(core.light * 1.4);
});
