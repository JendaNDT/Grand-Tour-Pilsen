// Postavy profesí z Microsoft Rocketbox (E145): čtení a kontrola modelu public/models/postavy-profese.glb
// (zapisuje ho tools/postavy_rb/glb.py), přepínače, skládání sítě profese, kostra a brašna pošťáka.
// Modul jen čte a skládá pole čísel, takže jde testovat v Node bez prohlížeče a three.js.
//
// Model nese pro každou z 10 profesí sítě profese-<jméno>-L0|L1|L2 v klidové póze hry (souřadnice jako
// u postav MakeHuman: x do strany, y nahoru, z dopředu, počátek na zemi mezi chodidly) a tabulku kostry.
// Vrcholy jsou seřazené podle materiálu, rozsahy a drsnost jsou v extras (místo atributu _SKUPINA).
// L0 a L1 mají UV v atlasu profesí a vrchol nese lineárně 0,5, L2 nemá UV a nese průměrnou barvu stěny
// (COLOR_0, sRGB). Brašna pošťáka je vázaný kus ve formátu E144 (kus-brasna-muz|zena-L0|L1|L2) s UV
// v neutrální ploše atlasu chodců; skládá se s postavou MakeHuman, ne s profesí.
import { MH_LEVELS, MH_PIECE_FORMATS, checkMhMesh, decodeMask, linearToSrgb, loadsMhModel } from './character-mh.js';
import { PART_NAMES, SKELETON_POINTS } from './character-skeleton.js';

export const PROFESSION_MODEL_URL = 'models/postavy-profese.glb';
export const PROFESSION_VERSION = 'rb-1';
export const PROFESSION_ROLES = Object.freeze({
  policie: Object.freeze(['policista1', 'policista2', 'policistka']),
  delnik: Object.freeze(['delnik1', 'delnik2', 'delnik3', 'delnik4', 'delnice']),
  ridic: Object.freeze(['ridic', 'ridicka']),
});
export const PROFESSIONS = Object.freeze(Object.values(PROFESSION_ROLES).flat());
export const POST_BAGS = Object.freeze({ muz: 'brasna-muz', zena: 'brasna-zena' });
/** Stropy trojúhelníků úrovní (zadání E145, stejné jako u chodců MakeHuman). */
export const PROFESSION_CAPS = Object.freeze({ L0: 5000, L1: 2400, L2: 1000 });
export const PROFESSION_ATLAS_FILES = Object.freeze({
  'atlas-profese.webp': 'textures/postavy/atlas-profese.webp',
  'atlas-profese-pul.webp': 'textures/postavy/atlas-profese-pul.webp',
});
const POSITION_STEP = 1e-4; // poloha i16 po 0,1 mm
const BONES = PART_NAMES.length; // profese nemají telefon
const HEIGHT = [1.6, 1.9];
const TEXTURED = { POSITION: 'i16x4', NORMAL: 'i8x4n', TEXCOORD_0: 'u16x2n', JOINTS_0: 'u8x4', WEIGHTS_0: 'u8x4n' };
const FORMATS = Object.freeze({
  L0: TEXTURED,
  L1: TEXTURED,
  L2: { POSITION: 'i16x4', NORMAL: 'i8x4n', COLOR_0: 'u8x4n', JOINTS_0: 'u8x4', WEIGHTS_0: 'u8x4n' },
});
const WIDTHS = { i16x4: 4, i8x4n: 4, u16x2n: 2, u8x4: 4, u8x4n: 4 };
/** Barva vrcholu L0 a L1: lineárně 0,5 v sRGB u8 (188). */
export const PROFESSION_HALF = Math.round(linearToSrgb(0.5) * 255);

// ------------------------------------------------------------------------- přepínače ---

/**
 * Režim profesí podle adresy: 'vypnuto' s ?profese=0 a vždy, když se nestahuje model realistických
 * postav (?postava=stylizovana|puvodni, ?modely=0), 'ukazka' s ?profese=ukazka (řada všech profesí před
 * hrdinou, jen ladění a kontrola autora), jinak 'zapnuto'. get(jméno) vrací hodnotu parametru (nebo null).
 */
