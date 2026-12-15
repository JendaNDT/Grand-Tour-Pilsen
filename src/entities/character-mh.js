// Realistické postavy z MakeHuman (E144): čtení modelu public/models/postavy-mh.glb (zapisuje ho
// tools/postavy_mh/glb.py), kontrola podvržených a poškozených souborů, podoby chodců a skládání sítě
// postavy. Modul jen čte a skládá pole čísel, takže jde testovat v Node bez prohlížeče a three.js.
//
// Model nese topologii těla podle pohlaví (telo-m|z-L0|L1), tvary 12 typů těla (tvar-<typ>-L0|L1),
// oblečení, boty, vlasy, oči a doplňky vázané na trojúhelníky těla L0 (kus-<jméno>-L0|L1|L2), pevné sítě
// hlavní postavy (hrdina-L0|L1|L2, varianta košile hrdina-kosile-…) a telefon v soustavě dlaně.
// Vázaný vrchol leží na typu těla v bodě p = a + u·e1 + v·e2 + dt·t + db·b + dn·n, kde a, e1, e2 jsou
// vrchol a hrany trojúhelníku těla L0 a t, b, n jeho ortonormální soustava (n = e1 × e2).
//
// Souřadnice jsou jako u modelu E137: x do strany (strana 1 na +x), y nahoru, z dopředu, metry, počátek
// na zemi mezi chodidly, klidová póza hry. Kosti mají pořadí dílů fyzikální postavy a za nimi telefon.
import { parseGlb, readAccessor } from '../util/glb.js';
import { CHARACTER_SLOTS } from './character-model.js';
import { PART_NAMES, SKELETON_POINTS } from './character-skeleton.js';

export const MH_MODEL_URL = 'models/postavy-mh.glb';
export const MH_VERSION = 'mh-1';
export const MH_LEVELS = Object.freeze(['L0', 'L1', 'L2']);
const BONES = PART_NAMES.length + 1; // 11 dílů a telefon
const PHONE_BONE = PART_NAMES.length;
const POSITION_STEP = 1e-4; // tvar typu: i16 po 0,1 mm
const OFFSET_STEP = 1e-5; // posun vazby: i16 po 0,01 mm
const FLAG_THROUGH = 1; // vrchol nese 0,5 a atlas skutečnou barvu (oči)

// ------------------------------------------------------------------------- přepínače ---

/**
 * Styl postav podle parametru ?postava=…: výchozí 'realisticka' (MakeHuman, od kroku 11 etapy E144),
 * 'stylizovana' (model E137 s jeho materiálem) a 'puvodni' (kvádry). Neznámá hodnota dá výchozí styl.
 */
export function characterStyle(value) {
  return value === 'stylizovana' || value === 'puvodni' ? value : 'realisticka';
}

/**
 * Stahuje se model realistických postav? Ve výchozím stylu ano, s ?postava=stylizovana, ?postava=puvodni
 * a ?modely=0 ne. get(jméno) vrací hodnotu parametru adresy (nebo null).
 */
export function loadsMhModel(get) {
  return characterStyle(get('postava')) === 'realisticka' && get('modely') !== '0';
}

// ---------------------------------------------------------------------------- podoby ---

