import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';

async function play(page) {
  await page.goto(gameUrl('/?debug&quality=low&adapt=0'));
  await page.waitForFunction(() => window.__ready);
  await page.getByRole('button', { name: /^(Hrát|Pokračovat)$/ }).click();
  await page.evaluate(() => window.__freeze(true));
}

const step = (page) => page.evaluate(() => window.__step(1 / 60));

test('V srovná pohled pěšky i za jízdy a zachová zvolený odstup a pohled', async ({ page }) => {
  await play(page);
  await page.evaluate(() => {
    const g = window.__game;
    g.player.yaw = 0.6;
    g.camYaw = -0.5;
    g.camPitch = 1.1;
    g.zoom = 1.7;
  });
  await page.keyboard.press('v');
  await step(page);
  const foot = await page.evaluate(() => {
    const g = window.__game;
    return { yaw: g.camYaw, pitch: g.camPitch, zoom: g.zoom, view: g.cameraViews.foot };
  });
  expect(foot.yaw).toBeCloseTo(0.6);
  expect(foot.pitch).toBe(0.3);
  expect(foot.zoom).toBe(1.7);
  expect(foot.view).toBe('behind');

  await page.evaluate(() => {
    const g = window.__game;
    g._enterCar(g.player.lastCar);
    window.__setInput(0, 0.5);
    window.__step(1 / 60, 75);
    g.camYaw = g.car.yaw + 1.1;
    g.camPitch = 0.8;
  });
  await page.keyboard.press('v');
  await step(page);
  const car = await page.evaluate(() => {
    const g = window.__game;
    return { speed: g.car.speed, alignment: Math.cos(g.camYaw - g.car.mesh.rotation.y), pitch: g.camPitch };
  });
  expect(car.speed).toBeGreaterThan(1);
  expect(car.alignment).toBeCloseTo(1, 5);
  expect(car.pitch).toBe(0.3);

  await page.keyboard.press('c');
  await step(page);
  await page.evaluate(() => {
    const g = window.__game;
    g.overheadZoom = 1.2;
    g.camInfo.heading = g.car.mesh.rotation.y + 0.8;
  });
  await page.keyboard.press('v');
  await step(page);
  const overhead = await page.evaluate(() => {
    const g = window.__game;
    return {
      alignment: Math.cos(g.camInfo.heading - g.car.mesh.rotation.y),
      zoom: g.overheadZoom,
      view: g.cameraViews.car,
    };
  });
  expect(overhead.alignment).toBeCloseTo(1, 5);
  expect(overhead.zoom).toBe(1.2);
  expect(overhead.view).toBe('overhead');
});

test('dvojklik srovná kameru, tah a ztráta pozornosti čekající dvojklik zruší', async ({ page }) => {
  await play(page);
  const yaw = () => page.evaluate(() => window.__game.camYaw);
  const turn = () =>
    page.evaluate(() => {
      const g = window.__game;
      g.player.yaw = 0.4;
      g.camYaw = 1.3;
      g.camPitch = 0.9;
    });
  await turn();
  await page.mouse.click(400, 290);
  await page.mouse.move(400, 290);
  await page.mouse.down();
  await page.mouse.move(455, 315, { steps: 4 });
  await page.mouse.up();
  await step(page);
  expect(await yaw()).not.toBeCloseTo(0.4);
  expect(await yaw()).not.toBeCloseTo(1.3);

  await page.mouse.click(450, 320);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.click(450, 320);
  await step(page);
  expect(await yaw()).not.toBeCloseTo(0.4);
  await page.mouse.dblclick(500, 300);
  await step(page);
  expect(await yaw()).toBeCloseTo(0.4);

  await turn();
  await page.keyboard.press('m');
  await step(page);
  await expect(page.locator('#bigmap')).toBeVisible();
  await page.keyboard.press('v');
  await step(page);
  await page.evaluate(() => window.__game.toggleMap(false));
  await step(page);
  expect(await yaw()).toBeCloseTo(1.3);

  await turn();
  await page.evaluate(() => {
    window.__game.freeLook = true;
  });
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  await page.mouse.dblclick(500, 300);
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id)).toBe('game');
  await step(page);
  expect(await yaw()).toBeCloseTo(0.4);
  await turn();
  await page.mouse.dblclick(500, 300);
  await step(page);
  expect(await yaw()).toBeCloseTo(0.4);
  await turn();
  await page.keyboard.press('v');
  await step(page);
  expect(await yaw()).toBeCloseTo(0.4);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.pointerLockElement)).toBeNull();
});

