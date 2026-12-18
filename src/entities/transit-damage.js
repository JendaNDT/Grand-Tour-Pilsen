// Poškození MHD (E141). Skříň s tuhou kostrou se promáčkne nejvýš o 0,25 m, zrcátka odpadnou po
// menším nárazu, kryty nárazníků po velkém a čelní sklo popraská. Vůz jede dál. Vlastní kopii geometrie
// dostane až poškozený článek; poškození zmizí, když vůz skončí jízdu (releaseTransit).
import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three/webgpu';
import { QUALITY } from '../config.js';
import { CRUSH, crumpleNoise, crushDepth, crushReach } from './damage.js';
import { TRANSIT_PARTS } from './transit-model.js';
import { transitMaterial } from './transit-material.js';
import { setTransitLevel } from './transit-models.js';

// Hloubka je polovina hloubky auta při stejné rychlosti (vůz MHD je tužší a mnohem těžší), nejvýš 0,25 m.
export const TRANSIT_DENT = { share: 0.5, max: 0.25 };
// Přírůstek poškození dílu je (rychlost − 3) / 9 krát pevnost: zrcátko na dlouhém rameni upadne po
// přímém nárazu asi ve 25 km/h (snáz než zrcátko auta s pevností 2), po nárazu do rohu čela pod ním
// kolem 45 km/h; kryt nárazníku až po nárazu kolem 90 km/h nebo po několika menších.
export const TRANSIT_PART_STRENGTH = { zrcatka: 2.5, 'kryt-narazniku': 0.45 };
// Popraskané sklo zbělá (mléčná síť prasklin) úměrně poškození.
const FROST = [0.62, 0.66, 0.68];

const DETACHABLE = Object.keys(TRANSIT_PART_STRENGTH).map((name) => TRANSIT_PARTS.indexOf(name));
const vertex = new Vector3(),
  moved = new Vector3(),
  wrinkle = new Vector3();

/** Karoserie článku: z modelu (transitModel.shell) i z kódu (síť se společným materiálem MHD). */
export function transitShell(group) {
  return (
    group.userData.transitModel?.shell ??
    group.userData.bodyParts?.find((part) => part.material === transitMaterial) ??
    group.children.find((part) => part.material === transitMaterial)
  );
}

// Odnímatelné kusy: každé zrcátko a každý kryt zvlášť (díl × strana × konec vozu).
function pieces(geom) {
  if (geom.userData.transitPieces) return geom.userData.transitPieces;
  const parts = geom.userData.parts,
    position = geom.attributes.position;
  const byKey = new Map();
  for (let i = 0; parts && i < parts.length; i++) {
    if (!DETACHABLE.includes(parts[i])) continue;
    vertex.fromBufferAttribute(position, i);
    const name = TRANSIT_PARTS[parts[i]];
    // Kryt nárazníku se dělí jen podle konce vozu, zrcátka i podle strany.
    const side = name === 'zrcatka' ? (vertex.x < 0 ? 'l' : 'p') : '';
    const key = `${name}${side}${vertex.z < 0 ? '-zad' : ''}`;
    if (!byKey.has(key)) byKey.set(key, { key, name, list: [], min: vertex.clone(), max: vertex.clone() });
    const piece = byKey.get(key);
    piece.list.push(i);
    piece.min.min(vertex);
    piece.max.max(vertex);
  }
  const result = [...byKey.values()].map(({ key, name, list, min, max }) => ({
    key,
    name,
    vertices: Uint32Array.from(list),
    min,
    max,
  }));
  geom.userData.transitPieces = result;
  return result;
}

// Zrcátko visí na rameni přišroubovaném k rohovému sloupku: náraz do rohu pod ním je ulomí, i když je
// výš, než auto dosáhne. Proto se u zrcátek měří jen vodorovná vzdálenost.
const boxDistance = (piece, p) =>
  Math.hypot(
    Math.max(piece.min.x - p.x, 0, p.x - piece.max.x),
    piece.name === 'zrcatka' ? 0 : Math.max(piece.min.y - p.y, 0, p.y - piece.max.y),
    Math.max(piece.min.z - p.z, 0, p.z - piece.max.z),
  );

