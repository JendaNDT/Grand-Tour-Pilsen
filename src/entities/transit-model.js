// Vozy MHD z Blenderu (tools/blender/mhd.py, etapa E139). Modul jen čte a skládá pole čísel,
// takže jde testovat v Node bez prohlížeče.
//
// Soubor má pro každý článek nebo vůz síť vnějšku ve dvou úrovních podrobnosti `{vůz}-plna`
// a `{vůz}-lehka`, síť interiéru `{vůz}-interier` a křídla dveří `kridlo-{styl}-{úroveň}`.
// Každý vrchol nese TEXCOORD_0 = (barevná skupina, díl) jako celá čísla. Souřadnice jsou místní
// souřadnice článku ve hře: x do strany, y nahoru, z dopředu, počátek na zemi uprostřed článku.
import { SURFACE } from '../world/material-table.js';

export const TRANSIT_MODEL_URL = 'models/mhd.glb';
// Pořadí skupin a dílů je stejné jako SKUPINY a DILY ve skriptu Blenderu.
export const TRANSIT_SLOTS = [
  'zluta',
  'cervena',
  'zelena',
  'bila',
  'seda',
  'strecha',
  'sklo',
  'cerna',
  'guma',
  'kov',
  'vnitrek',
  'svetlo',
  'koncove',
  'obrysove',
  'podlaha',
  'sedadlo',
  'sedadlo-bus',
  'stena',
  'stropni',
  'disk',
];
// Zrcátka a kryty nárazníků (E141) jsou samostatné díly na konci seznamu, aby po nárazu mohly odpadnout.
// Za nimi jsou díly stanoviště řidiče (E147): sklo kabiny (bez řidičů patří ke karoserii), stanoviště
// (sedačka, pult, volant nebo páka, v tramvajích stěny kabiny) a kabina (vnitřek kabiny vidět jen zvenku).
export const TRANSIT_PARTS = [
  'karoserie',
  'vnejsi',
  'svetla',
  'interier',
  'okna',
  'stropni-svetla',
  'zrcatka',
  'kryt-narazniku',
  'kabina-sklo',
  'stanoviste',
  'kabina',
];
export const TRANSIT_VEHICLES = ['tram-predni', 'tram-stredni', 'tram-zadni', 'tatra', 'bus', 'trolejbus'];
export const TRANSIT_LEVELS = ['plna', 'lehka'];
export const TRANSIT_LEAF_STYLES = ['tram', 'tatra', 'bus', 'trolejbus'];
export const TRANSIT_PIECES = [
  ...TRANSIT_VEHICLES.flatMap((name) => [...TRANSIT_LEVELS.map((level) => `${name}-${level}`), `${name}-interier`]),
  ...TRANSIT_LEAF_STYLES.flatMap((style) => TRANSIT_LEVELS.map((level) => `kridlo-${style}-${level}`)),
];
const PART = Object.fromEntries(TRANSIT_PARTS.map((name, i) => [name, i]));
const LOOSE = [PART.zrcatka, PART['kryt-narazniku']];
const CAB_GLASS = PART['kabina-sklo'];
const CAB = [PART.stanoviste, PART.kabina];
const GLASS = TRANSIT_SLOTS.indexOf('sklo');

