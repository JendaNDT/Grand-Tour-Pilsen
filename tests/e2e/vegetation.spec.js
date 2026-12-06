import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';

test('E23 – les u Dobříva střídá modely a vzdálené pohledy a zachová kolize v zimě @webgpu', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (/shader.*error|error.*shader|validation error|invalid shader module/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 480, height: 320 });
  await page.goto(gameUrl('/?debug&quality=medium&view=420&adapt=0&date=2026-10-20'));
  await page.waitForFunction(() => window.__ready);
  const sample = await page.evaluate(async () => {
    __freeze(true);
    const g = __game,
      w = g.world;
    let selected,
      closest = Infinity;
    for (const [ci, polys] of g.chunks.landIndex.polys.entries()) {
      if (!polys?.some((id) => w.l.cls[id] === 10)) continue;
      const x = w.minX + ((ci % w.cols) + 0.5) * 256,
        z = w.minZ + (Math.floor(ci / w.cols) + 0.5) * 256;
      const d = Math.hypot(x - 26000, z - 4300);
      if (d < closest && w.isForest(x, z)) {
        selected = { ci, x, z };
        closest = d;
      }
    }
    const { ci, x, z } = selected;
    for (let i = 0; i < 12; i++) g.chunks.update(x, z, 420, 36);
    const tile = g.chunks.chunks.get(ci);
    const far = tile.vegetation.meshes.at(-1);
    // Počkáme na přenos atlasu před kontrolou vzdáleného lesa.
    for (let i = 0; i < 100; i++) {
      tile.vegetation.update(x + 430, z, 430);
      if (far.visible) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    const distant = far.geometry.instanceCount;
    tile.vegetation.update(x, z, 0);
    const near = tile.vegetation.meshes.slice(0, -1).reduce((n, m) => n + m.count, 0);
    const closeFar = far.geometry.instanceCount;
    const original = tile.obstacles.slice();
    __view(x + 28, w.heightAt(x, z) + 23, z + 15, x, w.heightAt(x, z) + 3, z);
    __setClock('2027-01-15', 11);
    g.render();
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    return {
      distant,
      near,
      closeFar,
      matched: original.length > 0 && original.every((v, i) => tile.obstacles[i] === v),
      tags: w.treeTypes.size,
      faces: far.geometry.index.count / 3,
    };
  });
  expect(sample.near).toBeGreaterThan(0);
  expect(sample.distant).toBe(sample.closeFar + sample.near);
  expect(sample.faces).toBe(2);
  expect(sample.matched).toBe(true);
  expect(sample.tags).toBeGreaterThan(6000);
  expect(errors).toEqual([]);
});

test('E101 – efekty listoví reagují na přepínač v nastavení i parametr adresy @webgpu', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (/shader.*error|error.*shader|validation error|invalid shader module/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 480, height: 320 });
  await page.goto(gameUrl('/?debug&quality=medium&view=320&adapt=0&date=2026-07-15&hour=18'));
  await page.waitForFunction(() => window.__ready);
  await page.locator('#btn-settings').click();
  const toggle = page.locator('#foliage-fx');
  await expect(toggle).toBeChecked();
  expect(await page.evaluate(() => window.__game.foliageFxEnabled)).toBe(true);
  await toggle.uncheck();
  expect(await page.evaluate(() => window.__game.foliageFxEnabled)).toBe(false);
  await page.evaluate(async () => {
    window.__game.render();
    await window.__game.renderer.backend.device?.queue.onSubmittedWorkDone();
  });
  await page.goto(gameUrl('/?debug&quality=medium&view=320&adapt=0&stromy=puvodni'));
  await page.waitForFunction(() => window.__ready);
  await page.evaluate(async () => {
    window.__game.render();
    await window.__game.renderer.backend.device?.queue.onSubmittedWorkDone();
  });
  expect(errors).toEqual([]);
});

test('E130 – na stejném modelu listí v zimě opadne a na jaře znovu zakryje větve @webgpu', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 320 });
  await page.goto(gameUrl('/?debug&quality=medium&view=350&adapt=0&date=2027-01-15&hour=10'));
  await page.waitForFunction(() => window.__ready);
  const result = await page.evaluate(async () => {
    __freeze(true);
    const g = __game;
    const { renderer } = g;
    // Oba typy pocházejí ze skutečných dávek načteného parku.
    for (let i = 0; i < 30; i++) g.chunks.update(-865, -1496, 350, 40);
    const trees = [...g.chunks.chunks.values()].flatMap((t) =>
      (t.vegetation?.meshes ?? []).filter((m) => m.isInstancedMesh),
    );
    const single = (model) => new model.constructor(model.geometry, model.material, 1);
    const deciduous = single(trees.find((m) => m.material.alphaTest === 0.5));
    const evergreen = single(trees.find((m) => m.material.alphaTest === 0));
    const scene = new g.scene.constructor();
    scene.background = g.env.tint.clone().setRGB(1, 0, 1);
    const camera = g.camera.clone();
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    const Target = g.postfx.scenePass.renderTarget.constructor;
    const target = new Target(128, 128);
    const previous = renderer.getRenderTarget();
    const coverage = async (mesh) => {
      mesh.geometry.computeBoundingSphere();
      const { center, radius } = mesh.geometry.boundingSphere;
      camera.position.copy(center);
      camera.position.z += radius * 2.5;
      camera.lookAt(center);
      scene.add(mesh);
      try {
        renderer.render(scene, camera);
        const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 128, 128);
        let covered = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) covered++;
        return covered;
      } finally {
        scene.remove(mesh);
      }
    };
    try {
      renderer.setRenderTarget(target);
      const samples = [];
      for (const date of ['2027-01-15', '2027-06-17', '2027-12-01', '2028-03-01']) {
        __setClock(date, 10);
        samples.push([await coverage(deciduous), await coverage(evergreen)]);
      }
      return samples;
    } finally {
      renderer.setRenderTarget(previous);
      target.dispose();
      deciduous.dispose();
      evergreen.dispose();
    }
  });
  const [winter, summer, back, spring] = result;
  expect(winter[0]).toBeGreaterThan(0);
  expect(summer[0]).toBeGreaterThan(winter[0] * 2);
  expect(back[0]).toBe(winter[0]);
  expect(spring[0]).toBe(summer[0]);
  expect(winter[1]).toBeGreaterThan(0);
  expect(result.every(([, conifer]) => conifer === winter[1])).toBe(true);
});
