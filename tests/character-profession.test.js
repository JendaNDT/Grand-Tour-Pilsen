// Profese z Rocketboxu ve hře (E145, krok 7): kontrola public/models/postavy-profese.glb a odmítnutí
// podvržených souborů, skládání všech profesí a úrovní bez NaN, pošťák s brašnou, přepínače a náhrady,
// atlas profesí, úrovně ve sdílené mezipaměti L0, nízká předvolba bez L0 a ukázka ?profese=ukazka.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three/webgpu';
import {
  MH_LEVELS,
  MH_MODEL_URL,
  POSTA_VARIANTS,
  composeMh,
  mhModelParts,
  mhPalette,
  podobaPostaka,
  srgbToLinear,
} from '../src/entities/character-mh.js';
import {
  PROFESSIONS,
  PROFESSION_CAPS,
  PROFESSION_HALF,
  PROFESSION_MODEL_URL,
  PROFESSION_ROLES,
  composeProfession,
  professionMode,
  professionModelProblem,
  professionRole,
  professionSkeleton,
  showcaseLayout,
  validProfessionModel,
  withPostBags,
} from '../src/entities/character-profession.js';
import {
  CHARACTER_GAIN,
  PROFESSION_ATLAS,
  PROFESSION_NEUTRAL_TEXEL,
  characterAtlasTexture,
  loadProfessionAtlas,
  neutralCharacterTexture,
  neutralProfessionTexture,
  professionAtlasLoaded,
  professionAtlasReady,
  professionAtlasSize,
  professionAtlasTexture,
  professionMaterials,
} from '../src/entities/character-material.js';
import { L0_CACHE_LIMIT, LOD_INTERVAL, L0Cache, characterLevels } from '../src/entities/character-lod.js';
import { CHARACTER_MODEL_URL, CHARACTER_SLOTS, characterModelParts } from '../src/entities/character-model.js';
import { PART_NAMES, SKELETON_POINTS, poseTuning } from '../src/entities/character-skeleton.js';
import { characterPose } from '../src/entities/character-pose.js';
import {
  characterLodStats,
  installCharacterModel,
  installProfessionModel,
  makeFallenMesh,
  makePedMesh,
  makePostaMesh,
  makeProfessionMesh,
  modelLook,
  professionsActive,
  removeCharacterMesh,
  addCharacterMesh,
  setCharacterLevel,
  updateCharacterLevels,
} from '../src/entities/models.js';
import { graphicAssetSha256 } from '../src/world/graphic-asset.js';
import { loadProfessionModel } from '../src/data.js';
import { removeShowcase, startProfessions } from '../src/game/professions.js';

const raw = readFileSync('public/' + PROFESSION_MODEL_URL);
const model = mhModelParts(raw);
const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const params = (search) => {
  const p = new URLSearchParams(search);
  return (name) => p.get(name);
};

/** Kopie modelu, ve které change(model) smí měnit sítě a extras bez vlivu na sdílený model. */
function altered(change, source = model) {
  const meshes = new Map(
    [...source.meshes].map(([name, mesh]) => [
      name,
      {
        attributes: Object.fromEntries(
          Object.entries(mesh.attributes).map(([key, a]) => [key, { data: a.data.slice(), format: a.format }]),
        ),
        index: mesh.index && { data: mesh.index.data.slice(), format: mesh.index.format },
      },
    ]),
  );
  const copy = { extras: structuredClone(source.extras), meshes };
  change(copy);
  return copy;
}

test('model profesí z public/ projde kontrolou proti modelu MakeHuman a manifestu vydání', () => {
  assert.equal(professionModelProblem(model, mh, graphicAssetSha256), '');
  assert.ok(validProfessionModel(model, mh, graphicAssetSha256));
  assert.deepEqual([...PROFESSIONS].sort(), Object.keys(model.extras.profese).sort());
  for (const [role, ids] of Object.entries(PROFESSION_ROLES))
    for (const id of ids) {
      assert.equal(professionRole(id), role);
      assert.equal(model.extras.profese[id].role, role);
    }
  assert.equal(professionRole('hasic'), null);
  // atlas v GLB je ten z manifestu vydání
  for (const [file, path] of Object.entries({
    'atlas-profese.webp': PROFESSION_ATLAS.plny,
    'atlas-profese-pul.webp': PROFESSION_ATLAS.pul,
  }))
    assert.equal(model.extras.atlas.soubory[file], graphicAssetSha256(path));
});

