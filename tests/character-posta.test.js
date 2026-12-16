// Pošťák a pošťačka (E145, krok 4): podoby, pravidla kombinací brašny a paleta posta v modelLook.
// Brašnu samotnou (vazba na tělo, průniky do těla, látky a vlasů) ověřuje tests/test_postavy_rb_brasna.py.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  FEMALE_TYPES,
  MALE_TYPES,
  MH_HAIR,
  MH_IRIS,
  MH_SHOES,
  POSTA_CLOTHES,
  POSTA_COLORS,
  POSTA_VARIANTS,
  accessoryAllowed,
  linearToSrgb,
  mhPalette,
  podobaChodce,
  podobaPostaka,
} from '../src/entities/character-mh.js';
import { CHARACTER_SLOTS } from '../src/entities/character-model.js';
import { modelLook } from '../src/entities/models.js';

const manifest = JSON.parse(readFileSync('tools/postavy-mh.json', 'utf8'));
const slot = (name) => CHARACTER_SLOTS.indexOf(name);
const hexOf = (rgb) =>
  '#' +
  rgb
    .map((c) =>
      Math.round(linearToSrgb(c) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
const hex = (value) => '#' + value.toString(16).padStart(6, '0');
function hue(color) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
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
const postmen = Array.from({ length: POSTA_VARIANTS }, (_, v) => podobaPostaka(v));

test('pošťák: deterministické podoby, každý typ dvakrát, oblečení a brašna podle pohlaví', () => {
  assert.deepEqual(podobaPostaka(POSTA_VARIANTS + 5), postmen[5]);
  assert.deepEqual(podobaPostaka(-1), postmen[POSTA_VARIANTS - 1]);
  const count = (key) => postmen.reduce((m, p) => m.set(p[key], (m.get(p[key]) ?? 0) + 1), new Map());
  assert.deepEqual([...count('typ').keys()].sort(), [...MALE_TYPES, ...FEMALE_TYPES].sort());
  for (const [typ, n] of count('typ')) assert.equal(n, 2, typ);
  postmen.forEach((p, v) => {
    assert.equal(p.pohlavi, v % 2 ? 'zena' : 'muz', `${v}`);
    assert.equal(p.obleceni, POSTA_CLOTHES[p.pohlavi]);
    assert.equal(p.boty, MH_SHOES[p.obleceni]);
    assert.equal(manifest.polozky[p.obleceni].boty, p.boty);
    assert.equal(p.doplnek, 'brasna-' + p.pohlavi);
    assert.equal(p.oci, 'oci-' + p.pohlavi);
    assert.ok(MH_IRIS.includes(p.duhovka));
    assert.equal(manifest.typy[p.typ].pohlavi, p.pohlavi);
    assert.ok(manifest.polozky[p.vlasy].pohlavi.includes(p.pohlavi), `${v} ${p.vlasy}`);
    assert.ok(accessoryAllowed('brasna', p.vlasy, p.obleceni), `${v} ${p.vlasy}`);
    assert.equal(p.posta, true);
  });
  // muži mají všechny tři účesy, ženy jen účesy bez dlouhých vlasů a copu přes popruh
  const hairs = (sex) => new Set(postmen.filter((p) => p.pohlavi === sex).map((p) => p.vlasy));
  assert.deepEqual([...hairs('muz')].sort(), ['short02', 'short03', 'short04']);
  assert.deepEqual([...hairs('zena')].sort(), ['bob02', 'ponytail01']);
  // chodci se nemění: podoby E144 nemají brašnu
  for (let v = 0; v < 40; v++) assert.ok(!podobaChodce(v).doplnek.startsWith('brasna'));
});

test('pravidla brašny: jen s oblečením pošťáka a bez účesů, se kterými se nenosí batoh', () => {
  const allHair = Object.entries(manifest.polozky)
    .filter(([, p]) => p.druh === 'vlasy')
    .map(([id]) => id);
  for (const [sex, clothes] of Object.entries(POSTA_CLOTHES)) {
    assert.ok(manifest.polozky[clothes].pohlavi.includes(sex));
    for (const hair of allHair)
      assert.equal(accessoryAllowed('brasna', hair, clothes), !manifest.pravidla.batoh_ne_s.includes(hair), hair);
  }
  for (const clothes of ['casualsuit03', 'elegantsuit01', 'female_casualsuit02', 'female_sportsuit01'])
    assert.equal(accessoryAllowed('brasna', 'short02', clothes), false, clothes);
  // dosavadní doplňky beze změny
  assert.equal(accessoryAllowed('batoh', 'short02', 'casualsuit05'), false);
  assert.equal(accessoryAllowed('ksiltovka', 'short02', 'casualsuit04'), true);
  assert.equal(accessoryAllowed('', 'long01', 'female_casualsuit01'), true);
  assert.deepEqual(MH_HAIR.culik, 'ponytail01');
});

test('paleta posta: oblečení, boty a brašna jen z palety, pleť a oči jako chodec stejné varianty', () => {
  const allowed = new Set(Object.values(POSTA_COLORS).map(hex));
  const before = JSON.stringify(Array.from({ length: 40 }, (_, v) => modelLook(v)));
  const [forbidden] = manifest.pravidla.zakazany_odstin;
  postmen.forEach((p, v) => {
    const look = modelLook(v, false, 'posta');
    const chodec = modelLook(v);
    assert.equal(look.female, p.pohlavi === 'zena', `${v}`);
    assert.equal(MH_HAIR[look.hair], p.vlasy, `${v}`);
    assert.equal(look.accessory, 'brasna');
    assert.equal(look.phone, false);
    const palette = mhPalette(look.palette, p);
    for (const group of ['vrsek', 'rukav', 'lem', 'tricko', 'kalhoty', 'boty', 'podrazka', 'batoh'])
      assert.ok(allowed.has(hexOf(palette[slot(group)])), `${v} ${group} ${hexOf(palette[slot(group)])}`);
    for (const group of ['kuze', 'vlasy', 'duhovka', 'oci', 'belmo'])
      assert.deepEqual(look.palette[slot(group)], chodec.palette[slot(group)], `${v} ${group}`);
    assert.deepEqual(palette[slot('rukav')], palette[slot('vrsek')]);
    assert.equal(hexOf(palette[slot('batoh')]), hex(POSTA_COLORS.brasna));
    if (p.pohlavi === 'muz') {
      assert.equal(hexOf(palette[slot('vrsek')]), hex(POSTA_COLORS.bunda));
      assert.equal(hexOf(palette[slot('lem')]), hex(POSTA_COLORS.lem));
    } else assert.equal(hexOf(palette[slot('vrsek')]), hex(POSTA_COLORS.tricko));
    // bunda pošťáka se nesmí plést se žlutou bundou hrdiny (pravidlo zakazany_odstin)
    if (p.obleceni === forbidden.kus)
      for (const group of forbidden.skupiny)
        assert.ok(hueDistance(hexOf(palette[slot(group)]), forbidden.barva) >= forbidden.odchylka, `${v} ${group}`);
  });
  // tmavomodrá bunda je tmavá, lemy žluté
  assert.ok(hue(hex(POSTA_COLORS.bunda)) > 200 && hue(hex(POSTA_COLORS.bunda)) < 240);
  assert.ok(hueDistance(hex(POSTA_COLORS.lem), '#ffff00') < 20);
  assert.equal(JSON.stringify(Array.from({ length: 40 }, (_, v) => modelLook(v))), before);
});
