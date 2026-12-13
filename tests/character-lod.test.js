// Úrovně podrobnosti realistických postav (E144, krok 10): hystereze, stropy předvoleb, hrdina,
// L0 až po atlasu, přepínač ?urovne-postav=0, fronta skládání L0 a mezipaměť LRU s počítáním odkazů.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three/webgpu';
import {
  L0Cache,
  L0_CACHE_LIMIT,
  LOD_CAPS,
  LOD_DISTANCE,
  LOD_INTERVAL,
  characterLevels,
  characterLodEnabled,
  levelForDistance,
} from '../src/entities/character-lod.js';
import { characterMaterials, loadCharacterAtlas } from '../src/entities/character-material.js';
import { MH_MODEL_URL, mhModelParts } from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import {
  characterGeometryBytes,
  characterInstallStats,
  characterLodStats,
  installCharacterModel,
  makePedMesh,
  releaseCharacterMesh,
  setCharacterLevel,
  updateCharacterLevels,
} from '../src/entities/models.js';

const peds = (distances, levels = []) => distances.map((distance, i) => ({ distance, level: levels[i] ?? 'L1' }));

test('E144 – hranice úrovní a hystereze: kmitání kolem hranice úroveň nepřepíná', () => {
  assert.equal(LOD_INTERVAL, 4);
  assert.deepEqual({ ...LOD_DISTANCE }, { l0In: 12, l0Out: 15, l1In: 40, l1Out: 48 });
  assert.equal(levelForDistance(11.9, 'L1'), 'L0');
  assert.equal(levelForDistance(12.5, 'L1'), 'L1');
  assert.equal(levelForDistance(14.9, 'L0'), 'L0');
  assert.equal(levelForDistance(15.1, 'L0'), 'L1');
  assert.equal(levelForDistance(39.9, 'L2'), 'L1');
  assert.equal(levelForDistance(45, 'L2'), 'L2');
  assert.equal(levelForDistance(47.9, 'L1'), 'L1');
  assert.equal(levelForDistance(48.1, 'L1'), 'L2');
  assert.equal(levelForDistance(5, 'L2'), 'L0');
  // chodec kmitá ±2 m kolem obou hranic: po prvním přepnutí zůstane na jedné úrovni
  for (const [center, low, high] of [
    [13, 'L0', 'L1'],
    [44, 'L1', 'L2'],
  ]) {
    let level = center < 20 ? 'L1' : 'L2';
    const seen = [];
    for (let i = 0; i < 40; i++) {
      const [out] = characterLevels(peds([center + 2 * Math.sin(i)], [level]), { quality: 'ultra' });
      level = out;
      seen.push(level);
    }
    const changes = seen.filter((l, i) => i > 0 && l !== seen[i - 1]).length;
    assert.ok(changes <= 1, `kolem ${center} m: ${seen.join(' ')}`);
    assert.ok([low, high].includes(level));
  }
});

test('E144 – stropy podle předvoleb, nejbližší mají přednost', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(LOD_CAPS).map(([q, c]) => [q, [c.L0, c.L1]])), {
    ultra: [4, 16],
    high: [4, 12],
    medium: [2, 8],
    low: [0, 4],
  });
  // 30 chodců ve vzdálenostech 1–30 m (všichni by chtěli L0 nebo L1), zamíchaní
  const distances = Array.from({ length: 30 }, (_, i) => ((i * 17) % 30) + 1);
  for (const [quality, caps] of Object.entries(LOD_CAPS)) {
    const out = characterLevels(peds(distances), { quality });
    const count = (level) => out.filter((l) => l === level).length;
    assert.equal(count('L0'), caps.L0, quality);
    assert.equal(count('L1'), caps.L1, quality);
    assert.equal(count('L2'), 30 - caps.L0 - caps.L1, quality);
    // každý na L0 je blíž než každý na L1 a ten blíž než každý na L2
    const far = (level) => Math.max(-1, ...distances.filter((_, i) => out[i] === level));
    const near = (level) => Math.min(99, ...distances.filter((_, i) => out[i] === level));
    assert.ok(far('L0') < near('L1') && far('L1') < near('L2'), quality);
  }
});

