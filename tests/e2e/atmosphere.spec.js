import { expect, test } from '@playwright/test';
import { waitForGame } from './ready.js';
import { gameUrl } from './game-url.js';

test('E103 – kontaktní stíny, noční světelné kužely a stopy kol fungují a reagují na přepínač @webgpu', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (/invalid shader module|validation error|error.*shader|shader.*error/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 400, height: 280 });
  await page.goto(gameUrl('/?debug&quality=high&view=300&adapt=0&weather=clear&date=2026-07-15&hour=15'));
  await waitForGame(page);
  const state = await page.evaluate(async () => {
    __freeze(true);
    const g = __game;
    // 1. Přes den: kontaktní stíny jsou aktivní, noční kužely skryté, stopy kol prázdné a skryté.
    g.render();
    const dayContact = g.postfx?.contactShadows?.strength.value ?? 0;
    const dayConesVisible = Boolean(g.nightLights?.cones?.lampMesh.visible || g.nightLights?.cones?.beamMesh.visible);
    const initialSkidVisible = Boolean(g.skidMarks?.mesh.visible);

    // 2. Zapsání stop po smyku za autem.
    const car = g.player.lastCar;
    for (const [z, yaw, dt] of [
      [82, 0, 0],
      [83.2, 0.05, 0.1],
    ]) {
      car.place(-30, z, yaw);
      car.speed = 14;
      car.skid = 0.8;
      car.brakeLights = true;
      car.air = false;
      g.skidMarks.recordCar(car, g.time + dt);
    }
    const skidCount = g.skidMarks.count;
    const skidVisible = g.skidMarks.mesh.visible;

    // 3. V noci: kontaktní stíny klesnou na 0, světelné kužely lamp a světlometů se rozsvítí.
    __setClock('2026-11-09', 22.0);
    car.highBeam = true;
    g.car = car;
    g.mode = 'car';
    __view(car.x - 4, car.y + 3, car.z - 10, car.x, car.y + 1, car.z + 20);
    g.render();
    const nightContact = g.postfx?.contactShadows?.strength.value ?? -1;
    const nightBeamCount = g.nightLights?.cones?.beamMesh.count ?? 0;
    const nightConesVisible = Boolean(g.nightLights?.cones?.beamMesh.visible || g.nightLights?.cones?.lampMesh.visible);

    // 4. Vypnutí přepínače v nastavení okamžitě skryje všechny tři efekty.
    const toggle = document.getElementById('atmosphere-fx');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    g.render();
    const disabledCones = Boolean(g.nightLights?.cones?.lampMesh.visible || g.nightLights?.cones?.beamMesh.visible);
    const disabledSkid = Boolean(g.skidMarks?.mesh.visible);
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    return {
      dayContact,
      dayConesVisible,
      initialSkidVisible,
      skidCount,
      skidVisible,
      nightContact,
      nightBeamCount,
      nightConesVisible,
      disabledCones,
      disabledSkid,
      enabled: g.atmosphereFxEnabled,
    };
  });
  expect(state.dayContact).toBeGreaterThan(0.2);
  expect(state.dayConesVisible).toBe(false);
  expect(state.initialSkidVisible).toBe(false);
  expect(state.skidCount).toBeGreaterThanOrEqual(2);
  expect(state.skidVisible).toBe(true);
  expect(state.nightContact).toBe(0);
  expect(state.nightBeamCount).toBeGreaterThanOrEqual(2);
  expect(state.nightConesVisible).toBe(true);
  expect(state.disabledCones).toBe(false);
  expect(state.disabledSkid).toBe(false);
  expect(state.enabled).toBe(false);

  // 5. Parametr ?efekty=0 vypne konstrukci všech tří vrstev.
  await page.goto(gameUrl('/?debug&quality=high&view=300&adapt=0&efekty=0'));
  await waitForGame(page);
  const off = await page.evaluate(() => ({
    contact: Boolean(window.__game.postfx?.contactShadows),
    cones: Boolean(window.__game.nightLights?.cones),
    skid: Boolean(window.__game.skidMarks),
  }));
  expect(off).toEqual({ contact: false, cones: false, skid: false });
  expect(errors).toEqual([]);
});

test('E130 – kontaktní stín je vidět u kola i na obrubníku a po vypnutí zmizí', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|THREE\.TSL:/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto(gameUrl('/?debug&quality=high&adapt=0&ao=0&fog=0&paprsky=0&date=2026-07-15&hour=15'));
  await waitForGame(page);
  test.skip(!(await page.evaluate(() => !!window.__game.postfx.temporal)), 'Adaptér používá jiné vyhlazení.');
  const result = await page.evaluate(async () => {
    const g = window.__game,
      fx = g.postfx;
    window.__freeze(true);
    // Výřez kolem spodku zadního kola a hrany chodníku, potom samostatný chodník ve Veleslavínově.
    async function shaded(camera, target, region) {
      window.__view(...camera, ...target);
      const src = fx.scenePass.renderTarget,
        dst = fx.temporal.beautyNode.renderTarget;
      const rect = region.map((v, i) => Math.floor(v * (i % 2 ? src.height : src.width)));
      async function pixels(t) {
        const bytes = await g.renderer.readRenderTargetPixelsAsync(t, ...rect);
        return new Float16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
      }
      const [before, after] = await Promise.all([pixels(src), pixels(dst)]);
      let count = 0;
      for (let i = 0; i < before.length; i += 4) {
        if (before[i] - after[i] > 0.003) count++;
      }
      return count;
    }
    const car = [
      [-52, 1.52, 112.3],
      [-49.25, 0.93, 115.7],
      [0.48, 0.58, 0.13, 0.15],
    ];
    const curb = [
      [48.2, 0.3, -159.2],
      [26.5, -1.3, -163.1],
      [0.02, 0.54, 0.26, 0.18],
    ];
    const wheel = await shaded(...car);
    window.__setClock('2026-07-15', 10);
    const edge = await shaded(...curb);
    const toggle = document.getElementById('atmosphere-fx');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    return { wheel, edge, off: await shaded(...curb) };
  });
  expect(result.wheel, 'ztmavené pixely pod zadním kolem').toBeGreaterThan(500);
  expect(result.edge, 'ztmavené pixely u hrany chodníku').toBeGreaterThan(300);
  expect(result.off).toBe(0);
  expect(errors).toEqual([]);
});
