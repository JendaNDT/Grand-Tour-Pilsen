import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';

async function boot(page, query) {
  await page.goto(gameUrl('/?debug&view=400&hour=10' + query));
  await page.waitForFunction(() => window.__ready);
}

const size = (page) =>
  page.evaluate(() => {
    const game = window.__game;
    const canvas = game.renderer.domElement;
    const scene = game.postfx.scenePass.renderTarget;
    return { canvas: [canvas.width, canvas.height], scene: [scene.width, scene.height] };
  });

async function loadGPU(page) {
  await page.evaluate(() => {
    const g = window.__game;
    for (let i = 0; i < 5; i++) g.adapt(2, () => ({ workMs: { p95: 6 }, gpuMs: { p95: 15 } }));
    g.render();
  });
}

test('ruční Ultra drží u starého uložení Full HD, přizpůsobí se až po zapnutí volby', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.addInitScript(() => {
    if (!localStorage.getItem('plzen-naplno-v1')) {
      localStorage.setItem('plzen-naplno-v1', JSON.stringify({ v: 1, money: 771, graphics: { choice: 'ultra' } }));
    }
  });
  await boot(page, '');
  await loadGPU(page);
  expect(await size(page)).toEqual({ canvas: [1920, 1080], scene: [1920, 1080] });

  await page.evaluate(() => window.__game.setAdaptiveResolution(true));
  await loadGPU(page);
  expect(await size(page)).toEqual({ canvas: [1152, 648], scene: [1152, 648] });

  await page.evaluate(() => window.__game.setAdaptiveResolution(false));
  expect(await size(page)).toEqual({ canvas: [1920, 1080], scene: [1920, 1080] });
  expect(await page.evaluate(() => window.__game.money)).toBe(771);
});

test.describe('displej s vysokou hustotou', () => {
  test.use({ viewport: { width: 600, height: 360 }, deviceScaleFactor: 3 });
  test('Ultra kreslí ve fyzických pixelech i po změně velikosti okna', async ({ page }) => {
    await boot(page, '&quality=ultra');
    await page.bringToFront();
    expect(await size(page)).toEqual({ canvas: [1800, 1080], scene: [1800, 1080] });
    await page.setViewportSize({ width: 640, height: 400 });
    await expect.poll(() => size(page), { timeout: 20_000 }).toEqual({ canvas: [1920, 1200], scene: [1920, 1200] });
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: 640,
      height: 400,
      deviceScaleFactor: 2.5,
      mobile: false,
    });
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(2.5);
    await expect.poll(() => size(page), { timeout: 20_000 }).toEqual({ canvas: [1600, 1000], scene: [1600, 1000] });
  });
});
