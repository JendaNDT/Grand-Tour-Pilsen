// Osobní auta z Blenderu (tools/blender/auta.py, etapa E138). Modul jen čte a skládá pole čísel,
// takže jde testovat v Node bez prohlížeče.
//
// Soubor má pro každý typ dvě úrovně podrobnosti: „plna“ zblízka a „lehka“ do dálky. Karoserie
// typu je jedna síť `{typ}-{úroveň}`, kolo samostatná síť `{typ}-{úroveň}-kolo` (vnější strana
// míří k +x) a doplňky taxi a policie sítě `taxi-{úroveň}` a `policie-{úroveň}`.
// Každý vrchol nese TEXCOORD_0 = (barevná skupina, díl) jako celá čísla. Souřadnice jsou souřadnice
// vozu ve hře: x do strany, y nahoru, z dopředu (k přídi), počátek na zemi uprostřed vozu.
import { parseGlb, readAccessor } from '../util/glb.js';
import { SURFACE } from '../world/material-table.js';

export const CAR_MODEL_URL = 'models/auta.glb';
export const CAR_SLOTS = [
  'lak',
  'sklo',
  'cerna',
  'chrom',
  'stribro',
  'svetlo',
  'koncove',
  'couvaci',
  'smerovka',
  'znacka',
  'pneu',
  'disk',
  'disk-tmavy',
  'reflektor',
  'mlhovka',
  'taxi',
  'modra',
  'zluta',
];
export const CAR_PARTS = [
  'karoserie',
  'kapota',
  'dvere-l',
  'dvere-p',
  'naraznik-p',
  'naraznik-z',
  'kapota-vybava',
  'dvere-l-vybava',
  'dvere-p-vybava',
  'naraznik-p-vybava',
  'naraznik-z-vybava',
  'detail',
  'smerovky',
  // E141: víko kufru a zrcátka na konci seznamu, starší díly si nechají svá čísla.
  'vika',
  'zrcatko-l',
  'zrcatko-p',
  'vika-vybava',
  'zrcatko-l-vybava',
  'zrcatko-p-vybava',
];
export const CAR_MODEL_TYPES = ['hatch', 'sedan', 'kombi', 'suv', 'van', 'sport', 'pickup'];
export const CAR_LEVELS = ['plna', 'lehka'];
// Taxi a policie mají karoserii základního typu a k ní vlastní doplňky.
const VARIANTS = { taxi: ['sedan', 'taxi'], police: ['kombi', 'policie'] };
export const CAR_PIECES = [
  ...CAR_MODEL_TYPES.flatMap((type) => CAR_LEVELS.flatMap((level) => [`${type}-${level}`, `${type}-${level}-kolo`])),
  ...['taxi', 'policie'].flatMap((extra) => CAR_LEVELS.map((level) => `${extra}-${level}`)),
];

// Odnímatelné díly poškození: plech v dávce karoserie a k němu vybavení v dávce detailů.
// Levé dveře (díl dvere-l) jsou na straně −x, pravé na +x jako u aut z kódu.
export const CAR_PANELS = {
  hood: [1, 6],
  leftDoor: [2, 7],
  rightDoor: [3, 8],
  frontBumper: [4, 9],
  rearBumper: [5, 10],
  // E141. Pickup víko nemá, jeho úsek je prázdný.
  trunk: [13, 16],
  leftMirror: [14, 17],
  rightMirror: [15, 18],
};
const BODY_PARTS = [0, 1, 2, 3, 4, 5, 13, 14, 15];
const DETAIL_PARTS = [6, 7, 8, 9, 10, 11, 16, 17, 18];
const GLASS = CAR_SLOTS.indexOf('sklo');
const INDICATOR_PART = 12;

