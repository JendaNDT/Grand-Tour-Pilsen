// Vlastní geometrii dostane až poškozený vůz. Původní tvar zůstává společný.
import { Box3, BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three/webgpu';
import { showCarWheels } from './car-wheels.js';

// Kola v pořadí instancí v car-wheels.js: 0 přední pravé (+x), 1 přední levé, 2 zadní pravé, 3 zadní levé.
export const WHEELS = ['wheelFR', 'wheelFL', 'wheelRR', 'wheelRL'];
const names = [
  'hood',
  'frontBumper',
  'rearBumper',
  'leftDoor',
  'rightDoor',
  'trunk',
  'leftMirror',
  'rightMirror',
  ...WHEELS,
  // ohořelost vraku (0 až 1, wreck.js) se ukládá s díly
  'burn',
];
const vertex = new Vector3(),
  delta = new Vector3(),
  center = new Vector3(),
  wrinkle = new Vector3();
const bounds = new Box3();

// Zmačkání karoserie (E141). Hloubka roste o 3 cm na 1 m/s změny rychlosti při nárazu: náraz do zdi
// v 56 km/h zmačká předek asi o 45 cm (NHTSA NCAP naměřila 38 až 64 cm). Deformační zóny před přední
// a za zadní nápravou ustoupí až o 0,85 m, kabina jen o 0,22 m, střecha při převrácení o 0,3 m.
export const CRUSH = { threshold: 3, perSpeed: 0.03, zone: 0.85, cabin: 0.22, roof: 0.3, blend: 0.3 };
// Jak snadno díl odpadne: přírůstek je (rychlost − 3) / 9 krát pevnost krát podíl podle vzdálenosti.
// Plastový kryt nárazníku drží na sponách a odpadne nejsnáz (1,2: fyzika hlásí bod dotyku uprostřed
// výšky karoserie, nad nárazníkem, a s pevností 1 by po nárazu v 90 km/h zůstal viset na 0,99).
// Kapota a víko drží pevněji, zrcátka se ulomí snadno.
export const PANEL_STRENGTH = {
  frontBumper: 1.2,
  rearBumper: 1.2,
  hood: 0.6,
  trunk: 0.6,
  leftDoor: 0.7,
  rightDoor: 0.7,
  leftMirror: 2,
  rightMirror: 2,
};
// Tvrzené sklo bočních a zadních oken se rozsype, když se posune o víc než 12 cm. Vrstvené čelní sklo
// jen popraská a vypadne až při 30 cm. Světlo posunuté o víc než 6 cm zhasne.
export const GLASS = { tempered: 0.12, laminated: 0.3, lamp: 0.06 };
// Kolo upadne, když se plech u něj (do 0,6 m od středu kola) zmačká o víc než 0,6 m: po nárazu rohem
// v 72 km/h (zkoušky IIHS s malým překrytím v 64 km/h kolo často utrhnou) nebo po dvou slabších.
// Bez kola auto stojí na náboji (poloměr 0,12 m), který na silnici drží jen asi třetinou tření pneumatiky.
// Těžiště skutečného auta neleží přesně na úhlopříčce mezi zbylými koly, proto si auto bez kola sedne
// na náboj. Těleso Jolt má těžiště uprostřed, a tak roh bez kola dotlačí síla desetiny váhy auta (lean).
export const WHEEL_LOSS = { crush: 0.6, reach: 0.6, hub: 0.12, friction: 0.35, lean: 0.1 };

// Auta z Blenderu (E138) se před poškozením přepnou na plný model. Funkci nastaví models.js,
// aby poškození nezáviselo na stavbě modelů.
let prepareDamage = () => {};
export function onCarDamage(prepare) {
  prepareDamage = prepare;
}
// Střepy rozbitého skla a světel: hra je vykreslí částicemi (glass) a zahraje zvuk, poškození na hře
// nezávisí. emit(car, střed v souřadnicích auta, počet střepů, světlo?).
let glassBreak = () => {};
let quiet = false;
export function onGlassBreak(emit) {
  glassBreak = emit;
}

export function panelLevels(saved) {
  const levels = {};
  for (const name of names) {
    if (Number.isFinite(saved?.[name]) && saved[name] > 0) levels[name] = Math.min(1, saved[name]);
  }
  return levels;
}

/** Ztracená kola vozu: [levá, pravá] (počty). */
function lostWheels(car) {
  const lost = WHEELS.map((name) => car.damage?.[name] === 1);
  return [Number(lost[1]) + Number(lost[3]), Number(lost[0]) + Number(lost[2])];
}

// Bez kola auto drhne nábojem: každé ztracené kolo ubere 30 % výkonu.
export function enginePower(car) {
  const [left, right] = lostWheels(car);
  return Math.min(1, Math.max(0, (car.health ?? 100) / 60)) * Math.max(0, 1 - 0.3 * (left + right));
}
export function steeringPull(car) {
  const side = (car.damage?.leftDoor ?? 0) - (car.damage?.rightDoor ?? 0);
  const [left, right] = lostWheels(car);
  // Auto bez kola táhne ke straně, kde kolo chybí, i když je motor ještě v pořádku.
  return side * 0.35 * Math.max(0, 1 - (car.health ?? 100) / 40) + (left - right) * 0.25;
}

/** Úbytek zdraví při nárazu danou rychlostí (změnou rychlosti v m/s). */
export const crashHealthLoss = (speed) => Math.max(0, speed - CRUSH.threshold) * 3;

/** Hloubka zmačkání v místě nárazu (m) pro změnu rychlosti speed (m/s). */
export function crushDepth(speed) {
  if (!(speed > CRUSH.threshold)) return 0;
  return Math.min(CRUSH.zone, (speed - 2) * CRUSH.perSpeed);
}

/** Dosah promáčknutí: mělká prohlubeň zůstane malá, hluboké zmačkání zasáhne větší část vozu. */
export const crushReach = (depth) => 1.2 + depth * 1.06;

const smooth = (t) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * Největší posun vrcholu v místě z (m, kladně dopředu). Zóny: front a rear jsou hranice deformačních
 * zón (z > front a z < rear). Přechod mezi tuhou kabinou a zónou je plynulý (CRUSH.blend).
 */
export function crushLimit(z, zones, roof = false) {
  const cabin = roof ? CRUSH.roof : CRUSH.cabin;
  const soft = Math.max(smooth((z - zones.front) / CRUSH.blend), smooth((zones.rear - z) / CRUSH.blend));
  return cabin + (CRUSH.zone - cabin) * soft;
}

/** Hranice deformačních zón podle rozměrů typu (délka, kapota, kufr) nebo podle obálky karoserie. */
export function crushZones(type, box) {
  const len = type?.len ?? box.max.z - box.min.z;
  const mid = type ? 0 : (box.max.z + box.min.z) / 2;
  const hood = type?.hood ?? len * 0.25,
    trunk = Math.max(type?.trunk ?? len * 0.12, 0.45);
  return { front: mid + len / 2 - hood - 0.1, rear: mid - len / 2 + trunk + 0.1 };
}

/**
 * Stálý náhodný činitel vrcholu podle jeho polohy: [síla 0,7 až 1,3, směr vrásy x, y, z].
 * Shodné vrcholy na hraně (stejná poloha) dostanou stejné číslo, takže se plech neroztrhne.
 */
export function crumpleNoise(x, y, z) {
  let h =
    Math.imul(Math.round(x * 1000), 73856093) ^
    Math.imul(Math.round(y * 1000), 19349663) ^
    Math.imul(Math.round(z * 1000), 83492791);
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  };
  return [0.7 + next() * 0.6, next() * 2 - 1, next() * 2 - 1, next() * 2 - 1];
}