// Volný kus z vybraných vrcholů: trojúhelníky, jejichž všechny vrcholy kus obsahuje.
function looseGeometry(geom, vertices) {
  const map = new Map();
  vertices.forEach((v, i) => map.set(v, i));
  const out = new BufferGeometry();
  for (const [name, attribute] of Object.entries(geom.attributes)) {
    const size = attribute.itemSize,
      data = new attribute.array.constructor(vertices.length * size);
    vertices.forEach((v, i) => {
      for (let c = 0; c < size; c++) data[i * size + c] = attribute.array[v * size + c];
    });
    out.setAttribute(name, new BufferAttribute(data, size, attribute.normalized));
  }
  const index = geom.index.array,
    triangles = [];
  for (let k = 0; k < index.length; k += 3) {
    const a = map.get(index[k]),
      b = map.get(index[k + 1]),
      c = map.get(index[k + 2]);
    if (a !== undefined && b !== undefined && c !== undefined) triangles.push(a, b, c);
  }
  out.setIndex(triangles);
  return out;
}

/**
 * Náraz do článku MHD v bodě point (souřadnice článku) rychlostí speed; push je směr promáčknutí
 * dovnitř vozu. spawn(mesh, center) dostane odpadlý kus. Vrátí true, když se článek poškodil.
 */
/** Hloubka promáčknutí článku MHD v metrech po nárazu rychlostí speed (m/s). */
export function transitDentDepth(speed) {
  return Math.min(TRANSIT_DENT.max, crushDepth(speed) * TRANSIT_DENT.share);
}

/** Síla zvuku promáčknutí 0–1 (E143): podíl největší hloubky. Slabé pod 0,3, silné od 0,65. */
export function transitDentStrength(speed) {
  return transitDentDepth(speed) / TRANSIT_DENT.max;
}

export function dentTransit(group, speed, point, push, spawn) {
  const depth = transitDentDepth(speed);
  const shell = transitShell(group);
  if (!depth || !shell) return false;
  // Poškozený článek zůstane v plné úrovni podrobnosti (v nízké předvolbě v lehké).
  if (group.userData.transitModel && !group.userData.transitDamage && QUALITY.name !== 'low')
    setTransitLevel(group, 'plna');
  let damage = group.userData.transitDamage;
  if (!damage) {
    damage = { ...ownCopy(shell), levels: {}, torn: new Set() };
    // Sklo kabiny (E147) je samostatná síť: promáčkne se a popraská stejně jako karoserie.
    const cabGlass = group.userData.transitModel?.cabGlass;
    if (cabGlass?.visible) damage.cabGlass = ownCopy(cabGlass);
    group.userData.transitDamage = damage;
  }
  const original = damage.original,
    geom = shell.geometry;
  const reach = crushReach(depth),
    gain = (speed - CRUSH.threshold) / 9;
  const hidden = new Set();
  for (const piece of pieces(original)) if (damage.torn.has(piece.key)) for (const i of piece.vertices) hidden.add(i);
  dent(original, geom, point, push, depth, reach, hidden);
  // O kolik nejvíc tento náraz sklo nově popraskal (0–1); hra podle toho zahraje praskání (E142).
  damage.cracked = crack(geom, original, point, reach, gain, damage);
  if (damage.cabGlass) {
    const glass = damage.cabGlass;
    dent(glass.original, glass.shell.geometry, point, push, depth, reach);
    damage.cracked = Math.max(damage.cracked, crack(glass.shell.geometry, glass.original, point, reach, gain, glass));
    glass.shell.geometry.computeBoundingSphere();
  }
  for (const piece of pieces(original)) {
    if (damage.torn.has(piece.key)) continue;
    const share = 1 - boxDistance(piece, point) / reach;
    if (share <= 0) continue;
    const level = (damage.levels[piece.key] ?? 0) + gain * TRANSIT_PART_STRENGTH[piece.name] * share;
    damage.levels[piece.key] = Math.min(1, level);
    if (level >= 1) tear(geom, piece, damage, spawn, shell.material);
  }
  geom.computeBoundingSphere();
  return true;
}

