import { expect, test } from '@playwright/test';
import { ACTIVITY_SITES } from '../../src/game/activity-sites.js';
import { gameUrl } from './game-url.js';
import { installPad, PAD, samplePad, tapPad } from './gamepad-input.js';
import { approach, boot as transitBoot } from './transit-steps.js';

async function boot(page) {
  await installPad(page);
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&date=2026-11-09&hour=10'));
  await page.waitForFunction(() => window.__ready);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
}

const mode = (page) => page.evaluate(() => window.__game.mode);
async function place(page, site) {
  await page.evaluate(({ x, z, y }) => {
    const g = window.__game;
    g.vehicles.spawnTimer = g.peds.timer = 100_000;
    g.player.place(x, z, y);
    for (let i = 0; i < 25; i++) g.colliders.update(x, z);
    g.promptTimer = 0;
  }, site);
}

test('spouště rozjedou a zabrzdí vypůjčené kolo a ovladačem jde sesednout', async ({ page }) => {
  await boot(page);
  const point = await page.evaluate(() => {
    const station = window.__game.bikes.stations.find(({ id }) => id === '43');
    return { x: station.x, z: station.z, y: station.y };
  });
  await place(page, point);
  await expect(page.locator('#prompt')).toContainText('Půjčit elektrokolo');
  const key = page.locator('#prompt kbd');
  await expect(key).toHaveText('F');
  await samplePad(page, { axes: [0, 0, 0.6, 0] });
  await expect(key).toHaveText('A / ✕');
  await page.keyboard.press('Shift');
  await expect(key).toHaveText('F');
  await samplePad(page);
  await samplePad(page, { axes: [0, 0, 0.6, 0] });
  await expect(key).toHaveText('A / ✕');
  await samplePad(page, { connected: false });
  await expect(key).toHaveText('F');
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect.poll(() => mode(page)).toBe('bike');
  await samplePad(page, { rt: 0.85 });
  await expect.poll(() => page.evaluate(() => window.__game.bikes.speed), { timeout: 20_000 }).toBeGreaterThan(1.7);
  await samplePad(page, { lt: 1 });
  await expect.poll(() => page.evaluate(() => window.__game.bikes.speed), { timeout: 20_000 }).toBeLessThan(0.1);
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect.poll(() => mode(page)).toBe('foot');
});

test('ve vrtulníku spouště ovládají stoupání a klesání a A dovolí vystoupit po přistání', async ({ page }) => {
  await boot(page);
  const start = await page.evaluate(() => {
    const h = window.__game.helis[0];
    return { x: h.x + 2.6, z: h.z, y: h.y };
  });
  await place(page, start);
  await expect(page.locator('#prompt')).toContainText('Nasednout do vrtulníku');
  await tapPad(page, PAD.south);
  await expect.poll(() => mode(page)).toBe('heli');
  await samplePad(page, { rt: 1 });
  await expect.poll(() => page.evaluate(() => window.__game.heli.y), { timeout: 15_000 }).toBeGreaterThan(start.y + 1);
  await samplePad(page, { lt: 1 });
  await expect.poll(() => page.evaluate(() => window.__game.heli.landed), { timeout: 15_000 }).toBe(true);
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect.poll(() => mode(page)).toBe('foot');
});

test('A nastoupí otevřenými dveřmi, páčka otočí pohled v kabině a A opět vystoupí', async ({ page }) => {
  await installPad(page);
  await transitBoot(page, 'quality=low&adapt=0&date=2026-11-09&hour=10.1&seed=1729');
  expect((await approach(page, '685462', 'Náměstí Republiky')).boardable).toBe(true);
  await page.bringToFront();
  await samplePad(page);
  await page.evaluate(() => {
    const { player, transit } = window.__game;
    const tram = transit.boardable(player.x, player.z, player.y);
    // Ovladač zkoušíme během pobytu v zastávce, který může návazně skončit až po výstupu.
    tram.wait = Math.max(tram.wait, 20);
    window.__freeze(false);
  });
  await tapPad(page, PAD.south);
  await expect.poll(() => mode(page)).toBe('transit');
  const yaw = await page.evaluate(() => window.__game.cabin.yaw);
  await samplePad(page, { axes: [0, 0, 1, 0] });
  await expect.poll(() => page.evaluate((yaw) => Math.abs(window.__game.cabin.yaw - yaw), yaw)).toBeGreaterThan(0.15);
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect.poll(() => mode(page)).toBe('foot');
});