test('podvržené a poškozené soubory model profesí odmítne', () => {
  const cases = [
    ['chybí síť', (m) => m.meshes.delete('profese-ridic-L1')],
    ['chybí síť', (m) => m.meshes.delete('kus-brasna-zena-L2')],
    ['typ', (m) => (m.meshes.get('profese-delnik2-L0').attributes.POSITION.format = 'f32x3')],
    ['typ', (m) => (m.meshes.get('profese-policistka-L2').attributes.COLOR_0.format = 'u8x4')],
    ['index mimo rozsah', (m) => (m.meshes.get('profese-delnice-L1').index.data[7] = 60000)],
    ['součet vah', (m) => (m.meshes.get('profese-policista1-L0').attributes.WEIGHTS_0.data[0] ^= 1)],
    ['kost', (m) => (m.meshes.get('profese-ridicka-L2').attributes.JOINTS_0.data[0] = 11)],
    ['nulová normála', (m) => m.meshes.get('profese-delnik3-L1').attributes.NORMAL.data.fill(0, 0, 4)],
    ['počty v extras', (m) => (m.extras.profese.delnik4.urovne.L2.trojuhelniku += 1)],
    ['rozsah materiálu', (m) => (m.extras.profese.policista2.urovne.L1.materialy[1].vrcholy[0] += 1)],
    ['rozsah materiálu', (m) => (m.extras.profese.policista2.urovne.L0.materialy[0].drsnost = 2)],
    ['nepokrývají', (m) => m.extras.profese.ridic.urovne.L0.materialy.pop()],
    ['kostra', (m) => (m.extras.profese.delnik1.kostra.koleno1 = [0, NaN, 0])],
    ['díly', (m) => delete m.extras.profese.ridicka.dily.hlava],
    ['výška', (m) => (m.extras.profese.policistka.vyska = 2.3)],
    ['role', (m) => (m.extras.profese.ridic.role = 'policie')],
    ['seznam profesí', (m) => delete m.extras.profese.delnice],
    ['verze', (m) => (m.extras.verze = 'rb-0')],
    ['díly', (m) => m.extras.dily.reverse()],
    ['otisk atlasu', (m) => (m.extras.atlas.soubory['atlas-profese.webp'] = '0'.repeat(64))],
    ['atlas profesí', (m) => (m.extras.atlas.vyska = 2048)],
    ['jinému atlasu', (m) => (m.extras.atlas_mh.otisk = 'abc')],
    ['vazba mimo tělo', (m) => (m.meshes.get('kus-brasna-muz-L0').attributes._TROJ.data[3] = 65000)],
    ['maska skrytí', (m) => (m.extras.kusy['brasna-zena'].urovne.L1.skryti_pocet += 1)],
    ['kus brasna-muz', (m) => (m.extras.kusy['brasna-muz'].pohlavi = 'zena')],
  ];
  for (const [message, change] of cases) {
    const problem = professionModelProblem(altered(change), mh, graphicAssetSha256);
    assert.ok(problem.includes(message), `${message}: ${problem}`);
  }
  // nad stropem trojúhelníků: síť L2 se zdvojenými indexy
  const big = altered((m) => {
    const mesh = m.meshes.get('profese-ridic-L2');
    const index = new Uint16Array(mesh.index.data.length * 2);
    index.set(mesh.index.data);
    index.set(mesh.index.data, mesh.index.data.length);
    mesh.index.data = index;
    m.extras.profese.ridic.urovne.L2.trojuhelniku = index.length / 3;
  });
  assert.match(professionModelProblem(big, mh, graphicAssetSha256), /nad stropem/);
  assert.ok(!validProfessionModel(null, mh));
  assert.ok(!validProfessionModel(model, null));
  assert.ok(!validProfessionModel(mh, mh), 'model MakeHuman není model profesí');
  assert.ok(!validProfessionModel(e137, mh));
  assert.throws(() => mhModelParts(raw.subarray(0, 4000)));
});

