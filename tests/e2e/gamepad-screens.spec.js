import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { installPad, PAD, samplePad, tapPad } from './gamepad-input.js';

async function boot(page) {
  await installPad(page);
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&date=2026-11-09&hour=10'));
  await page.waitForFunction(() => window.__ready);
  await samplePad(page);
}

test('od úvodní nabídky lze směrovým křížem otevřít nastavení, mapu a fotorežim', async ({ page }) => {
  await boot(page);
  const play = page.locator('#btn-play');
  await expect(play).toBeFocused();
  await tapPad(page, PAD.down);
  await expect(page.locator('#btn-settings')).toBeFocused();
  await tapPad(page, PAD.south);
  await expect(page.locator('#panel-settings')).toBeVisible();
  await expect(page.locator('#menu-back')).toBeFocused();
  await page.locator('#sun-flare').focus();
  await expect(page.locator('#motion-blur')).toBeDisabled();
  await tapPad(page, PAD.down);
  await expect(page.locator('#foliage-fx')).toBeFocused();
  await tapPad(page, PAD.east);
  await expect(page.locator('#panel-settings')).toBeHidden();
  await tapPad(page, PAD.up);
  await expect(play).toBeFocused();
  await tapPad(page, PAD.south);
  await expect(page.locator('#menu')).toBeHidden();

  await tapPad(page, PAD.view);
  await expect(page.locator('#bigmap')).toBeVisible();
  await expect(page.locator('#map-pad-cursor')).toBeVisible();
  const original = await page.evaluate(() => {
    const { x, scale } = window.__game.areaMap.view;
    return { x, scale };
  });
  await samplePad(page, { axes: [0.8, 0, 0, 0], mask: PAD.rightBumper });
  await expect.poll(() => page.evaluate(() => window.__game.areaMap.view.x)).toBeGreaterThan(original.x + 5);
  await expect.poll(() => page.evaluate(() => window.__game.areaMap.view.scale)).toBeGreaterThan(original.scale);
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect(page.locator('#map-selection')).toBeVisible();
  await tapPad(page, PAD.south);
  await expect(page.locator('#bigmap')).toBeHidden();
  expect(await page.evaluate(() => Boolean(window.__game.jobs.waypoint))).toBe(true);

  await tapPad(page, PAD.up);
  await expect(page.locator('#photo-controls')).toBeVisible();
  const before = await page.evaluate(() => ({
    y: window.__game.camera.position.y,
    angle: window.__game.camera.quaternion.y,
  }));
  await samplePad(page, { rt: 1, axes: [0, 0, 1, 0] });
  await expect.poll(() => page.evaluate(() => window.__game.camera.position.y)).toBeGreaterThan(before.y + 0.6);
  await expect
    .poll(() => page.evaluate((a) => Math.abs(window.__game.camera.quaternion.y - a), before.angle))
    .toBeGreaterThan(0.03);
  await samplePad(page);
  const download = page.waitForEvent('download');
  await tapPad(page, PAD.south);
  expect((await download).suggestedFilename()).toMatch(/^plzen-.*\.png$/);
  await tapPad(page, PAD.east);
  await expect(page.locator('#photo-controls')).toBeHidden();
  await expect(page.locator('#menu')).toBeHidden();
});