function source(mesh) {
  return mesh.userData.undamaged ?? mesh.geometry;
}

function writable(mesh) {
  if (!mesh.userData.undamaged) {
    mesh.userData.undamaged = mesh.geometry;
    mesh.geometry = mesh.geometry.clone();
  }
  return mesh.geometry;
}

function panelBox(batches, range) {
  const positions = source(batches[range.batch]).attributes.position;
  bounds.makeEmpty();
  for (let i = range.start; i < range.start + range.count; i++) {
    bounds.expandByPoint(vertex.fromBufferAttribute(positions, i));
  }
  return bounds;
}

// Zmačká všechny dávky vozu kolem bodu nárazu. Vrcholy už odpadlých dílů zůstanou v nule.
function crumple(car, point, normal, depth, gain = 0) {
  const { panels, batches } = car.mesh.userData;
  const body = source(batches.body);
  if (!body.boundingBox) body.computeBoundingBox();
  const zones = crushZones(car.type, body.boundingBox);
  const roof = Math.abs(normal.y) > 0.7;
  // Hluboký náraz v tuhé kabině zůstane mělký, náraz do zóny se zmačká naplno.
  const amplitude = Math.min(depth, crushLimit(point.z, zones, roof));
  const reach = crushReach(amplitude);
  for (const [batch, target] of Object.entries(batches)) {
    const geom = writable(target),
      positions = geom.attributes.position;
    const original = source(target).attributes.position;
    const hidden = hiddenRanges(car, batch);
    // Drobné vybavení za nárazníky má pevný tvar. U aut z Blenderu (E138) určuje pevnou část rigidDetail.
    const end =
      batch === 'detail'
        ? (car.mesh.userData.rigidDetail ?? panels.rearBumper.start + panels.rearBumper.count)
        : positions.count;
    for (let i = 0; i < end; i++) {
      if (hidden.some((part) => i >= part.start && i < part.start + part.count)) continue;
      vertex.fromBufferAttribute(original, i);
      const falloff = smooth(1 - point.distanceTo(vertex) / reach);
      if (falloff <= 0) continue;
      const [force, wx, wy, wz] = crumpleNoise(vertex.x, vertex.y, vertex.z);
      const push = amplitude * falloff * force;
      // Vrása: plech se kromě směru nárazu zvlní i napříč, takže nezůstane hladká prohlubeň.
      wrinkle.set(wx, wy, wz).addScaledVector(normal, -wrinkle.dot(normal));
      delta
        .fromBufferAttribute(positions, i)
        .sub(vertex)
        .addScaledVector(normal, push)
        .addScaledVector(wrinkle, push * 0.3);
      vertex.add(delta.clampLength(0, crushLimit(vertex.z, zones, roof)));
      if (geom.attributes.aScratch) geom.attributes.aScratch.setX(i, Math.min(1, delta.length() * 5));
      positions.setXYZ(i, vertex.x, vertex.y, vertex.z);
    }
    positions.needsUpdate = true;
    if (geom.attributes.aScratch) geom.attributes.aScratch.needsUpdate = true;
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
  }
  shatter(car, gain ? { point, gain, reach } : null);
}

