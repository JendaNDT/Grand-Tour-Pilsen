// Realistické postavy z MakeHuman ve hře (E144, krok 7): čtení public/models/postavy-mh.glb, odmítnutí
// podvržených souborů, zlatý test skládání proti Pythonu, podoby chodců, přepínače a kostra typů.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Bone } from 'three/webgpu';
import { parseGlb, readAccessor } from '../src/util/glb.js';
import {
  FEMALE_TYPES,
  MALE_TYPES,
  MH_HAIR,
  MH_IRIS,
  MH_LEVELS,
  MH_MODEL_URL,
  MH_RULES,
  MH_SHOES,
  SUIT_COLORS,
  SUIT_SHIRT,
  accessoryAllowed,
  boundRadius,
  characterStyle,
  composeMh,
  decodeMask,
  linearToSrgb,
  loadsMhModel,
  mhModelParts,
  mhModelProblem,
  mhPalette,
  mhPieces,
  mhSkeleton,
  podobaChodce,
  podobaHrdiny,
  validMhModel,
} from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, CHARACTER_SLOTS, characterModelParts } from '../src/entities/character-model.js';
import { KOSTRA_E137, PART_NAMES, forwardKinematics, poseTuning } from '../src/entities/character-skeleton.js';
import {
  characterModelActive,
  characterModelMhActive,
  installCharacterModel,
  makeFallenMesh,
  makePedMesh,
  modelLook,
} from '../src/entities/models.js';
import { poseBikeRider } from '../src/entities/bike-model.js';
import { loadAll } from '../src/data.js';
import { buildSave } from '../src/game/save-snapshot.js';
import { parseSave } from '../src/game/save-data.js';

const raw = readFileSync('public/' + MH_MODEL_URL);
const model = mhModelParts(raw);
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const manifest = JSON.parse(readFileSync('tools/postavy-mh.json', 'utf8'));
const golden = JSON.parse(readFileSync(new URL('./fixtures/postavy-mh-vzorky.json', import.meta.url), 'utf8'));
const slot = (name) => CHARACTER_SLOTS.indexOf(name);
const GREY = Array.from({ length: CHARACTER_SLOTS.length }, () => [0.5, 0.5, 0.5]);

/** Kopie modelu, ve které change(model) smí měnit sítě a extras bez vlivu na sdílený model. */
function altered(change) {
  const meshes = new Map(
    [...model.meshes].map(([name, mesh]) => [
      name,
      {
        attributes: Object.fromEntries(
          Object.entries(mesh.attributes).map(([key, a]) => [key, { data: a.data.slice(), format: a.format }]),
        ),
        index: mesh.index && { data: mesh.index.data.slice(), format: mesh.index.format },
      },
    ]),
  );
  const copy = { extras: structuredClone(model.extras), meshes };
  change(copy);
  return copy;
}