test('10 profesí × 3 úrovně se složí bez NaN, ve stropech a se stejným rozložením atributů jako chodci', () => {
  const layout = (c) =>
    ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight', 'index'].map((key) => c[key].constructor.name);
  const reference = layout(
    composeMh(mh, { ...podobaPostaka(0), doplnek: '' }, 'L1', mhPalette(modelLook(0).palette, podobaPostaka(0))),
  );
  const [nu, nv] = model.extras.atlas.neutralni.map((c) => Math.round(c * 65535));
  for (const id of PROFESSIONS) {
    const info = model.extras.profese[id];
    for (const level of MH_LEVELS) {
      const c = composeProfession(model, id, level);
      const name = `${id} ${level}`;
      assert.deepEqual(layout(c), reference, name);
      const count = c.position.length / 3;
      assert.equal(c.triangles, info.urovne[level].trojuhelniku, name);
      assert.ok(c.triangles <= PROFESSION_CAPS[level], name);
      assert.ok(c.position.every(Number.isFinite) && c.normal.every(Number.isFinite), name + ' NaN');
      let top = 0;
      for (let i = 0; i < count; i++) {
        top = Math.max(top, c.position[3 * i + 1]);
        const l = Math.hypot(c.normal[3 * i], c.normal[3 * i + 1], c.normal[3 * i + 2]);
        assert.ok(Math.abs(l - 1) < 1e-5, name + ' normála');
        const w = c.skinWeight;
        assert.equal(w[4 * i] + w[4 * i + 1] + w[4 * i + 2] + w[4 * i + 3], 255, name + ' váhy');
        for (let k = 0; k < 4; k++) assert.ok(w[4 * i + k] === 0 || c.skinIndex[4 * i + k] < PART_NAMES.length);
      }
      assert.ok(Math.abs(top - info.vyska) < 0.02, `${name}: temeno ${top} proti výšce ${info.vyska}`);
      for (let i = 0; i < c.index.length; i++) assert.ok(c.index[i] < count);
      // barva a drsnost: L0 a L1 lineárně 0,5, L2 barva stěny a UV neutrální plochy atlasu
      const roughness = new Set(info.urovne[level].materialy.map((m) => Math.round(m.drsnost * 255)));
      for (let i = 0; i < count; i++) {
        assert.ok(roughness.has(c.color[4 * i + 3]), name + ' drsnost');
        if (level === 'L2') {
          assert.equal(c.uv[2 * i], nu);
          assert.equal(c.uv[2 * i + 1], nv);
        } else assert.deepEqual([...c.color.subarray(4 * i, 4 * i + 3)], [188, 188, 188]);
      }
    }
  }
  assert.equal(PROFESSION_HALF, 188);
  assert.ok(Math.abs(srgbToLinear(PROFESSION_HALF / 255) - 0.5) < 0.003);
  assert.throws(() => composeProfession(model, 'hasic', 'L1'), /neznámá profese/);
  assert.throws(() => composeProfession(model, 'ridic', 'L3'), /neznámá úroveň/);
});