// Skupiny vrcholů jedné tabule skla (souvislé trojúhelníky skupiny sklo) ze společné geometrie detailů.
function glassGroups(geom) {
  if (geom.userData.glassGroups) return geom.userData.glassGroups;
  const mask = geom.userData.glass,
    index = geom.index?.array;
  const groups = [];
  if (mask && index) {
    const parent = Int32Array.from(mask, (_, i) => i);
    const find = (i) => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    for (let k = 0; k < index.length; k += 3) {
      if (!mask[index[k]]) continue;
      parent[find(index[k + 1])] = find(index[k]);
      parent[find(index[k + 2])] = find(index[k]);
    }
    const byRoot = new Map();
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const root = find(i);
      if (!byRoot.has(root)) byRoot.set(root, []);
      byRoot.get(root).push(i);
    }
    const position = geom.attributes.position,
      normal = geom.attributes.normal;
    for (const list of byRoot.values()) {
      const middle = new Vector3(),
        facing = new Vector3();
      for (const i of list) {
        middle.add(vertex.fromBufferAttribute(position, i));
        facing.add(vertex.fromBufferAttribute(normal, i));
      }
      middle.multiplyScalar(1 / list.length);
      facing.normalize();
      // Čelní sklo míří dopředu a leží v přední polovině vozu.
      groups.push({ vertices: Uint32Array.from(list), center: middle, laminated: facing.z > 0.35 && middle.z > 0 });
    }
  }
  geom.userData.glassGroups = groups;
  return groups;
}

// Světla podle druhu (1 přední, 2 koncová, 3 couvací), strany a konce vozu.
function lampGroups(geom) {
  if (geom.userData.lampGroups) return geom.userData.lampGroups;
  const lens = geom.attributes.aLens,
    position = geom.attributes.position;
  const byKey = new Map();
  for (let i = 0; lens && i < lens.count; i++) {
    const id = lens.getX(i);
    if (!id) continue;
    const key = id * 4 + (position.getX(i) < 0 ? 0 : 2) + (position.getZ(i) > 0 ? 1 : 0);
    if (!byKey.has(key)) byKey.set(key, { lens: id, front: position.getZ(i) > 0, list: [], center: new Vector3() });
    const group = byKey.get(key);
    group.list.push(i);
    group.center.add(vertex.fromBufferAttribute(position, i));
  }
  const groups = [...byKey.values()].map(({ lens: id, front, list, center: middle }) => ({
    lens: id,
    front,
    vertices: Uint32Array.from(list),
    center: middle.multiplyScalar(1 / list.length),
  }));
  geom.userData.lampGroups = groups;
  return groups;
}