export function professionMode(get) {
  if (!loadsMhModel(get) || get('profese') === '0') return 'vypnuto';
  return get('profese') === 'ukazka' ? 'ukazka' : 'zapnuto';
}

/** Role profese ('policie', 'delnik', 'ridic'), nebo null pro neznámé jméno. */
export function professionRole(id) {
  for (const [role, ids] of Object.entries(PROFESSION_ROLES)) if (ids.includes(id)) return role;
  return null;
}

// ------------------------------------------------------------------------- kontrola ---

const finite3 = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Síť profese: formáty, počty, váhy, kosti a indexy. Vrací { vertices, triangles }, nebo vyhodí chybu.
function checkProfessionMesh(model, name, level) {
  const mesh = model.meshes.get(name);
  if (!mesh) throw new Error('chybí síť ' + name);
  let count = -1;
  for (const [attribute, format] of Object.entries(FORMATS[level])) {
    const entry = mesh.attributes[attribute];
    if (!entry || entry.format !== format) throw new Error(name + ': atribut ' + attribute + ' má špatný typ');
    const n = entry.data.length / WIDTHS[format];
    if (count < 0) count = n;
    else if (n !== count) throw new Error(name + ': atributy mají různý počet vrcholů');
  }
  if (count <= 0) throw new Error(name + ': prázdná síť');
  const w = mesh.attributes.WEIGHTS_0.data,
    j = mesh.attributes.JOINTS_0.data;
  for (let i = 0; i < count; i++) {
    if (w[4 * i] + w[4 * i + 1] + w[4 * i + 2] + w[4 * i + 3] !== 255)
      throw new Error(name + ': součet vah vrcholu ' + i + ' není 255');
    for (let k = 0; k < 4; k++) if (w[4 * i + k] > 0 && j[4 * i + k] >= BONES) throw new Error(name + ': kost');
  }
  const n = mesh.attributes.NORMAL.data;
  for (let i = 0; i < count; i++)
    if (n[4 * i] === 0 && n[4 * i + 1] === 0 && n[4 * i + 2] === 0) throw new Error(name + ': nulová normála');
  if (!mesh.index || mesh.index.format !== 'u16x1') throw new Error(name + ': indexy nejsou u16');
  const index = mesh.index.data;
  if (index.length === 0 || index.length % 3) throw new Error(name + ': neúplné trojúhelníky');
  for (let i = 0; i < index.length; i++) if (index[i] >= count) throw new Error(name + ': index mimo rozsah');
  return { vertices: count, triangles: index.length / 3 };
}

function checkProfession(model, id, info) {
  if (!isObject(info) || info.role !== professionRole(id) || !['muz', 'zena'].includes(info.pohlavi))
    throw new Error('profese ' + id + ': role nebo pohlaví');
  if (!Number.isFinite(info.vyska) || info.vyska < HEIGHT[0] || info.vyska > HEIGHT[1])
    throw new Error('profese ' + id + ': výška');
  if (!isObject(info.kostra) || !SKELETON_POINTS.every((point) => finite3(info.kostra[point])))
    throw new Error('profese ' + id + ': kostra');
  if (!finite3(info.dlan_normala) || Math.hypot(...info.dlan_normala) < 0.5)
    throw new Error('profese ' + id + ': dlaň');
  if (
    !isObject(info.dily) ||
    !PART_NAMES.every((part) => {
      const d = info.dily[part];
      return isObject(d) && finite3(d.stred) && finite3(d.rozmer) && d.rozmer.every((v) => v > 0);
    })
  )
    throw new Error('profese ' + id + ': díly');
  if (!isObject(info.urovne)) throw new Error('profese ' + id + ': úrovně');
  for (const level of MH_LEVELS) {
    const name = `profese-${id}-${level}`;
    const { vertices, triangles } = checkProfessionMesh(model, name, level);
    const lod = info.urovne[level];
    if (!isObject(lod) || lod.trojuhelniku !== triangles || lod.vrcholu !== vertices)
      throw new Error(name + ': počty v extras');
    if (triangles > PROFESSION_CAPS[level]) throw new Error(name + ': nad stropem trojúhelníků');
    // materiály: souvislé rozsahy vrcholů od 0 do konce, drsnost 0–1
    if (!Array.isArray(lod.materialy) || !lod.materialy.length) throw new Error(name + ': materiály');
    let next = 0;
    for (const material of lod.materialy) {
      const range = material?.vrcholy;
      if (
        !Array.isArray(range) ||
        range[0] !== next ||
        !Number.isSafeInteger(range[1]) ||
        range[1] <= 0 ||
        !Number.isFinite(material.drsnost) ||
        material.drsnost < 0 ||
        material.drsnost > 1
      )
        throw new Error(name + ': rozsah materiálu');
      next += range[1];
    }
    if (next !== vertices) throw new Error(name + ': materiály nepokrývají vrcholy');
  }
}

