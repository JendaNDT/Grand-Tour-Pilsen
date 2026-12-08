import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';

async function openSettings(page) {
  await page.goto(gameUrl('/?debug&view=400&hour=10'));
  await page.waitForFunction(() => window.__ready);
  await page.getByRole('button', { name: 'Nastavení' }).click();
}

test('nastavení ukáže skutečné rozlišení a pamatuje volbu pro ruční předvolby', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('plzen-naplno-v1')) {
      localStorage.setItem(
        'plzen-naplno-v1',
        JSON.stringify({ v: 2, graphics: { choice: 'auto', automatic: 'ultra' } }),
      );
    }
  });
  await openSettings(page);
  const quality = page.getByLabel('Kvalita grafiky');
  const adaptive = page.getByLabel('Dynamické rozlišení');
  const resolution = page.getByLabel('Rozlišení obrazu');
  const simulateLoad = () =>
    page.evaluate(() => {
      const game = window.__game;
      for (let i = 0; i < 5; i++) game.adapt(2, () => ({ workMs: { p95: 6 }, gpuMs: { p95: 15 } }));
    });

  await expect(quality).toHaveValue('auto');
  await expect(adaptive).toBeDisabled();
  await expect(adaptive).toBeChecked();
  await expect(resolution).toHaveText('960 × 600 px');
  await simulateLoad();
  await expect(resolution).toHaveText('576 × 360 px');

  await quality.selectOption('ultra');
  await expect(resolution).toHaveText('960 × 600 px');
  await expect(adaptive).toBeEnabled();
  await expect(adaptive).not.toBeChecked();
  await adaptive.check();
  await simulateLoad();
  await expect(resolution).toHaveText('576 × 360 px');

  await openSettings(page);
  await expect(quality).toHaveValue('ultra');
  await expect(adaptive).toBeChecked();
  await simulateLoad();
  await expect(resolution).toHaveText('576 × 360 px');
  await adaptive.uncheck();
  await expect(resolution).toHaveText('960 × 600 px');
  await page.setViewportSize({ width: 1000, height: 640 });
  // Událost resize dorazí s dalším snímkem stránky. Na Ultra v softwarovém WebGPU trvá snímek
  // sekundy (měřeno 0,9 s lokálně), na GitHubu déle než výchozích 5 s.
  await expect(resolution).toHaveText('1000 × 640 px', { timeout: 30_000 });
});

test.describe('dotykový telefon', () => {
  test.use({ viewport: { width: 600, height: 360 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test('nízká předvolba zachová svůj limit a volbu lze zapnout dotykem', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('plzen-naplno-v1', JSON.stringify({ v: 2, graphics: { choice: 'low' } }));
    });
    await openSettings(page);
    const adaptive = page.getByLabel('Dynamické rozlišení');
    await expect(page.getByLabel('Rozlišení obrazu')).toHaveText('450 × 270 px');
    await expect(adaptive).not.toBeChecked();
    await adaptive.tap();
    await expect(adaptive).toBeChecked();
  });
});
