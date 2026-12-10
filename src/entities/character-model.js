// Modely postav z Blenderu (tools/blender/postavy.py, etapy E136 a E137): těla muže, ženy a hlavní postavy,
// účesy, kšiltovka, batoh a telefon. Modul jen čte a skládá pole čísel, takže jde testovat v Node bez prohlížeče.
//
// Každý vrchol nese dvě souřadnice textury:
//   TEXCOORD_0 = (barevná skupina, díl fyzikální postavy stěny),
//   TEXCOORD_1 = (16 · hlavní kost + vedlejší kost, váha vedlejší kosti).
// Díly mají pořadí parts z physics/ragdoll.js, kosti také a za nimi je pomocná kost telefonu
// (PHONE_BONE, E137). Souřadnice jsou souřadnice postavy ve hře
// (x do strany, y nahoru, z dopředu, počátek na zemi mezi chodidly), klidová poloha fyzikální postavy.
import { parseGlb, readAccessor } from '../util/glb.js';

export const CHARACTER_MODEL_URL = 'models/postavy.glb';
export const CHARACTER_SLOTS = [
  'kuze',
  'vlasy',
  'vrsek',
  'rukav',
  'kalhoty',
  'boty',
  'podrazka',
  'oci',
  'rty',
  'oboci',
  'lem',
  'pasek',
  'tricko',
  'vystrih',
  'doplnek',
  'batoh',
  'belmo',
  'duhovka',
  'telefon',
  'displej',
];
export const MALE_HAIR = ['kratke', 'nakratko', 'pesinka'];
export const FEMALE_HAIR = ['dlouhe', 'culik', 'drdol', 'mikado'];
export const CHARACTER_PIECES = [
  'muz',
  'zena',
  'hrdina',
  ...[...MALE_HAIR, ...FEMALE_HAIR, 'hrdina'].map((style) => 'vlasy-' + style),
  'ksiltovka-muz',
  'ksiltovka-zena',
  'batoh-muz',
  'batoh-zena',
  'telefon-muz',
  'telefon-zena',
];
const PART_COUNT = 11;
// Pomocná kost telefonu v pravé dlani za kostmi dílů fyzikální postavy.
export const PHONE_BONE = PART_COUNT;
const BONE_COUNT = PART_COUNT + 1;

/**
 * GLB → Map(jméno sítě → { position, normal, slot, part, boneA, boneB, weightB, index }).
 * position a normal jsou Float32Array (3 čísla na vrchol), slot, part, boneA a boneB Uint8Array,
 * weightB Float32Array a index Uint32Array (3 vrcholy na trojúhelník).
 */
export function characterModelParts(buffer) {
  const glb = parseGlb(buffer);
  const pieces = new Map();
  for (const node of glb.json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    if (node.matrix || node.translation || node.rotation || node.scale || node.children?.length)
      throw new Error('díl ' + node.name + ' má neuplatněnou transformaci');
    const mesh = glb.json.meshes?.[node.mesh];
    if (!mesh || !node.name || pieces.has(node.name) || mesh.primitives?.length !== 1)
      throw new Error('neplatný díl ' + node.name);
    const primitive = mesh.primitives[0];
    if ((primitive.mode ?? 4) !== 4) throw new Error('díl ' + node.name + ' nemá trojúhelníky');
    const attributes = primitive.attributes ?? {};
    const position = readAccessor(glb, attributes.POSITION),
      normal = readAccessor(glb, attributes.NORMAL),
      first = readAccessor(glb, attributes.TEXCOORD_0),
      second = readAccessor(glb, attributes.TEXCOORD_1),
      index = Uint32Array.from(readAccessor(glb, primitive.indices));
    const count = position.length / 3;
    if (
      !(position instanceof Float32Array) ||
      normal.length !== position.length ||
      first.length !== count * 2 ||
      second.length !== count * 2 ||
      index.length % 3
    )
      throw new Error('díl ' + node.name + ' nemá úplné atributy');
    const slot = new Uint8Array(count),
      part = new Uint8Array(count),
      boneA = new Uint8Array(count),
      boneB = new Uint8Array(count),
      weightB = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      slot[i] = Math.round(first[2 * i]);
      part[i] = Math.round(first[2 * i + 1]);
      const bones = Math.round(second[2 * i]);
      boneA[i] = bones >> 4;
      boneB[i] = bones & 15;
      weightB[i] = second[2 * i + 1];
    }
    pieces.set(node.name, { position, normal, slot, part, boneA, boneB, weightB, index });
  }
  return pieces;
}