test.describe('dotyková kamera', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
  test('dvojité klepnutí srovná kameru, tah, přiblížení ani zrušený dotyk ji nesrovnají', async ({ page }) => {
    await play(page);
    const result = await page.evaluate(() => {
      const g = window.__game;
      const canvas = document.getElementById('game');
      g.player.yaw = 0.4;
      g.camYaw = 1.3;
      g.camPitch = 0.6;
      const fire = (type, points) => {
        const changedTouches = points.map(
          ([identifier, clientX, clientY]) => new Touch({ target: canvas, identifier, clientX, clientY }),
        );
        canvas.dispatchEvent(new TouchEvent(type, { changedTouches, cancelable: true }));
      };
      const a = [1, 330, 195];
      const b = [2, 410, 195];
      const c = [1, 290, 195];
      const tap = () => {
        fire('touchstart', [a]);
        fire('touchend', [a]);
      };

      tap();
      fire('touchstart', [a]);
      fire('touchmove', [c]);
      fire('touchend', [c]);
      window.__step(1 / 60);
      const dragged = g.camYaw;

      tap();
      fire('touchstart', [a, b]);
      fire('touchmove', [c, b]);
      fire('touchend', [c, b]);
      tap();
      window.__step(1 / 60);
      const pinched = g.camYaw;

      fire('touchstart', [a]);
      fire('touchcancel', [a]);
      tap();
      window.__step(1 / 60);
      const cancelled = g.camYaw;

      // Ani pomalé vykreslení mezi částmi zkoušky nesmí rozdělit závěrečné dvojklepnutí.
      fire('touchstart', [a]);
      fire('touchcancel', [a]);
      tap();
      tap();
      window.__step(1 / 60);
      return { dragged, pinched, cancelled, yaw: g.camYaw, pitch: g.camPitch, zoom: g.zoom };
    });
    expect(result.dragged).not.toBeCloseTo(0.4);
    expect(result.pinched).toBeCloseTo(result.dragged);
    expect(result.cancelled).toBeCloseTo(result.dragged);
    expect(result.yaw).toBeCloseTo(0.4);
    expect(result.pitch).toBe(0.3);
    expect(result.zoom).toBeLessThan(1);
  });

  test('nastavená citlivost myši a prstu i obrácená osa platí po novém spuštění', async ({ page }) => {
    await page.addInitScript(() => {
      const match = window.matchMedia.bind(window);
      window.matchMedia = (query) =>
        query === '(any-pointer: fine)' ? Object.assign(new EventTarget(), { matches: true }) : match(query);
    });
    await page.goto(gameUrl('/?debug&quality=low&adapt=0'));
    await page.waitForFunction(() => window.__ready);
    await page.locator('#btn-settings').click();
    const mouse = page.getByRole('slider', { name: /Citlivost myši/ });
    const touch = page.getByRole('slider', { name: /Citlivost dotyku/ });
    const invert = page.getByRole('checkbox', { name: 'Obrátit svislou osu kamery' });
    await expect(mouse).toHaveValue('100');
    await expect(touch).toHaveValue('100');
    await expect(invert).not.toBeChecked();
    await mouse.fill('175');
    await touch.fill('75');
    await invert.check();
    await expect(page.locator('#camera-mouse-value')).toHaveText('175 %');
    await expect(page.locator('#camera-touch-value')).toHaveText('75 %');
    await page.reload();
    await page.waitForFunction(() => window.__ready);
    await page.locator('#btn-settings').click();
    await expect(mouse).toHaveValue('175');
    await expect(touch).toHaveValue('75');
    await expect(invert).toBeChecked();
    await page.locator('#menu-back').click();
    await page.getByRole('button', { name: /^(Hrát|Pokračovat)$/ }).click();
    await page.evaluate(() => {
      window.__freeze(true);
      window.__game.camYaw = 1;
      window.__game.camPitch = 0.3;
    });
    await page.mouse.move(400, 190);
    await page.mouse.down();
    await page.mouse.move(430, 210);
    await page.mouse.up();
    await step(page);
    const mouseResult = await page.evaluate(() => [window.__game.camYaw, window.__game.camPitch]);
    expect(mouseResult[0]).toBeCloseTo(1 - 30 * 1.75 * 0.0052);
    expect(mouseResult[1]).toBeCloseTo(0.3 - 20 * 1.75 * 0.004);

    const touchResult = await page.evaluate(() => {
      const g = window.__game;
      g.camYaw = 1;
      g.camPitch = 0.3;
      const canvas = document.getElementById('game');
      const fire = (type, clientX, clientY) => {
        const finger = new Touch({ target: canvas, identifier: 1, clientX, clientY });
        canvas.dispatchEvent(new TouchEvent(type, { changedTouches: [finger], cancelable: true }));
      };
      fire('touchstart', 400, 190);
      fire('touchmove', 430, 210);
      fire('touchend', 430, 210);
      window.__step(1 / 60);
      return [g.camYaw, g.camPitch];
    });
    expect(touchResult[0]).toBeCloseTo(1 - 30 * 0.75 * 1.6 * 0.0052);
    expect(touchResult[1]).toBeCloseTo(0.3 - 20 * 0.75 * 1.6 * 0.004);
  });
});
