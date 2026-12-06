import { expect, test } from '@playwright/test';
import { reference, renderReferenceView } from '../../tools/reference_views.mjs';
import { gameUrl } from './game-url.js';

for (const quality of ['medium', 'ultra']) {
  test(`E23 – proud, pěna a odrazy u nejbližšího jezu (${quality}) @webgpu`, async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (/shader.*error|error.*shader|validation error|invalid shader module|is not a function/i.test(m.text()))
        errors.push(m.text());
    });
    // Pevné datum a hodina: noc, mlha a srážky podle dne mění, které efekty se vykreslí a jejichž chyby zkouška hlídá.
    await page.goto(gameUrl('/?debug&adapt=0&view=350&date=2026-11-09&hour=10&quality=' + quality));
    await page.waitForFunction(() => window.__ready);
    const result = await page.evaluate(async () => {
      __freeze(true);
      const g = __game;
      const [x, z] = [...g.soundPlaces].sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
      const y = g.world.heightAt(x, z);
      const ci = g.world.chunkIndex(x, z);
      for (let i = 0; i < 10; i++) g.chunks.update(x, z, 300, 20, y + 5);
      const field = g.chunks.chunks.get(ci).terrainMat.waterField.image.data;
      __view(x + 8, y + 7, z + 6, x, y, z);
      const before = g.particles.cursor;
      g.particles.update(0.16, [], { x, z }, true);
      g.render();
      await g.renderer.backend.device?.queue.onSubmittedWorkDone();
      const supportsMRT = !!g.postfx?.velocity;
      let reflectivePixels = null;
      if (g.postfx?.waterReflection) {
        const target = g.postfx.scenePass.renderTarget;
        const index = target.textures.findIndex((t) => t.name === 'velocity');
        const bytes = await g.renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height, index);
        const values = new Float16Array(bytes.buffer, bytes.byteOffset, bytes.length);
        reflectivePixels = 0;
        for (let i = 2; i < values.length; i += 4) if (values[i] > 0.5) reflectivePixels++;
      }
      return {
        reflectivePixels,
        flow: field.some((v, i) => i % 4 < 2 && v !== 128),
        foam: field.some((v, i) => i % 4 === 3 && v > 0),
        spray: g.particles.cursor > before,
        sky: !!g.scene.environment,
        ssr: !!g.postfx?.waterReflection,
        supportsMRT,
      };
    });
    expect(result).toMatchObject({
      flow: true,
      foam: true,
      spray: true,
      sky: true,
      ssr: quality === 'ultra' && result.supportsMRT,
    });
    if (result.reflectivePixels !== null) expect(result.reflectivePixels).toBeGreaterThan(20);
    expect(errors).toEqual([]);
  });
}

test('E130 – v Ultra se odraz objeví na hladině v prvním snímku po otočení k řece', async ({ page }) => {
  await page.setViewportSize({ width: 481, height: 321 });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || /THREE\.TSL:|GPUValidationError/i.test(m.text())) errors.push(m.text());
  });
  // Bez dalších světelných efektů je rozdíl vstupu a výstupu tohoto průchodu právě odraz.
  await page.goto(gameUrl('/?debug&quality=ultra&adapt=0&ao=0&kontakty=0&fog=0&paprsky=0&date=2026-11-17&hour=10'));
  await page.waitForFunction(() => window.__ready);
  test.skip(!(await page.evaluate(() => !!window.__game.postfx?.velocity)), 'Adaptér neumí nezávislé míchání barev.');
  const view = reference.views.find((v) => v.id === 'wilson');
  await renderReferenceView(page, view);
  const frames = await page.evaluate(async (view) => {
    const game = window.__game;
    const fx = game.postfx;
    const scene = fx.scenePass.renderTarget;
    const lit = fx.temporal.beautyNode.renderTarget;

    async function pixels(target, index) {
      const bytes = await game.renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height, index);
      return new Float16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
    }
    async function look(target) {
      window.__view(...view.camera, ...target);
      const [color, mask, result] = await Promise.all([
        pixels(scene, 0),
        pixels(
          scene,
          scene.textures.findIndex((t) => t.name === 'velocity'),
        ),
        pixels(lit, 0),
      ]);
      let wet = 0,
        reflected = 0,
        dryChanged = 0;
      for (let i = 0; i < color.length; i += 4) {
        const delta = Math.max(
          Math.abs(result[i] - color[i]),
          Math.abs(result[i + 1] - color[i + 1]),
          Math.abs(result[i + 2] - color[i + 2]),
        );
        if (mask[i + 2] > 0) {
          wet++;
          if (delta > 0.004) reflected++;
        } else if (delta > 0.004) dryChanged++;
      }
      return { wet, reflected, dryChanged };
    }
    const [x, y, z] = view.camera;
    const sky = [x, y + 80, z + 4];
    return [await look(sky), await look(view.target), await look(sky), await look(view.target)];
  }, view);
  for (const i of [0, 2]) expect(frames[i]).toEqual({ wet: 0, reflected: 0, dryChanged: 0 });
  for (const i of [1, 3]) {
    expect(frames[i].wet).toBeGreaterThan(100);
    expect(frames[i].reflected).toBeGreaterThan(100);
    expect(frames[i].dryChanged).toBe(0);
  }
  await page.goto(gameUrl('/?debug&quality=ultra&adapt=0&ssr=0'));
  await page.waitForFunction(() => window.__ready);
  expect(await page.evaluate(() => Boolean(window.__game.postfx.waterReflection))).toBe(false);
  expect(errors).toEqual([]);
});
