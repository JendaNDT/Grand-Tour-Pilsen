import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { openPause, waitForGame } from './ready.js';

test.use({
  viewport: { width: 720, height: 420 },
  hasTouch: true,
  permissions: ['geolocation'],
  geolocation: { latitude: 49.195, longitude: 16.607 },
});
test('tlačítko podle telefonu ukáže směr na Brno a přesune chodce v Plzni', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-07-12T10:43:00Z'));
  await page.goto(gameUrl('/?debug&quality=low&view=250&adapt=0&hour=9'));
  await waitForGame(page);
  const button = page.getByRole('button', { name: 'Hrát tady a teď' });
  await expect(button).toBeHidden();
  await openPause(page);
  const pose = () => page.evaluate(() => [__game.focus.x, __game.focus.z, __game.mode]);
  const before = await pose();
  await button.tap();
  const arrow = page.locator('#map-phone-arrow');
  await expect(arrow).toBeVisible();
  expect(await pose()).toEqual(before);
  await expect(page.locator('#map-phone-status')).toContainText('na východ');
  expect(await page.evaluate(() => [__game.clock.followsPrague, __game.clock.hour, __game.clock.day])).toEqual([
    true,
    12 + 43 / 60,
    Date.UTC(2026, 6, 12) / 86400000,
  ]);
  await page.locator('#bigmap-close').tap();
  const place = { latitude: 49.7465, longitude: 13.3702 };
  await context.setGeolocation(place);
  await button.tap();
  await expect(page.locator('#hud')).toBeVisible();
  await openPause(page);
  const result = await page.evaluate(({ latitude, longitude }) => {
    const g = __game,
      p = g.player,
      t = g.world.gpsToWorld(latitude, longitude);
    return {
      distance: Math.hypot(p.x - t.x, p.z - t.z),
      mode: g.mode,
      water: g.world.isWater(p.x, p.z),
      building: g.world.buildingAt(p.x, p.z),
      road: g.world.onCarriageway(p.x, p.z, p.y, 0.5),
    };
  }, place);
  expect(result.distance).toBeLessThan(150);
  expect(result).toMatchObject({ mode: 'foot', water: false, building: -1, road: false });
  await page.locator('#btn-map').tap();
  await expect(arrow).toBeHidden();
  await page.locator('#bigmap-close').tap();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition(ok, fail) {
          window.rejectPhone = fail;
          window.resolvePhone = ok;
        },
      },
    });
  });
  const held = await pose();
  await button.tap();
  await expect(button).toBeDisabled();
  await page.evaluate(() => window.rejectPhone({ code: 1 }));
  await expect(page.locator('#here-status')).toContainText('zamítnutý');
  await button.tap();
  await page.locator('#btn-settings').tap();
  await page.evaluate(() => window.resolvePhone({ coords: { latitude: 49.195, longitude: 16.607 } }));
  await expect(page.locator('#panel-settings')).toBeVisible();
  await page.locator('#menu-back').tap();
  await button.tap();
  await page.evaluate(() => window.rejectPhone({ code: 3 }));
  await expect(page.locator('#here-status')).toContainText('včas neurčil');
  await page.evaluate(() => Object.defineProperty(navigator, 'geolocation', { configurable: true, value: undefined }));
  await button.tap();
  await expect(page.locator('#here-status')).toContainText('Poloha není dostupná');
  expect(await pose()).toEqual(held);
});

test('na úzkém telefonu se přesun při aktivní jízdě potvrdí nebo zruší dotykem', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await context.setGeolocation({ latitude: 49.7465, longitude: 13.3702 });
  await page.goto(gameUrl('/?debug&quality=low&view=250&adapt=0'));
  await waitForGame(page);
  await page.locator('#btn-play').tap();
  await page.evaluate(() => __game.bikes.borrow(__game.bikes.stations[0]));
  await openPause(page);
  const button = page.getByRole('button', { name: 'Hrát tady a teď' });
  const dialog = page.getByRole('dialog', { name: 'Přesunout se k telefonu?' });
  const pose = () => page.evaluate(() => [__game.focus.x, __game.focus.z, Boolean(__game.bikes.rental)]);
  const before = await pose();
  await button.tap();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: 'Zrušit' }).tap();
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  expect(await pose()).toEqual(before);
  await button.tap();
  await dialog.getByRole('button', { name: 'Přesunout se' }).tap();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#menu')).toBeHidden();
  const after = await pose();
  expect(after[2]).toBe(false);
  expect(after.slice(0, 2)).not.toEqual(before.slice(0, 2));
});