// Síť dostane vlastní kopii geometrie; společná zůstane ostatním vozům.
function ownCopy(mesh) {
  const original = mesh.geometry;
  mesh.geometry = original.clone();
  mesh.geometry.userData = original.userData;
  return { shell: mesh, original };
}

// Promáčkne vrcholy v dosahu nárazu (kromě skrytých), nejvýš o TRANSIT_DENT.max od původní polohy.
function dent(original, geom, point, push, depth, reach, hidden = null) {
  const before = original.attributes.position,
    positions = geom.attributes.position;
  for (let i = 0; i < before.count; i++) {
    if (hidden?.has(i)) continue;
    vertex.fromBufferAttribute(before, i);
    const distance = vertex.distanceTo(point);
    if (distance >= reach) continue;
    const t = 1 - distance / reach,
      falloff = t * t * (3 - 2 * t);
    const [force, wx, wy, wz] = crumpleNoise(vertex.x, vertex.y, vertex.z);
    const amount = depth * falloff * force;
    wrinkle.set(wx, wy, wz).addScaledVector(push, -push.dot(wrinkle.set(wx, wy, wz)));
    moved
      .fromBufferAttribute(positions, i)
      .addScaledVector(push, amount)
      .addScaledVector(wrinkle, amount * 0.3)
      .sub(vertex);
    if (moved.length() > TRANSIT_DENT.max) moved.setLength(TRANSIT_DENT.max);
    positions.setXYZ(i, vertex.x + moved.x, vertex.y + moved.y, vertex.z + moved.z);
  }
  positions.needsUpdate = true;
}

// Čelní sklo v dosahu nárazu zbělá sítí prasklin; každý vrchol si pamatuje nejsilnější prasknutí.
// Vrátí největší přírůstek popraskání jednoho vrcholu.
function crack(geom, original, point, reach, gain, damage) {
  const glass = original.userData.glass,
    colors = geom.attributes.color;
  if (!glass || !colors) return 0;
  let added = 0;
  const source = original.attributes.color,
    before = original.attributes.position;
  damage.crack ??= new Float32Array(glass.length);
  for (let i = 0; i < glass.length; i++) {
    if (!glass[i]) continue;
    const level = Math.min(1, gain * (1 - vertex.fromBufferAttribute(before, i).distanceTo(point) / (1.6 * reach)));
    // Uložené prasknutí je ve float32: stejný náraz podruhé nesmí kvůli zaokrouhlení „popraskat“ znovu.
    if (level <= damage.crack[i] + 1e-6) continue;
    added = Math.max(added, level - damage.crack[i]);
    damage.crack[i] = level;
    const mix = level * 0.8;
    colors.setXYZ(
      i,
      source.getX(i) + (FROST[0] - source.getX(i)) * mix,
      source.getY(i) + (FROST[1] - source.getY(i)) * mix,
      source.getZ(i) + (FROST[2] - source.getZ(i)) * mix,
    );
  }
  colors.needsUpdate = true;
  return added;
}

function tear(geom, piece, damage, spawn, material) {
  damage.torn.add(piece.key);
  damage.levels[piece.key] = 1;
  if (spawn) {
    const loose = looseGeometry(geom, piece.vertices);
    loose.computeBoundingBox();
    const center = loose.boundingBox.getCenter(new Vector3());
    loose.translate(-center.x, -center.y, -center.z);
    spawn(new Mesh(loose, material), center);
  }
  const positions = geom.attributes.position;
  for (const i of piece.vertices) positions.setXYZ(i, 0, 0, 0);
}

/** Vrátí článku nepoškozenou společnou geometrii (konec jízdy, výměna karoserie). */
export function releaseTransit(group) {
  const damage = group.userData.transitDamage;
  if (!damage) return;
  for (const copy of [damage, damage.cabGlass]) {
    if (!copy || copy.shell.geometry === copy.original) continue;
    copy.shell.geometry.dispose();
    copy.shell.geometry = copy.original;
  }
  delete group.userData.transitDamage;
}