export const MALE_TYPES = Object.freeze(['M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
export const FEMALE_TYPES = Object.freeze(['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6']);
// Účesy MakeHuman pod dnešními jmény účesů (MALE_HAIR a FEMALE_HAIR v character-model.js).
export const MH_HAIR = Object.freeze({
  kratke: 'short02',
  nakratko: 'short04',
  pesinka: 'short03',
  dlouhe: 'long01',
  culik: 'ponytail01',
  drdol: 'braid01',
  mikado: 'bob02',
});
const MALE_HAIR_ORDER = ['kratke', 'nakratko', 'pesinka'];
const FEMALE_HAIR_ORDER = ['dlouhe', 'culik', 'drdol', 'mikado'];
// Boty k oblečení (tabulka „polozky“ v tools/postavy-mh.json, ověřuje test).
export const MH_SHOES = Object.freeze({
  casualsuit03: 'shoes05',
  casualsuit04: 'shoes05',
  casualsuit05: 'shoes05',
  casualsuit06: 'shoes05',
  elegantsuit01: 'shoes04',
  female_casualsuit01: 'shoes06',
  female_casualsuit02: 'shoes06',
  female_elegantsuit01: 'shoes06',
  female_sportsuit01: 'shoes06',
});
// Pravidla doplňků z tools/postavy-mh.json („pravidla“, ověřuje test): kšiltovka jen ke krátkým vlasům,
// batoh ne k dlouhým vlasům, copu a volné bundě casualsuit05.
export const MH_RULES = Object.freeze({
  ksiltovka_jen_s: Object.freeze(['short02', 'short03', 'short04']),
  batoh_ne_s: Object.freeze(['braid01', 'long01']),
  batoh_ne_s_obleceni: Object.freeze(['casualsuit05']),
});
// Oblečení podle stylu (variant % 4) a kola (⌊variant / 8⌋, 0–4): 0 krátký rukáv, 1 košile nebo halenka,
// 2 batoh, 3 kšiltovka (žena batoh). Bunda casualsuit05 jen u variant, jejichž tričko z palety modelLook
// není odstínem do 25° od žluté bundy hrdiny (pravidlo „zakazany_odstin“, ověřuje test).
const MALE_CLOTHES = [
  ['casualsuit04', 'casualsuit06', 'casualsuit04', 'casualsuit06', 'casualsuit04'],
  ['casualsuit05', 'casualsuit03', 'casualsuit05', 'elegantsuit01', 'casualsuit03'],
  ['casualsuit03', 'casualsuit06', 'elegantsuit01', 'casualsuit04', 'casualsuit06'],
  ['casualsuit06', 'casualsuit05', 'casualsuit04', 'casualsuit05', 'casualsuit05'],
];
const FEMALE_CLOTHES = [
  ['female_casualsuit01', 'female_casualsuit02', 'female_sportsuit01', 'female_casualsuit01', 'female_casualsuit02'],
  [
    'female_elegantsuit01',
    'female_elegantsuit01',
    'female_elegantsuit01',
    'female_elegantsuit01',
    'female_elegantsuit01',
  ],
  ['female_casualsuit01', 'female_casualsuit02', 'female_casualsuit01', 'female_sportsuit01', 'female_casualsuit02'],
  ['female_casualsuit02', 'female_casualsuit01', 'female_sportsuit01', 'female_casualsuit01', 'female_elegantsuit01'],
];
// Duhovky IRIS z modelLook (hnědá, modrá, světle hnědá, zelená, šedá) na nejbližší ze tří barev atlasu.
export const MH_IRIS = Object.freeze(['hneda', 'modra', 'hneda', 'seda', 'seda']);

/**
 * Smí se doplněk ('ksiltovka', 'batoh', 'brasna') nosit s účesem a oblečením (pravidla z manifestu)?
 * Brašna pošťáka (E145) se nosí jen s oblečením pošťáka a ne s účesy, se kterými se nenosí batoh.
 */
export function accessoryAllowed(accessory, hair, clothes) {
  if (accessory === 'ksiltovka') return MH_RULES.ksiltovka_jen_s.includes(hair);
  if (accessory === 'batoh')
    return !MH_RULES.batoh_ne_s.includes(hair) && !MH_RULES.batoh_ne_s_obleceni.includes(clothes);
  if (accessory === 'brasna')
    return !MH_RULES.batoh_ne_s.includes(hair) && Object.values(POSTA_CLOTHES).includes(clothes);
  return !accessory;
}

/**
 * Podoba chodce z MakeHuman pro variantu (deterministicky, bez simulationRandom): 40 podob (variant % 40),
 * muži a ženy se střídají po čtyřech jako v modelLook, účes podle dnešního účesu podoby a styl variant % 4
 * vybírá oblečení a doplněk. Vrací { variant, typ, pohlavi, obleceni, boty, vlasy, oci, doplnek, duhovka }
 * se jmény vázaných kusů modelu (doplnek je '' bez doplňku).
 */
export function podobaChodce(variant) {
  const v = ((variant % 40) + 40) % 40;
  const female = Math.floor(v / 4) % 2 === 1,
    style = v % 4,
    round = Math.floor(v / 8);
  const order = female ? FEMALE_HAIR_ORDER : MALE_HAIR_ORDER;
  const hair = MH_HAIR[order[round % order.length]];
  const clothes = (female ? FEMALE_CLOTHES : MALE_CLOTHES)[style][round];
  const sex = female ? 'zena' : 'muz';
  let accessory = style === 2 || (style === 3 && female) ? 'batoh' : style === 3 ? 'ksiltovka' : '';
  if (accessory && !accessoryAllowed(accessory, hair, clothes)) accessory = '';
  // pořadí podoby v pohlaví (0–19): typy se střídají dokola, každý aspoň 3×
  const types = female ? FEMALE_TYPES : MALE_TYPES;
  const iris = v % 6 >= 4 ? 0 : (v * 3 + (v >> 2)) % 5; // jako duhovka v modelLook
  return {
    variant: v,
    typ: types[(4 * round + style) % types.length],
    pohlavi: sex,
    obleceni: clothes,
    boty: MH_SHOES[clothes],
    vlasy: hair,
    oci: 'oci-' + sex,
    doplnek: accessory ? accessory + (accessory === 'batoh' ? '-' + sex : '') : '',
    duhovka: MH_IRIS[iris],
  };
}

/** Podoba hlavní postavy: pevné sítě typu hrdina ve variantě 'tricko' (výchozí) nebo 'kosile'. */
export function podobaHrdiny(varianta = 'tricko') {
  return { hrdina: true, varianta, typ: 'hrdina', pohlavi: 'muz' };
}

// Pošťák a pošťačka (E145, krok 4): oblečení podle pohlaví, brašna přes rameno (vázaný kus brasna-<pohlaví>
// z postavy-profese.glb, tools/postavy_rb/brasna.py). Brašna se nenosí s účesy, se kterými se nenosí batoh
// (dlouhé vlasy a cop by ležely přes popruh na zádech).
export const POSTA_CLOTHES = Object.freeze({ muz: 'casualsuit05', zena: 'female_casualsuit01' });
export const POSTA_VARIANTS = 24;
// Paleta posta (sRGB, ve hře lineární): muž tmavomodrá bunda se žlutými lemy (límec, manžety, spodní lem)
// a světle modrou košilí pod ní, žena modré tričko; oba tmavé kalhoty, černé boty a tmavě hnědá brašna.
export const POSTA_COLORS = Object.freeze({
  bunda: 0x1f3a6b,
  lem: 0xf2c200,
  kosile: 0xb7cde3,
  tricko: 0x2f62b0,
  kalhoty: 0x262b33,
  boty: 0x1e1f22,
  podrazka: 0x2a2a2a,
  brasna: 0x4a3324,
});

/** Je pošťák varianty žena? Muži a ženy se střídají (sudé muži, liché ženy). */
export const postaFemale = (variant) => (((variant % POSTA_VARIANTS) + POSTA_VARIANTS) % POSTA_VARIANTS) % 2 === 1;

/** Účes pošťáka varianty (jméno účesu z MALE_HAIR a FEMALE_HAIR): jen ty, se kterými se brašna nosí. */
export function postaHairStyle(variant) {
  const v = ((variant % POSTA_VARIANTS) + POSTA_VARIANTS) % POSTA_VARIANTS;
  const female = postaFemale(v),
    i = v >> 1;
  const styles = (female ? FEMALE_HAIR_ORDER : MALE_HAIR_ORDER).filter((name) =>
    accessoryAllowed('brasna', MH_HAIR[name], POSTA_CLOTHES[female ? 'zena' : 'muz']),
  );
  return styles[(i + Math.floor(i / 6)) % styles.length];
}

/**
 * Podoba pošťáka pro variantu (0–23, deterministicky): muži a ženy se střídají, každý typ těla pohlaví
 * se objeví dvakrát, účesy jen ty, se kterými se brašna nosí. Vrací stejná pole jako podobaChodce.
 */
export function podobaPostaka(variant) {
  const v = ((variant % POSTA_VARIANTS) + POSTA_VARIANTS) % POSTA_VARIANTS;
  const female = postaFemale(v),
    i = v >> 1; // pořadí v pohlaví 0–11
  const sex = female ? 'zena' : 'muz';
  const types = female ? FEMALE_TYPES : MALE_TYPES;
  const iris = v % 6 >= 4 ? 0 : (v * 3 + (v >> 2)) % 5; // jako duhovka v modelLook
  return {
    variant: v,
    posta: true,
    typ: types[i % types.length],
    pohlavi: sex,
    obleceni: POSTA_CLOTHES[sex],
    boty: MH_SHOES[POSTA_CLOTHES[sex]],
    vlasy: MH_HAIR[postaHairStyle(v)],
    oci: 'oci-' + sex,
    doplnek: 'brasna-' + sex,
    duhovka: MH_IRIS[iris],
  };
}

// Oblek (elegantsuit01) nemá v paletách modelLook vlastní barvu: E137 kreslí jen tričko a kalhoty. Sako,
// rukávy a kalhoty dostanou tmavou barvu podle varianty a košile světlou (jako náhledy kroku 5,
// tools/postavy_mh/sestav.py OBLEKY). Barvy jsou sRGB, převádějí se na lineární.
export const SUIT_COLORS = Object.freeze([0x222a33, 0x2b3a55, 0x3a3a3a, 0x1f2933]);
export const SUIT_SHIRT = 0xe6e2da;
const SUITS = ['elegantsuit01'];
const slot = (name) => CHARACTER_SLOTS.indexOf(name);

/** Lineární složka barvy ze sRGB 0–1. */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
/** sRGB složka barvy z lineární 0–1. */
export function linearToSrgb(c) {
  const x = Math.min(1, Math.max(0, c));
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}
const linearHex = (hex) => [hex >> 16, (hex >> 8) & 255, hex & 255].map((c) => srgbToLinear(c / 255));

/**
 * Paleta skupin pro realistickou postavu z palety modelLook (pole lineárních RGB podle CHARACTER_SLOTS):
 * rukávy oblečení MakeHuman jsou látka, takže skupina rukav dostane barvu vrsku (u postavy E137 znamená
 * rukav u krátkého rukávu kůži paže). Oblek dostane tmavé sako, rukávy a kalhoty a světlou košili (lem).
 * Paleta modelLook se nemění.
 */
export function mhPalette(palette, podoba) {
  const out = palette.map((rgb) => [...rgb]);
  out[slot('rukav')] = [...palette[slot('vrsek')]];
  if (!podoba.hrdina && SUITS.includes(podoba.obleceni)) {
    const suit = linearHex(SUIT_COLORS[podoba.variant % SUIT_COLORS.length]);
    for (const name of ['vrsek', 'rukav', 'kalhoty']) out[slot(name)] = [...suit];
    out[slot('lem')] = linearHex(SUIT_SHIRT);
  }
  return out;
}

// --------------------------------------------------------------------------- čtení ---

const COMPONENT = { 5120: 'i8', 5121: 'u8', 5122: 'i16', 5123: 'u16', 5125: 'u32', 5126: 'f32' };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/**
 * GLB → { extras, meshes: Map(jméno → { attributes: { ATRIBUT: { data, format } }, index }) }.
 * data je typované pole syrových čísel, format zápis typu ('i16x4', 'u16x2n' = normalizované …),
 * index { data, format } nebo null (tvary typů sdílejí indexy topologie). Vyhodí chybu u poškozeného
 * souboru; obsah ověří validMhModel.
 */
export function mhModelParts(buffer) {
  const glb = parseGlb(buffer);
  const access = (index) => {
    const accessor = glb.json.accessors?.[index];
    const data = readAccessor(glb, index);
    return {
      data,
      format: COMPONENT[accessor.componentType] + 'x' + WIDTH[accessor.type] + (accessor.normalized ? 'n' : ''),
    };
  };
  const meshes = new Map();
  for (const node of glb.json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    if (node.matrix || node.translation || node.rotation || node.scale || node.children?.length)
      throw new Error('síť ' + node.name + ' má neuplatněnou transformaci');
    const mesh = glb.json.meshes?.[node.mesh];
    if (!mesh || typeof node.name !== 'string' || meshes.has(node.name) || mesh.primitives?.length !== 1)
      throw new Error('neplatná síť ' + node.name);
    const primitive = mesh.primitives[0];
    if ((primitive.mode ?? 4) !== 4) throw new Error('síť ' + node.name + ' nemá trojúhelníky');
    const attributes = {};
    for (const [name, index] of Object.entries(primitive.attributes ?? {})) attributes[name] = access(index);
    meshes.set(node.name, { attributes, index: primitive.indices === undefined ? null : access(primitive.indices) });
  }
  const scene = glb.json.scenes?.[glb.json.scene ?? 0];
  return { extras: scene?.extras ?? null, meshes };
}

// ------------------------------------------------------------------------- kontrola ---

const BODY_FORMATS = { TEXCOORD_0: 'u16x2n', JOINTS_0: 'u8x4', WEIGHTS_0: 'u8x4n', _SKUPINA: 'u8x4' };
const SHAPE_FORMATS = { POSITION: 'i16x4', NORMAL: 'i8x4n' };
const PIECE_FORMATS = {
  _TROJ: 'u16x1',
  _BARY: 'u16x2n',
  _POSUN: 'i16x4',
  _NORMALA: 'i8x4n',
  ...BODY_FORMATS,
};
const FIXED_FORMATS = { POSITION: 'f32x3', NORMAL: 'i8x4n', ...BODY_FORMATS };
const WIDTHS = { u16x2n: 2, u8x4: 4, u8x4n: 4, i16x4: 4, i8x4n: 4, u16x1: 1, f32x3: 3 };

const finite3 = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function decodeBase64(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Bitová maska (bity od nejnižšího, jako numpy packbits bitorder='little') → Uint8Array 0/1, nebo null. */
export function decodeMask(text, count) {
  const bytes = decodeBase64(text);
  if (!bytes || !Number.isSafeInteger(count) || count < 0 || bytes.length !== Math.ceil(count / 8)) return null;
  const mask = new Uint8Array(count);
  for (let i = 0; i < count; i++) mask[i] = (bytes[i >> 3] >> (i & 7)) & 1;
  return mask;
}

// Síť s danými atributy: vrátí počet vrcholů, nebo vyhodí chybu.
function checkMesh(model, name, formats, { indexed = true, joints = BONES } = {}) {
  const mesh = model.meshes.get(name);
  if (!mesh) throw new Error('chybí síť ' + name);
  let count = -1;
  for (const [attribute, format] of Object.entries(formats)) {
    const entry = mesh.attributes[attribute];
    if (!entry || entry.format !== format) throw new Error(name + ': atribut ' + attribute + ' má špatný typ');
    const n = entry.data.length / WIDTHS[format];
    if (count < 0) count = n;
    else if (n !== count) throw new Error(name + ': atributy mají různý počet vrcholů');
  }
  if (count <= 0) throw new Error(name + ': prázdná síť');
  const attrs = mesh.attributes;
  if (attrs.POSITION?.format === 'f32x3' && !attrs.POSITION.data.every(Number.isFinite))
    throw new Error(name + ': poloha není číslo');
  if (attrs.WEIGHTS_0) {
    const w = attrs.WEIGHTS_0.data,
      j = attrs.JOINTS_0.data,
      s = attrs._SKUPINA.data;
    for (let i = 0; i < count; i++) {
      if (w[4 * i] + w[4 * i + 1] + w[4 * i + 2] + w[4 * i + 3] !== 255)
        throw new Error(name + ': součet vah vrcholu ' + i + ' není 255');
      for (let k = 0; k < 4; k++) if (w[4 * i + k] > 0 && j[4 * i + k] >= joints) throw new Error(name + ': kost');
      if (s[4 * i] >= CHARACTER_SLOTS.length || s[4 * i + 1] >= BONES) throw new Error(name + ': skupina nebo díl');
    }
  }
  if (indexed) {
    if (!mesh.index || mesh.index.format !== 'u16x1') throw new Error(name + ': indexy nejsou u16');
    const index = mesh.index.data;
    if (index.length === 0 || index.length % 3) throw new Error(name + ': neúplné trojúhelníky');
    for (let i = 0; i < index.length; i++) if (index[i] >= count) throw new Error(name + ': index mimo rozsah');
  } else if (mesh.index) throw new Error(name + ': tvar nemá mít indexy');
  return count;
}

const triangles = (model, name) => model.meshes.get(name).index.data.length / 3;

function checkSkeleton(id, typ) {
  if (!isObject(typ) || !['muz', 'zena'].includes(typ.pohlavi) || !['young', 'old'].includes(typ.kuze))
    throw new Error('typ ' + id + ': pohlaví nebo kůže');
  if (!isObject(typ.kostra) || !SKELETON_POINTS.every((point) => finite3(typ.kostra[point])))
    throw new Error('typ ' + id + ': kostra');
  if (!finite3(typ.dlan_normala) || Math.hypot(...typ.dlan_normala) < 0.5) throw new Error('typ ' + id + ': dlaň');
  if (
    !isObject(typ.dily) ||
    !PART_NAMES.every((part) => {
      const d = typ.dily[part];
      return isObject(d) && finite3(d.stred) && finite3(d.rozmer) && d.rozmer.every((v) => v > 0);
    })
  )
    throw new Error('typ ' + id + ': díly');
}

function checkMasks(model, name, level, info, sex, shoes) {
  const expected = {
    skryti: () => triangles(model, `telo-${sex}-${level}`),
    skryti_bot: () => (shoes ? triangles(model, `kus-${shoes}-${level}`) : -1),
    kuze_vlasy: () => triangles(model, `telo-${sex}-L0`),
  };
  for (const [mask, count] of Object.entries(expected)) {
    if (info[mask] === undefined) continue;
    if (info[mask + '_pocet'] !== count() || !decodeMask(info[mask], count()))
      throw new Error(`${name} ${level}: maska ${mask}`);
  }
}

/**
 * Najde první vadu modelu (podvržený, poškozený nebo neúplný soubor): chybějící sítě a typy, špatné typy
 * atributů, indexy a vazby mimo rozsah, součet vah ≠ 255, NaN, vadné masky. Vrací text chyby, nebo ''.
 */
export function mhModelProblem(model) {
  try {
    if (!isObject(model) || !(model.meshes instanceof Map) || !isObject(model.extras)) throw new Error('není model');
    const ex = model.extras;
    if (ex.verze !== MH_VERSION) throw new Error('verze modelu');
    if (JSON.stringify(ex.skupiny) !== JSON.stringify(CHARACTER_SLOTS)) throw new Error('barevné skupiny');
    if (JSON.stringify(ex.dily) !== JSON.stringify([...PART_NAMES, 'telefon'])) throw new Error('díly');
    if (!isObject(ex.typy) || !isObject(ex.kusy) || !isObject(ex.atlas?.posuny)) throw new Error('extras');
    for (const id of [...MALE_TYPES, ...FEMALE_TYPES, 'hrdina']) checkSkeleton(id, ex.typy[id]);
    const sexes = { muz: 'm', zena: 'z' };
    const bodies = {};
    for (const [sex, short] of Object.entries(sexes))
      for (const level of ['L0', 'L1']) bodies[sex + level] = checkMesh(model, `telo-${short}-${level}`, BODY_FORMATS);
    for (const id of [...MALE_TYPES, ...FEMALE_TYPES]) {
      const sex = ex.typy[id].pohlavi;
      if (sex !== (MALE_TYPES.includes(id) ? 'muz' : 'zena')) throw new Error('typ ' + id + ': pohlaví');
      for (const level of ['L0', 'L1'])
        if (checkMesh(model, `tvar-${id}-${level}`, SHAPE_FORMATS, { indexed: false }) !== bodies[sex + level])
          throw new Error(`tvar-${id}-${level}: počet vrcholů`);
    }
    // kusy, které podoby potřebují, se všemi úrovněmi
    const needed = new Map();
    const need = (name, levels) => needed.set(name, levels);
    for (let v = 0; v < 40; v++) {
      const p = podobaChodce(v);
      need(p.obleceni, ['L0', 'L1']);
      need('obalka-' + p.obleceni, ['L2']);
      need(p.boty, ['L0', 'L1']);
      need(p.vlasy, MH_LEVELS);
      need(p.oci, ['L0', 'L1']);
      if (p.doplnek) need(p.doplnek, MH_LEVELS);
    }
    for (const [name, levels] of needed)
      if (!levels.every((level) => isObject(ex.kusy[name]?.urovne?.[level]))) throw new Error('chybí kus ' + name);
    for (const [name, piece] of Object.entries(ex.kusy)) {
      if (!isObject(piece) || !sexes[piece.pohlavi] || !isObject(piece.urovne)) throw new Error('kus ' + name);
      const short = sexes[piece.pohlavi];
      const bodyTriangles = triangles(model, `telo-${short}-L0`);
      const shoes = MH_SHOES[name] ?? null;
      for (const [level, info] of Object.entries(piece.urovne)) {
        if (!MH_LEVELS.includes(level) || !isObject(info)) throw new Error('kus ' + name + ': úroveň');
        const mesh = `kus-${name}-${level}`;
        checkMesh(model, mesh, PIECE_FORMATS);
        const bound = model.meshes.get(mesh).attributes._TROJ.data;
        for (let i = 0; i < bound.length; i++)
          if (bound[i] >= bodyTriangles) throw new Error(mesh + ': vazba mimo tělo');
        checkMasks(model, name, level, info, short, shoes && level !== 'L2' ? shoes : null);
      }
    }
    for (const level of MH_LEVELS) checkMesh(model, 'hrdina-' + level, FIXED_FORMATS);
    if (checkMesh(model, 'telefon', FIXED_FORMATS) && !model.meshes.get('telefon').attributes.POSITION.data.length)
      throw new Error('telefon');
    for (const [key, shift] of Object.entries(ex.atlas.posuny))
      if (typeof key !== 'string' || !Array.isArray(shift) || shift.length !== 2 || !shift.every(Number.isFinite))
        throw new Error('posuny atlasu');
    return '';
  } catch (error) {
    return error.message;
  }
}

/** Model realistických postav je úplný a v pořádku (viz mhModelProblem). */
export function validMhModel(model) {
  return mhModelProblem(model) === '';
}

// ------------------------------------------------------------------------- kostra ---

const skeletonCache = new WeakMap();
const frameCache = new WeakMap();
function perModel(cache, model) {
  let entry = cache.get(model);
  if (!entry) cache.set(model, (entry = new Map()));
  return entry;
}
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * Tabulka kostry typu ve tvaru character-skeleton.js: { body, dily: { díl: { stred, kvadr } }, telefon }.
 * Pro jeden model a typ vrací vždy tentýž zamčený objekt (kostra se počítá jednou).
 */
export function mhSkeleton(model, typ) {
  const cache = perModel(skeletonCache, model);
  if (!cache.has(typ)) {
    const source = model.extras.typy[typ];
    const body = Object.fromEntries(SKELETON_POINTS.map((point) => [point, [...source.kostra[point]]]));
    const dily = Object.fromEntries(
      PART_NAMES.map((part) => [part, { stred: [...source.dily[part].stred], kvadr: [...source.dily[part].rozmer] }]),
    );
    // telefon v pravé dlani: střed a osy (displej od dlaně, délka ke konečkům prstů) pro IK telefonu
    const frame = palmFrame(source);
    const telefon = { stred: mhPhonePivot(model, typ), osy: [frame.x, frame.y, frame.z] };
    cache.set(typ, freeze({ body, dily, telefon }));
  }
  return cache.get(typ);
}

/** Poloměr obalové koule postavy kolem pánve: 1,14 m pro postavu 1,80 m, úměrně výšce temene. */
export function boundRadius(kostra) {
  return (1.14 * kostra.body.temeno[1]) / 1.8;
}

// Soustava dlaně pravé ruky typu (jako soustava_dlane v tools/postavy_mh/kusy.py): počátek v dlani,
// osa y ke konečkům prstů, x normála dlaně, z = x × y.
function palmFrame(typ) {
  const k = typ.kostra,
    o = k['dlan-1'];
  const y = sub(o, k['zapesti-1']);
  normalize(y);
  const n = typ.dlan_normala,
    d = dot(n, y);
  const x = [n[0] - d * y[0], n[1] - d * y[1], n[2] - d * y[2]];
  normalize(x);
  return { o, x, y, z: cross(x, y) };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function normalize(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  v[0] /= l;
  v[1] /= l;
  v[2] /= l;
  return v;
}

/** Střed telefonu v klidové póze typu: sem patří pomocná kost telefonu. */
export function mhPhonePivot(model, typ) {
  const frame = palmFrame(model.extras.typy[typ]);
  const p = model.meshes.get('telefon').attributes.POSITION.data;
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    const w = toFrame(frame, p[i], p[i + 1], p[i + 2], true);
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], w[k]);
      max[k] = Math.max(max[k], w[k]);
    }
  }
  return min.map((v, k) => (v + max[k]) / 2);
}
function toFrame(f, a, b, c, point) {
  const o = point ? f.o : [0, 0, 0];
  return [0, 1, 2].map((k) => o[k] + a * f.x[k] + b * f.y[k] + c * f.z[k]);
}