test('E144 – nízká předvolba nikdy nepoužije L0, hrdina má L0 mimo nízkou', () => {
  const actors = [{ distance: 3, level: 'L0', hero: true }, ...peds([1, 2, 4, 8], ['L0', 'L0', 'L0', 'L0'])];
  const low = characterLevels(actors, { quality: 'low' });
  assert.ok(!low.includes('L0'), low.join());
  assert.equal(low[0], 'L1');
  for (const quality of ['ultra', 'high', 'medium']) {
    const out = characterLevels(actors, { quality });
    assert.equal(out[0], 'L0', quality);
    // hrdina se do stropu chodců nepočítá
    assert.equal(out.slice(1).filter((l) => l === 'L0').length, LOD_CAPS[quality].L0, quality);
  }
  // hrdina i daleko od kamery (např. pohled z vrtulníku) zůstane L0
  assert.equal(characterLevels([{ distance: 200, hero: true }], { quality: 'high' })[0], 'L0');
});

test('E144 – L0 až po načtení atlasu a jen s texturami', () => {
  const actors = [{ distance: 3, hero: true }, ...peds([2, 5])];
  for (const options of [{ atlasReady: false }, { textures: false }]) {
    const out = characterLevels(actors, { quality: 'ultra', ...options });
    assert.deepEqual(out, ['L1', 'L1', 'L1'], JSON.stringify(options));
  }
  assert.deepEqual(characterLevels(actors, { quality: 'ultra' }), ['L0', 'L0', 'L0']);
});

test('E144 – přepínač ?urovne-postav=0 dá všem L1', () => {
  const get = (value) => (name) => (name === 'urovne-postav' ? value : null);
  assert.equal(characterLodEnabled(get(null)), true);
  assert.equal(characterLodEnabled(get('1')), true);
  assert.equal(characterLodEnabled(get('0')), false);
  const actors = [{ distance: 2, hero: true }, ...peds([1, 30, 100, 400])];
  assert.deepEqual(characterLevels(actors, { quality: 'ultra', enabled: false }), Array(5).fill('L1'));
  // výsledek jde do předaného pole stejné délky
  const out = ['x', 'y'];
  assert.equal(characterLevels(peds([100]), { quality: 'low' }, out), out);
  assert.deepEqual(out, ['L2']);
});

test('E144 – fronta skládá nejvýš jednu geometrii L0 za snímek', () => {
  const built = [];
  const cache = new L0Cache({ limit: 8, build: (key) => (built.push(key), { key }) });
  for (const key of [1, 2, 3, 2, 1]) cache.request(key);
  assert.deepEqual(cache.queue, [1, 2, 3]);
  assert.equal(cache.get(1), null);
  for (let frame = 1; frame <= 3; frame++) {
    cache.step();
    assert.equal(built.length, frame);
  }
  assert.equal(cache.step(), null);
  assert.deepEqual(built, [1, 2, 3]);
  assert.equal(cache.request(2), false, 'hotová geometrie se nezařadí znovu');
  assert.deepEqual(cache.get(2), { key: 2 });
});

test('E144 – mezipaměť LRU s počítáním odkazů: používané se nezahodí, nepoužívané od nejstarší', () => {
  assert.deepEqual({ ...L0_CACHE_LIMIT }, { ultra: 8, high: 8, medium: 4, low: 0 });
  const disposed = [];
  const cache = new L0Cache({ limit: 2, build: (key) => ({ key }), dispose: (g) => disposed.push(g.key) });
  for (const key of ['a', 'b']) {
    cache.request(key);
    cache.step();
  }
  cache.acquire('a');
  cache.acquire('a');
  cache.get('b'); // b je teď nejčerstvější, a nejstarší, ale používaná
  cache.request('c');
  cache.step();
  assert.deepEqual(disposed, ['b'], 'nad strop se zahodí nejstarší nepoužívaná (b), ne používaná a');
  assert.ok(cache.has('a') && cache.has('c'));
  cache.release('a');
  assert.ok(cache.has('a'), 'jeden odkaz ještě trvá');
  cache.request('d');
  cache.step();
  assert.deepEqual(disposed, ['b', 'c'], 'c byla nejstarší nepoužívaná');
  cache.release('a');
  assert.equal(cache.refs('a'), 0);
  assert.deepEqual([...cache.entries.keys()], ['a', 'd'], 've stropu zůstanou i nepoužívané');
  // strop 0 (nízká předvolba) zahodí nepoužívané, frontu vyprázdní a nic nesloží
  cache.request('e');
  cache.setLimit(0);
  assert.deepEqual(disposed, ['b', 'c', 'a', 'd']);
  assert.equal(cache.request('e'), false);
  assert.equal(cache.step(), null);
  assert.equal(cache.entries.size, 0);
  cache.release('zadny'); // neznámý klíč nevadí
});