// Brašna pošťáka: vázaný kus E144 na trojúhelnících těla L0 pohlaví v modelu MakeHuman.
function checkBag(model, mhModel, sex) {
  const name = POST_BAGS[sex];
  const piece = model.extras.kusy?.[name];
  if (!isObject(piece) || piece.pohlavi !== sex || !isObject(piece.urovne)) throw new Error('kus ' + name);
  const short = sex === 'zena' ? 'z' : 'm';
  const bodyTriangles = (level) => mhModel.meshes.get(`telo-${short}-${level}`)?.index?.data.length / 3;
  for (const level of MH_LEVELS) {
    const mesh = `kus-${name}-${level}`;
    const info = piece.urovne[level];
    if (!isObject(info)) throw new Error('kus ' + name + ': úroveň ' + level);
    checkMhMesh(model, mesh, MH_PIECE_FORMATS);
    const bound = model.meshes.get(mesh).attributes._TROJ.data;
    const limit = bodyTriangles('L0');
    for (let i = 0; i < bound.length; i++) if (bound[i] >= limit) throw new Error(mesh + ': vazba mimo tělo');
    if (info.skryti !== undefined) {
      const count = bodyTriangles(level);
      if (info.skryti_pocet !== count || !decodeMask(info.skryti, count)) throw new Error(mesh + ': maska skrytí');
    }
  }
}

/**
 * Najde první vadu modelu profesí: verze, díly, profese a jejich sítě, stropy, materiály, atlas
 * (sha256 souborů z extras proti atlasSha(cesta), např. manifestu vydání), návaznost brašny na model
 * MakeHuman (otisk jeho atlasu a trojúhelníky těla). Vrací text chyby, nebo ''.
 */
export function professionModelProblem(model, mhModel, atlasSha = () => null) {
  try {
    if (!isObject(model) || !(model.meshes instanceof Map) || !isObject(model.extras)) throw new Error('není model');
    if (!isObject(mhModel) || !(mhModel.meshes instanceof Map) || !isObject(mhModel.extras?.atlas))
      throw new Error('chybí model postav MakeHuman');
    const ex = model.extras;
    if (ex.verze !== PROFESSION_VERSION) throw new Error('verze modelu');
    if (JSON.stringify(ex.dily) !== JSON.stringify(PART_NAMES)) throw new Error('díly');
    if (
      !isObject(ex.profese) ||
      JSON.stringify(Object.keys(ex.profese).sort()) !== JSON.stringify([...PROFESSIONS].sort())
    )
      throw new Error('seznam profesí');
    for (const id of PROFESSIONS) checkProfession(model, id, ex.profese[id]);
    const atlas = ex.atlas;
    if (
      !isObject(atlas) ||
      atlas.sirka !== 2048 ||
      atlas.vyska !== 1920 ||
      !Array.isArray(atlas.neutralni) ||
      atlas.neutralni.length !== 2 ||
      !atlas.neutralni.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
    )
      throw new Error('atlas profesí');
    for (const [file, path] of Object.entries(PROFESSION_ATLAS_FILES)) {
      const expected = atlasSha(path);
      if (typeof atlas.soubory?.[file] !== 'string' || (expected !== null && atlas.soubory[file] !== expected))
        throw new Error('otisk atlasu ' + file);
    }
    if (!isObject(ex.atlas_mh) || ex.atlas_mh.otisk !== mhModel.extras.atlas.otisk)
      throw new Error('brašna patří k jinému atlasu postav');
    for (const sex of Object.keys(POST_BAGS)) checkBag(model, mhModel, sex);
    return '';
  } catch (error) {
    return error.message;
  }
}

