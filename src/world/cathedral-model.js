// Společné čtení modelů katedrály z Blenderu (věž z E134, loď z E135). Modely leží v místních souřadnicích
// katedrály z cathedral.js: glTF (s, h, t), kde s vede podél osy lodi od západního portálu, t napříč k jižní
// kapli a h je výška hry. Souřadnice textury míří do atlasu katedrály (cathedral.svg).
import { parseGlb, readAccessor } from '../util/glb.js';

/**
 * GLB → { p, uv }: samostatné trojúhelníky v místních souřadnicích [s, t, h] a souřadnice atlasu [u, v] ve
 * stejném zápisu jako uv() v cathedral.js. Vyhodí chybu u souboru, který nejde bezpečně použít.
 * limits: { bounds: { s0, s1, t0, t1, h0, h1 }, area: 'půdorys věže', label: 'věž', maxTriangles }.
 */
export function readCathedralModel(buffer, limits) {
  const glb = parseGlb(buffer);
  const p = [],
    uv = [];
  const b = limits.bounds;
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
          throw new Error('díl ' + node.name + ' leží mimo ' + limits.area);
        if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) throw new Error('díl ' + node.name + ' míří mimo atlas');
        p.push(s, t, h);
        uv.push(u, v);
      }
    }
  }
  const triangles = p.length / 9;
  if (!triangles || triangles > limits.maxTriangles)
    throw new Error(limits.label + ' má ' + triangles + ' trojúhelníků');
  return { p: Float32Array.from(p), uv: Float32Array.from(uv) };
}

/** Modely katedrály patří do střední a vyšší předvolby. Nízká předvolba a ?modely=0 kreslí katedrálu z měření. */
export const cathedralModelsWanted = (quality, params) => !!quality.heritageDetail && params.get('modely') !== '0';