test('kostra profesí: tabulka ve tvaru character-skeleton.js a póza v klidu i v chůzi bez NaN', () => {
  for (const id of PROFESSIONS) {
    const kostra = professionSkeleton(model, id);
    assert.equal(professionSkeleton(model, id), kostra, 'jedna tabulka pro model a profesi');
    assert.ok(Object.isFrozen(kostra.body));
    assert.deepEqual(Object.keys(kostra.body).sort(), [...SKELETON_POINTS].sort());
    assert.deepEqual(Object.keys(kostra.dily), PART_NAMES);
    const tuning = poseTuning(kostra);
    for (const state of [
      { speed: 0, phase: 0, time: 3, idle: 5, grounded: true, calm: 1, seed: 1 },
      { speed: 1.4, phase: 2, time: 3, idle: 0, grounded: true, calm: 1, seed: 2 },
    ]) {
      const pose = characterPose(state, true, tuning);
      for (const [joint, angles] of Object.entries(pose.joints)) assert.ok(angles.every(Number.isFinite), id + joint);
      assert.ok(Object.values(pose.root).every(Number.isFinite));
    }
  }
});

test('pošťák: brašna z modelu profesí se složí ke všem 24 variantám bez NaN, model MakeHuman se nemění', () => {
  const kusy = Object.keys(mh.extras.kusy).length,
    meshes = mh.meshes.size;
  const posta = withPostBags(mh, model);
  assert.equal(Object.keys(mh.extras.kusy).length, kusy);
  assert.equal(mh.meshes.size, meshes);
  assert.equal(posta.meshes.size, meshes + 6);
  for (let v = 0; v < POSTA_VARIANTS; v++) {
    const podoba = podobaPostaka(v);
    const look = modelLook(v, false, 'posta');
    for (const level of MH_LEVELS) {
      const c = composeMh(posta, podoba, level, mhPalette(look.palette, podoba), { atlas: true });
      assert.ok(c.position.every(Number.isFinite), `${v} ${level}`);
      const bag = c.ranges[`kus-${podoba.doplnek}-${level}`];
      assert.ok(bag && bag[1] > 0, `${v} ${level}: brašna`);
      // brašna má barvu palety posta (skupina batoh)
      const i = bag[0];
      const batoh = look.palette[CHARACTER_SLOTS.indexOf('batoh')];
      assert.ok(Math.abs(srgbToLinear(c.color[4 * i] / 255) - batoh[0]) < 0.01);
    }
  }
});

test('přepínače: profese výchozí, ?profese=0, ?profese=ukazka a styly bez MakeHuman je vypnou', () => {
  assert.equal(professionMode(params('')), 'zapnuto');
  assert.equal(professionMode(params('?profese=1')), 'zapnuto');
  assert.equal(professionMode(params('?profese=ukazka')), 'ukazka');
  assert.equal(professionMode(params('?profese=0')), 'vypnuto');
  assert.equal(professionMode(params('?postava=stylizovana')), 'vypnuto');
  assert.equal(professionMode(params('?postava=puvodni&profese=ukazka')), 'vypnuto');
  assert.equal(professionMode(params('?modely=0')), 'vypnuto');
  // atlas profesí: telefon v každé předvolbě a nízká poloviční
  assert.equal(professionAtlasSize('ultra', false), 'plny');
  assert.equal(professionAtlasSize('medium', false), 'plny');
  assert.equal(professionAtlasSize('low', false), 'pul');
  assert.equal(professionAtlasSize('high', true), 'pul');
});

test('ukázka: řada napříč pohledem hrdiny, 4 m před ním, čelem k němu', () => {
  const yaw = 0.7;
  const places = showcaseLayout(10, -20, yaw, 12);
  assert.equal(places.length, 12);
  const forward = [Math.sin(yaw), Math.cos(yaw)];
  for (const [i, p] of places.entries()) {
    const dx = p.x - 10,
      dz = p.z + 20;
    assert.ok(Math.abs(dx * forward[0] + dz * forward[1] - 4) < 1e-9, 'vzdálenost před hrdinou');
    assert.ok(Math.abs(p.yaw - yaw - Math.PI) < 1e-12, 'čelem k hrdinovi');
    if (i) assert.ok(Math.abs(Math.hypot(p.x - places[i - 1].x, p.z - places[i - 1].z) - 1) < 1e-9);
  }
  const middle = places.reduce((sum, p) => [sum[0] + p.x / 12, sum[1] + p.z / 12], [0, 0]);
  assert.ok(Math.abs(middle[0] - (10 + 4 * forward[0])) < 1e-9 && Math.abs(middle[1] - (-20 + 4 * forward[1])) < 1e-9);
});