const hexOf = (rgb) =>
  '#' +
  rgb
    .map((c) =>
      Math.round(linearToSrgb(c) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
function hue(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  if (max === min) return 0;
  const h =
    max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
  return 60 * h;
}
const hueDistance = (a, b) => {
  const d = Math.abs(hue(a) - hue(b)) % 360;
  return Math.min(d, 360 - d);
};

test('glb.js čte Int8 a Int16 a dosavadní modely beze změny', () => {
  const glb = parseGlb(raw);
  const types = new Set(glb.json.accessors.map((a) => a.componentType));
  assert.deepEqual([...types].sort(), [5120, 5121, 5122, 5123, 5126]);
  const shape = glb.json.meshes.find((m) => m.name === 'tvar-M1-L0').primitives[0].attributes;
  assert.ok(readAccessor(glb, shape.POSITION) instanceof Int16Array);
  assert.ok(readAccessor(glb, shape.NORMAL) instanceof Int8Array);
  // E137 (Float32 a u16) se čte stejně jako dřív
  const old = parseGlb(readFileSync('public/' + CHARACTER_MODEL_URL));
  const kinds = old.json.accessors.map((a, i) => readAccessor(old, i).constructor.name);
  assert.ok(kinds.every((name) => ['Float32Array', 'Uint16Array', 'Uint32Array', 'Uint8Array'].includes(name)));
  assert.equal(e137.size, 17);
});

test('model realistických postav z public/ projde kontrolou a vzorky patří k němu', () => {
  assert.equal(mhModelProblem(model), '');
  assert.ok(validMhModel(model));
  assert.equal(model.meshes.size, 102);
  assert.equal(golden.model_sha256, createHash('sha256').update(raw).digest('hex'));
  assert.equal(golden.licence, 'CC0-1.0');
  // tabulka typu z GLB ve tvaru kostry hry
  for (const typ of [...MALE_TYPES, ...FEMALE_TYPES, 'hrdina']) {
    const kostra = mhSkeleton(model, typ);
    assert.equal(mhSkeleton(model, typ), kostra, 'kostra se počítá jednou');
    assert.deepEqual(Object.keys(kostra.body).sort(), Object.keys(KOSTRA_E137.body).sort());
    assert.deepEqual(Object.keys(kostra.dily).sort(), [...PART_NAMES].sort());
    assert.ok(Object.isFrozen(kostra.body.panev));
    const height = model.extras.typy[typ].vyska;
    assert.ok(Math.abs(kostra.body.temeno[1] - height) < 0.011, typ);
    assert.ok(
      Object.values(kostra.body).some((p) => Math.abs(p[2]) > 0.01),
      typ + ' má body se z ≠ 0',
    );
  }
});

test('podvržené a poškozené soubory model odmítne', () => {
  const cases = [
    ['chybí síť', (m) => m.meshes.delete('kus-short02-L1')],
    ['chybí síť', (m) => m.meshes.delete('hrdina-L0')],
    ['typ', (m) => (m.meshes.get('tvar-M3-L1').attributes.POSITION.format = 'f32x3')],
    ['typ', (m) => (m.meshes.get('telo-z-L0').attributes.WEIGHTS_0.format = 'u8x4')],
    ['index mimo rozsah', (m) => (m.meshes.get('kus-shoes06-L0').index.data[7] = 60000)],
    ['vazba mimo tělo', (m) => (m.meshes.get('kus-long01-L0').attributes._TROJ.data[3] = 65000)],
    ['součet vah', (m) => (m.meshes.get('kus-casualsuit04-L1').attributes.WEIGHTS_0.data[0] ^= 1)],
    ['poloha není číslo', (m) => (m.meshes.get('hrdina-L1').attributes.POSITION.data[5] = NaN)],
    ['kost', (m) => (m.meshes.get('telefon').attributes.JOINTS_0.data[0] = 14)],
    ['počet vrcholů', (m) => (m.meshes.get('tvar-Z2-L0').attributes.POSITION.data = new Int16Array(40))],
    ['maska', (m) => (m.extras.kusy.casualsuit03.urovne.L0.skryti = 'AAAA')],
    ['maska', (m) => (m.extras.kusy.casualsuit03.urovne.L1.skryti_bot_pocet += 1)],
    ['kostra', (m) => (m.extras.typy.Z4.kostra.koleno1 = [0, NaN, 0])],
    ['díly', (m) => delete m.extras.typy.M6.dily.hlava],
    ['verze', (m) => (m.extras.verze = 'mh-0')],
    ['skupiny', (m) => m.extras.skupiny.reverse()],
    ['chybí kus', (m) => delete m.extras.kusy.bob02],
    ['posuny', (m) => (m.extras.atlas.posuny['oci-modra'] = [0, 'x'])],
  ];
  for (const [message, change] of cases) {
    const problem = mhModelProblem(altered(change));
    assert.ok(problem.includes(message), `${message}: ${problem}`);
  }
  assert.ok(!validMhModel(null));
  assert.ok(!validMhModel(e137));
  // zkrácený soubor a cizí GLB
  assert.throws(() => mhModelParts(raw.subarray(0, 4000)));
  assert.ok(!validMhModel(mhModelParts(readFileSync('public/' + CHARACTER_MODEL_URL))));
  assert.equal(decodeMask('AQ==', 9), null);
  assert.deepEqual([...decodeMask('BQ==', 3)], [1, 0, 1]);
});

// Podoba, ve které je daný kus sítě (pro zlatý test).
function podobaWith(typ, mesh) {
  const sex = model.extras.typy[typ].pohlavi;
  const base = { ...podobaChodce(sex === 'zena' ? 4 : 0), typ, pohlavi: sex, doplnek: '' };
  if (mesh === 'telefon') return { ...base, telefon: true };
  const match = /^kus-(.+)-(L\d)$/.exec(mesh);
  if (!match) return base;
  const name = match[1],
    druh = model.extras.kusy[name].druh;
  if (druh === 'obleceni') return { ...base, obleceni: name, boty: MH_SHOES[name] };
  if (druh === 'obalka') return { ...base, obleceni: name.slice('obalka-'.length) };
  const key = { boty: 'boty', vlasy: 'vlasy', oci: 'oci', doplnek: 'doplnek' }[druh];
  return { ...base, [key]: name };
}

test('zlatý test: skládání se shoduje s Pythonem do 0,05 mm', () => {
  assert.equal(golden.pripady.length, 15);
  let worst = 0;
  for (const c of golden.pripady) {
    const level = /L\d$/.exec(c.sit)?.[0] ?? 'L1';
    const podoba = c.typ === 'hrdina' ? podobaHrdiny() : podobaWith(c.typ, c.sit);
    const mesh = c.sit.startsWith('tvar-') ? `telo-${c.typ.startsWith('Z') ? 'z' : 'm'}-${level}` : c.sit;
    const out = composeMh(model, podoba, level, GREY);
    const [start] = out.ranges[mesh] ?? assert.fail('chybí ' + mesh + ' v ' + c.sit);
    c.vrcholy.forEach((v, i) => {
      for (let k = 0; k < 3; k++) {
        const d = Math.abs(out.position[3 * (start + v) + k] - c.polohy[i][k]);
        worst = Math.max(worst, d);
        assert.ok(d <= golden.tolerance_m, `${c.typ} ${c.sit} vrchol ${v}: odchylka ${d} m`);
        assert.ok(Math.abs(out.normal[3 * (start + v) + k] - c.normaly[i][k]) < 1e-4, `${c.sit} normála ${v}`);
      }
    });
  }
  assert.ok(worst < 2e-6, `největší odchylka ${worst} m (float32)`);
});

function checkComposition(out, label) {
  const n = out.position.length / 3;
  assert.ok(out.position.every(Number.isFinite) && out.normal.every(Number.isFinite), label + ' bez NaN');
  for (let i = 0; i < n; i++) {
    const w = out.skinWeight;
    assert.equal(w[4 * i] + w[4 * i + 1] + w[4 * i + 2] + w[4 * i + 3], 255, label);
    for (let k = 0; k < 4; k++) assert.ok(w[4 * i + k] === 0 || out.skinIndex[4 * i + k] < 12, label);
  }
  assert.ok(
    out.index.every((k) => k < n),
    label + ' indexy',
  );
  assert.equal(out.index.length, out.triangles * 3);
  // postava stojí na zemi a je vysoká jako člověk
  let low = Infinity,
    high = -Infinity;
  for (let i = 1; i < out.position.length; i += 3) {
    low = Math.min(low, out.position[i]);
    high = Math.max(high, out.position[i]);
  }
  assert.ok(low > -0.02 && low < 0.03, `${label}: chodidla ${low}`);
  assert.ok(high > 1.55 && high < 2.0, `${label}: temeno ${high}`);
}

test('40 podob × 3 úrovně a hlavní postava se složí bez NaN, ve stropech a se stejnými atributy', () => {
  const layout = (out) =>
    ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight', 'index'].map((k) => out[k].constructor.name);
  const reference = layout(composeMh(model, podobaHrdiny(), 'L1', GREY));
  const caps = { L0: 5000, L1: 2400, L2: 1000 };
  for (let v = 0; v < 40; v++) {
    const look = modelLook(v);
    const podoba = { ...podobaChodce(v), telefon: true };
    for (const level of MH_LEVELS) {
      const out = composeMh(model, podoba, level, mhPalette(look.palette, podoba));
      checkComposition(out, `podoba ${v} ${level}`);
      assert.ok(out.triangles <= caps[level], `podoba ${v} ${level}: ${out.triangles}`);
      assert.deepEqual(layout(out), reference);
    }
  }
  for (const varianta of ['tricko', 'kosile'])
    for (const level of MH_LEVELS) {
      const out = composeMh(model, podobaHrdiny(varianta), level, modelLook(0, true).palette);
      checkComposition(out, `hrdina ${varianta} ${level}`);
      assert.ok(out.triangles <= (level === 'L0' ? 6000 : level === 'L1' ? 2400 : 1000));
      assert.deepEqual(layout(out), reference);
    }
  assert.equal(composeMh(model, podobaHrdiny(), 'L1', GREY).triangles, 1908);
});

test('masky skryjí tělo pod oblečením a boty pod nohavicí, kůže pod vlasy L0 má barvu vlasů', () => {
  const podoba = podobaChodce(4); // žena, female_casualsuit01, long01
  const palette = GREY.map((c, i) => (i === slot('vlasy') ? [0.1, 0.05, 0.02] : c));
  const body = model.meshes.get('telo-z-L0').index.data.length / 3;
  const shoes = model.meshes.get('kus-shoes06-L0').index.data.length / 3;
  const info = model.extras.kusy;
  const count = (text, n) => decodeMask(text, n).reduce((a, b) => a + b, 0);
  const out = composeMh(model, podoba, 'L0', palette);
  const skrytych = new Set();
  for (const name of [podoba.obleceni, podoba.boty, podoba.vlasy, podoba.oci])
    if (info[name].urovne.L0.skryti)
      decodeMask(info[name].urovne.L0.skryti, body).forEach((b, i) => b && skrytych.add(i));
  const hiddenShoes = count(info[podoba.obleceni].urovne.L0.skryti_bot, shoes);
  const pieces = mhPieces(podoba, 'L0').filter((p) => p.kind === 'kus');
  const expected =
    body - skrytych.size + pieces.reduce((n, p) => n + model.meshes.get(p.mesh).index.data.length / 3, 0) - hiddenShoes;
  assert.ok(skrytych.size > 500 && hiddenShoes > 0);
  assert.equal(out.triangles, expected);
  // vrcholy kůže pod vlasy (přidané za tělem) mají barvu vlasů
  const [start, n] = out.ranges['telo-z-L0'];
  const hair = Math.round(linearToSrgb(0.1) * 255);
  const original = model.meshes.get('tvar-Z1-L0').attributes.POSITION.data.length / 4;
  assert.ok(n > original, 'kůže pod vlasy má vlastní vrcholy');
  for (let i = start + original; i < start + n; i++) assert.equal(out.color[4 * i], hair);
  assert.equal(out.color[4 * start], Math.round(linearToSrgb(0.5) * 255));
});

test('podoby chodců: deterministické, střídají muže a ženy, typy, účesy a pravidla z manifestu', () => {
  const podoby = Array.from({ length: 40 }, (_, v) => podobaChodce(v));
  assert.deepEqual(podobaChodce(47), { ...podoby[7] });
  assert.deepEqual(
    podoby,
    Array.from({ length: 40 }, (_, v) => podobaChodce(v)),
  );
  const counts = (key) => podoby.reduce((m, p) => m.set(p[key], (m.get(p[key]) ?? 0) + 1), new Map());
  for (const [typ, n] of counts('typ')) assert.ok(n >= 3, `typ ${typ} ${n}×`);
  assert.equal(counts('typ').size, 12);
  for (const [hair, n] of counts('vlasy')) assert.ok(n >= 2, `účes ${hair} ${n}×`);
  assert.equal(counts('vlasy').size, 7);
  assert.deepEqual(MH_RULES, {
    ksiltovka_jen_s: manifest.pravidla.ksiltovka_jen_s,
    batoh_ne_s: manifest.pravidla.batoh_ne_s,
    batoh_ne_s_obleceni: manifest.pravidla.batoh_ne_s_obleceni,
  });
  assert.deepEqual(MH_IRIS, manifest.polozky.oci.duhovky);
  for (const [clothes, shoes] of Object.entries(MH_SHOES)) assert.equal(manifest.polozky[clothes].boty, shoes);
  for (const typ of MALE_TYPES) assert.equal(manifest.typy[typ].pohlavi, 'muz');
  for (const typ of FEMALE_TYPES) assert.equal(manifest.typy[typ].pohlavi, 'zena');
  const [forbidden] = manifest.pravidla.zakazany_odstin;
  podoby.forEach((p, v) => {
    const look = modelLook(v);
    assert.equal(p.pohlavi, look.female ? 'zena' : 'muz', `${v}`);
    assert.equal(p.vlasy, MH_HAIR[look.hair]);
    assert.equal(model.extras.typy[p.typ].pohlavi, p.pohlavi);
    for (const name of [p.obleceni, p.vlasy, p.boty])
      assert.ok(manifest.polozky[name].pohlavi.includes(p.pohlavi), `${v} ${name}`);
    // styl: 0 krátký rukáv, 1 košile nebo halenka, 2 batoh, 3 kšiltovka (žena batoh)
    const want = look.style === 2 || (look.style === 3 && look.female) ? 'batoh' : look.style === 3 ? 'ksiltovka' : '';
    const accessory = p.doplnek.replace(/-(muz|zena)$/, '');
    assert.equal(accessory, accessoryAllowed(want, p.vlasy, p.obleceni) ? want : '', `doplněk ${v}`);
    if (accessory) assert.ok(accessoryAllowed(accessory, p.vlasy, p.obleceni));
    if (look.style === 1) assert.ok(/casualsuit03|casualsuit05|elegantsuit01/.test(p.obleceni), `košile ${v}`);
    if (look.style === 0) assert.ok(!/casualsuit03|casualsuit05|elegantsuit01/.test(p.obleceni), `rukáv ${v}`);
    if (p.obleceni === forbidden.kus)
      for (const group of forbidden.skupiny) {
        const color = hexOf(mhPalette(look.palette, p)[slot(group)]);
        assert.ok(hueDistance(color, forbidden.barva) >= forbidden.odchylka, `${v}: ${color} jako bunda hrdiny`);
      }
  });
  assert.ok(podoby.some((p) => p.doplnek === 'ksiltovka') && podoby.some((p) => p.doplnek === 'batoh-zena'));
  assert.ok(podoby.filter((p) => p.obleceni === 'casualsuit05').length >= 3);
});

test('palety: modelLook beze změny, oblek je tmavý se světlou košilí, rukávy mají barvu látky', () => {
  const before = JSON.stringify(Array.from({ length: 40 }, (_, v) => modelLook(v)));
  const hero = JSON.stringify(modelLook(0, true));
  for (let v = 0; v < 40; v++) {
    const look = modelLook(v),
      podoba = podobaChodce(v);
    const palette = mhPalette(look.palette, podoba);
    assert.deepEqual(palette[slot('rukav')], palette[slot('vrsek')]);
    assert.deepEqual(palette[slot('kuze')], look.palette[slot('kuze')]);
    if (podoba.obleceni === 'elegantsuit01') {
      for (const group of ['vrsek', 'rukav', 'kalhoty']) {
        assert.equal(hexOf(palette[slot(group)]), '#' + SUIT_COLORS[v % 4].toString(16).padStart(6, '0'));
        assert.ok(Math.max(...palette[slot(group)]) < 0.1, 'tmavý oblek');
      }
      assert.equal(hexOf(palette[slot('lem')]), '#' + SUIT_SHIRT.toString(16));
    }
  }
  assert.equal(JSON.stringify(Array.from({ length: 40 }, (_, v) => modelLook(v))), before);
  assert.equal(JSON.stringify(modelLook(0, true)), hero);
});

test('přepínače ?postava=…: realistické postavy výchozí, E137 a kvádry jen na přání', () => {
  // do kroku 10 etapy E144 byl výchozí styl 'stylizovana', od kroku 11 'realisticka'
  assert.equal(characterStyle(null), 'realisticka');
  assert.equal(characterStyle('stylizovana'), 'stylizovana');
  assert.equal(characterStyle('realisticka'), 'realisticka');
  assert.equal(characterStyle('puvodni'), 'puvodni');
  assert.equal(characterStyle('jina'), 'realisticka');
  const params = (search) => {
    const p = new URLSearchParams(search);
    return (name) => p.get(name);
  };
  assert.equal(loadsMhModel(params('')), true);
  assert.equal(loadsMhModel(params('?postava=stylizovana')), false);
  assert.equal(loadsMhModel(params('?postava=puvodni')), false);
  assert.equal(loadsMhModel(params('?postava=realisticka')), true);
  assert.equal(loadsMhModel(params('?postava=realisticka&modely=0')), false);
  assert.equal(loadsMhModel(params('?modely=0')), false);
});

function mockFiles(t, change = (url, bytes) => bytes) {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return new Response(change(url, await readFile('public' + url)));
  });
  return urls;
}

