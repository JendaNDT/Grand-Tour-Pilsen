// Materiál realistických postav (E144, krok 9): výběr materiálu a atlasu podle úrovně, předvolby
// a přepínačů, vzorec barvy na CPU, neutrální textura a načtení atlasu s kontrolou otisku.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three/webgpu';
import {
  CHARACTER_ALPHA_TEST,
  CHARACTER_ATLAS,
  CHARACTER_ATLAS_SIDE,
  CHARACTER_GAIN,
  NEUTRAL_TEXEL,
  characterAtlasLoaded,
  characterAtlasReady,
  characterAtlasSize,
  characterAtlasTexture,
  characterColor,
  characterMaterial,
  characterMaterialSpec,
  characterMaterials,
  characterSwitches,
  loadCharacterAtlas,
  neutralCharacterTexture,
  professionMaterials,
} from '../src/entities/character-material.js';
import {
  MH_MODEL_URL,
  composeMh,
  linearToSrgb,
  mhModelParts,
  mhPalette,
  podobaChodce,
  podobaHrdiny,
  srgbToLinear,
} from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import {
  characterWarmupMeshes,
  installCharacterModel,
  makeFallenMesh,
  makePedMesh,
  mhMaterialSpec,
  modelLook,
} from '../src/entities/models.js';

const model = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const params = (search) => {
  const p = new URLSearchParams(search);
  return (name) => p.get(name);
};

test('velikost atlasu podle předvolby a telefonu', () => {
  for (const quality of ['ultra', 'high', 'medium']) assert.equal(characterAtlasSize(quality, false), 'plny', quality);
  assert.equal(characterAtlasSize('ultra', true), 'plny');
  assert.equal(characterAtlasSize('high', true), 'plny');
  assert.equal(characterAtlasSize('medium', true), 'pul');
  assert.equal(characterAtlasSize('low', false), 'pul');
  assert.equal(characterAtlasSize('low', true), 'pul');
  assert.deepEqual(CHARACTER_ATLAS, { plny: 'textures/postavy/atlas.webp', pul: 'textures/postavy/atlas-pul.webp' });
  const manifest = JSON.parse(readFileSync('public/graphics-manifest.json', 'utf8'));
  for (const path of Object.values(CHARACTER_ATLAS)) assert.ok(manifest.files[path], path + ' je v manifestu');
  assert.deepEqual(CHARACTER_ATLAS_SIDE, { plny: 2048, pul: 1024 });
});

test('přepínače ?textury-postav=0 a ?stiny-postav=0', () => {
  assert.deepEqual(characterSwitches(params('')), { textures: true, shadows: true });
  assert.deepEqual(characterSwitches(params('?postava=realisticka')), { textures: true, shadows: true });
  assert.deepEqual(characterSwitches(params('?textury-postav=0')), { textures: false, shadows: true });
  assert.deepEqual(characterSwitches(params('?stiny-postav=0')), { textures: true, shadows: false });
  assert.deepEqual(characterSwitches(params('?textury-postav=0&stiny-postav=0')), { textures: false, shadows: false });
  assert.deepEqual(characterSwitches(params('?textury-postav=1&stiny-postav=ano')), { textures: true, shadows: true });
});

test('výběr materiálu podle úrovně, atlasu a přepínačů', () => {
  const l0 = characterMaterialSpec('L0');
  assert.deepEqual(l0, {
    level: 'L0',
    material: 'L0',
    doubleSided: true,
    alphaTest: 0.5,
    castShadow: true,
    receiveShadow: true,
  });
  const l1 = { level: 'L1', material: 'L1', doubleSided: false, alphaTest: 0, castShadow: true, receiveShadow: true };
  assert.deepEqual(characterMaterialSpec('L1'), l1);
  assert.deepEqual(characterMaterialSpec('L2'), { ...l1, level: 'L2', castShadow: false });
  // L0 až po načtení atlasu a nikdy s ?textury-postav=0
  assert.deepEqual(characterMaterialSpec('L0', { atlasReady: false }), l1);
  assert.deepEqual(characterMaterialSpec('L0', { textures: false }), l1);
  assert.equal(characterMaterialSpec('L1', { shadows: false }).receiveShadow, false);
  assert.equal(characterMaterialSpec('L0', { shadows: false }).receiveShadow, false);
  assert.equal(characterMaterialSpec('L2', { shadows: false }).castShadow, false);

  const { L0, L1, atlas } = characterMaterials();
  assert.equal(characterMaterials().L0, L0, 'materiály jsou sdílené');
  assert.ok(L0.isMeshStandardNodeMaterial && L1.isMeshStandardNodeMaterial);
  assert.equal(L0.side, THREE.DoubleSide);
  assert.equal(L0.alphaTest, CHARACTER_ALPHA_TEST);
  assert.ok(L0.opacityNode, 'alfa atlasu (vlasy) jen na L0');
  assert.equal(L1.side, THREE.FrontSide);
  assert.equal(L1.alphaTest, 0);
  assert.equal(L1.opacityNode, null);
  assert.equal(L0.colorNode, L1.colorNode, 'stejné uzly');
  assert.equal(L0.roughnessNode, L1.roughnessNode);
  assert.ok(L0.metalnessNode && L0.metalness === 0);
  assert.equal(atlas.value.name, 'postavy-neutralni', 'do načtení neutrální textura');
  assert.equal(characterMaterial(l0), L0);
  assert.equal(characterMaterial(characterMaterialSpec('L2')), L1);
  assert.equal(characterMaterial(characterMaterialSpec('L0', { atlasReady: false })), L1);
});