test('E144 – realistické postavy: L1 a L2 při instalaci, L0 líně, výměna bez nových materiálů', async (t) => {
  const model = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
  const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
  t.mock.method(globalThis, 'fetch', async (url) => new Response(await readFile('public' + url)));
  try {
    installCharacterModel(e137, model, 'realisticka');
    assert.equal(characterInstallStats.shapes, 41, '40 podob chodců a hrdina');
    assert.ok(characterInstallStats.composeMs > 0 && characterInstallStats.tuningMs > 0);
    const { L0, L1 } = characterMaterials();
    const ped = makePedMesh(5);
    const hero = makePedMesh(0, true);
    const geo = ped.userData.geo;
    assert.deepEqual(Object.keys(geo.levels), ['L1', 'L2']);
    assert.equal(ped.geometry, geo.levels.L1);
    assert.equal(ped.userData.level, 'L1');
    // stejné rozložení atributů na všech úrovních: výměna nezakládá jinou pipeline
    const layout = (g) =>
      Object.entries(g.attributes).map(([name, a]) => [name, a.array.constructor.name, a.itemSize, a.normalized]);
    assert.deepEqual(layout(geo.levels.L2), layout(geo.levels.L1));
    assert.ok(geo.levels.L2.index.count / 3 <= 1000 && geo.levels.L1.index.count / 3 <= 2400);
    // L2: materiál L1 (UV v neutrální ploše atlasu), bez vrhání stínu
    assert.equal(setCharacterLevel(ped, 'L2'), 'L2');
    assert.equal(ped.geometry, geo.levels.L2);
    assert.equal(ped.material, L1);
    assert.equal(ped.castShadow, false);
    assert.equal(ped.receiveShadow, true);
    // bez atlasu L0 ne
    assert.equal(setCharacterLevel(ped, 'L0'), 'L1');
    assert.equal(ped.castShadow, true);
    assert.equal(
      await loadCharacterAtlas('pul', { decode: async () => ({ width: 1024, height: 1024, close() {} }) }),
      true,
    );
    // L0 až po složení: do té doby L1, fronta skládá jednu geometrii za snímek
    const camera = new THREE.Vector3(0, 1.6, 0);
    ped.position.set(5, 0, 0);
    hero.position.set(0, 0, 3);
    const peds = [{ mesh: ped }];
    const built = characterLodStats.built;
    updateCharacterLevels(peds, hero, camera);
    assert.equal(ped.userData.level, 'L1');
    assert.equal(hero.userData.level, 'L1');
    for (let frame = 0; frame < 2 * LOD_INTERVAL; frame++) updateCharacterLevels(peds, hero, camera);
    assert.equal(characterLodStats.built - built, 2, 'chodec a hrdina, každý jednou');
    assert.equal(ped.userData.level, 'L0');
    assert.equal(hero.userData.level, 'L0');
    assert.equal(ped.material, L0);
    assert.ok(ped.geometry.index.count / 3 <= 5000 && hero.geometry.index.count / 3 <= 6000);
    assert.deepEqual(layout(ped.geometry), layout(geo.levels.L1));
    assert.deepEqual(characterLodStats.levels, { L0: 2, L1: 0, L2: 0 });
    // daleko: L2; skrytá síť (pád) si úroveň nechá
    ped.position.set(60, 0, 0);
    hero.visible = false;
    hero.position.set(80, 0, 0);
    for (let frame = 0; frame < LOD_INTERVAL; frame++) updateCharacterLevels(peds, hero, camera);
    assert.equal(ped.userData.level, 'L2');
    assert.equal(hero.userData.level, 'L0');
    assert.ok(characterLodStats.maxMs < 5, 'logika úrovní ' + characterLodStats.maxMs + ' ms');
    // geometrie postav v paměti (L1 a L2 všech podob a mezipaměť L0) ≤ 8 MB
    const bytes = characterGeometryBytes();
    assert.ok(bytes > 1e6 && bytes <= 8 * 1024 * 1024, bytes + ' B');
    releaseCharacterMesh(hero);
    assert.equal(hero.userData.level, 'L1');
  } finally {
    await loadCharacterAtlas(null);
    installCharacterModel(null);
  }
});