test('výchozí hra stáhne model MakeHuman, ?postava=stylizovana ne a podvržený odmítne', async (t) => {
  t.after(() => delete globalThis.location);
  // do kroku 10 etapy E144 stahovala model jen adresa ?postava=realisticka, od kroku 11 výchozí hra
  let urls = mockFiles(t);
  const real = await loadAll(() => {}, undefined, { canopy: false });
  assert.ok(validMhModel(real.characterModelMh));
  assert.ok(real.characterModel, 'model E137 se stáhne jako náhrada');
  assert.ok(urls.some((url) => url.endsWith(MH_MODEL_URL)));

  globalThis.location = { search: '?postava=stylizovana' };
  urls.length = 0;
  const plain = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(plain.characterModelMh, undefined);
  assert.ok(plain.characterModel);
  assert.ok(!urls.some((url) => url.endsWith(MH_MODEL_URL)), 'postavy E137 nestahují nový model');

  globalThis.location = { search: '?modely=0' };
  urls.length = 0;
  const none = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(none.characterModelMh, undefined);
  assert.ok(!urls.some((url) => url.endsWith(MH_MODEL_URL) || url.endsWith(CHARACTER_MODEL_URL)));

  t.mock.restoreAll();
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  delete globalThis.location;
  urls = mockFiles(t, (url, bytes) => {
    if (!url.endsWith(MH_MODEL_URL)) return bytes;
    const copy = new Uint8Array(bytes);
    copy[copy.length - 99] ^= 1;
    return copy;
  });
  const tampered = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(tampered.characterModelMh, undefined);
  assert.ok(tampered.characterModel);
  assert.ok(warnings.some((message) => message.includes(MH_MODEL_URL) && message.includes('otisk')));
});

