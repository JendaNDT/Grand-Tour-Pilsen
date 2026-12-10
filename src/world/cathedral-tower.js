// Hlavní věž katedrály z Blenderu (E134, tools/blender/vez_katedraly.py). Model leží v místních souřadnicích
// katedrály z cathedral.js: glTF (s, h, t), kde s vede podél osy lodi od západního portálu, t napříč k jižní
// kapli a h je výška hry. Souřadnice textury míří do atlasu katedrály (cathedral.svg).
import { parseGlb, readAccessor } from '../util/glb.js';

export const CATHEDRAL_TOWER_URL = 'models/landmarks/vez-katedraly.glb';

/** Věž z modelu patří do střední a vyšší předvolby. Nízká předvolba a ?modely=0 kreslí věž z měření. */
export const cathedralTowerWanted = (quality, params) => !!quality.heritageDetail && params.get('modely') !== '0';

// Měřená věž s pilíři a ochozem v místních souřadnicích. Model z ní smí vystoupit nejvýš o 0,5 m.
export const TOWER_BOUNDS = { s0: -32.35, s1: -18.8, t0: -12.65, t1: 1.75, h0: -2.5, h1: 102 };
const MAX_TRIANGLES = 12_000;

// Oblasti měřené věže [s0, s1, t0, t1]: dřík s pilíři a ochozem, jižní pilíř nad lodí a spodní stupně
// severozápadního, severního a západního pilíře.
const towerParts = [
  [-31, -18.9, -11, 0.6],
  [-21.7, -19.3, 0, 1.3],
  [-31.6, -28.9, -11.8, -9.1],
  [-21.8, -19.2, -12.3, -10.6],
  [-32, -30.2, -2.1, 0.35],
];

/**
 * Patří trojúhelník měřené katedrály (tři body [s, t, h]) k hlavní věži? Celý musí ležet v jedné z oblastí
 * věže; takových je 330 z 1 117. Šikmý kus střechy lodi u jižní stěny věže sahá do dvou oblastí, a proto
 * zůstane.
 */
export function isTowerTriangle(points) {
  return towerParts.some(([s0, s1, t0, t1]) => points.every(([s, t]) => s > s0 && s < s1 && t > t0 && t < t1));
}

/**
 * GLB věže → { p, uv }: samostatné trojúhelníky v místních souřadnicích [s, t, h] a souřadnice atlasu
 * [u, v] ve stejném zápisu jako uv() v cathedral.js. Vyhodí chybu u souboru, který nejde bezpečně použít.
 */
export function cathedralTowerModel(buffer) {
  const glb = parseGlb(buffer);
  const p = [],
    uv = [];
  const b = TOWER_BOUNDS;
  for (const node of glb.json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    if (node.matrix || node.translation || node.rotation || node.scale || node.children?.length)
      throw new Error('díl ' + node.name + ' má neuplatněnou transformaci');
    const mesh = glb.json.meshes?.[node.mesh];
    if (!mesh) throw new Error('neplatný díl ' + node.name);
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? 4) !== 4) throw new Error('díl ' + node.name + ' nemá trojúhelníky');
      const position = readAccessor(glb, primitive.attributes?.POSITION),
        coord = readAccessor(glb, primitive.attributes?.TEXCOORD_0),
        index = primitive.indices === undefined ? null : readAccessor(glb, primitive.indices);
      const vertices = position.length / 3;
      if (!(position instanceof Float32Array) || !(coord instanceof Float32Array) || coord.length !== vertices * 2)
        throw new Error('díl ' + node.name + ' nemá souřadnice atlasu ke všem vrcholům');
      const count = index ? index.length : vertices;
      if (count % 3) throw new Error('díl ' + node.name + ' má neúplný trojúhelník');
      for (let i = 0; i < count; i++) {
        const k = index ? index[i] : i;
        if (k >= vertices) throw new Error('díl ' + node.name + ' odkazuje mimo vrcholy');
        const s = position[3 * k],
          h = position[3 * k + 1],
          t = position[3 * k + 2];
        const u = coord[2 * k],
          v = 1 - coord[2 * k + 1];
        if (!(s >= b.s0 && s <= b.s1 && t >= b.t0 && t <= b.t1 && h >= b.h0 && h <= b.h1))
          throw new Error('díl ' + node.name + ' leží mimo půdorys věže');
        if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) throw new Error('díl ' + node.name + ' míří mimo atlas');
        p.push(s, t, h);
        uv.push(u, v);
      }
    }
  }
  const triangles = p.length / 9;
  if (!triangles || triangles > MAX_TRIANGLES) throw new Error('věž má ' + triangles + ' trojúhelníků');
  return { p: Float32Array.from(p), uv: Float32Array.from(uv) };
}
