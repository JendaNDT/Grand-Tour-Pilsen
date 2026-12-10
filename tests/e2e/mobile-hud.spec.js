import { expect, test } from '@playwright/test';
import { RC } from '../../src/config.js';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

const top = ['#topleft', '#place', '#minimap', '#clock', '#tb-map', '#tb-job', '#tb-camera', '#btn-menu'];
const driving = ['#stick', '#tb-act', '#tb-gas', '#tb-brake', '#tb-hand', '#tb-reset', '#speedo'];

async function play(page) {
  await page.goto(gameUrl('/?debug&quality=low&view=300&adapt=0&date=2026-11-09&hour=10'));
  await waitForGame(page);
  await page.locator('#btn-play').tap();
  await page.evaluate(() => {
    __freeze(true);
    __step(1 / 60);
  });
}

async function checkLayout(page, required) {
  const boxes = new Map();
  const { width, height } = page.viewportSize();
  for (const id of [...required, '#btn-fullscreen', '#toast', '#prompt']) {
    const loc = page.locator(id);
    if (required.includes(id)) await expect(loc).toBeVisible();
    const box = await loc.boundingBox();
    if (!box || box.width === 0 || box.height === 0) continue;
    expect(box.x, id).toBeGreaterThanOrEqual(0);
    expect(box.y, id).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, id).toBeLessThanOrEqual(width);
    expect(box.y + box.height, id).toBeLessThanOrEqual(height);
    for (const [otherId, other] of boxes) {
      const overlapX = Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x);
      const overlapY = Math.min(box.y + box.height, other.y + other.height) - Math.max(box.y, other.y);
      expect(overlapX > 0.5 && overlapY > 0.5, `${id} × ${otherId}`).toBe(false);
    }
    boxes.set(id, box);
  }
}

for (const [width, height] of [
  [360, 740],
  [390, 780],
  [430, 900],
]) {
  test.describe(`telefon na výšku ${width} × ${height}`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width, height } });

    test('ukazatele ani tlačítka se nepřekrývají při chůzi ani za volantem', async ({ page }) => {
      await play(page);
      await expect(page.locator('#tb-reset')).toBeHidden();
      await page.evaluate(() => {
        const g = __game;
        const sign = g.world.transitStops.signs.find((s) => s.code === '53408/4');
        g.player.place(sign.x, sign.z);
        g.updateDepartures();
        g.hud.place('náměstí Generála Píky a přilehlá Košutecká ulice', 'Plzeň – Jižní Předměstí · 325 m n. m.');
        g.hud.money(1_234_567);
        g.hud.wanted(5);
        g.hud.arrest(1);
        g.hud.mission('Dojdi na zastávku <b>Hlavní nádraží</b> a nastup do tramvaje.');
      });
      await expect(page.getByRole('progressbar', { name: 'Policie tě zatýká' })).toBeVisible();
      await checkLayout(page, [...top, '#stop-board', '#mission', ...driving.slice(0, 5), '#tb-wave']);
      await page.evaluate(() => {
        const g = __game;
        g._enterCar(g.player.lastCar);
        __step(1 / 60);
        g.updateDepartures();
        g.hud.mission('Odvez cestující na <b>náměstí Republiky</b>.');
      });
      await checkLayout(page, [...top, '#mission', ...driving]);
      await expect(page.locator('#tb-wave')).toBeHidden();
    });
  });
}

test.describe('dotyková tlačítka v autě', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } });

  test('R vrátí auto na vozovku, kamera reaguje už při dotyku a F odpovídá aktuální akci', async ({ page }) => {
    await play(page);
    const recover = page.getByRole('button', { name: 'Vrátit auto na silnici' });
    const action = page.locator('#tb-act');
    await expect(recover).toBeHidden();
    const before = await page.evaluate((maxRoadClass) => {
      const { world, player, vehicles } = __game;
      const car = player.lastCar;
      __game._enterCar(car);
      for (const other of [...vehicles.cars]) if (other !== car) vehicles.remove(other);
      const road = world.nearestRoad(car.x, car.z, 80, maxRoadClass);
      if (!road) throw new Error('Zkouška potřebuje silnici u startovního auta.');
      for (const offset of [8, -8, 12, -12, 16, -16, 20, -20]) {
        const x = road.x + road.dz * offset,
          z = road.z - road.dx * offset,
          y = world.heightAt(x, z);
        if (world.isWater(x, z) || world.onCarriageway(x, z, y, 0.5, maxRoadClass)) continue;
        if (world.collideCircle(x, z, 1, y + 0.2, y + 1.7)) continue;
        car.place(x, z, Math.atan2(road.dx, road.dz), y);
        __step(1 / 60);
        return { x: car.x, z: car.z };
      }
      throw new Error('Zkouška nenašla volné místo vedle silnice.');
    }, RC.LIVING);
    await expect(action).toHaveAccessibleName('Vystoupit');
    await expect(recover).toBeVisible();
    await recover.tap();
    const after = await page.evaluate(
      ({ before, maxRoadClass }) => {
        __step(1 / 60);
        const { car, world, mode } = __game;
        return {
          mode,
          moved: Math.hypot(car.x - before.x, car.z - before.z),
          onRoad: world.onCarriageway(car.x, car.z, car.y, 0.5, maxRoadClass),
        };
      },
      { before, maxRoadClass: RC.LIVING },
    );
    expect(after).toMatchObject({ mode: 'car', onRoad: true });
    expect(after.moved).toBeGreaterThan(2);
    await expect(page.locator('#toast')).toContainText('Zpět na silnici.');

    const camera = page.getByRole('button', { name: 'Kamera', exact: true });
    await expect(camera).toHaveAttribute('aria-pressed', 'false');
    await camera.evaluate((button) => {
      const touch = new Touch({ target: button, identifier: 1 });
      button.dispatchEvent(new TouchEvent('touchstart', { changedTouches: [touch], bubbles: true, cancelable: true }));
      __step(1 / 60);
    });
    await expect(camera).toHaveAttribute('aria-pressed', 'true');
    await camera.press('Enter');
    await page.evaluate(() => __step(1 / 60));
    await expect(camera).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => __game.mode)).toBe('car');

    await action.tap();
    await page.evaluate(() => __step(1 / 60, 2));
    expect(await page.evaluate(() => __game.mode)).toBe('foot');
    await expect(recover).toBeHidden();
    await expect(action).toHaveAccessibleName(/^Nastoupit · /);
    // pěšky je na místě R tlačítko 👋 (E137)
    const wave = page.getByRole('button', { name: 'Zamávat' });
    await expect(wave).toBeVisible();
    await wave.tap();
    await page.evaluate(() => __step(1 / 60));
    expect(await page.evaluate(() => __game.player.waveTime)).toBeGreaterThanOrEqual(0);
  });
});