test('řetěz náhrad MakeHuman → E137 → postava z kódu', () => {
  try {
    assert.equal(installCharacterModel(e137, model, 'realisticka'), true);
    assert.ok(characterModelMhActive());
    assert.equal(makePedMesh(3).userData.geo.mh, true);
    assert.equal(installCharacterModel(e137, model, 'stylizovana'), true);
    assert.ok(!characterModelMhActive() && characterModelActive());
    assert.equal(makePedMesh(3).userData.geo.mh, undefined);
    assert.equal(makePedMesh(3).userData.geo.kostra, KOSTRA_E137);
    const broken = altered((m) => m.meshes.delete('telefon'));
    assert.equal(installCharacterModel(e137, broken, 'realisticka'), true);
    assert.ok(!characterModelMhActive() && characterModelActive());
    assert.equal(installCharacterModel(e137, null, 'realisticka'), true);
    assert.ok(!characterModelMhActive());
    assert.equal(installCharacterModel(null, broken, 'realisticka'), false);
    assert.ok(!characterModelActive());
    assert.equal(makePedMesh(3).userData.geo.model, undefined, 'postava z kódu');
  } finally {
    installCharacterModel(null);
  }
});

const close = (a, b, tolerance = 1e-9, label = '') =>
  a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= tolerance, `${label}[${i}]: ${value} ≠ ${b[i]}`));

