import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

// E130: nízká předvolba nestahuje stromy podle výšky (2,3 MB); vyšší si je dotáhne při přepnutí.
async function boot(page, requests) {
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&seed=1729&date=2026-11-17&hour=10'));
  await waitForGame(page);
}

const canopyRequests = (requests) => requests.filter((url) => url.includes('canopy-trees.bin'));

test('E130 – nízká předvolba nestahuje stromy podle výšky, vyšší je dotáhne', async ({ page }) => {
  const requests = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await boot(page, requests);
  expect(canopyRequests(requests)).toEqual([]);
  expect(await page.evaluate(() => window.__game.world.canopy)).toBeNull();

  expect(await page.evaluate(() => window.__game.setGraphicsChoice('medium'))).toBe(true);
  expect(canopyRequests(requests)).toHaveLength(1);
  const kept = await page.evaluate(() => window.__game.world.canopy?.kept ?? 0);
  expect(kept).toBeGreaterThan(100_000);
  expect(errors).toEqual([]);

  // Další přepnutí vrstvu nestahuje podruhé.
  expect(await page.evaluate(() => window.__game.setGraphicsChoice('high'))).toBe(true);
  expect(canopyRequests(requests)).toHaveLength(1);
});

test('E130 – výpadek sítě při dotažení stromů nezastaví přepnutí kvality', async ({ page }) => {
  const requests = [];
  await boot(page, requests);
  await page.route('**/canopy-trees.bin', (route) => route.abort());
  expect(await page.evaluate(() => window.__game.setGraphicsChoice('medium'))).toBe(true);
  expect(await page.evaluate(() => window.__game.world.canopy)).toBeNull();
  // Po obnovení sítě to další přepnutí zkusí znovu.
  await page.unroute('**/canopy-trees.bin');
  expect(await page.evaluate(() => window.__game.setGraphicsChoice('high'))).toBe(true);
  expect(await page.evaluate(() => window.__game.world.canopy?.kept ?? 0)).toBeGreaterThan(100_000);
});