function breakPane(car, n, group, positions) {
  for (const i of group.vertices) positions.setXYZ(i, 0, 0, 0);
  positions.needsUpdate = true;
  car.brokenGlass.add(n);
  if (!quiet) glassBreak(car, group.center, Math.min(24, 6 + (group.vertices.length >> 2)));
}

// Sklo praská podle posunu svých vrcholů a rázem silného nárazu poblíž (shock), rozsype se, světla
// zhasnou. Tabule, která odpadla s dílem (vrcholy v nule), se jen zapíše jako rozbitá.
function shatter(car, shock) {
  const detail = car.mesh.userData.batches.detail;
  const original = source(detail),
    geom = writable(detail);
  const positions = geom.attributes.position,
    before = original.attributes.position;
  const crack = geom.attributes.aCrack;
  car.brokenGlass ??= new Set();
  car.brokenLamps ??= new Set();
  const moved = (i) => {
    delta.fromBufferAttribute(positions, i);
    return delta.lengthSq() === 0 ? Infinity : delta.distanceTo(vertex.fromBufferAttribute(before, i));
  };
  glassGroups(original).forEach((group, n) => {
    if (car.brokenGlass.has(n)) return;
    let peak = 0;
    for (const i of group.vertices) {
      const d = moved(i);
      peak = Math.max(peak, d);
      if (!crack || d === Infinity) continue;
      let level = (d - 0.01) / 0.07;
      // Ráz: sklo do 1,6násobku dosahu promáčknutí popraská úměrně síle nárazu.
      if (shock) level = Math.max(level, shock.gain * (1 - shock.point.distanceTo(vertex) / (1.6 * shock.reach)));
      crack.setX(i, Math.max(crack.getX(i), Math.min(1, Math.max(0, level))));
    }
    if (peak === Infinity) car.brokenGlass.add(n);
    else if (peak > (group.laminated ? GLASS.laminated : GLASS.tempered)) breakPane(car, n, group, positions);
  });
  if (crack) crack.needsUpdate = true;
  lampGroups(original).forEach((group, n) => {
    if (car.brokenLamps.has(n)) return;
    let peak = 0;
    for (const i of group.vertices) peak = Math.max(peak, moved(i));
    if (peak <= GLASS.lamp) return;
    breakLamp(car, n, group, geom);
    if (peak < Infinity && !quiet) glassBreak(car, group.center, 5, true);
  });
  checkHeadlights(car, original);
}

/** Rozbité světlo zhasne a ztmavne. */
function breakLamp(car, n, group, geom) {
  const colors = geom.attributes.color,
    lens = geom.attributes.aLens;
  car.brokenLamps.add(n);
  for (const i of group.vertices) {
    lens.setX(i, 0);
    if (colors) colors.setXYZ(i, colors.getX(i) * 0.35, colors.getY(i) * 0.35, colors.getZ(i) * 0.35);
  }
  lens.needsUpdate = true;
  if (colors) colors.needsUpdate = true;
}

function checkHeadlights(car, original) {
  const headlights = lampGroups(original)
    .map((group, n) => [group, n])
    .filter(([group]) => group.lens === 1 && group.front);
  car.headlightsOut = headlights.length > 0 && headlights.every(([, n]) => car.brokenLamps.has(n));
}

/** Oheň vraku (E141) rozbije všechna okna, která ještě drží, a zničí světla. */
export function breakAllGlass(car) {
  if (!car.mesh?.userData.batches?.detail) return;
  prepareDamage(car.mesh);
  const detail = car.mesh.userData.batches.detail;
  const original = source(detail),
    geom = writable(detail);
  const positions = geom.attributes.position;
  car.brokenGlass ??= new Set();
  glassGroups(original).forEach((group, n) => {
    if (!car.brokenGlass.has(n)) breakPane(car, n, group, positions);
  });
  car.brokenLamps ??= new Set();
  if (geom.attributes.aLens)
    lampGroups(original).forEach((group, n) => {
      if (!car.brokenLamps.has(n)) breakLamp(car, n, group, geom);
    });
  checkHeadlights(car, original);
}

