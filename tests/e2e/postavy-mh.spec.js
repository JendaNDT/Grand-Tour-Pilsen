import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

// E144, krok 7 (od kroku 11 výchozí): realistické postavy z MakeHuman. ?postava=stylizovana vrátí model
// E137 a nový model nestahuje; bez modelu MakeHuman nastoupí E137.

const MH = /\/models\/postavy-mh\.glb$/;

async function start(page, query = '') {
  const errors = [],
    requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(gameUrl(`/?debug&adapt=0&quality=low&view=350&hour=10${query}`));
  await waitForGame(page);
  await page.locator('#btn-play').click();
  await page.evaluate(() => {
    __freeze(true);
    __step(1 / 60);
  });
  return { errors, requests };
}

// Hráč, chodec vedle něj a jeho pád: kosti, model a počet dílů padající postavy.
function inspect(page) {
  return page.evaluate(async () => {
    const g = __game,
      p = g.player;
    const ped = g.peds.spawnAt(p.x + 4, p.z + 1, 0);
    for (let i = 0; i < 20; i++) g.update(1 / 60);
    g.render();
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    const describe = (mesh) => ({
      mh: mesh.userData.geo.mh === true,
      model: mesh.userData.geo.model === true,
      bones: mesh.skeleton.bones.map((bone) => bone.name),
      panev: mesh.userData.geo.kostra.body.panev,
      triangles: mesh.geometry.index.count / 3,
    });
    const result = { player: describe(p.mesh), ped: describe(ped.mesh) };
    g.falls.start(ped, 1.5, 1, -0.5);
    const fall = g.falls.active.get(ped);
    result.fallChildren = fall?.mesh.children.length ?? -1;
    for (let i = 0; i < 30; i++) g.update(1 / 60);
    g.render();
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    return result;
  });
}

test(
  'E144 – s ?postava=stylizovana má hra postavy E137 a model MakeHuman nestahuje',
  { tag: '@webgpu' },
  async ({ page }) => {
    // do kroku 10 výchozí hra; od kroku 11 jsou výchozí realistické postavy a E137 vrací ?postava=stylizovana
    const { errors, requests } = await start(page, '&postava=stylizovana');
    const result = await inspect(page);
    expect(requests.some((url) => MH.test(url))).toBe(false);
    expect(result.player.mh).toBe(false);
    expect(result.player.model).toBe(true);
    expect(result.player.panev).toEqual([0, 0.91, 0]);
    expect(result.player.bones).toHaveLength(12);
    expect(result.fallChildren).toBe(11);
    expect(errors).toEqual([]);
  },
);

test('E144 – výchozí hra má realistické postavy bez chyb', { tag: '@webgpu' }, async ({ page }) => {
  // do kroku 10 jen s ?postava=realisticka, od kroku 11 výchozí
  // ?urovne-postav=0: všichni na L1 (úrovně podrobnosti od kroku 10 hlídá budget-chodci.spec.js)
  const { errors, requests } = await start(page, '&urovne-postav=0');
  const result = await inspect(page);
  expect(requests.some((url) => MH.test(url))).toBe(true);
  for (const who of [result.player, result.ped]) {
    expect(who.mh).toBe(true);
    expect(who.bones).toHaveLength(12);
    expect(who.bones.at(-1)).toBe('telefon');
    expect(who.panev[2]).not.toBe(0);
  }
  // všichni na úrovni L1: hrdina 1 908 trojúhelníků (do kroku 10 1 934), chodec nejvýš 2 400
  expect(result.player.triangles).toBe(1908);
  expect(result.ped.triangles).toBeLessThanOrEqual(2400);
  expect(result.fallChildren).toBe(11);
  expect(errors).toEqual([]);
});

test('E144 – bez modelu MakeHuman nastoupí postavy E137', { tag: '@webgpu' }, async ({ page }) => {
  await page.route(MH, (route) => route.fulfill({ status: 404, body: '' }));
  const warnings = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
  });
  // výchozí styl (do kroku 10 s ?postava=realisticka)
  const { errors } = await start(page);
  const result = await inspect(page);
  expect(result.player.mh).toBe(false);
  expect(result.player.model).toBe(true);
  expect(result.player.panev).toEqual([0, 0.91, 0]);
  expect(result.ped.model).toBe(true);
  expect(result.fallChildren).toBe(11);
  expect(warnings.some((text) => text.includes('postavy-mh.glb'))).toBe(true);
  // 404 hlásí prohlížeč jako chybu načtení prostředku; jiné chyby být nesmějí
  expect(errors.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
});
