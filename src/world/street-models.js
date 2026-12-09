// Modely vybavení ulic vytvořené v Blenderu (tools/blender/). Uzly se jmenují jako díly kolizí
// ve street-furniture.js, aby každý díl měl vlastní úsek sítě a dal se samostatně rozbít.
import { parseGlb, readAccessor } from '../util/glb.js';

export const SHELTER_MODEL_URL = 'models/street/pristresek-zastavky.glb';
export const SHELTER_PIECES = ['stojka-l', 'stojka-p', 'strecha', 'sklo'];

/**
 * GLB → Map(jméno dílu → { p, n, c }). Pole obsahují samostatné trojúhelníky (bez indexů) v místních
 * souřadnicích modelu [napříč, nahoru, podél] v metrech, počátek leží na zemi uprostřed půdorysu.
 * glTF z Blenderu má otevřenou stranu na +z, hra ji chce na −podél: model se otočí o 180° kolem svislé osy
 * (napříč = −x, podél = −z), takže zůstane směr obíhání trojúhelníků. Barvy jsou lineární RGB materiálu.
 */
export function modelParts(buffer) {
  const glb = parseGlb(buffer);
  const parts = new Map();
  for (const node of glb.json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    if (node.matrix || node.translation || node.rotation || node.scale || node.children?.length)
      throw new Error('díl ' + node.name + ' má neuplatněnou transformaci');
    const mesh = glb.json.meshes?.[node.mesh];
    if (!mesh || !node.name || parts.has(node.name)) throw new Error('neplatný díl ' + node.name);
    const p = [],
      n = [],
      c = [];
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? 4) !== 4) throw new Error('díl ' + node.name + ' nemá trojúhelníky');
      const position = readAccessor(glb, primitive.attributes?.POSITION),
        normal = readAccessor(glb, primitive.attributes?.NORMAL),
        index = primitive.indices === undefined ? null : readAccessor(glb, primitive.indices);
      const vertices = position.length / 3;
      if (normal.length !== position.length) throw new Error('díl ' + node.name + ' nemá normály ke všem vrcholům');
      const color = glb.json.materials?.[primitive.material]?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
      const count = index ? index.length : vertices;
      if (count % 3) throw new Error('díl ' + node.name + ' má neúplný trojúhelník');
      for (let i = 0; i < count; i++) {
        const k = index ? index[i] : i;
        if (k >= vertices) throw new Error('díl ' + node.name + ' odkazuje mimo vrcholy');
        p.push(-position[3 * k], position[3 * k + 1], -position[3 * k + 2]);
        n.push(-normal[3 * k], normal[3 * k + 1], -normal[3 * k + 2]);
        c.push(color[0], color[1], color[2]);
      }
    }
    parts.set(node.name, { p: Float32Array.from(p), n: Float32Array.from(n), c: Float32Array.from(c) });
  }
  return parts;
}

/** Model přístřešku má všechny díly z konečných čísel. */
export function validShelterModel(parts) {
  return (
    parts instanceof Map &&
    SHELTER_PIECES.every((name) => {
      const part = parts.get(name);
      return part && part.p.length > 0 && part.p.length % 9 === 0 && part.p.every(Number.isFinite);
    })
  );
}

/**
 * Přidá díl modelu do bufferu se samostatnými trojúhelníky (SolidBuf). origin = [x, y, z] počátku modelu
 * na zemi, yaw = otočení stejné jako u kolizí: bod (napříč u, podél v) leží na x + u·cos − v·sin, z + u·sin + v·cos.
 */
export function appendModelPart(solid, part, origin, yaw) {
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const [x, y, z] = origin;
  for (let i = 0; i < part.p.length; i += 3) {
    const u = part.p[i],
      v = part.p[i + 2],
      nu = part.n[i],
      nv = part.n[i + 2];
    solid.p.push(x + u * cos - v * sin, y + part.p[i + 1], z + u * sin + v * cos);
    solid.n.push(nu * cos - nv * sin, part.n[i + 1], nu * sin + nv * cos);
    solid.c.push(part.c[i], part.c[i + 1], part.c[i + 2]);
  }
}