/** Model obsahuje všechny sítě, konečná čísla, platné skupiny, díly, kosti a indexy. */
export function validCharacterModel(model) {
  if (!(model instanceof Map)) return false;
  return CHARACTER_PIECES.every((name) => {
    const piece = model.get(name);
    if (!piece || piece.position.length === 0 || piece.index.length === 0) return false;
    const count = piece.position.length / 3;
    if (!piece.position.every(Number.isFinite) || !piece.normal.every(Number.isFinite)) return false;
    for (let i = 0; i < count; i++) {
      const w = piece.weightB[i];
      if (piece.slot[i] >= CHARACTER_SLOTS.length || piece.part[i] >= PART_COUNT) return false;
      if (piece.boneA[i] >= BONE_COUNT || piece.boneB[i] >= BONE_COUNT || !(w >= 0 && w <= 0.5001)) return false;
    }
    return piece.index.every((k) => k < count);
  });
}

/** Sítě, ze kterých se skládá postava: tělo, účes, nejvýš jeden doplněk a případně telefon. */
export function characterPieces(look) {
  const names = [look.body, 'vlasy-' + look.hair];
  const fit = look.body === 'zena' ? 'zena' : 'muz';
  if (look.accessory) names.push(look.accessory + '-' + fit);
  if (look.phone) names.push('telefon-' + fit);
  return names;
}

/** Střed telefonu v klidové poloze postavy: sem patří pomocná kost telefonu. */
export function phonePivot(model, body) {
  const piece = model.get('telefon-' + (body === 'zena' ? 'zena' : 'muz'));
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < piece.position.length; i++) {
    min[i % 3] = Math.min(min[i % 3], piece.position[i]);
    max[i % 3] = Math.max(max[i % 3], piece.position[i]);
  }
  return min.map((v, i) => (v + max[i]) / 2);
}

/**
 * Složí postavu z modelu do jednoho pole vrcholů. palette = pole barev [r, g, b] podle CHARACTER_SLOTS
 * (lineární RGB). shade(partIndex, x, y, z, nx, ny, nz) vrátí násobek jasu (zastínění), nebo se vynechá.
 * Vrací { position, normal, color, part, skinIndex, skinWeight, index }.
 */
export function composeCharacter(model, names, palette, shade) {
  const pieces = names.map((name) => {
    const piece = model.get(name);
    if (!piece) throw new Error('chybí díl postavy ' + name);
    return piece;
  });
  const vertices = pieces.reduce((n, p) => n + p.position.length / 3, 0),
    indices = pieces.reduce((n, p) => n + p.index.length, 0);
  const position = new Float32Array(vertices * 3),
    normal = new Float32Array(vertices * 3),
    color = new Float32Array(vertices * 3),
    part = new Uint8Array(vertices),
    skinIndex = new Uint16Array(vertices * 4),
    skinWeight = new Float32Array(vertices * 4),
    index = new Uint32Array(indices);
  let v = 0,
    k = 0;
  for (const piece of pieces) {
    const count = piece.position.length / 3;
    position.set(piece.position, v * 3);
    normal.set(piece.normal, v * 3);
    part.set(piece.part, v);
    for (let i = 0; i < count; i++) {
      const o = (v + i) * 3,
        rgb = palette[piece.slot[i]];
      const k3 = shade
        ? shade(piece.part[i], position[o], position[o + 1], position[o + 2], normal[o], normal[o + 1], normal[o + 2])
        : 1;
      color[o] = rgb[0] * k3;
      color[o + 1] = rgb[1] * k3;
      color[o + 2] = rgb[2] * k3;
      const w = piece.weightB[i],
        s = (v + i) * 4;
      skinIndex[s] = piece.boneA[i];
      skinIndex[s + 1] = piece.boneB[i];
      skinWeight[s] = w > 0 ? 1 - w : 1;
      skinWeight[s + 1] = w > 0 ? w : 0;
    }
    for (let i = 0; i < piece.index.length; i++) index[k + i] = piece.index[i] + v;
    v += count;
    k += piece.index.length;
  }
  return { position, normal, color, part, skinIndex, skinWeight, index };
}

/** Počet trojúhelníků složené postavy. */
export function characterTriangles(model, names) {
  return names.reduce((n, name) => n + model.get(name).index.length / 3, 0);
}
