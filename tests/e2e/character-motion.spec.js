import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';
import { installPad, PAD, tapPad } from './gamepad-input.js';

// Pohyby postav z E137: mávání hráče a odpověď chodců, rozběh, zastavení a otočka na místě.
// Pravá paže je kost 7 (paze-1), pánev kost 0.

async function start(page, query = '') {
  await page.goto(gameUrl(`/?debug&adapt=0&quality=low&view=350&hour=10${query}`));
  await waitForGame(page);
  await page.locator('#btn-play').click();
  await page.evaluate(() => {
    __freeze(true);
    __step(1 / 60);
  });
}

test('E137 – hráč zamává klávesou H a chodec, který ho vidí, zamává zpět', async ({ page }) => {
  await start(page);
  await page.waitForFunction(
    () => {
      __step(1 / 30, 30);
      return __game.peds.peds.some((p) => p.state === 'walk');
    },
    null,
    { timeout: 240_000, polling: 500 },
  );
  const result = await page.evaluate(() => {
    const g = __game,
      p = g.player;
    const ped = g.peds.peds.find((q) => q.state === 'walk');
    // hráč 5 m před chodcem, čelem k němu, stiskne H na jeden krok simulace
    p.place(ped.x + Math.sin(ped.yaw) * 5, ped.z + Math.cos(ped.yaw) * 5);
    p.yaw = ped.yaw + Math.PI;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH' }));
    g.update(1 / 60);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyH' }));
    const answer = ped.waveTime;
    for (let i = 0; i < 80; i++) g.update(1 / 60);
    const arm = (mesh) => mesh.skeleton.bones[7].rotation;
    return {
      answer,
      player: p.waveTime,
      ped: ped.waveTime,
      playerArm: [arm(p.mesh).x, arm(p.mesh).z],
      pedArm: [arm(ped.mesh).x, arm(ped.mesh).z],
    };
  });
  // chodec odpoví se zpožděním 0,4–0,9 s, potom má oba pravou ruku nahoře
  expect(result.answer).toBeLessThanOrEqual(-0.4);
  expect(result.answer).toBeGreaterThanOrEqual(-0.9);
  expect(result.player).toBeGreaterThan(1);
  expect(result.ped).toBeGreaterThan(0.3);
  for (const [x, z] of [result.playerArm, result.pedArm]) {
    expect(x).toBeLessThan(-1.2);
    expect(z).toBeLessThan(-0.8);
  }
});

test('E137 – rozběh předkloní hráče, prudké zastavení ho zakloní a otočka na místě zvedá nohy', async ({ page }) => {
  await start(page);
  const moves = await page.evaluate(() => {
    const p = __game.player,
      root = () => p.mesh.skeleton.bones[0].rotation.x,
      chest = () => p.mesh.skeleton.bones[1].rotation.x,
      lean = () => root() + chest();
    p.place(p.x, p.z);
    p.yaw = 0;
    for (let i = 0; i < 30; i++) p.update(1 / 60, 0, 0, 0, false);
    const still = lean();
    for (let i = 0; i < 8; i++) p.update(1 / 60, 0, 1, 1, false);
    const start = lean();
    for (let i = 0; i < 90; i++) p.update(1 / 60, 0, 1, 1, false);
    const running = lean();
    for (let i = 0; i < 10; i++) p.update(1 / 60, 0, 0, 0, false);
    const brake = lean();
    for (let i = 0; i < 90; i++) p.update(1 / 60, 0, 0, 0, false);
    const settled = lean();
    // otočka slabým vychýlením páčky: hráč se skoro nehýbe, ale otáčí se
    let lifted = 0;
    for (let i = 0; i < 120; i++) {
      const a = (i / 60) * 2.5;
      p.update(1 / 60, Math.sin(a) * 0.12, Math.cos(a) * 0.12, 0, false);
      const knees = [6, 10].map((k) => p.mesh.skeleton.bones[k].rotation.x);
      if (Math.max(...knees) > 0.3) lifted++;
    }
    return { still, start, running, brake, settled, lifted, speed: Math.hypot(p.vx, p.vz) };
  });
  // rozběh: víc než běžný předklon při běhu; zastavení: záklon, po chvíli zase rovně
  expect(moves.start).toBeGreaterThan(moves.running + 0.08);
  expect(moves.brake).toBeLessThan(moves.settled - 0.1);
  expect(Math.abs(moves.settled - moves.still)).toBeLessThan(0.05);
  expect(moves.lifted).toBeGreaterThan(20);
  expect(moves.speed).toBeLessThan(0.5);
});

test('E137 – ovladač pěšky mává pravým tlačítkem kříže', async ({ page }) => {
  await installPad(page);
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&seed=1729'));
  await waitForGame(page);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.evaluate(() => {
    const p = __game.player,
      wave = p.wave.bind(p);
    window.__waves = 0;
    p.wave = () => {
      window.__waves++;
      return wave();
    };
  });
  await tapPad(page, PAD.right);
  await expect.poll(() => page.evaluate(() => window.__waves)).toBe(1);
  expect(await page.evaluate(() => __game.mode)).toBe('foot');
});

test('E137 – s ?animace=puvodni hráč nemává', async ({ page }) => {
  await start(page, '&animace=puvodni');
  const wave = await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH' }));
    __game.update(1 / 60);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyH' }));
    __game.update(1 / 60);
    return __game.player.waveTime;
  });
  expect(wave).toBeUndefined();
});