/** Model profesí je úplný, v pořadí a patří k modelu MakeHuman (viz professionModelProblem). */
export function validProfessionModel(model, mhModel, atlasSha) {
  return professionModelProblem(model, mhModel, atlasSha) === '';
}

// ------------------------------------------------------------------------- kostra ---

const skeletonCache = new WeakMap();
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * Tabulka kostry profese ve tvaru character-skeleton.js: { body, dily: { díl: { stred, kvadr } }, dlan }
 * (bez telefonu, dlan = normála pravé dlaně). Pro jeden model a profesi vrací vždy tentýž zamčený objekt.
 */
export function professionSkeleton(model, id) {
  let cache = skeletonCache.get(model);
  if (!cache) skeletonCache.set(model, (cache = new Map()));
  if (!cache.has(id)) {
    const source = model.extras.profese[id];
    const body = Object.fromEntries(SKELETON_POINTS.map((point) => [point, [...source.kostra[point]]]));
    const dily = Object.fromEntries(
      PART_NAMES.map((part) => [part, { stred: [...source.dily[part].stred], kvadr: [...source.dily[part].rozmer] }]),
    );
    // normála pravé dlaně pro gesto „stůj“ (viz palmNormal v character-skeleton.js)
    cache.set(id, freeze({ body, dily, dlan: [...source.dlan_normala] }));
  }
  return cache.get(id);
}

/** Bod pomocné kosti telefonu (profese telefon nemají, kost má nulovou velikost): střed pravé dlaně. */
export function professionPhonePivot(model, id) {
  return [...model.extras.profese[id].kostra['dlan-1']];
}

// ----------------------------------------------------------------------- skládání ---

const snorm = (c) => Math.max(c / 127, -1);

/**
 * Složí síť profese na úrovni do stejného rozložení atributů jako composeMh (character-mh.js): position
 * a normal Float32Array (3 na vrchol), uv Uint16Array (2, normalizované), color Uint8Array (4: sRGB barva
 * a drsnost v alfě), skinIndex Uint16Array (4), skinWeight Uint8Array (4, součet 255), index Uint16Array.
 * L0 a L1 mají UV v atlasu profesí a barvu vrcholu 0,5 lineárně, L2 UV neutrální plochy atlasu a barvu
 * stěny z COLOR_0. Drsnost je podle rozsahů materiálů. Vrací i triangles.
 */
export function composeProfession(model, id, level) {
  if (!MH_LEVELS.includes(level)) throw new Error('neznámá úroveň ' + level);
  const mesh = model.meshes.get(`profese-${id}-${level}`);
  if (!mesh) throw new Error('neznámá profese ' + id);
  const a = mesh.attributes,
    p = a.POSITION.data,
    n = a.NORMAL.data,
    count = p.length / 4;
  const position = new Float32Array(count * 3),
    normal = new Float32Array(count * 3),
    uv = new Uint16Array(count * 2),
    color = new Uint8Array(count * 4),
    skinIndex = new Uint16Array(count * 4),
    skinWeight = new Uint8Array(a.WEIGHTS_0.data),
    index = new Uint16Array(mesh.index.data);
  for (let i = 0; i < count; i++) {
    position[3 * i] = p[4 * i] * POSITION_STEP;
    position[3 * i + 1] = p[4 * i + 1] * POSITION_STEP;
    position[3 * i + 2] = p[4 * i + 2] * POSITION_STEP;
    const x = snorm(n[4 * i]),
      y = snorm(n[4 * i + 1]),
      z = snorm(n[4 * i + 2]);
    const l = Math.hypot(x, y, z) || 1;
    normal[3 * i] = x / l;
    normal[3 * i + 1] = y / l;
    normal[3 * i + 2] = z / l;
  }
  for (let i = 0; i < count * 4; i++) skinIndex[i] = a.JOINTS_0.data[i];
  if (a.TEXCOORD_0) uv.set(a.TEXCOORD_0.data);
  else {
    const [u, v] = model.extras.atlas.neutralni.map((c) => Math.round(c * 65535));
    for (let i = 0; i < count; i++) {
      uv[2 * i] = u;
      uv[2 * i + 1] = v;
    }
  }
  const rgb = a.COLOR_0?.data ?? null;
  for (const material of model.extras.profese[id].urovne[level].materialy) {
    const [first, length] = material.vrcholy,
      roughness = Math.round(material.drsnost * 255);
    for (let i = first; i < first + length; i++) {
      for (let c = 0; c < 3; c++) color[4 * i + c] = rgb ? rgb[4 * i + c] : PROFESSION_HALF;
      color[4 * i + 3] = roughness;
    }
  }
  return { position, normal, uv, color, skinIndex, skinWeight, index, triangles: index.length / 3 };
}