// ----------------------------------------------------------------------- skládání ---

const sexShort = (sex) => (sex === 'zena' ? 'z' : 'm');

/** Polohy tvaru typu na úrovni L0 nebo L1 (Float64Array, 3 čísla na vrchol). */
export function shapePositions(model, typ, level) {
  const raw = model.meshes.get(`tvar-${typ}-${level}`).attributes.POSITION.data;
  const out = new Float64Array((raw.length / 4) * 3);
  for (let i = 0, j = 0; i < raw.length; i += 4, j += 3) {
    out[j] = raw[i] * POSITION_STEP;
    out[j + 1] = raw[i + 1] * POSITION_STEP;
    out[j + 2] = raw[i + 2] * POSITION_STEP;
  }
  return out;
}

// Místní soustavy trojúhelníků těla L0 typu: a, e1, e2, t, b, n (18 čísel na trojúhelník). Počítá se
// bez pomocných polí: skládá se při instalaci modelu pro všech 12 typů (E144, krok 10).
function bodyFrames(model, typ) {
  const cache = perModel(frameCache, model);
  if (!cache.has(typ)) {
    const P = shapePositions(model, typ, 'L0');
    const index = model.meshes.get(`telo-${sexShort(model.extras.typy[typ].pohlavi)}-L0`).index.data;
    const T = index.length / 3,
      f = new Float64Array(T * 18);
    for (let t = 0; t < T; t++) {
      const i = 3 * index[3 * t],
        j = 3 * index[3 * t + 1],
        k = 3 * index[3 * t + 2],
        o = 18 * t;
      const ax = P[i],
        ay = P[i + 1],
        az = P[i + 2];
      const e1x = P[j] - ax,
        e1y = P[j + 1] - ay,
        e1z = P[j + 2] - az;
      const e2x = P[k] - ax,
        e2y = P[k + 1] - ay,
        e2z = P[k + 2] - az;
      let nx = e1y * e2z - e1z * e2y,
        ny = e1z * e2x - e1x * e2z,
        nz = e1x * e2y - e1y * e2x;
      const ln = Math.hypot(nx, ny, nz) || 1;
      nx /= ln;
      ny /= ln;
      nz /= ln;
      const lt = Math.hypot(e1x, e1y, e1z) || 1;
      const tx = e1x / lt,
        ty = e1y / lt,
        tz = e1z / lt;
      f[o] = ax;
      f[o + 1] = ay;
      f[o + 2] = az;
      f[o + 3] = e1x;
      f[o + 4] = e1y;
      f[o + 5] = e1z;
      f[o + 6] = e2x;
      f[o + 7] = e2y;
      f[o + 8] = e2z;
      f[o + 9] = tx;
      f[o + 10] = ty;
      f[o + 11] = tz;
      f[o + 12] = ny * tz - nz * ty;
      f[o + 13] = nz * tx - nx * tz;
      f[o + 14] = nx * ty - ny * tx;
      f[o + 15] = nx;
      f[o + 16] = ny;
      f[o + 17] = nz;
    }
    cache.set(typ, f);
  }
  return cache.get(typ);
}