test('atlas profesí v sRGB: neutrální 188 a atlas mají stejné nastavení, chyby nechají barvy L2', async (t) => {
  const neutral = neutralProfessionTexture();
  assert.deepEqual([...neutral.image.data], [...PROFESSION_NEUTRAL_TEXEL]);
  const atlas = professionAtlasTexture({ width: 2048, height: 1920 });
  for (const key of ['type', 'format', 'minFilter', 'magFilter', 'colorSpace', 'flipY', 'premultiplyAlpha', 'wrapS'])
    assert.equal(atlas[key], neutral[key], key);
  assert.equal(atlas.colorSpace, THREE.SRGBColorSpace);
  // atlas chodců zůstává datový
  assert.equal(characterAtlasTexture({ width: 2048, height: 2048 }).colorSpace, THREE.NoColorSpace);
  assert.equal(neutralCharacterTexture().colorSpace, THREE.NoColorSpace);
  // stejná kalibrace jako chodci: neutrální plocha 188 sRGB je lineárně 0,5
  const { L0, L1, gain } = professionMaterials();
  assert.equal(gain.value, 2 * CHARACTER_GAIN);
  assert.equal(L0.side, THREE.DoubleSide);
  assert.equal(L1.side, THREE.FrontSide);
  assert.equal(L0.name, 'profese-L0');

  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const fake = (width, height) => async () => ({ width, height, close() {} });
  const urls = [];
  let broken = null;
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    if (broken === '404') return new Response('', { status: 404 });
    const bytes = new Uint8Array(await readFile('public' + url));
    if (broken === 'otisk') bytes[bytes.length - 50] ^= 1;
    return new Response(bytes);
  });
  try {
    broken = '404';
    assert.equal(await loadProfessionAtlas('plny', { decode: fake(2048, 1920) }), false);
    broken = 'otisk';
    assert.equal(await loadProfessionAtlas('pul', { decode: fake(1024, 960) }), false);
    broken = null;
    assert.equal(await loadProfessionAtlas('plny', { decode: fake(2048, 2048) }), false, 'rozměr');
    assert.equal(professionAtlasReady(), false);
    assert.equal(warnings.length, 3);
    assert.ok(warnings.every((w) => /Atlas profesí/.test(w)));
    urls.length = 0;
    assert.equal(await loadProfessionAtlas('pul', { decode: fake(1024, 960) }), true);
    assert.deepEqual(urls, ['/' + PROFESSION_ATLAS.pul]);
    assert.equal(professionAtlasReady(), true);
    assert.equal(professionAtlasLoaded(), 'pul');
    assert.equal(professionMaterials().atlas.value.name, 'profese-atlas');
  } finally {
    await loadProfessionAtlas(null);
  }
  assert.equal(professionMaterials().atlas.value.name, 'profese-neutralni');
});

