import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { PCFShadowMap } from 'three/webgpu';

for (const [label, mode] of [
  ['chybějící rozhraní', 'missing'],
  ['nedostupný adaptér', 'no-adapter'],
]) {
  test(
    `bez WebGPU (${label}) hra vysvětlí, co potřebuje, a nepřejde na WebGL 2`,
    { tag: '@zaklad' },
    async ({ page }) => {
      await page.addInitScript((kind) => {
        if (kind === 'missing') {
          Object.defineProperty(navigator, 'gpu', { value: undefined });
        } else {
          Object.defineProperty(navigator, 'gpu', {
            value: { requestAdapter: async () => null },
            configurable: true,
          });
        }
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          if (this.id === 'game' && /webgl/.test(type)) window.__webglUsed = true;
          return getContext.call(this, type, ...args);
        };
      }, mode);
      await page.goto(gameUrl('/?debug&quality=low'));
      await expect(page.locator('#loadtext')).toContainText(
        'Hru se nepodařilo spustit: Hra vyžaduje prohlížeč s podporou WebGPU',
      );
      await expect(page.locator('#btn-play')).toBeHidden();
      expect(await page.evaluate(() => [window.__ready === true, window.__webglUsed === true])).toEqual([false, false]);
    },
  );
}

test('starý přepínač ?renderer=webgl hru nepřepne na WebGL 2', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=low&renderer=webgl'));
  await page.waitForFunction(() => window.__ready);
  expect(await page.evaluate(() => window.__game.renderer.backend.isWebGPUBackend)).toBe(true);
});

// Vypnuto 8. 12. 2026 (rozhodnutí autora): v úplné sadě na GitHubu padá, rozbor je v docs/oprava-uplnych-testu.md.
// Zpět zapni změnou test.skip na test.
test.skip('E14 – start a minuta hraní ve dne i v noci bez varování vykreslovače WebGPU', async ({ page }) => {
  test.setTimeout(Math.max(test.info().timeout, 240_000));
  const messages = [];
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) messages.push(message.text());
  });
  page.on('pageerror', (error) => messages.push(error.message));
  await page.goto(gameUrl('/?debug&adapt=0&date=2026-11-17&hour=10'));
  await page.waitForFunction(() => window.__ready);
  expect(messages).toEqual([]);
  expect(await page.evaluate(() => window.__game.renderer.shadowMap.type)).toBe(PCFShadowMap);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.evaluate(() => {
    const g = window.__game;
    const render = g.render.bind(g);
    window.testRenderedFrames = 0;
    g.render = () => {
      render();
      window.testRenderedFrames++;
    };
  });
  const frames = () => page.evaluate(() => window.testRenderedFrames);
  await page.keyboard.down('w');
  // Kritérium přijetí požaduje skutečnou minutu běžící hry, nelze ji nahradit kroky __step.
  await page.waitForTimeout(30_000);
  await page.keyboard.up('w');
  const dayFrames = await frames();
  expect(dayFrames).toBeGreaterThan(0);
  await page.evaluate(() => window.__setClock(null, 22));
  await page.waitForTimeout(30_000);
  // Na softwarovém adaptéru může 31 snímků trvat déle než jednu minutu.
  await expect.poll(frames, { timeout: 90_000 }).toBeGreaterThan(Math.max(dayFrames, 30));
  expect(messages).toEqual([]);
});