const srgb = (hex) =>
  [16, 8, 0].map((shift) => {
    const c = ((hex >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const finish = (roughness, metalness = 0) => ({ roughness, metalness });

/** Barva (lineární RGB) a povrch každé skupiny. Lak je bílý, barvu mu dává materiál vozu. */
export const CAR_SLOT_LOOK = {
  lak: { color: [1, 1, 1], surface: SURFACE.carPaint },
  sklo: { color: srgb(0x2a3947), surface: SURFACE.glass },
  cerna: { color: srgb(0x1b1d20), surface: finish(0.8) },
  chrom: { color: srgb(0x8d949b), surface: finish(0.25, 0.9) },
  stribro: { color: srgb(0xa7adb3), surface: finish(0.4, 0.7) },
  svetlo: { color: [1, 0.93, 0.72], surface: SURFACE.lamp, lens: 1 },
  koncove: { color: [0.95, 0.06, 0.05], surface: SURFACE.lamp, lens: 2 },
  couvaci: { color: [1, 1, 1], surface: SURFACE.lamp, lens: 3 },
  smerovka: { color: [1, 0.38, 0.01], surface: SURFACE.lamp },
  znacka: { color: srgb(0xd8d8d0), surface: finish(0.5) },
  pneu: { color: srgb(0x17181a), surface: SURFACE.rubber },
  disk: { color: srgb(0xb0b5ba), surface: finish(0.35, 0.8) },
  'disk-tmavy': { color: srgb(0x3a3d40), surface: finish(0.5, 0.5) },
  reflektor: { color: [0.23, 0.26, 0.28], surface: finish(0.15, 0.85) },
  mlhovka: { color: srgb(0xc8ccd0), surface: finish(0.2, 0.3) },
  taxi: { color: srgb(0xf2c230), surface: finish(0.45) },
  modra: { color: srgb(0x1e56b3), surface: finish(0.4) },
  zluta: { color: srgb(0xd8d820), surface: finish(0.4) },
};
const LOOKS = CAR_SLOTS.map((name) => CAR_SLOT_LOOK[name]);

/**
 * GLB → Map(jméno sítě → { position, normal, slot, part, index }).
 * position a normal jsou Float32Array (3 čísla na vrchol), slot a part Uint8Array
 * a index Uint32Array (3 vrcholy na trojúhelník). Uzel s pomocnými daty (extras, stanoviště řidiče
 * vozů MHD z E147) je má v položce extras.
 */
export function carModelParts(buffer) {
  const glb = parseGlb(buffer);
  const pieces = new Map();
  for (const node of glb.json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    if (node.matrix || node.translation || node.rotation || node.scale || node.children?.length)
      throw new Error('síť ' + node.name + ' má neuplatněnou transformaci');
    const mesh = glb.json.meshes?.[node.mesh];
    if (!mesh || !node.name || pieces.has(node.name) || mesh.primitives?.length !== 1)
      throw new Error('neplatná síť ' + node.name);
    const primitive = mesh.primitives[0];
    if ((primitive.mode ?? 4) !== 4) throw new Error('síť ' + node.name + ' nemá trojúhelníky');
    const attributes = primitive.attributes ?? {};
    const position = readAccessor(glb, attributes.POSITION),
      normal = readAccessor(glb, attributes.NORMAL),
      uv = readAccessor(glb, attributes.TEXCOORD_0),
      index = Uint32Array.from(readAccessor(glb, primitive.indices));
    const count = position.length / 3;
    if (!(position instanceof Float32Array) || normal.length !== position.length || uv.length !== count * 2)
      throw new Error('síť ' + node.name + ' nemá úplné atributy');
    if (index.length % 3) throw new Error('síť ' + node.name + ' nemá celé trojúhelníky');
    const slot = new Uint8Array(count),
      part = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      slot[i] = Math.min(255, Math.round(uv[2 * i]));
      part[i] = Math.min(255, Math.round(uv[2 * i + 1]));
    }
    const piece = { position, normal, slot, part, index };
    if (node.extras && typeof node.extras === 'object') piece.extras = node.extras;
    pieces.set(node.name, piece);
  }
  return pieces;
}

/** Model obsahuje všechny sítě, konečná čísla, platné skupiny a díly a trojúhelníky z jednoho dílu. */
export function validCarModel(model) {
  if (!(model instanceof Map)) return false;
  return CAR_PIECES.every((name) => {
    const piece = model.get(name);
    if (!piece || piece.position.length === 0 || piece.index.length === 0) return false;
    const count = piece.position.length / 3;
    if (!piece.position.every(Number.isFinite) || !piece.normal.every(Number.isFinite)) return false;
    for (let i = 0; i < count; i++) {
      if (piece.slot[i] >= CAR_SLOTS.length || piece.part[i] >= CAR_PARTS.length) return false;
    }
    const { index, part } = piece;
    for (let k = 0; k < index.length; k += 3) {
      if (index[k] >= count || index[k + 1] >= count || index[k + 2] >= count) return false;
      if (part[index[k]] !== part[index[k + 1]] || part[index[k]] !== part[index[k + 2]]) return false;
    }
    return true;
  });
}

/** Sítě typu vozu na dané úrovni: { shell, wheel, extra } (extra jen u taxi a policie). */
export function carModelPieces(typeId, level) {
  const [base, extra] = VARIANTS[typeId] ?? [typeId, null];
  if (!CAR_MODEL_TYPES.includes(base) || !CAR_LEVELS.includes(level)) throw new Error('neznámé auto ' + typeId);
  return {
    shell: `${base}-${level}`,
    wheel: `${base}-${level}-kolo`,
    extra: extra && `${extra}-${level}`,
  };
}

/**
 * Vybere z kusů [síť, díl] vrcholy a trojúhelníky v daném pořadí. Vrcholy každého dílu leží za sebou,
 * proto jde díl poškození popsat úsekem { start, count }.
 */
function gather(entries) {
  let vertices = 0,
    triangles = 0;
  const maps = entries.map(([piece, part]) => {
    const map = new Int32Array(piece.part.length).fill(-1);
    for (let i = 0; i < map.length; i++) if (piece.part[i] === part) map[i] = vertices++;
    for (let k = 0; k < piece.index.length; k += 3) if (map[piece.index[k]] >= 0) triangles++;
    return map;
  });
  const out = {
    position: new Float32Array(vertices * 3),
    normal: new Float32Array(vertices * 3),
    color: new Float32Array(vertices * 3),
    surface: new Uint8Array(vertices * 2),
    lens: new Float32Array(vertices),
    glass: new Uint8Array(vertices),
    index: new Uint32Array(triangles * 3),
    ranges: [],
  };
  let t = 0;
  entries.forEach(([piece, part], e) => {
    const map = maps[e];
    let start = Infinity,
      end = -1;
    for (let i = 0; i < map.length; i++) {
      const v = map[i];
      if (v < 0) continue;
      start = Math.min(start, v);
      end = Math.max(end, v);
      for (let c = 0; c < 3; c++) {
        out.position[v * 3 + c] = piece.position[i * 3 + c];
        out.normal[v * 3 + c] = piece.normal[i * 3 + c];
      }
      const look = LOOKS[piece.slot[i]];
      out.color.set(look.color, v * 3);
      out.surface[v * 2] = Math.round(look.surface.roughness * 255);
      out.surface[v * 2 + 1] = Math.round(look.surface.metalness * 255);
      out.lens[v] = look.lens ?? 0;
      out.glass[v] = piece.slot[i] === GLASS ? 1 : 0;
    }
    for (let k = 0; k < piece.index.length; k += 3) {
      if (map[piece.index[k]] < 0) continue;
      for (let c = 0; c < 3; c++) out.index[t++] = map[piece.index[k + c]];
    }
    out.ranges.push(end < 0 ? { start: 0, count: 0 } : { start, count: end - start + 1 });
  });
  return out;
}

/** Rozbalí trojúhelníky (bez sdílených vrcholů); nejdřív ty na straně −x, potom na straně +x. */
function splitBySide(mesh) {
  const { index, position } = mesh;
  const sides = [[], []];
  for (let k = 0; k < index.length; k += 3) {
    const x = position[index[k] * 3] + position[index[k + 1] * 3] + position[index[k + 2] * 3];
    sides[x < 0 ? 0 : 1].push(k);
  }
  const count = index.length;
  const out = {
    position: new Float32Array(count * 3),
    normal: new Float32Array(count * 3),
    color: new Float32Array(count * 3),
    surface: new Uint8Array(count * 2),
    sides: sides.map((list) => list.length * 3),
  };
  let v = 0;
  for (const list of sides)
    for (const k of list)
      for (let c = 0; c < 3; c++, v++) {
        const i = index[k + c];
        for (const name of ['position', 'normal', 'color']) out[name].set(mesh[name].subarray(i * 3, i * 3 + 3), v * 3);
        out.surface.set(mesh.surface.subarray(i * 2, i * 2 + 2), v * 2);
      }
  return out;
}

/** Obálka vrcholů jedné skupiny v síti (nebo null, když skupina chybí). */
function slotBounds(piece, slotName) {
  const slot = CAR_SLOTS.indexOf(slotName);
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < piece.slot.length; i++) {
    if (piece.slot[i] !== slot) continue;
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], piece.position[i * 3 + c]);
      max[c] = Math.max(max[c], piece.position[i * 3 + c]);
    }
  }
  return min[0] <= max[0] ? { min, max } : null;
}