test('směna přijme analogový plyn a brzdu a potvrdí dveře stejnou akcí jako klávesnice', async ({ page }) => {
  await boot(page);
  await page.locator('#btn-menu').click();
  await page.locator('#btn-jobs').click();
  await page.getByRole('button', { name: 'Řídit linku MHD', exact: true }).click();
  await expect(page.locator('#shift-offer')).not.toHaveValue('');
  await page.getByRole('button', { name: 'Nastoupit do směny' }).click();
  await samplePad(page);
  await page.evaluate(() => {
    const g = window.__game,
      shifts = g.shifts;
    const run = shifts.active;
    run.dwell = 30;
    g.peds.timer = 100_000;
    const drive = shifts.drive.bind(shifts);
    shifts.drive = (...args) => {
      window.__shiftPad = args[2].moveY;
      return drive(...args);
    };
  });
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const g = window.__game;
          return g.peds.peds.filter((p) => p.service === g.ride && ['board', 'alight'].includes(p.state)).length;
        }),
      { timeout: 60_000 },
    )
    .toBe(0);
  await tapPad(page, PAD.south);
  await expect.poll(() => page.evaluate(() => window.__game.ride.doorsOpen)).toBe(false);
  await expect(page.locator('#prompt')).toHaveText('RT / R2 Plyn · LT / L2 Brzda · A / ✕ Dveře');
  await samplePad(page, { rt: 0.7 });
  await expect.poll(() => page.evaluate(() => window.__shiftPad)).toBeCloseTo((0.7 - 0.05) / 0.95);
  await samplePad(page, { lt: 0.7 });
  await expect.poll(() => page.evaluate(() => window.__shiftPad)).toBeCloseTo(-(0.7 - 0.05) / 0.95);
  await samplePad(page);
  await page.locator('#btn-menu').click();
  await page.locator('#btn-jobs').click();
  await page.getByRole('button', { name: 'Řídit linku MHD', exact: true }).click();
  await page.locator('#shift-cancel').click();
  await expect.poll(() => mode(page)).toBe('foot');
});

test('ovladač zahájí minigolf, nastaví směr, odpálí a ukončí rozehrané kolo', async ({ page }) => {
  await boot(page);
  await place(page, ACTIVITY_SITES.find(({ golf }) => golf).golf);
  await expect(page.locator('#prompt')).toContainText('Zahrát minigolf');
  await tapPad(page, PAD.south);
  await expect(page.locator('#minigolf-panel')).toBeVisible();
  await samplePad(page, { axes: [0.68, 0, 0, 0] });
  await expect.poll(() => page.evaluate(() => window.__game.activities.golf.controls.aim)).toBeGreaterThan(3);
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect(page.locator('#golf-count')).toHaveText('1 / 7 úderů');
  await tapPad(page, PAD.east);
  await expect(page.locator('#minigolf-panel')).toBeHidden();
});

test('ovladač hodí v bowlingu, otevře kulečník a vrátí se přes bowling do volné hry', async ({ page }) => {
  await boot(page);
  await place(
    page,
    ACTIVITY_SITES.find(({ bowling }) => bowling),
  );
  await expect(page.locator('#prompt')).toContainText('Zahrát bowling');
  await tapPad(page, PAD.south);
  await expect(page.locator('#bowling-panel')).toBeVisible();
  await tapPad(page, PAD.south);
  await expect.poll(() => page.evaluate(() => window.__game.activities.bowling.phase)).not.toBe('aim');
  await page.evaluate(() => {
    const game = window.__game,
      { bowling } = game.activities;
    // Bodování dopočítá skutečný hod bez kreslení každého snímku.
    window.__freeze(true);
    for (let frame = 0; frame < 600 && bowling.phase !== 'aim'; frame++) game.update(1 / 60);
    window.__freeze(false);
  });
  await expect(page.locator('#bowl-pool')).toBeEnabled();
  await page.locator('#bowl-pool').focus();
  await tapPad(page, PAD.south);
  await expect(page.locator('#bowl-modes')).toBeVisible();
  await tapPad(page, PAD.south);
  await expect(page.locator('#pool-hit')).toBeVisible();
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect.poll(() => page.evaluate(() => window.__game.activities.bowling.pool.table.rolling)).toBe(true);
  await tapPad(page, PAD.east);
  await expect(page.locator('#pool-hit')).toBeHidden();
  await tapPad(page, PAD.east);
  await expect(page.locator('#bowling-panel')).toBeHidden();
});

test('v Lobzích pravá páčka zamíří, A vystřelí a B ukončí trénink', async ({ page }) => {
  await boot(page);
  await place(
    page,
    ACTIVITY_SITES.find(({ targets }) => targets),
  );
  await expect(page.locator('#prompt')).toContainText('Spustit trénink');
  await tapPad(page, PAD.south);
  await expect(page.locator('#targets')).toBeVisible();
  await samplePad(page, { axes: [0, 0, 0.6, 0] });
  await expect.poll(() => page.evaluate(() => window.__game.activities.targets.x)).toBeGreaterThan(0.53);
  await samplePad(page);
  await tapPad(page, PAD.south);
  await expect(page.locator('#target-attempts')).toHaveText('1');
  await tapPad(page, PAD.east);
  await expect(page.locator('#targets')).toBeHidden();
});
