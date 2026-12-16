import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';
import { CROWD, openCrowdGame, placeCrowd, professionsReady } from './crowd.js';
import { crowdPolice } from '../../src/game/police-patrols.js';
import { PROFESSIONS } from '../../src/entities/character-profession.js';

const stops = [
  ['Lochotín', -800, -1533],
  ['Bory', -1215, 2771],
  ['Doubravka', 3274, -1374],
  ['Rokycany', 15701, 461],
  ['Hrádek', 19932, 4150],
  ['Dobřív', 22660, 3104],
  ['náměstí Republiky', 0, 0],
];

test('E93 – tři cesty do Dobříva a zpět uvolní prostředky všech dlaždic @dlouhy', async ({ page }, info) => {
  await page.goto(gameUrl('/?debug&seed=1729&quality=low&adapt=0&date=2026-11-09&hour=10'));
  await waitForGame(page);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.evaluate(() => window.__freeze(true));
  const samples = [];
  for (let round = 1; round <= 3; round++) {
    for (const [name, x, z] of stops) {
      await test.step('Kolo ' + round + ' · ' + name, async () => {
        await page.evaluate(
          ([x, z]) => {
            const g = window.__game;
            g.player.place(x, z, g.world.groundY(x, z));
            g.focus.x = x;
            g.focus.z = z;
          },
          [x, z],
        );
        await page.waitForFunction(
          ([x, z]) => {
            const g = window.__game,
              y = g.world.groundY(x, z);
            g.chunks.update(x, z, 430, 100, y);
            g.colliders.update(x, z);
            const count = g.colliders.tiles.size;
            g.colliders.update(x, z);
            g.lampBodies.step(g.clock.now, 100);
            const { chunks } = g;
            return (
              count === g.colliders.tiles.size &&
              !chunks.pending &&
              !chunks.heritage.fetching &&
              !g.world.structures?.loading &&
              !chunks.orthophoto?.requests &&
              [...chunks.chunks.values()].every((ch) => !ch.cityData)
            );
          },
          [x, z],
          { polling: 25 },
        );
        await page.evaluate(
          ([x, z]) => {
            const g = window.__game,
              y = g.world.heightAt(x, z);
            window.__view(x - 60, y + 60, z + 60, x, y + 10, z);
          },
          [x, z],
        );
      });
    }
    samples.push(
      await page.evaluate(() => {
        const { renderer, world, chunks, physics } = window.__game;
        let obstacles = 0;
        for (const cell of world.obstacles.values()) obstacles += cell.length / 3;
        return {
          geometry: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          bodies: physics.system.GetNumBodies(),
          tiles: chunks.chunks.size,
          obstacles,
          parts: world.breakables.visuals.size,
        };
      }),
    );
  }
  await info.attach('paměť po návratech', { body: JSON.stringify(samples, null, 2), contentType: 'application/json' });
  for (const [name, baseline] of Object.entries(samples[0])) {
    expect(Number.isFinite(baseline), name).toBe(true);
    expect(baseline, name).toBeGreaterThan(0);
    for (const [i, round] of samples.slice(1).entries())
      expect(
        Math.abs(round[name] - baseline),
        name + ' po kole ' + (i + 2) + ' · ' + JSON.stringify(samples),
      ).toBeLessThanOrEqual(baseline * 0.02);
  }
});

// E144, krok 10: realistické postavy (od kroku 11 výchozí hra). Geometrie postav v paměti (L1 a L2 všech podob
// složené při instalaci a mezipaměť L0) nejvýš 8 MB; telefon a nízká předvolba stáhnou jen poloviční atlas.
// Hra s davem běží v emulaci telefonu i v nízké předvolbě bez chyb v konzoli.
const ATLAS = /\/textures\/postavy\/(atlas(?:-pul)?)\.webp$/;
const MB = 1024 * 1024;