/**
 * Model postav MakeHuman doplněný o brašnu pošťáka z modelu profesí (sítě kus-brasna-… a záznamy kusů),
 * aby composeMh složil pošťáka (podobaPostaka) jako chodce. Původní model se nemění.
 */
/** Schránka brašny je prvních BAG_BOX vrcholů kusu brašny (4 prstence po 8 a středy dna a víka). */
export const BAG_BOX = 34;

/**
 * Schránka brašny pošťáka (E147, doručování) z poloh vrcholů složeného kusu (placePiece, x y z za sebou)
 * v souřadnicích postavy: stred, horni (výška horní hrany), podel (vodorovná osa délky schránky, míří
 * dopředu), ven (vodorovná normála vnější stěny), delka a hloubka (poloviční rozměry).
 */
export function bagBox(position) {
  const stred = [0, 0, 0];
  for (let i = 0; i < BAG_BOX; i++) for (let k = 0; k < 3; k++) stred[k] += position[3 * i + k] / BAG_BOX;
  let horni = -Infinity,
    podel = [0, 0, 1],
    delka = 0;
  for (let i = 0; i < BAG_BOX; i++) {
    const dx = position[3 * i] - stred[0],
      dz = position[3 * i + 2] - stred[2];
    horni = Math.max(horni, position[3 * i + 1]);
    if (Math.hypot(dx, dz) > delka) {
      delka = Math.hypot(dx, dz);
      podel = dz >= 0 ? [dx / delka, 0, dz / delka] : [-dx / delka, 0, -dz / delka];
    }
  }
  // vnější stěna leží od středu trupu (x = 0) dál
  let ven = [podel[2], 0, -podel[0]];
  if (ven[0] * stred[0] + ven[2] * stred[2] < 0) ven = ven.map((v) => -v);
  let hloubka = 0;
  for (let i = 0; i < BAG_BOX; i++)
    hloubka = Math.max(
      hloubka,
      Math.abs((position[3 * i] - stred[0]) * ven[0] + (position[3 * i + 2] - stred[2]) * ven[2]),
    );
  return { stred, horni, podel, ven, delka, hloubka };
}

export function withPostBags(mhModel, model) {
  const meshes = new Map(mhModel.meshes);
  const kusy = { ...mhModel.extras.kusy };
  for (const name of Object.values(POST_BAGS)) {
    kusy[name] = model.extras.kusy[name];
    for (const level of MH_LEVELS) meshes.set(`kus-${name}-${level}`, model.meshes.get(`kus-${name}-${level}`));
  }
  return { extras: { ...mhModel.extras, kusy }, meshes };
}

// ------------------------------------------------------------------------- ukázka ---

/**
 * Rozestavení ukázky ?profese=ukazka: count postav v řadě napříč pohledem hrdiny, distance metrů před
 * ním, po spacing metrech, všechny čelem k hrdinovi. Hrdina stojí v (x, z) a hledí ve směru yaw
 * (vpřed je (sin yaw, cos yaw) jako u sítí postav). Vrací [{ x, z, yaw }].
 */
export function showcaseLayout(x, z, yaw, count, { distance = 4, spacing = 1 } = {}) {
  const fx = Math.sin(yaw),
    fz = Math.cos(yaw);
  const cx = x + fx * distance,
    cz = z + fz * distance;
  const out = [];
  for (let i = 0; i < count; i++) {
    const offset = (i - (count - 1) / 2) * spacing;
    // doprava od hrdiny je (−cos yaw, sin yaw)
    out.push({ x: cx - fz * offset, z: cz + fx * offset, yaw: yaw + Math.PI });
  }
  return out;
}