// Polohy a normály těla typu na úrovni (jednou pro každý model, typ a úroveň).
const shapeCache = new WeakMap();
function bodyShape(model, typ, level) {
  const cache = perModel(shapeCache, model);
  const key = typ + level;
  if (!cache.has(key)) {
    const position = shapePositions(model, typ, level);
    const raw = model.meshes.get(`tvar-${typ}-${level}`).attributes.NORMAL.data;
    const normal = new Float64Array(position.length);
    for (let i = 0; i < position.length / 3; i++) {
      const x = snorm(raw[4 * i]),
        y = snorm(raw[4 * i + 1]),
        z = snorm(raw[4 * i + 2]);
      const l = Math.hypot(x, y, z) || 1;
      normal[3 * i] = x / l;
      normal[3 * i + 1] = y / l;
      normal[3 * i + 2] = z / l;
    }
    cache.set(key, { position, normal });
  }
  return cache.get(key);
}

/**
 * Polohy a normály vázaného kusu na typu těla (Float64Array, 3 čísla na vrchol) vzorcem
 * p = a + u·e1 + v·e2 + dt·t + db·b + dn·n v soustavě trojúhelníku těla L0 typu.
 */
export function placePiece(model, typ, mesh) {
  const attrs = model.meshes.get(mesh).attributes;
  const tri = attrs._TROJ.data,
    bary = attrs._BARY.data,
    shift = attrs._POSUN.data,
    nm = attrs._NORMALA.data;
  const f = bodyFrames(model, typ);
  const count = tri.length,
    position = new Float64Array(count * 3),
    normal = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) {
    const o = 18 * tri[i],
      u = bary[2 * i] / 65535,
      v = bary[2 * i + 1] / 65535;
    const dt = shift[4 * i] * OFFSET_STEP,
      db = shift[4 * i + 1] * OFFSET_STEP,
      dn = shift[4 * i + 2] * OFFSET_STEP;
    const nt = snorm(nm[4 * i]),
      nb = snorm(nm[4 * i + 1]),
      nn = snorm(nm[4 * i + 2]);
    let lx = 0,
      ly = 0,
      lz = 0;
    for (let k = 0; k < 3; k++) {
      position[3 * i + k] =
        f[o + k] + u * f[o + 3 + k] + v * f[o + 6 + k] + dt * f[o + 9 + k] + db * f[o + 12 + k] + dn * f[o + 15 + k];
      const c = nt * f[o + 9 + k] + nb * f[o + 12 + k] + nn * f[o + 15 + k];
      if (k === 0) lx = c;
      else if (k === 1) ly = c;
      else lz = c;
    }
    const l = Math.hypot(lx, ly, lz) || 1;
    normal[3 * i] = lx / l;
    normal[3 * i + 1] = ly / l;
    normal[3 * i + 2] = lz / l;
  }
  return { position, normal };
}
const snorm = (c) => Math.max(c / 127, -1);