test('načtení modelu profesí: platný soubor, 404 a cizí otisk bez chyby (jen varování)', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const errors = [];
  t.mock.method(console, 'error', (message) => errors.push(message));
  const serve = (change) => async (url) => {
    const bytes = change(new Uint8Array(await readFile('public' + url.replace(/^\//, '/'))));
    return bytes === null ? new Response('', { status: 404 }) : new Response(bytes);
  };
  const loaded = await loadProfessionModel(
    serve((b) => b),
    '/',
  );
  assert.equal(professionModelProblem(loaded, mh, graphicAssetSha256), '');
  assert.equal(
    await loadProfessionModel(
      serve(() => null),
      '/',
    ),
    null,
  );
  assert.equal(
    await loadProfessionModel(
      serve((b) => {
        b[b.length - 10] ^= 1;
        return b;
      }),
      '/',
    ),
    null,
  );
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every((w) => w.includes(PROFESSION_MODEL_URL)));
  assert.equal(errors.length, 0);
});

test('náhrady: bez modelu MakeHuman, bez souboru a s vadným modelem profese chybí a hra jede dál', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  try {
    // styl E137: profese se neinstalují
    installCharacterModel(e137, null, 'stylizovana');
    assert.equal(installProfessionModel(model), false);
    assert.equal(professionsActive(), false);
    assert.equal(makeProfessionMesh('policista1'), null);
    assert.equal(makePostaMesh(0), null);
    let loads = 0;
    const game = {};
    assert.equal(await startProfessions(game, { mode: 'zapnuto', load: async () => (loads++, model) }), false);
    assert.equal(loads, 0, 'bez MakeHuman se nic nestahuje');
    assert.equal(game.professions.state, 'vypnuto');

    installCharacterModel(e137, mh, 'realisticka');
    // ?profese=0: nic se nestahuje
    assert.equal(await startProfessions(game, { mode: 'vypnuto', load: async () => (loads++, model) }), false);
    assert.equal(loads, 0);
    // chybějící soubor (loader vrátí null) a vadný model
    assert.equal(await startProfessions(game, { mode: 'zapnuto', load: async () => null }), false);
    assert.equal(game.professions.state, 'chyba');
    const bad = altered((m) => (m.extras.verze = 'rb-0'));
    assert.equal(installProfessionModel(bad), false);
    assert.equal(professionsActive(), false);
    assert.match(warnings.at(-1), /Vynechávám model profesí · verze/);
    // chodci jsou dál realističtí
    assert.ok(makePedMesh(3).userData.geo.mh);
  } finally {
    installCharacterModel(null);
  }
});

test('profese ve hře: L2 do načtení atlasu, pak L1, L0 líně ve sdílené mezipaměti, pád s 11 díly', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => new Response(await readFile('public' + url)));
  try {
    installCharacterModel(e137, mh, 'realisticka');
    assert.equal(installProfessionModel(model), true);
    await loadProfessionAtlas(null); // atlas zatím není
    const { L0, L1 } = professionMaterials();
    const officer = makeProfessionMesh('policistka');
    const geo = officer.userData.geo;
    assert.equal(geo.profession, 'policistka');
    assert.equal(geo.role, 'policie');
    // policisté nemají telefon (chodci ho berou z geo.look.phone) a kostru mají z tabulky profese
    assert.equal(!!geo.look?.phone, false);
    assert.equal(geo.kostra, professionSkeleton(model, 'policistka'));
    assert.equal(geo.tuning, poseTuning(geo.kostra));
    assert.equal(officer.userData.level, 'L2', 'bez atlasu barvy stěn L2');
    assert.equal(officer.geometry, geo.levels.L2);
    assert.equal(officer.material, L1);
    assert.equal(setCharacterLevel(officer, 'L0'), 'L2');
    assert.equal(officer.skeleton.bones.length, PART_NAMES.length + 1, '11 dílů a kost telefonu');
    assert.equal(makeProfessionMesh('hasic'), null);
    // tatáž geometrie pro dvě sítě stejné profese
    assert.equal(makeProfessionMesh('policistka').userData.geo, geo);

    assert.equal(
      await loadProfessionAtlas('pul', { decode: async () => ({ width: 1024, height: 960, close() {} }) }),
      true,
    );
    assert.equal(setCharacterLevel(officer, 'L1'), 'L1');
    assert.equal(officer.geometry, geo.levels.L1);
    assert.equal(officer.material, L1);
    // L0 až po složení ve sdílené mezipaměti; vyžaduje i atlas chodců (výběr úrovní je společný)
    const { loadCharacterAtlas } = await import('../src/entities/character-material.js');
    await loadCharacterAtlas('pul', { decode: async () => ({ width: 1024, height: 1024, close() {} }) });
    const camera = new THREE.Vector3(0, 1.6, 0);
    officer.position.set(4, 0, 0);
    const pedestrian = makePedMesh(6);
    pedestrian.position.set(5, 0, 0);
    addCharacterMesh(officer);
    const built = characterLodStats.built;
    for (let frame = 0; frame < 3 * LOD_INTERVAL; frame++) updateCharacterLevels([{ mesh: pedestrian }], null, camera);
    assert.equal(characterLodStats.built - built, 2, 'profese a chodec, každý jednou');
    assert.equal(officer.userData.level, 'L0');
    assert.equal(officer.material, L0);
    assert.ok(officer.geometry.index.count / 3 <= PROFESSION_CAPS.L0);
    assert.equal(pedestrian.userData.level, 'L0');
    // pád: skupina s 11 potomky a materiálem profese
    const fall = makeFallenMesh(officer);
    assert.equal(fall.children.length, PART_NAMES.length);
    // daleko L2, odebrání uvolní L0
    officer.position.set(70, 0, 0);
    for (let frame = 0; frame < LOD_INTERVAL; frame++) updateCharacterLevels([], null, camera);
    assert.equal(officer.userData.level, 'L2');
    officer.position.set(4, 0, 0);
    for (let frame = 0; frame < 2 * LOD_INTERVAL; frame++) updateCharacterLevels([], null, camera);
    assert.equal(officer.userData.level, 'L0');
    removeCharacterMesh(officer);
    assert.equal(officer.userData.level, 'L1');
    // pošťák: materiál a atlas chodců, brašna v síti
    const posta = makePostaMesh(1);
    assert.ok(posta.userData.geo.posta && !posta.userData.geo.profession);
    assert.equal(posta.material.name, 'postava-L1');
    await loadCharacterAtlas(null);
  } finally {
    await loadProfessionAtlas(null);
    installCharacterModel(null);
  }
});