test('vzorec barvy na CPU: atlas × vrchol (sRGB → lineární) × 2 × kalibrace', () => {
  assert.ok(CHARACTER_GAIN >= 0.4 && CHARACTER_GAIN <= 1.2);
  const close = (a, b, tolerance, label) =>
    a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${label}[${i}]: ${v} ≠ ${b[i]}`));
  // neutrální textura (128) vrátí barvu palety
  for (const hex of [0xf2b632, 0x2c3e5c, 0x3a3f45, 0xe8b98f]) {
    const srgb = [hex >> 16, (hex >> 8) & 255, hex & 255];
    const linear = srgb.map((c) => srgbToLinear(c / 255));
    close(characterColor(NEUTRAL_TEXEL, srgb, 1), linear, 0.004 * Math.max(...linear) + 1e-9, 'neutrální');
  }
  // šedý detail látky: 64 = poloviční, 255 skoro dvojnásobný jas
  close(characterColor([64, 64, 64], [255, 255, 255], 1), [0.502, 0.502, 0.502], 0.001, 'tmavý detail');
  close(characterColor([255, 255, 255], [128, 128, 128], 1), [0.432, 0.432, 0.432], 0.001, 'světlý detail');
  // průchozí plocha (oči): vrchol 0,5 lineární → barva je atlas
  const half = Math.round(linearToSrgb(0.5) * 255);
  close(
    characterColor([200, 90, 30], [half, half, half], 1),
    [200 / 255, 90 / 255, 30 / 255],
    0.006,
    'oči (vrchol 188 = 0,503)',
  );
  // kůže: atlas = poměr k průměrné kůži × 0,5
  const skin = [232, 185, 143];
  close(
    characterColor([96, 96, 96], skin, 1),
    skin.map((c) => srgbToLinear(c / 255) * 0.75),
    0.003,
    'kůže',
  );
  close(
    characterColor([128, 64, 255], [200, 100, 50]),
    characterColor([128, 64, 255], [200, 100, 50], 1).map((c) => c * CHARACTER_GAIN),
    1e-12,
    'kalibrace',
  );

  // composeMh s atlasem: oči nesou 0,5, ostatní vrcholy sRGB barvu palety a drsnost v alfě
  for (const podoba of [podobaHrdiny(), { ...podobaChodce(5), telefon: false }]) {
    const look = modelLook(podoba.hrdina ? 0 : 5, !!podoba.hrdina);
    const paleta = mhPalette(look.palette, podoba);
    const plain = composeMh(model, podoba, 'L1', paleta);
    const atlas = composeMh(model, podoba, 'L1', paleta, { atlas: true });
    let eyes = 0;
    for (let i = 0; i < atlas.color.length; i += 4) {
      if (atlas.color[i] !== plain.color[i] || atlas.color[i + 1] !== plain.color[i + 1]) {
        assert.deepEqual([...atlas.color.subarray(i, i + 3)], [half, half, half]);
        eyes++;
      }
      assert.equal(atlas.color[i + 3], plain.color[i + 3], 'drsnost');
    }
    const eyeMesh = Object.keys(atlas.ranges).find((name) => name.includes('oci') || name.startsWith('hrdina'));
    assert.ok(eyeMesh);
    assert.ok(eyes > 0, 'oči jsou průchozí');
    const roughness = new Set();
    for (let i = 3; i < atlas.color.length; i += 4) roughness.add(atlas.color[i]);
    assert.ok([...roughness].every((r) => r >= 0.2 * 255 - 1 && r <= 0.9 * 255 + 1));
  }
});

test('neutrální textura 1×1 a atlas mají stejné nastavení (výměna nezakládá pipeline)', () => {
  const neutral = neutralCharacterTexture();
  assert.ok(neutral.isDataTexture);
  assert.deepEqual([...neutral.image.data], [128, 128, 128, 255]);
  assert.equal(neutral.image.width, 1);
  assert.equal(neutral.image.height, 1);
  const atlas = characterAtlasTexture({ width: 2048, height: 2048 });
  for (const key of ['type', 'format', 'minFilter', 'magFilter', 'colorSpace', 'flipY', 'premultiplyAlpha', 'wrapS'])
    assert.equal(atlas[key], neutral[key], key);
  assert.equal(neutral.colorSpace, THREE.NoColorSpace, 'datová textura bez převodu barev');
  assert.equal(neutral.flipY, false);
});

function mockFetch(t, change = (url, bytes) => bytes) {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    const bytes = change(url, await readFile('public' + url));
    return bytes === null ? new Response('', { status: 404 }) : new Response(bytes);
  });
  return urls;
}

test('atlas se načte s kontrolou otisku; 404, cizí otisk a špatný rozměr nechají barvy palety', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const { atlas } = characterMaterials();
  const fake = (side) => async () => ({ width: side, height: side, close() {} });
  try {
    let urls = mockFetch(t, () => null);
    assert.equal(await loadCharacterAtlas('plny', { decode: fake(2048) }), false);
    assert.deepEqual(urls, ['/' + CHARACTER_ATLAS.plny]);
    assert.equal(atlas.value.name, 'postavy-neutralni');
    assert.equal(characterAtlasReady(), false);
    assert.equal(warnings.length, 1);

    t.mock.restoreAll();
    t.mock.method(console, 'warn', (message) => warnings.push(message));
    urls = mockFetch(t, (url, bytes) => {
      const copy = new Uint8Array(bytes);
      copy[copy.length - 50] ^= 1;
      return copy;
    });
    assert.equal(await loadCharacterAtlas('pul', { decode: fake(1024) }), false, 'cizí otisk');
    assert.equal(characterAtlasReady(), false);

    t.mock.restoreAll();
    t.mock.method(console, 'warn', (message) => warnings.push(message));
    urls = mockFetch(t);
    assert.equal(await loadCharacterAtlas('plny', { decode: fake(1024) }), false, 'rozměr');
    assert.equal(atlas.value.name, 'postavy-neutralni');
    assert.equal(warnings.length, 3);

    // poloviční atlas s platným otiskem
    urls.length = 0;
    assert.equal(await loadCharacterAtlas('pul', { decode: fake(1024) }), true);
    assert.deepEqual(urls, ['/' + CHARACTER_ATLAS.pul]);
    assert.equal(atlas.value.name, 'postavy-atlas');
    assert.equal(atlas.value.image.width, 1024);
    assert.equal(characterAtlasReady(), true);
    assert.equal(characterAtlasLoaded(), 'pul');
    // stejná velikost se nestahuje znovu
    assert.equal(await loadCharacterAtlas('pul', { decode: fake(1024) }), true);
    assert.equal(urls.length, 1);

    // ?textury-postav=0: nic se nestahuje, neutrální textura
    urls.length = 0;
    assert.equal(await loadCharacterAtlas(null), false);
    assert.equal(urls.length, 0);
    assert.equal(atlas.value.name, 'postavy-neutralni');
    assert.equal(characterAtlasReady(), false);
    assert.equal(warnings.length, 3);
  } finally {
    await loadCharacterAtlas(null);
  }
});

test('realistické postavy mají sdílený materiál, přijímají stín a zahřívají obě pipeline', () => {
  try {
    installCharacterModel(e137, null, 'stylizovana');
    const old = makePedMesh(3);
    assert.ok(old.material.isMeshLambertMaterial, 'E137 beze změny');
    assert.equal(old.receiveShadow, false);
    assert.equal(old.castShadow, true);
    assert.deepEqual(characterWarmupMeshes(), []);

    installCharacterModel(e137, model, 'realisticka');
    const { L0, L1 } = characterMaterials();
    assert.deepEqual(mhMaterialSpec('L0').material, 'L1', 'bez atlasu L0 ne');
    for (const mesh of [makePedMesh(3), makePedMesh(12), makePedMesh(0, true)]) {
      assert.equal(mesh.material, L1);
      assert.equal(mesh.receiveShadow, true);
      assert.equal(mesh.castShadow, true);
      assert.equal(mesh.geometry.groups.length, 0, 'jedno volání na průchod');
      const fall = makeFallenMesh(mesh);
      const skinned = fall.children[0].children.find((child) => child.isSkinnedMesh);
      assert.equal(skinned.material, L1);
      assert.equal(skinned.receiveShadow, true);
    }
    // E145: s profesemi (výchozí, bez ?profese=0) se zahřejí i jejich materiály se stejnými uzly.
    const warm = characterWarmupMeshes();
    const profese = professionMaterials();
    assert.deepEqual(
      warm.map((mesh) => mesh.material),
      [L0, L1, profese.L0, profese.L1],
    );
    assert.ok(warm.every((mesh) => mesh.isSkinnedMesh && mesh.receiveShadow && mesh.castShadow && !mesh.frustumCulled));
  } finally {
    installCharacterModel(null);
  }
});