test('z mapy v pauze a její podnabídky jde zpět, držený plyn se po pauze znovu neaktivuje', async ({ page }) => {
  await boot(page);
  await tapPad(page, PAD.south);
  await expect(page.locator('#menu')).toBeHidden();
  await page.evaluate(() => window.__game._enterCar(window.__game.player.lastCar));
  await samplePad(page);
  await page.evaluate(() => {
    const driver = window.__game.driver,
      drive = driver.drive.bind(driver);
    driver.drive = (dt, throttle, ...args) => {
      window.__padGas = throttle;
      return drive(dt, throttle, ...args);
    };
  });
  const gas = () => page.evaluate(() => window.__padGas);
  await samplePad(page, { rt: 0.9 });
  await expect.poll(gas).toBeGreaterThan(0.8);
  await samplePad(page, { rt: 0.9, mask: PAD.menu });
  await expect(page.locator('#menu')).toBeVisible();
  await samplePad(page, { rt: 0.9 });
  await samplePad(page, { rt: 0.9, mask: PAD.down });
  await expect(page.locator('#btn-map')).toBeFocused();
  await samplePad(page, { rt: 0.9 });
  await samplePad(page, { rt: 0.9, mask: PAD.south });
  await expect(page.locator('#bigmap')).toBeVisible();
  const mapX = await page.evaluate(() => window.__game.areaMap.view.x);
  await samplePad(page, { rt: 0.9, axes: [0.8, 0, 0, 0] });
  await expect.poll(() => page.evaluate(() => window.__game.areaMap.view.x)).toBeGreaterThan(mapX);
  await samplePad(page, { rt: 0.9 });
  await samplePad(page, { rt: 0.9, mask: PAD.east });
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#bigmap')).toBeHidden();
  await samplePad(page, { rt: 0.9 });
  await samplePad(page, { rt: 0.9, mask: PAD.east });
  await expect(page.locator('#menu')).toBeHidden();
  await samplePad(page, { rt: 0.9 });
  await expect.poll(gas).toBe(0);
  await samplePad(page);
  await samplePad(page, { rt: 0.9 });
  await expect.poll(gas).toBeGreaterThan(0.8);
});

test('potvrzení rychlého přesunu převezme ovladač a zachová celou obrazovku', async ({ page }) => {
  await page.addInitScript(() => {
    window.confirm = window.alert = () => {
      throw new Error('Zkouška očekává potvrzení uvnitř hry.');
    };
  });
  await boot(page);
  await page.locator('#btn-play').click();
  const fullscreen = () => page.evaluate(() => document.fullscreenElement === document.documentElement);
  await expect.poll(fullscreen).toBe(true);
  await page.evaluate(() => __game.bikes.borrow(__game.bikes.stations[0]));
  await tapPad(page, PAD.view);
  const map = page.locator('#bigmap');
  await expect(map).toBeVisible();
  await page.locator('#bigmap-categories button[data-category="activities"]').click();
  await page.locator('#bigmap-results button', { hasText: 'Bowling U Papírny' }).click();
  const travel = page.locator('#map-travel');
  await travel.focus();
  // Stejný držený stisk nesmí zároveň otevřít a zavřít dialog.
  await samplePad(page, { mask: PAD.south });
  const dialog = page.getByRole('dialog', { name: 'Rychlý přesun' });
  await expect(dialog).toContainText('elektrokole');
  await expect(dialog.getByRole('button', { name: 'Zrušit' })).toBeFocused();
  const time = () => page.evaluate(() => __game.time);
  const before = await time();
  await samplePad(page, { mask: PAD.south });
  await expect(dialog).toBeVisible();
  expect(await time()).toBe(before);
  expect(await fullscreen()).toBe(true);
  await samplePad(page);
  await tapPad(page, PAD.east);
  await expect(dialog).toBeHidden();
  await expect(map).toBeVisible();
  await expect(travel).toBeFocused();
  expect(await page.evaluate(() => Boolean(__game.bikes.rental))).toBe(true);
  expect(await fullscreen()).toBe(true);

  await page.locator('#bigmap-canvas').focus();
  await tapPad(page, PAD.rightStick);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(travel).toBeFocused();
  expect(await fullscreen()).toBe(true);

  await samplePad(page);
  await page.locator('#bigmap-canvas').focus();
  await page.keyboard.press('t');
  await expect(dialog).toBeVisible();
  await samplePad(page);
  // S otevřeným dialogem trvá snímek na softwarovém WebGPU 0,2 až 0,5 s. Stisk držený přes dva snímky
  // hra po 330 ms bere jako držení a zopakuje krok zpět na „Zrušit“, proto stisk trvá jedno čtení.
  await tapPad(page, PAD.right, { waitReads: 1 });
  await expect(dialog.getByRole('button', { name: 'Přenést se', exact: true })).toBeFocused();
  await tapPad(page, PAD.south);
  await expect(dialog).toBeHidden();
  // Mapa zůstane otevřená, dokud hra nepřipraví okolí cíle vzdáleného 4,3 km (tlačítko ukazuje
  // „Připravuji okolí…“). Na softwarovém WebGPU to trvá kolem 12 s, na GitHubu déle než výchozích 5 s.
  await expect(map).toBeHidden({ timeout: 90_000 });
  expect(await page.evaluate(() => __game.bikes.rental)).toBeNull();
  expect(await fullscreen()).toBe(true);
});
