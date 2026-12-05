import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { installPad, PAD, samplePad, tapPad } from './gamepad-input.js';

async function boot(page) {
  await installPad(page);
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&date=2026-11-09&hour=10'));
  await page.waitForFunction(() => window.__ready);
  await samplePad(page);
}

test('X přijme a zruší rychlou zakázku, klidový ovladač ponechá klávesnici i myš', async ({ page }) => {
  await boot(page);
  await tapPad(page, PAD.south);
  await tapPad(page, PAD.west);
  await expect.poll(() => page.evaluate(() => window.__game.jobs.job?.type)).toBe('food');
  await tapPad(page, PAD.west);
  await expect.poll(() => page.evaluate(() => Boolean(window.__game.jobs.job))).toBe(false);
  await samplePad(page, { axes: [0.09, -0.07, 0.1, 0.04] });
  const start = await page.evaluate(() => [window.__game.player.x, window.__game.player.z]);
  await page.keyboard.down('KeyW');
  await expect
    .poll(
      () =>
        page.evaluate(([x, z]) => {
          const p = window.__game.player;
          return Math.hypot(p.x - x, p.z - z);
        }, start),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0.45);
  await page.keyboard.up('KeyW');
  const yaw = await page.evaluate(() => window.__game.camYaw);
  await page.mouse.move(380, 240);
  await page.mouse.down();
  await page.mouse.move(480, 240, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate((yaw) => {
        const d = window.__game.camYaw - yaw;
        return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
      }, yaw),
    )
    .toBeGreaterThan(0.2);
});

test('při ztrátě okna se plyn uvolní a držená spoušť po návratu čeká na nový stisk', async ({ page }) => {
  await boot(page);
  await tapPad(page, PAD.south);
  await page.evaluate(() => window.__game._enterCar(window.__game.player.lastCar));
  await samplePad(page);
  await page.evaluate(() => {
    const driver = window.__game.driver,
      drive = driver.drive.bind(driver);
    driver.drive = (dt, throttle, ...args) => {
      window.__gasOnBlur = throttle;
      return drive(dt, throttle, ...args);
    };
  });
  const gas = () => page.evaluate(() => window.__gasOnBlur);
  await samplePad(page, { rt: 1 });
  await expect.poll(gas).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(gas).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await samplePad(page, { rt: 1 });
  await expect.poll(gas).toBe(0);
  await samplePad(page);
  await samplePad(page, { rt: 1 });
  await expect.poll(gas).toBe(1);
});

test.describe('dotyk a ovladač', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
  test('z klidového ovladače lze přejít na dotykové tlačítko a zpět', async ({ page }) => {
    await boot(page);
    await tapPad(page, PAD.south);
    const camera = page.getByRole('button', { name: 'Kamera', exact: true });
    await expect(camera).toHaveAttribute('aria-pressed', 'false');
    await samplePad(page, { axes: [0.08, 0.04, 0.1, 0] });
    await camera.tap();
    await expect(camera).toHaveAttribute('aria-pressed', 'true');
    await tapPad(page, PAD.north);
    await expect(camera).toHaveAttribute('aria-pressed', 'false');
  });
});