// Pevná síť (hrdina, telefon): polohy f32 a normály i8.
function fixedMesh(model, mesh, frame = null) {
  const attrs = model.meshes.get(mesh).attributes;
  const p = attrs.POSITION.data,
    n = attrs.NORMAL.data,
    count = p.length / 3;
  const position = new Float64Array(count * 3),
    normal = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) {
    let q = [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
    let m = normalize([snorm(n[4 * i]), snorm(n[4 * i + 1]), snorm(n[4 * i + 2])]);
    if (frame) {
      q = toFrame(frame, q[0], q[1], q[2], true);
      m = normalize(toFrame(frame, m[0], m[1], m[2], false));
    }
    position.set(q, 3 * i);
    normal.set(m, 3 * i);
  }
  return { position, normal };
}

/**
 * Seznam částí podoby na úrovni: [{ mesh, kind, ... }]. Tělo (L0, L1), vázané kusy, obálka L2 a telefon.
 */
export function mhPieces(podoba, level) {
  if (podoba.hrdina) {
    const mesh = (podoba.varianta === 'kosile' ? 'hrdina-kosile-' : 'hrdina-') + level;
    return [{ mesh, kind: 'pevna' }];
  }
  const out = [];
  const names =
    level === 'L2'
      ? ['obalka-' + podoba.obleceni, podoba.vlasy, podoba.doplnek]
      : [podoba.obleceni, podoba.boty, podoba.vlasy, podoba.oci, podoba.doplnek];
  if (level !== 'L2') out.push({ mesh: `telo-${sexShort(podoba.pohlavi)}-${level}`, kind: 'telo' });
  for (const name of names) if (name) out.push({ mesh: `kus-${name}-${level}`, kind: 'kus', name });
  if (podoba.telefon) out.push({ mesh: 'telefon', kind: 'telefon' });
  return out;
}