async function realisticCrowd(page, quality, phone) {
  const { errors, requests } = await openCrowdGame(page, quality);
  await page.waitForFunction(() => __game.player.mesh.material.userData.atlas?.value.name === 'postavy-atlas', null, {
    timeout: 60_000,
  });
  await placeCrowd(page, { count: CROWD[quality] });
  // herní smyčka s pohybem chodců a výběrem úrovní (2 s)
  const result = await page.evaluate(async () => {
    const g = __game;
    g.peds.timer = 0;
    for (let i = 0; i < 120; i++) g.update(1 / 60);
    g.render();
    await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    return {
      bytes: g.characterLod.geometryBytes(),
      install: { ...g.characterLod.install },
      lod: { ...g.characterLod.stats, levels: { ...g.characterLod.stats.levels } },
      peds: g.peds.peds.length,
    };
  });
  const atlases = requests.map((url) => url.match(ATLAS)?.[1]).filter(Boolean);
  console.log(quality, phone ? 'telefon' : 'počítač', JSON.stringify({ ...result, atlases }));
  return { errors, atlases, result };
}

for (const [quality, phone, atlas] of [
  ['high', false, 'atlas'],
  ['low', false, 'atlas-pul'],
  ['medium', true, 'atlas-pul'],
]) {
  const name = `E144 – realistické postavy (${quality}${phone ? ', telefon' : ''}): geometrie ≤ 8 MB, ${atlas}.webp, bez chyb`;
  test(name, { tag: '@webgpu' }, async ({ browser }) => {
    test.setTimeout(600_000);
    const context = await browser.newContext(
      phone
        ? { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 720 } },
    );
    const page = await context.newPage();
    const { errors, atlases, result } = await realisticCrowd(page, quality, phone);
    expect(errors).toEqual([]);
    expect(atlases).toEqual([atlas]);
    expect(result.install.shapes).toBe(41);
    expect(result.bytes).toBeGreaterThan(MB);
    expect(result.bytes).toBeLessThanOrEqual(8 * MB);
    if (quality === 'low') expect(result.lod.levels.L0).toBe(0);
    await context.close();
  });
}

// E145, krok 11: profese. Geometrie všech postav (chodci MakeHuman, všechny profese a pošťáci z ukázky
// ?profese=ukazka, policisté v davu a hlídky ze hry) nejvýš 10 MB. Telefon a nízká předvolba stáhnou
// poloviční atlas profesí, nízká nepoužije L0. Hra běží v emulaci telefonu i v nízké předvolbě bez chyb.
const PROFESSION_ATLAS = /\/textures\/postavy\/(atlas-profese(?:-pul)?)\.webp$/;

for (const [quality, phone, atlas] of [
  ['high', false, 'atlas-profese'],
  ['low', false, 'atlas-profese-pul'],
  ['medium', true, 'atlas-profese-pul'],
]) {
  const name = `E145 – profese (${quality}${phone ? ', telefon' : ''}): geometrie ≤ 10 MB, ${atlas}.webp, bez chyb`;
  test(name, { tag: '@webgpu' }, async ({ browser }) => {
    test.setTimeout(600_000);
    const context = await browser.newContext(
      phone
        ? { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 720 } },
    );
    const page = await context.newPage();
    const { errors, requests } = await openCrowdGame(page, quality, '&profese=ukazka');
    await page.waitForFunction(() => __game.player.mesh.material.userData.atlas?.value.name === 'postavy-atlas', null, {
      timeout: 60_000,
    });
    expect(await professionsReady(page)).toBe(true);
    await placeCrowd(page, { count: CROWD[quality], police: crowdPolice(CROWD[quality]) });
    const result = await page.evaluate(async () => {
      const g = __game;
      // herní smyčka s hlídkami a policisty u služeben (2 s)
      g.peds.timer = 0;
      for (let i = 0; i < 120; i++) g.update(1 / 60);
      g.render();
      await g.renderer.backend.device?.queue.onSubmittedWorkDone();
      return {
        bytes: g.characterLod.geometryBytes(),
        showcase: g.professions.showcase.length,
        levels: { ...g.characterLod.stats.levels },
        police: g.peds.peds.filter((p) => p.mesh.userData.geo?.profession).length,
      };
    });
    const atlases = requests.map((url) => url.match(PROFESSION_ATLAS)?.[1]).filter(Boolean);
    console.log(quality, phone ? 'telefon' : 'počítač', JSON.stringify({ ...result, atlases }));
    expect(errors).toEqual([]);
    expect(atlases).toEqual([atlas]);
    expect(result.showcase).toBe(PROFESSIONS.length + 2);
    expect(result.police).toBeGreaterThanOrEqual(4);
    expect(result.bytes).toBeLessThanOrEqual(10 * MB);
    if (quality === 'low') expect(result.levels.L0).toBe(0);
    await context.close();
  });
}