test('kosti chodce a hrdiny podle typu, pád s 11 potomky a obalová koule', () => {
  assert.equal(installCharacterModel(e137, model, 'realisticka'), true);
  try {
    for (const [mesh, typ] of [
      [makePedMesh(5), podobaChodce(5).typ],
      [makePedMesh(18), podobaChodce(18).typ],
      [makePedMesh(0, true), 'hrdina'],
    ]) {
      const geo = mesh.userData.geo,
        kostra = mhSkeleton(model, typ);
      assert.equal(geo.kostra, kostra);
      assert.deepEqual(geo.tuning, poseTuning(kostra));
      assert.deepEqual(
        mesh.skeleton.bones.map((bone) => bone.name),
        [...PART_NAMES, 'telefon'],
      );
      mesh.updateMatrixWorld(true);
      // kosti leží v kloubech tabulky typu (pánev v kořeni), i se z ≠ 0
      const joints = ['panev', 'pas', 'krk'].concat(['rameno', 'loket', 'kycel', 'koleno'].flatMap((j) => [j + '1']));
      const bonesAt = [0, 1, 2, 3, 4, 5, 6];
      bonesAt.forEach((b, i) =>
        close(
          mesh.skeleton.bones[b].getWorldPosition(mesh.position.clone()).toArray(),
          kostra.body[joints[i]],
          1e-6,
          joints[i],
        ),
      );
      assert.ok(Math.abs(kostra.body.oko1[2]) > 0.05 && Math.abs(kostra.dily.hlava.stred[2]) > 0.01, 'z ≠ 0');
      close(mesh.boundingSphere.center.toArray(), kostra.body.panev);
      assert.equal(mesh.boundingSphere.radius, boundRadius(kostra));
      assert.ok(mesh.boundingSphere.radius > 1.0 && mesh.boundingSphere.radius < 1.25);
      assert.equal(mesh.geometry.attributes.color.itemSize, 4);
      const fall = makeFallenMesh(mesh);
      assert.equal(fall.children.length, 11);
      fall.children.forEach((bone, i) => close(bone.position.toArray(), kostra.dily[PART_NAMES[i]].stred, 1e-12));
      const skinned = fall.children[0].children.find((child) => child.isSkinnedMesh);
      assert.equal(skinned.geometry, mesh.geometry);
      assert.equal(skinned.material, mesh.material);
      assert.equal(skinned.skeleton.bones.length, 12);
    }
    assert.equal(makePedMesh(0, true).geometry.index.count / 3, 1908, 'hrdina na L1');
  } finally {
    installCharacterModel(null);
  }
});