test('nízká předvolba nepoužije L0 ani u profesí: výběr úrovní a mezipaměť L0 s nulovým stropem', () => {
  const actors = Array.from({ length: 6 }, (_, i) => ({ distance: 2 + i, level: 'L0', hero: i === 0 }));
  const levels = characterLevels(actors, { quality: 'low', textures: true, atlasReady: true });
  assert.ok(!levels.includes('L0'), levels.join());
  assert.equal(L0_CACHE_LIMIT.low, 0);
  const cache = new L0Cache({ limit: L0_CACHE_LIMIT.low, build: () => assert.fail('nízká nesmí skládat L0') });
  assert.equal(cache.request('rb:policista1'), false);
  assert.equal(cache.step(), null);
});

test('ukázka ?profese=ukazka postaví 10 profesí a pošťáky před hrdinou a zapojí je do úrovní', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => new Response(await readFile('public' + url)));
  try {
    installCharacterModel(e137, mh, 'realisticka');
    const added = [];
    const game = {
      player: { x: 3, z: -7, yaw: 1.2 },
      world: { heightAt: () => 300, walkY: (x, z, y) => y - 1 },
      scene: { add: (mesh) => added.push(mesh) },
    };
    assert.equal(await startProfessions(game, { mode: 'ukazka', load: async () => model }), true);
    assert.equal(game.professions.state, 'pripraveno');
    const showcase = game.professions.showcase;
    assert.equal(showcase.length, PROFESSIONS.length + 2);
    assert.deepEqual(added, showcase);
    assert.deepEqual(
      showcase.slice(0, PROFESSIONS.length).map((mesh) => mesh.userData.geo.profession),
      [...PROFESSIONS],
    );
    assert.ok(showcase.slice(-2).every((mesh) => mesh.userData.geo.posta));
    for (const mesh of showcase) {
      assert.equal(mesh.position.y, 300);
      assert.ok(Math.abs(mesh.rotation.y - (1.2 + Math.PI)) < 1e-9);
      assert.ok(
        mesh.skeleton.bones.every((bone) => [bone.rotation.x, bone.rotation.y, bone.rotation.z].every(Number.isFinite)),
      );
    }
    removeShowcase(game);
    assert.equal(game.professions.showcase.length, 0);
  } finally {
    await loadProfessionAtlas(null);
    installCharacterModel(null);
  }
});