function orMask(target, text, count) {
  if (text === undefined) return;
  const mask = decodeMask(text, count);
  for (let i = 0; i < count; i++) target[i] |= mask[i];
}

/**
 * Složí postavu z modelu do jednoho pole vrcholů se stejným rozložením atributů na všech úrovních:
 * position a normal Float32Array (3 na vrchol), uv Uint16Array (2, normalizované, UV atlasu s posuny
 * variant kůže a očí), color Uint8Array (4: sRGB barva skupiny z palety a drsnost v alfě), skinIndex
 * Uint16Array (4, kosti v pořadí dílů a telefon 11), skinWeight Uint8Array (4, součet 255), index
 * Uint16Array (Uint32Array nad 65 535 vrcholů). Masky skryjí tělo pod oblečením a boty pod nohavicí,
 * kůže pod vlasy L0 dostane barvu vlasů. paleta: lineární RGB podle CHARACTER_SLOTS (viz mhPalette).
 * options.atlas: průchozí vrcholy (oči) nesou 0,5 pro atlas; bez atlasu (krok 7) barvu palety.
 * Vrací i ranges { síť: [první vrchol, počet] } a triangles.
 */
export function composeMh(model, podoba, level, paleta, { atlas = false } = {}) {
  if (!MH_LEVELS.includes(level)) throw new Error('neznámá úroveň ' + level);
  const ex = model.extras;
  const pieces = mhPieces(podoba, level);
  const typ = ex.typy[podoba.typ];
  const sex = sexShort(typ.pohlavi);
  // skryté trojúhelníky těla a bot, kůže pod vlasy
  let hidden = null,
    hairSkin = null,
    hiddenShoes = null;
  if (!podoba.hrdina && level !== 'L2') {
    const bodyTris = triangles(model, `telo-${sex}-${level}`);
    hidden = new Uint8Array(bodyTris);
    for (const piece of pieces)
      if (piece.kind === 'kus') orMask(hidden, ex.kusy[piece.name].urovne[level].skryti, bodyTris);
    const hair = ex.kusy[podoba.vlasy].urovne[level];
    if (hair.kuze_vlasy !== undefined) hairSkin = decodeMask(hair.kuze_vlasy, hair.kuze_vlasy_pocet);
    const clothes = ex.kusy[podoba.obleceni].urovne[level];
    if (clothes.skryti_bot !== undefined) hiddenShoes = decodeMask(clothes.skryti_bot, clothes.skryti_bot_pocet);
  }
  const shifts = ex.atlas.posuny;
  const parts = pieces.map((piece) => {
    const source = model.meshes.get(piece.mesh);
    let geometry,
      uvShift = null,
      keep = null,
      duplicate = null;
    if (piece.kind === 'telo') {
      geometry = bodyShape(model, podoba.typ, level);
      uvShift = shifts[`kuze-${typ.pohlavi}-${typ.kuze}`] ?? null;
      keep = hidden;
      if (level === 'L0') duplicate = hairSkin;
    } else if (piece.kind === 'kus') {
      geometry = placePiece(model, podoba.typ, piece.mesh);
      if (ex.kusy[piece.name].druh === 'oci') uvShift = shifts['oci-' + (podoba.duhovka ?? 'hneda')] ?? null;
      if (piece.name === podoba.boty) keep = hiddenShoes;
    } else geometry = fixedMesh(model, piece.mesh, piece.kind === 'telefon' ? palmFrame(typ) : null);
    const index = source.index.data;
    const tris = [];
    const dup = new Map();
    let extra = 0;
    for (let t = 0; t < index.length / 3; t++) {
      if (keep && keep[t]) continue;
      if (duplicate && duplicate[t]) {
        for (let k = 0; k < 3; k++) {
          const v = index[3 * t + k];
          if (!dup.has(v)) dup.set(v, extra++);
        }
      }
      tris.push(t);
    }
    return { piece, source, geometry, uvShift, tris, duplicate, dup, count: geometry.position.length / 3 + extra };
  });
  const vertices = parts.reduce((n, p) => n + p.count, 0),
    indices = parts.reduce((n, p) => n + p.tris.length * 3, 0);
  const position = new Float32Array(vertices * 3),
    normal = new Float32Array(vertices * 3),
    uv = new Uint16Array(vertices * 2),
    color = new Uint8Array(vertices * 4),
    skinIndex = new Uint16Array(vertices * 4),
    skinWeight = new Uint8Array(vertices * 4),
    index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  const srgb = paleta.map((rgb) => rgb.map((c) => Math.round(linearToSrgb(c) * 255)));
  const half = Math.round(linearToSrgb(0.5) * 255);
  const hairSlot = slot('vlasy');
  const ranges = {};
  let base = 0,
    k = 0;
  for (const part of parts) {
    const { geometry, source, uvShift, dup } = part;
    const a = source.attributes,
      n = geometry.position.length / 3;
    const writeVertex = (to, from, group) => {
      for (let c = 0; c < 3; c++) {
        position[3 * to + c] = geometry.position[3 * from + c];
        normal[3 * to + c] = geometry.normal[3 * from + c];
      }
      for (let c = 0; c < 2; c++) {
        const value = a.TEXCOORD_0.data[2 * from + c] + (uvShift ? Math.round(uvShift[c] * 65535) : 0);
        uv[2 * to + c] = Math.min(65535, Math.max(0, value));
      }
      const s = a._SKUPINA.data;
      const g = group ?? s[4 * from],
        rgb = !atlas || !(s[4 * from + 3] & FLAG_THROUGH) ? srgb[g] : [half, half, half];
      color[4 * to] = rgb[0];
      color[4 * to + 1] = rgb[1];
      color[4 * to + 2] = rgb[2];
      color[4 * to + 3] = s[4 * from + 2];
      for (let c = 0; c < 4; c++) {
        skinIndex[4 * to + c] = a.JOINTS_0.data[4 * from + c];
        skinWeight[4 * to + c] = a.WEIGHTS_0.data[4 * from + c];
      }
    };
    for (let i = 0; i < n; i++) writeVertex(base + i, i);
    for (const [from, extra] of dup) writeVertex(base + n + extra, from, hairSlot);
    const src = source.index.data;
    for (const t of part.tris) {
      const hair = part.duplicate && part.duplicate[t];
      for (let c = 0; c < 3; c++) {
        const v = src[3 * t + c];
        index[k++] = base + (hair ? n + dup.get(v) : v);
      }
    }
    ranges[part.piece.mesh] = [base, part.count];
    base += part.count;
  }
  return { position, normal, uv, color, skinIndex, skinWeight, index, ranges, triangles: indices / 3 };
}

export { PHONE_BONE as MH_PHONE_BONE };
// Kontrola vázaného kusu pro brašnu pošťáka v modelu profesí (character-profession.js, E145).
export { checkMesh as checkMhMesh, PIECE_FORMATS as MH_PIECE_FORMATS };