test('kolo s kostrou typu (z ≠ 0): póza bez NaN, kotníky na pedálech a zápěstí na úchopech', () => {
  const GRIP = [1.17, 0.39];
  for (const typ of Object.keys(model.extras.typy)) {
    const kostra = mhSkeleton(model, typ),
      tuning = poseTuning(kostra),
      origin = tuning.ride.origin;
    assert.ok(tuning.bike.hip[1] !== 0 || kostra.body.rameno1[2] !== 0, 'kostra má z ≠ 0');
    const rider = new Map(PART_NAMES.map((name) => [name, new Bone()]));
    let worstWrist = 0,
      worstAnkle = 0;
    for (let i = 0; i < 16; i++) {
      const crank = (i / 16) * Math.PI * 2;
      poseBikeRider(rider, crank, tuning);
      const pose = {
        joints: Object.fromEntries([...rider].map(([name, bone]) => [name, [bone.rotation.x, 0, 0]])),
        root: { y: rider.get('panev').position.y - tuning.root },
      };
      const fk = forwardKinematics(kostra, pose, tuning);
      assert.ok(Object.values(fk).flat().every(Number.isFinite), `${typ} bez NaN`);
      for (const side of [1, -1]) {
        const [y, z] = [fk['zapesti' + side][1] + origin[1], fk['zapesti' + side][2] + origin[2]];
        worstWrist = Math.max(worstWrist, Math.hypot(y - GRIP[0], z - GRIP[1]));
        const pedal = [0.37 + side * 0.14 * Math.cos(crank), -0.08 + side * 0.14 * Math.sin(crank)];
        const ankle = [fk['kotnik' + side][1] + origin[1], fk['kotnik' + side][2] + origin[2]];
        worstAnkle = Math.max(worstAnkle, Math.hypot(ankle[0] - pedal[0], ankle[1] - pedal[1]));
      }
    }
    // Krok 8: ohyb v rovině y–z počítá s průměty článků a jejich sklonem v klidu (paže typu nevisí
    // svisle, kotník je o 8 mm za osou lýtka). Zadání: zápěstí ≤ 2 cm, kotník ≤ 3 cm (změřeno pod 1 mm).
    assert.ok(worstWrist <= 0.02, `${typ}: zápěstí ${worstWrist.toFixed(4)} m od úchopu`);
    assert.ok(worstAnkle <= 0.015, `${typ}: kotník ${worstAnkle.toFixed(4)} m od pedálu`);
  }
});

test('uložená hra se nemění: nová postava nic neukládá a starý záznam se načte', () => {
  for (const file of ['src/entities/character-mh.js', 'src/entities/models.js'])
    assert.ok(!/localStorage|SAVE_KEY/.test(readFileSync(file, 'utf8')), file);
  const save = buildSave({
    day: 20766,
    focus: { x: 1, z: 2, y: 0 },
    safe: { x: 1, z: 2 },
    landmarks: [],
    mode: 'foot',
    changes: {},
  });
  assert.ok(!Object.keys(save).some((key) => /postav|character|mh/i.test(key)));
  const old = parseSave(JSON.stringify({ v: 2, money: 1200, x: 5, z: 6 }));
  assert.equal(old.money, 1200);
});