// S utrženými dveřmi se rozsype i jejich okno, s víkem zadní sklo.
const PANE_REACH = {
  leftDoor: { up: 1.1, side: 0.35, along: 0 },
  rightDoor: { up: 1.1, side: 0.35, along: 0 },
  trunk: { up: 0.9, side: 0, along: 0.6 },
};
function tearPanes(car, name) {
  const reach = PANE_REACH[name];
  if (!reach) return;
  const { panels, batches } = car.mesh.userData;
  const box = panelBox(batches, panels[name]).clone();
  box.max.y += reach.up;
  box.min.x -= reach.side;
  box.max.x += reach.side;
  box.max.z += reach.along;
  const detail = batches.detail,
    positions = writable(detail).attributes.position;
  car.brokenGlass ??= new Set();
  glassGroups(source(detail)).forEach((group, n) => {
    if (!car.brokenGlass.has(n) && box.containsPoint(group.center)) breakPane(car, n, group, positions);
  });
}

// Plně poškozený díl odpadne i se svým vybavením z dávky detailů (mřížka, kliky, lišty u aut z Blenderu).
function detach(car, name, spawn) {
  const { panels, batches } = car.mesh.userData;
  const range = panels[name],
    mesh = batches[range.batch];
  const trim = range.attached?.count ? [batches[range.attached.batch], range.attached] : null;
  writable(mesh);
  if (trim) writable(trim[0]);
  if (spawn) {
    const loose = looseGeometry(mesh.geometry, range);
    loose.computeBoundingBox();
    loose.boundingBox.getCenter(center);
    const localCenter = center.clone();
    loose.translate(-center.x, -center.y, -center.z);
    const panel = new Mesh(loose, mesh.material);
    if (trim) {
      const trimGeometry = looseGeometry(trim[0].geometry, trim[1]);
      trimGeometry.translate(-center.x, -center.y, -center.z);
      panel.add(new Mesh(trimGeometry, trim[0].material));
    }
    spawn(car, panel, localCenter);
  }
  for (const [target, part] of [[mesh, range], ...(trim ? [trim] : [])]) {
    const geom = target.geometry,
      positions = geom.attributes.position;
    for (let i = part.start; i < part.start + part.count; i++) positions.setXYZ(i, 0, 0, 0);
    positions.needsUpdate = true;
    geom.computeBoundingSphere();
  }
  tearPanes(car, name);
}

// Úseky vrcholů dávky, které patří už odpadlým dílům, i s jejich vybavením.
function hiddenRanges(car, batch) {
  const ranges = [];
  for (const [key, part] of Object.entries(car.mesh.userData.panels)) {
    if (car.damage[key] !== 1) continue;
    if (part.batch === batch) ranges.push(part);
    if (part.attached?.batch === batch && part.attached.count) ranges.push(part.attached);
  }
  return ranges;
}

// Kopie úseku vrcholů jako samostatná geometrie. U sítí s indexy převezme trojúhelníky úseku.
function looseGeometry(geom, range) {
  const loose = new BufferGeometry();
  for (const [key, attr] of Object.entries(geom.attributes)) {
    const start = range.start * attr.itemSize,
      end = (range.start + range.count) * attr.itemSize;
    loose.setAttribute(key, new BufferAttribute(attr.array.slice(start, end), attr.itemSize, attr.normalized));
  }
  if (geom.index) {
    const source = geom.index.array,
      kept = [];
    for (let k = 0; k < source.length; k += 3) {
      if (source[k] < range.start || source[k] >= range.start + range.count) continue;
      kept.push(source[k] - range.start, source[k + 1] - range.start, source[k + 2] - range.start);
    }
    loose.setIndex(kept);
  }
  return loose;
}

/**
 * Náraz změnou rychlosti speed (m/s) v bodě point (místní souřadnice vozu) ve směru normal (dovnitř).
 * Poškodí všechny díly v dosahu podle vzdálenosti a pevnosti, zmačká karoserii a utrhne díly,
 * jejichž poškození dosáhlo 1 (spawn dostane utržený kus jako samostatnou síť).
 */
export function dentCar(car, speed, point, normal, spawn) {
  const depth = crushDepth(speed);
  if (!car.mesh?.userData.panels || !depth) return;
  prepareDamage(car.mesh);
  const { panels, batches } = car.mesh.userData;
  car.damage ??= {};
  const reach = crushReach(depth),
    gain = (speed - CRUSH.threshold) / 9;
  const torn = [];
  for (const [name, part] of Object.entries(panels)) {
    if (car.damage[name] === 1 || !part.count) continue;
    const share = 1 - panelBox(batches, part).distanceToPoint(point) / reach;
    if (share <= 0) continue;
    const level = Math.min(1, (car.damage[name] ?? 0) + gain * (PANEL_STRENGTH[name] ?? 1) * share);
    car.damage[name] = level < 1 ? level : 0.999;
    if (level >= 1) torn.push(name);
  }
  crumple(car, point, normal, depth, gain);
  for (const name of torn) {
    car.damage[name] = 1;
    detach(car, name, spawn);
  }
  checkWheels(car, spawn);
}