/**
 * Složí auto typu typeId na úrovni level ('plna' nebo 'lehka').
 * Vrací pole pro dávky hry:
 *   body    – plech (díly 0–5) s indexy; barvu dává materiál laku,
 *   detail  – vybavení plechů, sklo, světla a doplňky s barvou, povrchem, čočkou (aLens), značkou skla
 *             (glass, 1 u skupiny sklo) a indexy,
 *   hazards – směrovky rozbalené po trojúhelnících, sides = počty vrcholů na straně −x a +x,
 *   wheel   – jedno kolo s indexy,
 *   panels  – díly poškození { batch, start, count, attached: { batch, start, count } },
 *   bar     – obálka policejní rampy (jen u policie), aby k ní šly umístit majáky.
 */
export function composeCar(model, typeId, level) {
  const names = carModelPieces(typeId, level);
  const get = (name) => {
    const piece = model.get(name);
    if (!piece) throw new Error('chybí síť auta ' + name);
    return piece;
  };
  const shell = get(names.shell),
    extra = names.extra ? get(names.extra) : null;
  const body = gather(BODY_PARTS.map((part) => [shell, part]));
  const detailEntries = DETAIL_PARTS.map((part) => [shell, part]);
  if (extra) detailEntries.push([extra, 11]);
  const detail = gather(detailEntries);
  const hazards = splitBySide(gather([[shell, INDICATOR_PART]]));
  const wheel = gather([[get(names.wheel), 0]]);
  const panels = {};
  for (const [name, [plate, trim]] of Object.entries(CAR_PANELS)) {
    panels[name] = {
      batch: 'body',
      ...body.ranges[BODY_PARTS.indexOf(plate)],
      attached: { batch: 'detail', ...detail.ranges[DETAIL_PARTS.indexOf(trim)] },
    };
  }
  const bar = names.extra?.startsWith('policie') ? slotBounds(extra, 'cerna') : null;
  return { body, detail, hazards, wheel, panels, bar };
}

/** Počet trojúhelníků celého vozu včetně čtyř kol. */
export function carTriangles(car) {
  return (
    (car.body.index.length + car.detail.index.length + 4 * car.wheel.index.length) / 3 + car.hazards.position.length / 9
  );
}

// Plný model do 45 m od kamery, lehký od 55 m. Mezi tím zůstane úroveň, jakou vůz měl,
// aby auto na hranici nepřeskakovalo z jedné úrovně na druhou.
export const CAR_DETAIL_NEAR = 45;
export const CAR_DETAIL_FAR = 55;

/** Úroveň podrobnosti podle druhé mocniny vzdálenosti; nízká předvolba má vždy lehký model. */
export function carLevelFor(current, distance2, low = false) {
  if (low) return 'lehka';
  if (distance2 < CAR_DETAIL_NEAR ** 2) return 'plna';
  if (distance2 > CAR_DETAIL_FAR ** 2) return 'lehka';
  return current;
}