const srgb = (hex) =>
  [16, 8, 0].map((shift) => {
    const c = ((hex >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const finish = (roughness, metalness = 0) => ({ roughness, metalness });

/**
 * Barva (lineární RGB) a povrch každé skupiny. Barvy laků jsou stejné jako u vozů z kódu.
 * Karoserie svítí jen tam, kde má barva červenou složku aspoň 0,9 (transitMaterial): to platí
 * jen pro oranžové displeje uvnitř. Sklo má drsnost skla, podle ní za ním v noci svítí kabina.
 */
export const TRANSIT_SLOT_LOOK = {
  zluta: { color: srgb(0xf2be25), surface: SURFACE.transitPaint },
  cervena: { color: srgb(0xc4222a), surface: SURFACE.transitPaint },
  zelena: { color: srgb(0x238453), surface: SURFACE.transitPaint },
  bila: { color: srgb(0xe5e3db), surface: SURFACE.transitPaint },
  seda: { color: srgb(0x4e606b), surface: SURFACE.transitPaint },
  strecha: { color: srgb(0xc3c6c5), surface: SURFACE.transitPaint },
  sklo: { color: srgb(0x304652), surface: SURFACE.glass },
  cerna: { color: srgb(0x1e2328), surface: SURFACE.rubber },
  guma: { color: srgb(0x23252a), surface: SURFACE.rubber },
  kov: { color: srgb(0x7e8689), surface: SURFACE.transitMetal },
  vnitrek: { color: srgb(0x45494a), surface: SURFACE.transitPaint },
  svetlo: { color: [1, 0.93, 0.8], surface: SURFACE.lamp },
  koncove: { color: srgb(0xf12827), surface: SURFACE.lamp },
  obrysove: { color: srgb(0xf4a232), surface: SURFACE.lamp },
  podlaha: { color: srgb(0x695b50), surface: finish(0.9) },
  sedadlo: { color: srgb(0x9e503f), surface: SURFACE.felt },
  'sedadlo-bus': { color: srgb(0x385a76), surface: SURFACE.felt },
  stena: { color: srgb(0xd9d6cc), surface: SURFACE.panel },
  stropni: { color: [1, 0.96, 0.86], surface: SURFACE.lamp },
  disk: { color: srgb(0xa9adb0), surface: SURFACE.metal },
};
const LOOKS = TRANSIT_SLOTS.map((name) => TRANSIT_SLOT_LOOK[name]);

/** Model obsahuje všechny sítě, konečná čísla, platné skupiny a díly a trojúhelníky z jednoho dílu. */
export function validTransitModel(model) {
  if (!(model instanceof Map)) return false;
  return TRANSIT_PIECES.every((name) => {
    const piece = model.get(name);
    if (!piece || piece.position.length === 0 || piece.index.length === 0) return false;
    const count = piece.position.length / 3;
    if (!piece.position.every(Number.isFinite) || !piece.normal.every(Number.isFinite)) return false;
    for (let i = 0; i < count; i++) {
      if (piece.slot[i] >= TRANSIT_SLOTS.length || piece.part[i] >= TRANSIT_PARTS.length) return false;
    }
    const { index, part } = piece;
    for (let k = 0; k < index.length; k += 3) {
      if (index[k] >= count || index[k + 1] >= count || index[k + 2] >= count) return false;
      if (part[index[k]] !== part[index[k + 1]] || part[index[k]] !== part[index[k + 2]]) return false;
    }
    return true;
  });
}

/** Vybere z kusů [síť, díly] vrcholy a trojúhelníky v daném pořadí, s barvou a povrchem skupiny. */
function gather(entries) {
  let vertices = 0,
    triangles = 0;
  const maps = entries.map(([piece, parts]) => {
    const map = new Int32Array(piece.part.length).fill(-1);
    for (let i = 0; i < map.length; i++) if (parts.includes(piece.part[i])) map[i] = vertices++;
    for (let k = 0; k < piece.index.length; k += 3) if (map[piece.index[k]] >= 0) triangles++;
    return map;
  });
  if (triangles === 0) return null;
  const out = {
    position: new Float32Array(vertices * 3),
    normal: new Float32Array(vertices * 3),
    color: new Float32Array(vertices * 3),
    surface: new Uint8Array(vertices * 2),
    index: new Uint32Array(triangles * 3),
    // Díl a sklo každého vrcholu pro poškození (transit-damage.js).
    part: new Uint8Array(vertices),
    glass: new Uint8Array(vertices),
  };
  let t = 0;
  entries.forEach(([piece], e) => {
    const map = maps[e];
    for (let i = 0; i < map.length; i++) {
      const v = map[i];
      if (v < 0) continue;
      for (let c = 0; c < 3; c++) {
        out.position[v * 3 + c] = piece.position[i * 3 + c];
        out.normal[v * 3 + c] = piece.normal[i * 3 + c];
      }
      const look = LOOKS[piece.slot[i]];
      out.color.set(look.color, v * 3);
      out.part[v] = piece.part[i];
      out.glass[v] = piece.slot[i] === GLASS ? 1 : 0;
      out.surface[v * 2] = Math.round(look.surface.roughness * 255);
      out.surface[v * 2 + 1] = Math.round(look.surface.metalness * 255);
    }
    for (let k = 0; k < piece.index.length; k += 3) {
      if (map[piece.index[k]] < 0) continue;
      for (let c = 0; c < 3; c++) out.index[t++] = map[piece.index[k + c]];
    }
  });
  return out;
}

const LEAF_STYLE = { 'tram-predni': 'tram', 'tram-stredni': 'tram', 'tram-zadni': 'tram' };

/**
 * Složí článek nebo vůz name na úrovni level. Vrací { shell, lamps, panes, cabGlass, leaf }; lamps, panes
 * a cabGlass jsou null, když článek nic takového nemá.
 *
 * Bez řidičů (cabs = false, E146) se stanoviště nekreslí a sklo kabiny patří do karoserie: zvenku
 * s vnějším sklem, uvnitř (interior = true, vždy plná úroveň) s interiérem včetně celé stěny kabiny
 * tramvaje a Tatry s oknem (díl kabina interiéru); průhledná jsou jen okna interiéru.
 *
 * S řidiči (E147) v plné úrovni: zvenku karoserie se stanovištěm a vnitřkem kabiny a sklo kabiny zvlášť
 * (cabGlass, průhledné). Uvnitř karoserie se stanovištěm, stěna kabiny s otvorem okna (díl stanoviste
 * interiéru) a okno ve stěně kabiny mezi průhlednými okny, takže je při svezení vidět řidič;
 * vnější sklo kabiny je zevnitř vidět jen rubem, a proto se nekreslí. Lehká úroveň je stejná jako bez řidičů.
 */
export function composeTransit(model, name, level, interior = false, cabs = false) {
  if (!TRANSIT_VEHICLES.includes(name) || !TRANSIT_LEVELS.includes(level)) throw new Error('neznámý vůz ' + name);
  const get = (piece) => {
    const value = model.get(piece);
    if (!value) throw new Error('chybí síť vozu ' + piece);
    return value;
  };
  const outside = get(`${name}-${interior ? 'plna' : level}`);
  const leaf = get(`kridlo-${LEAF_STYLE[name] ?? name}-${interior ? 'plna' : level}`);
  const withCab = cabs && (interior || level === 'plna');
  if (!interior) {
    return {
      shell: gather([
        [
          outside,
          withCab
            ? [PART.karoserie, PART.vnejsi, ...LOOSE, ...CAB]
            : [PART.karoserie, PART.vnejsi, CAB_GLASS, ...LOOSE],
        ],
      ]),
      lamps: gather([[outside, [PART.svetla]]]),
      panes: null,
      cabGlass: withCab ? gather([[outside, [CAB_GLASS]]]) : null,
      leaf: gather([[leaf, [PART.karoserie]]]),
    };
  }
  const inside = get(`${name}-interier`);
  return {
    shell: gather(
      withCab
        ? [
            [outside, [PART.karoserie, ...LOOSE, PART.stanoviste]],
            [inside, [PART.interier, PART.stanoviste]],
          ]
        : [
            [outside, [PART.karoserie, CAB_GLASS, ...LOOSE]],
            [inside, [PART.interier, CAB_GLASS, PART.kabina]],
          ],
    ),
    lamps: gather([
      [outside, [PART.svetla]],
      [inside, [PART['stropni-svetla']]],
    ]),
    panes: gather([[inside, withCab ? [PART.okna, CAB_GLASS] : [PART.okna]]]),
    cabGlass: null,
    leaf: gather([[leaf, [PART.karoserie]]]),
  };
}

const point3 = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

/**
 * Kabiny řidiče článku nebo vozu z pomocných bodů modelu (extras sítě `{vůz}-plna`, E147): konec vozu
 * (+1 vpředu, −1 vzadu), zda v ní sedí řidič, střed sedáku, přední hrana opěradla (z), úchopy levé a pravé
 * ruky, chodidla, podlaha a strop kabiny a ovladač ('volant' se středem, osou a poloměrem, nebo 'paka').
 * Neplatné nebo chybějící údaje dají prázdný seznam: vůz pak jezdí bez řidiče.
 */
export function transitCabs(model, name) {
  const cabs = model?.get(`${name}-plna`)?.extras?.stanoviste;
  if (!Array.isArray(cabs)) return [];
  const valid = cabs.every(
    (cab) =>
      (cab.konec === 1 || cab.konec === -1) &&
      typeof cab.ridic === 'boolean' &&
      point3(cab.sedak) &&
      Number.isFinite(cab.zada) &&
      cab.ruce?.length === 2 &&
      cab.ruce.every(point3) &&
      cab.nohy?.length === 2 &&
      cab.nohy.every(point3) &&
      Number.isFinite(cab.podlaha) &&
      Number.isFinite(cab.strop) &&
      (cab.ovladac === 'paka' ||
        (cab.ovladac === 'volant' && point3(cab.volant) && point3(cab.osa) && Number.isFinite(cab.polomer))),
  );
  return valid ? cabs : [];
}

/** Počet trojúhelníků článku včetně křídel dveří (count = počet křídel). */
export function transitTriangles(vehicle, leaves) {
  const tri = (mesh) => (mesh ? mesh.index.length / 3 : 0);
  return (
    tri(vehicle.shell) + tri(vehicle.lamps) + tri(vehicle.panes) + tri(vehicle.cabGlass) + leaves * tri(vehicle.leaf)
  );
}

// Plný model do 60 m od kamery, lehký od 75 m. Mezi tím zůstane úroveň, jakou vůz měl,
// aby souprava na hranici nepřeskakovala z jedné úrovně na druhou.
export const TRANSIT_DETAIL_NEAR = 60;
export const TRANSIT_DETAIL_FAR = 75;

/** Úroveň podrobnosti podle druhé mocniny vzdálenosti; nízká předvolba má vždy lehký model. */
export function transitLevelFor(current, distance2, low = false) {
  if (low) return 'lehka';
  if (distance2 < TRANSIT_DETAIL_NEAR ** 2) return 'plna';
  if (distance2 > TRANSIT_DETAIL_FAR ** 2) return 'lehka';
  return current;
}

// Podlaha interiéru. Tatra má vysokou podlahu 0,82 m jako vůz z kódu a uprostřed snížený nástup
// (0,45 m) se schodem 0,635 m na každé straně; ostatní vozy mají rovnou podlahu.
export const TRANSIT_FLOOR = {
  'tram-predni': 0.36,
  'tram-stredni': 0.36,
  'tram-zadni': 0.36,
  bus: 0.34,
  trolejbus: 0.34,
};
export const TATRA_FLOOR = 0.82;
export const TATRA_FLOOR_STEPS = [
  [-1.2, -1.0, 0.635],
  [-1.0, 1.0, 0.45],
  [1.0, 1.2, 0.635],
];
// Sedák je 0,47 m nad podlahou.
export const SEAT_HEIGHT = 0.47;

/** Výška podlahy interiéru v místě z (bez vyhlazení schodů). */
export function interiorFloor(name, z) {
  if (name !== 'tatra') return TRANSIT_FLOOR[name];
  return TATRA_FLOOR_STEPS.find(([a, b]) => z >= a && z <= b)?.[2] ?? TATRA_FLOOR;
}

/**
 * O kolik se zvedne pohled stojícího hráče proti dnešnímu vozu: v Tatře klesne o snížení podlahy.
 * Na schodech přechází plynule, aby kamera neskákala.
 */
export function standingLift(name, z) {
  if (name !== 'tatra') return 0;
  const ramp = 0.1;
  let floor = TATRA_FLOOR;
  for (const [a, b, y] of TATRA_FLOOR_STEPS) {
    // Každý schod je rampa ±10 cm kolem obou hran pásu.
    const enter = Math.min(1, Math.max(0, (z - a + ramp) / (2 * ramp)));
    const leave = Math.min(1, Math.max(0, (b + ramp - z) / (2 * ramp)));
    const weight = Math.min(enter, leave);
    if (weight > 0) floor = Math.min(floor, TATRA_FLOOR + (y - TATRA_FLOOR) * weight);
  }
  return floor - TATRA_FLOOR;
}

/**
 * Výška sedáku sedadla v místě (x, z) podle interiéru modelu: nejvyšší vodorovná ploška sedadla
 * nad tímto místem. Nad koly autobusu leží sedadla výš na krytu kola. Vrací null, když tam sedadlo není.
 */
export function cushionTop(model, name, x, z) {
  const piece = model.get(`${name}-interier`);
  const slots = [TRANSIT_SLOTS.indexOf('sedadlo'), TRANSIT_SLOTS.indexOf('sedadlo-bus')];
  let top = null;
  for (let i = 0; i < piece.slot.length; i++) {
    if (!slots.includes(piece.slot[i]) || piece.normal[i * 3 + 1] < 0.999) continue;
    const px = piece.position[i * 3],
      py = piece.position[i * 3 + 1],
      pz = piece.position[i * 3 + 2];
    if (Math.abs(px - x) < 0.25 && Math.abs(pz - z - 0.02) < 0.22) top = Math.max(top ?? py, py);
  }
  return top;
}

/** O kolik je sedadlo výš než obvyklé sedadlo na podlaze (sedadla nad koly autobusu). */
export function seatLift(model, name, seat) {
  const top = cushionTop(model, name, seat.x, seat.z);
  return top === null ? 0 : Math.max(0, top - interiorFloor(name, seat.z) - SEAT_HEIGHT);
}