const corner = new Vector3();
// Kolo pod zmačkaným podběhem upadne.
function checkWheels(car, spawn) {
  const wheels = car.mesh.userData.wheels,
    body = car.mesh.userData.batches.body;
  if (!wheels || !body.userData.undamaged) return;
  const { wheelX, wheelZ, wheelR } = wheels.userData;
  const before = source(body).attributes.position,
    after = body.geometry.attributes.position;
  for (let i = 0; i < WHEELS.length; i++) {
    if (car.damage[WHEELS[i]] === 1) continue;
    corner.set((i % 2 ? -1 : 1) * wheelX, wheelR, i < 2 ? wheelZ : -wheelZ);
    let peak = 0;
    for (let k = 0; k < before.count; k++) {
      vertex.fromBufferAttribute(before, k);
      if (vertex.distanceTo(corner) > WHEEL_LOSS.reach) continue;
      delta.fromBufferAttribute(after, k);
      if (delta.lengthSq() > 0) peak = Math.max(peak, delta.distanceTo(vertex));
    }
    if (peak > WHEEL_LOSS.crush) loseWheel(car, i, spawn);
  }
}

/** Kolo i odpadne: zmizí z vozu a jako úlomek odletí (spawn). Fyzika vozu si ho přečte z car.damage. */
export function loseWheel(car, i, spawn) {
  const wheels = car.mesh.userData.wheels;
  car.damage ??= {};
  car.damage[WHEELS[i]] = 1;
  wheels.userData.lost = (wheels.userData.lost ?? 0) | (1 << i);
  showCarWheels(wheels);
  if (!spawn) return;
  const side = i % 2 ? -1 : 1;
  const geometry = wheels.geometry.clone();
  if (side < 0) geometry.rotateY(Math.PI);
  geometry.computeBoundingBox();
  geometry.boundingBox.getCenter(center);
  geometry.translate(-center.x, -center.y, -center.z);
  const { wheelX, wheelZ, wheelR } = wheels.userData;
  spawn(
    car,
    new Mesh(geometry, wheels.material),
    new Vector3(side * wheelX + center.x, wheelR + center.y, (i < 2 ? wheelZ : -wheelZ) + center.z),
  );
}

export function restorePanels(car, saved) {
  releasePanels(car);
  car.damage = {};
  const levels = Object.entries(panelLevels(saved)).filter(([name]) => car.mesh.userData.panels?.[name]?.count);
  if (levels.length) prepareDamage(car.mesh);
  // Přepnutí na plný model vymění díly i dávky, proto se čtou až po něm.
  const { panels, batches } = car.mesh.userData;
  // Obnovení uložené hry nesype střepy.
  quiet = true;
  try {
    for (const [name, level] of levels) {
      car.damage[name] = Math.min(level, 0.999);
      const point = panelBox(batches, panels[name]).getCenter(new Vector3());
      const inward = new Vector3(-point.x, 0.6 - point.y, -point.z).normalize();
      crumple(car, point, inward, level * 0.4);
      if (level === 1) {
        car.damage[name] = 1;
        detach(car, name);
      }
    }
    WHEELS.forEach((name, i) => {
      if (saved?.[name] === 1 && car.mesh.userData.wheels) loseWheel(car, i);
    });
    // Ohořelý vrak: oheň už rozbil okna. Čas hoření podle ohořelosti dopočte wreck.js.
    const burn = panelLevels(saved).burn;
    if (burn) {
      car.damage.burn = burn;
      breakAllGlass(car);
    }
  } finally {
    quiet = false;
  }
}

export function releasePanels(car) {
  car.brokenGlass = car.brokenLamps = null;
  car.headlightsOut = false;
  const wheels = car.mesh.userData.wheels;
  if (wheels?.userData.lost) {
    wheels.userData.lost = 0;
    showCarWheels(wheels);
  }
  for (const mesh of Object.values(car.mesh.userData.batches)) {
    if (!mesh.userData.undamaged) continue;
    mesh.geometry.dispose();
    mesh.geometry = mesh.userData.undamaged;
    delete mesh.userData.undamaged;
  }
}
