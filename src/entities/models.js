// Procedurální nízkopolygonové modely aut, MHD, postav a vrtulníku.
import * as THREE from 'three/webgpu';
import { materialColor, mix, positionLocal, step, vertexColor } from 'three/tsl';
import { env, getPoolMaterial, makeBatchedSurfaceMaterial, makeSurfaceMaterial } from '../world/materials.js';
import { SURFACE } from '../world/material-table.js';
import { parts as PARTS_E137 } from '../physics/ragdoll.js';
import { KOSTRA_E137, boneJoints, deliveryFit, poseTuning, ragdollParts } from './character-skeleton.js';
import {
  CHARACTER_SHADING,
  HAIR_STYLES,
  ORIGINAL_CHARACTER,
  ORIGINAL_MOTION,
  characterOcclusion,
  stylizedPart,
} from './character-shape.js';
import {
  CHARACTER_SLOTS,
  FEMALE_HAIR,
  MALE_HAIR,
  PHONE_BONE,
  characterPieces,
  composeCharacter,
  phonePivot,
  validCharacterModel,
} from './character-model.js';
import {
  boundRadius,
  characterStyle,
  composeMh,
  mhPalette,
  mhPhonePivot,
  mhSkeleton,
  placePiece,
  podobaChodce,
  podobaHrdiny,
  podobaPostaka,
  POSTA_COLORS,
  postaFemale,
  postaHairStyle,
  validMhModel,
} from './character-mh.js';
import {
  characterAtlasReady,
  characterAtlasSize,
  characterMaterial,
  characterMaterialSpec,
  characterSwitches,
  loadCharacterAtlas,
  loadProfessionAtlas,
  professionAtlasReady,
  professionAtlasSize,
  professionMaterial,
} from './character-material.js';
import {
  PROFESSIONS,
  PROFESSION_ROLES,
  bagBox,
  composeProfession,
  professionMode,
  professionModelProblem,
  professionPhonePivot,
  professionSkeleton,
  withPostBags,
} from './character-profession.js';
import { graphicAssetSha256 } from '../world/graphic-asset.js';
import { L0Cache, L0_CACHE_LIMIT, LOD_INTERVAL, characterLevels, characterLodEnabled } from './character-lod.js';
import { characterPose } from './character-pose.js';
import { composeCar, validCarModel } from './car-model.js';
import { onCarDamage } from './damage.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { burnt, carPaint, carLenses, charColor } from './car-appearance.js';
import { IS_MOBILE, PARAMS, QUALITY } from '../config.js';
import {
  fabiaNose,
  fabiaHood,
  fabiaFrontLip,
  fabiaDoors,
  fabiaLampHousings,
  fabiaBulbs,
  fabiaIndicator,
} from './fabia.js';
import { carGlass } from './car-panels.js';
import { fleetBumper, fleetDesign, fleetDoors, fleetEquipment, fleetLightGroup, fleetNose } from './fleet.js';
import { makeCarWheels } from './car-wheels.js';
import { carChassis, carProfile, extrudeProfile, tumblehome } from './car-body.js';
import { pageLook } from '../world/daylight.js';

const _c = new THREE.Color();
const lin = (hex) => {
  _c.setHex(hex);
  return [_c.r, _c.g, _c.b];
};

const RIM = [0.42, 0.44, 0.47];

export class Parts {
  constructor(surface = null, surfaces = null) {
    this.p = [];
    this.n = [];
    this.c = [];
    this.surface = surface;
    this.surfaces = surfaces;
    this.s = surface ? [] : null;
  }
  vertex(x, y, z, nx, ny, nz, color, surface = this.surfaces?.get(color) ?? this.surface) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.c.push(...color);
    if (this.s) this.s.push(Math.round(surface.roughness * 255), Math.round(surface.metalness * 255));
  }
  /** Kvádr se středem (x, y, z); volitelně zúžený nahoře (tx, tz = poměr horní podstavy). */
  box(w, h, l, x, y, z, col, tx = 1, tz = 1, zShiftTop = 0) {
    const hw = w / 2,
      hh = h / 2,
      hl = l / 2;
    const v = [
      [-hw, -hh, -hl],
      [hw, -hh, -hl],
      [hw, -hh, hl],
      [-hw, -hh, hl],
      [-hw * tx, hh, -hl * tz + zShiftTop],
      [hw * tx, hh, -hl * tz + zShiftTop],
      [hw * tx, hh, hl * tz + zShiftTop],
      [-hw * tx, hh, hl * tz + zShiftTop],
    ];
    const faces = [
      [0, 1, 2, 3],
      [7, 6, 5, 4],
      [3, 2, 6, 7],
      [1, 0, 4, 5],
      [2, 1, 5, 6],
      [0, 3, 7, 4],
    ];
    for (const f of faces) {
      const a = v[f[0]],
        b = v[f[1]],
        c = v[f[2]],
        d = v[f[3]];
      let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      // orientace ven od středu kvádru
      const mx = (a[0] + c[0]) / 2,
        my = (a[1] + c[1]) / 2,
        mz = (a[2] + c[2]) / 2;
      const out = nx * mx + ny * my + nz * mz >= 0;
      const order = out ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
      if (!out) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      for (const q of order) {
        this.vertex(q[0] + x, q[1] + y, q[2] + z, nx, ny, nz, col);
      }
    }
    return this;
  }
  /** Válec s osou podél x (kolo). */
  wheel(r, w, x, y, z, col, seg = 10) {
    const sideColor = col.map((shade) => shade * 1.6 + 0.02);
    for (let s = 0; s < seg; s++) {
      const a0 = (s / seg) * Math.PI * 2,
        a1 = ((s + 1) / seg) * Math.PI * 2;
      const y0 = Math.cos(a0) * r,
        z0 = Math.sin(a0) * r,
        y1 = Math.cos(a1) * r,
        z1 = Math.sin(a1) * r;
      const quad = [
        [-w / 2, y0, z0],
        [w / 2, y0, z0],
        [w / 2, y1, z1],
        [-w / 2, y0, z0],
        [w / 2, y1, z1],
        [-w / 2, y1, z1],
      ];
      const ny = Math.cos((a0 + a1) / 2),
        nz = Math.sin((a0 + a1) / 2);
      for (const q of quad) this.vertex(q[0] + x, q[1] + y, q[2] + z, 0, ny, nz, col, SURFACE.rubber);
      for (const side of [-1, 1]) {
        const tri =
          side < 0
            ? [
                [0, 0, 0],
                [0, y1, z1],
                [0, y0, z0],
              ]
            : [
                [0, 0, 0],
                [0, y0, z0],
                [0, y1, z1],
              ];
        for (const q of tri) {
          this.vertex(q[0] + x + (side * w) / 2, q[1] + y, q[2] + z, side, 0, 0, sideColor, SURFACE.rubber);
        }
        // disk kola (světlejší střed)
        for (const q of tri) {
          this.vertex(
            q[0] + x + side * (w / 2 + 0.012),
            q[1] * 0.62 + y,
            q[2] * 0.62 + z,
            side,
            0,
            0,
            RIM,
            SURFACE.metal,
          );
        }
      }
    }
    return this;
  }
  /** Přidá hotovou neindexovanou geometrii (pozice a normály) jednou barvou. */
  mesh(geometry, col, surface) {
    const p = geometry.attributes.position.array,
      n = geometry.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) this.vertex(p[i], p[i + 1], p[i + 2], n[i], n[i + 1], n[i + 2], col, surface);
    geometry.dispose();
    return this;
  }
  /** Rovinný mnohoúhelník (body v pořadí po obvodu) s danou normálou. */
  polygon(points, normal, col, surface) {
    for (let i = 1; i < points.length - 1; i++) {
      for (const q of [points[0], points[i], points[i + 1]]) this.vertex(q[0], q[1], q[2], ...normal, col, surface);
    }
    return this;
  }
  /** Mezikruží v rovině kolmé na osu x (kolo), od poloměru r0 do r1, normála ve směru `side`. */
  ring(r0, r1, x, y, z, side, col, seg, surface) {
    for (let s = 0; s < seg; s++) {
      const a0 = (s / seg) * Math.PI * 2,
        a1 = ((s + 1) / seg) * Math.PI * 2;
      const p = (r, a) => [x, y + Math.cos(a) * r, z + Math.sin(a) * r];
      // pořadí proti směru hodinových ručiček při pohledu ze strany `side`
      const loop = r0 <= 0 ? [p(0, a0), p(r1, a0), p(r1, a1)] : [p(r0, a0), p(r1, a0), p(r1, a1), p(r0, a1)];
      this.polygon(side > 0 ? loop : loop.reverse(), [side, 0, 0], col, surface);
    }
    return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.s) g.setAttribute('aSurface', new THREE.BufferAttribute(new Uint8Array(this.s), 2, true));
    g.computeBoundingSphere();
    return g;
  }
}

const GLASS = lin(0x2a3947),
  TIRE = lin(0x17181a),
  HEAD = [1.0, 0.93, 0.72],
  TAIL = [0.95, 0.06, 0.05];
const DARK = lin(0x24272b),
  CHROME = lin(0x8d949b),
  WHITE = [1, 1, 1],
  PLATE = lin(0xd8d8d0);
const carSurfaces = new Map([
  [GLASS, SURFACE.glass],
  [CHROME, SURFACE.metal],
  [HEAD, SURFACE.lamp],
  [TAIL, SURFACE.lamp],
]);

// materiál detailů: světla (jasné barvy) v noci svítí
let detailMat = null;
export function getDetailMaterial() {
  if (detailMat) return detailMat;
  const color = vertexColor().rgb;
  const brightness = step(0.9, color.r).mul(env.night.mul(0.9).add(0.35));
  detailMat = makeBatchedSurfaceMaterial({ emissiveNode: color.mul(brightness) });
  return detailMat;
}

const bodyMats = new Map();
export function getBodyMaterial(hex) {
  let m = bodyMats.get(hex);
  if (!m) {
    // Ohořelý vrak (E141) zčerná i v nízké kvalitě; barva vrcholů se násobí až potom.
    m = makeSurfaceMaterial(SURFACE.carPaint, {
      color: hex,
      vertexColors: true,
      colorNode: mix(materialColor.rgb, charColor(positionLocal), burnt),
      roughnessNode: mix(SURFACE.carPaint.roughness, 0.92, burnt),
      metalnessNode: burnt.oneMinus().mul(SURFACE.carPaint.metalness),
    });
    bodyMats.set(hex, m);
  }
  return m;
}

/** Parametry typů aut. Rozměry v metrech, rychlost v m/s. */
export const CAR_TYPES = {
  hatch: {
    name: 'Škoda Fabia II',
    len: 3.9,
    wid: 1.7,
    h: 1.45,
    hood: 0.9,
    trunk: 0.25,
    maxSpeed: 40,
    accel: 6.2,
    grip: 8.5,
    mass: 1.0,
  },
  sedan: {
    name: 'Sedan',
    len: 4.6,
    wid: 1.8,
    h: 1.42,
    hood: 1.15,
    trunk: 0.95,
    maxSpeed: 46,
    accel: 6.8,
    grip: 8.5,
    mass: 1.2,
  },
  kombi: {
    name: 'Kombi',
    len: 4.7,
    wid: 1.8,
    h: 1.48,
    hood: 1.15,
    trunk: 0.2,
    maxSpeed: 44,
    accel: 6.4,
    grip: 8.5,
    mass: 1.25,
  },
  suv: {
    name: 'SUV',
    len: 4.6,
    wid: 1.92,
    h: 1.72,
    hood: 1.1,
    trunk: 0.25,
    maxSpeed: 44,
    accel: 6.2,
    grip: 8.0,
    mass: 1.6,
    ride: 0.12,
  },
  van: {
    name: 'Dodávka',
    len: 5.3,
    wid: 2.0,
    h: 2.25,
    hood: 0.7,
    trunk: 0.05,
    maxSpeed: 36,
    accel: 4.6,
    grip: 7.0,
    mass: 2.0,
    ride: 0.08,
  },
  sport: {
    name: 'Sporťák',
    len: 4.35,
    wid: 1.86,
    h: 1.22,
    hood: 1.3,
    trunk: 0.7,
    maxSpeed: 68,
    accel: 10.5,
    grip: 10.5,
    mass: 1.1,
    ride: -0.05,
  },
  pickup: {
    name: 'Pick-up',
    len: 5.2,
    wid: 1.95,
    h: 1.75,
    hood: 1.2,
    trunk: 1.7,
    maxSpeed: 42,
    accel: 5.8,
    grip: 7.6,
    mass: 1.8,
    ride: 0.14,
    bed: true,
  },
  taxi: { name: 'Taxi', base: 'sedan', sign: true },
  police: { name: 'Policejní vůz', base: 'kombi', police: true, maxSpeed: 58, accel: 9.5, grip: 10 },
};
for (const [k, t] of Object.entries(CAR_TYPES)) {
  if (t.base) CAR_TYPES[k] = { ...CAR_TYPES[t.base], ...t };
  CAR_TYPES[k].id = k;
}

export const CAR_COLORS = [
  0xd9dadb, 0x9da3a8, 0x2b2e33, 0x1f3a5f, 0x8f1d1d, 0xb8b0a0, 0x3d6b4f, 0x5b7fa6, 0xc8922e, 0x6b4a2f, 0xf2f2ef,
  0x4a4d52,
];

function shellPanels(body, type, ride, height, parts) {
  const { wid, len, hood } = type;
  const front = len / 2,
    rear = -front;
  const cuts = [rear, rear + Math.max(0.45, type.trunk), front - hood, front];
  const p = (side, z, top) => [((side * wid) / 2) * (top ? 0.96 : 1), ride + (top ? height : 0), z * (top ? 0.985 : 1)];
  const quad = (points, normal, name) => {
    const start = body.p.length / 3;
    for (const i of [0, 1, 2, 0, 2, 3]) body.vertex(...points[i], ...normal, WHITE);
    if (name) parts[name] = { batch: 'body', start, count: 6 };
  };
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1],
      b = cuts[i];
    quad([p(-1, a, 1), p(-1, b, 1), p(1, b, 1), p(1, a, 1)], [0, 1, 0], i === 3 ? 'hood' : null);
    quad([p(1, a, 0), p(1, a, 1), p(1, b, 1), p(1, b, 0)], [1, 0, 0], i === 2 ? 'rightDoor' : null);
    quad([p(-1, b, 0), p(-1, b, 1), p(-1, a, 1), p(-1, a, 0)], [-1, 0, 0], i === 2 ? 'leftDoor' : null);
  }
  quad([p(-1, rear, 0), p(1, rear, 0), p(1, front, 0), p(-1, front, 0)], [0, -1, 0]);
  quad([p(-1, front, 0), p(1, front, 0), p(1, front, 1), p(-1, front, 1)], [0, 0, 1]);
  quad([p(1, rear, 0), p(-1, rear, 0), p(-1, rear, 1), p(1, rear, 1)], [0, 0, -1]);
}

const carGeo = new Map();
// Na nízké předvolbě mají vozy shodnou siluetu a jednodušší zaoblení.
function carGeometry(type) {
  const detailed = QUALITY.name !== 'low' && pageLook() === 'novy';
  const key = `${detailed ? 'detail' : 'simple'}/${type.id}`;
  let g = carGeo.get(key);
  if (!g) {
    g = buildCarGeometry(type.id, detailed);
    carGeo.set(key, g);
  }
  return g;
}

/** Společné dokončení: světla a směrovky ve stejném pořadí, jaké čtou materiály a poškození. */
/** Geometrie auta bez materiálů a světel scény (pro testy a převody). */
export function buildCarGeometry(typeId, detailed = true) {
  const type = CAR_TYPES[typeId];
  const g = pageLook() === 'novy' ? detailedCarGeometry(type, detailed, typeId === 'hatch') : simpleCarGeometry(type);
  const wheel = new Parts(SURFACE.rubber, carSurfaces);
  detailedWheel(wheel, g.wheelR, detailed ? 14 : 8, type.base ?? type.id);
  g.wheel = wheel.geometry();
  return g;
}

function finishCarGeometry(body, det, panels, firstLamp, type, prof, lampY) {
  const { wid, len } = type;
  const hazards = new Parts(SURFACE.lamp);
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      if (type.id !== 'hatch') {
        fleetLightGroup(hazards, type, prof, end > 0 ? 'frontIndicator' : 'rearIndicator', side);
        continue;
      }
      if (end > 0) {
        fabiaIndicator(hazards, side);
        continue;
      }
      hazards.box(0.14, 0.12, 0.08, side * wid * 0.42, lampY, end * len * 0.495, [1, 0.38, 0.01]);
    }
  if (type.id === 'hatch') {
    for (let i = 0; i < hazards.p.length; i += 3) {
      if (hazards.p[i + 2] < 0) hazards.p[i + 2] -= 0.065;
    }
    roundHatchRear(hazards, len / 2);
  }
  const g = { panels, body: body.geometry(), detail: det.geometry(), hazards: hazards.geometry(), wheelR: prof.wheelR };
  const lenses = new Float32Array(g.detail.attributes.position.count);
  for (let i = 0; i < 3; i++) lenses.fill(i + 1, firstLamp + 72 * i, firstLamp + 72 * (i + 1));
  g.detail.setAttribute('aLens', new THREE.BufferAttribute(lenses, 1));
  g.detail.setAttribute('aCrack', new THREE.BufferAttribute(new Float32Array(lenses.length), 1));
  g.body.setAttribute('aScratch', new THREE.BufferAttribute(new Float32Array(g.body.attributes.position.count), 1));
  // Samostatné poloviny směrovek používají jeden společný geometrický buffer.
  g.indicators = [-1, 1].map((side, i) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.hazards.attributes)) geometry.setAttribute(name, attr);
    geometry.setDrawRange(i * 72, 72);
    geometry.boundingSphere = g.hazards.boundingSphere;
    return geometry;
  });
  return g;
}

/** Pneumatika a disk pro sdílené instance. Vnější strana směřuje podél kladné osy x. */
function detailedWheel(det, r, seg, kind) {
  const outer = 0.12,
    inner = -0.12;
  for (let s = 0; s < seg; s++) {
    const a0 = (s / seg) * Math.PI * 2,
      a1 = ((s + 1) / seg) * Math.PI * 2,
      am = (a0 + a1) / 2;
    const p = (px, a, rr) => [px, Math.cos(a) * rr, Math.sin(a) * rr];
    // běhoun, mírně zaoblený k bokům
    const tread = [p(inner, a0, r * 0.97), p(outer, a0, r * 0.97), p(outer, a1, r * 0.97), p(inner, a1, r * 0.97)];
    const n = [0, Math.cos(am), Math.sin(am)];
    det.polygon([tread[0], tread[3], tread[2], tread[1]], n, TIRE, SURFACE.rubber);
  }
  // bok pneumatiky, ráfek a vnitřní strana
  det.ring(r * 0.66, r * 0.97, outer, 0, 0, 1, TIRE, seg, SURFACE.rubber);
  det.ring(r * 0.58, r * 0.66, outer + 0.004, 0, 0, 1, RIM, seg, SURFACE.metal);
  det.ring(0, r * 0.58, outer - 0.03, 0, 0, 1, DARK, seg, SURFACE.rubber);
  det.ring(0, r * 0.97, inner, 0, 0, -1, TIRE, 8, SURFACE.rubber);
  const spokes = { sport: 10, sedan: 7, kombi: 6, suv: 6, van: 8, pickup: 5 }[kind] ?? 5;
  const da = { sport: 0.1, van: 0.28, pickup: 0.31, suv: 0.25 }[kind] ?? 0.2;
  for (let k = 0; k < spokes; k++) {
    const a = (k / spokes) * Math.PI * 2;
    const q = (rr, aa) => [outer - 0.012, Math.cos(aa) * rr, Math.sin(aa) * rr];
    const spoke = [
      q(r * 0.14, a - da * 1.6),
      q(r * 0.6, a - da * 0.55),
      q(r * 0.6, a + da * 0.55),
      q(r * 0.14, a + da * 1.6),
    ];
    det.polygon(spoke, [1, 0, 0], RIM, SURFACE.metal);
  }
  det.ring(0, r * 0.16, outer - 0.008, 0, 0, 1, CHROME, 8, SURFACE.metal);
}

// Rohy zadního nárazníku a svítilen ustupují společně ke kolům.
function roundHatchRear(parts, halfLength) {
  for (let i = 0; i < parts.p.length; i += 3) {
    const x = parts.p[i],
      z = parts.p[i + 2];
    const across = Math.max(0, Math.abs(x) - 0.23);
    const depth = -z - (halfLength - 0.52);
    if (across === 0 || depth <= 0) continue;
    const bend = 0.74 * across * across;
    parts.p[i + 2] -= Math.sign(z) * bend * depth;
    const nz = parts.n[i + 2] / (1 - bend);
    const nx = parts.n[i] + Math.sign(z * x) * 1.48 * across * depth * nz;
    const ny = parts.n[i + 1],
      length = Math.hypot(nx, ny, nz);
    parts.n[i] = nx / length;
    parts.n[i + 1] = ny / length;
    parts.n[i + 2] = nz / length;
  }
}

function fabiaTrim(det, width, rear, belt, roof, cab) {
  for (const side of [-1, 1]) {
    det.box(0.125, 0.026, 0.016, side * width * 0.418, belt - 0.113, rear - 0.039, CHROME);
  }
  // Zapuštěné madlo pátých dveří, zadní stěrač a brzdové světlo pod hranou střechy.
  det.box(0.37, 0.035, 0.024, 0, belt - 0.14, rear - 0.015, DARK);
  det.box(0.43, 0.024, 0.023, 0.12, belt + 0.105, cab.rear + 0.018, DARK);
  det.box(0.3, 0.028, 0.022, 0, roof - 0.015, cab.roofRear - 0.033, TAIL);
  det.box(0.025, 0.175, 0.025, 0, roof + 0.096, cab.roofRear + 0.24, DARK, 0.42, 0.42, -0.075);
}

function detailedCarGeometry(type, detailed, fabia) {
  if (fabia) type = { ...type, h: 1.51 };
  const design = fleetDesign(type);
  const prof = carProfile(type, design?.belt);
  const { ride, belt, cab } = prof;
  const { wid, h, len, id } = type;
  const fz = len / 2,
    rz = -len / 2;
  const body = new Parts(),
    det = new Parts(SURFACE.rubber, carSurfaces);
  const panels = {};
  // spodek karoserie s podběhy a kabina zúžená ke střeše
  const lower = extrudeProfile(prof.lower, wid, { bevel: 0.07, segments: detailed ? 3 : 1 });
  // Zaoblená příď přechází do bočnice v plné šířce před podběhem.
  const join = fabia ? 1.53 : fz - design.nose;
  const pos = lower.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.min(join, pos.getZ(i)));
  if (fabia) {
    fabiaNose(body, det);
    fabiaLampHousings(det);
  } else {
    fleetNose(body, det, type, prof, panels);
  }
  body.mesh(lower, WHITE);
  const cabW = wid - 0.1;
  const roofWidth = fabia ? 0.9 : design.roof;
  const narrow = (y) => tumblehome(y, belt, h, roofWidth);
  body.mesh(extrudeProfile(prof.cabin, cabW, { bevel: 0.05, segments: detailed ? 2 : 1, narrow }), WHITE);
  const roof = h - 0.035;
  const along = (z0, z1, y) => z0 + ((z1 - z0) * (y - belt)) / (roof - belt);
  const halfCab = (y) => (cabW / 2) * narrow(y);
  const slope = ((cabW / 2) * (1 - roofWidth)) / Math.max(0.1, h - belt);
  const sideNormal = (s) => {
    const k = Math.hypot(1, slope);
    return [s / k, slope / k, 0];
  };
  // kapota jako samostatný díl (může při nárazu odpadnout)
  if (fabia) fabiaHood(body, panels);
  // dveře: dva samostatné díly na bocích
  const fourDoors = !['sport', 'pickup', 'van'].includes(id);
  const yb = belt + 0.07,
    yt = roof - 0.075;
  const zF = (y) => along(cab.front, cab.roofFront, y) - 0.12;
  const zR =
    id === 'van'
      ? () => cab.front - 1.3
      : (y) => along(cab.rear, cab.roofRear, y) + (fabia ? 0.26 + 0.09 * (y - belt) : 0.12);
  const zB = fourDoors ? (zF(yb) + zR(yb)) / 2 + 0.08 : zR(yb);
  if (fabia) fabiaDoors(body, det, panels, wid / 2, zB, prof);
  else fleetDoors(body, det, type, prof, zB, panels);
  // boční okna (s prostředním sloupkem u čtyřdveřových), čelní a zadní sklo
  const windows = fourDoors
    ? [
        [zF, () => zB + 0.05],
        [() => zB - 0.05, zR],
      ]
    : [[zF, zR]];
  if (['kombi', 'suv'].includes(type.base ?? id)) {
    const quarter = zR(yb) + 0.42;
    windows[1][1] = () => quarter + 0.023;
    windows.push([() => quarter - 0.023, zR]);
  }
  for (const s of [1, -1]) {
    for (const [front, rear] of windows) {
      const pts = [
        [front(yb), yb],
        [rear(yb), yb],
        [rear(yt), yt],
        [front(yt), yt],
      ].map(([z, y]) => [s * (halfCab(y) + 0.004), y, z]);
      if (pts[0][2] - pts[1][2] < 0.15) continue;
      if (s < 0) pts.reverse();
      carGlass(det, pts, sideNormal(s), yb, yt - yb);
    }
  }
  const pane = (z0, z1, sign) => {
    const dz = z1 - z0,
      dy = roof - belt,
      l = Math.hypot(dz, dy);
    const n = sign > 0 ? [0, -dz / l, dy / l] : [0, dz / l, -dy / l];
    const y0 = belt + 0.06,
      y1 = roof - 0.05;
    const corner = (sx, y) => [sx * (halfCab(y) - 0.085), y + n[1] * 0.006, along(z0, z1, y) + n[2] * 0.006];
    const quad = [corner(-1, y0), corner(1, y0), corner(1, y1), corner(-1, y1)];
    if (sign < 0) quad.reverse();
    carGlass(det, quad, n, y0, y1 - y0);
  };
  pane(cab.front, cab.roofFront, 1);
  if (id !== 'van') pane(cab.rear, cab.roofRear, -1);
  // světla: dvě přední, dvě zadní, dvě couvací (pořadí čte materiál světel)
  const lampY = belt - (id === 'van' ? 0.13 : 0.19);
  if (fabia) {
    fabiaTrim(det, wid, rz, belt, roof, cab);
    body.box(cabW * 0.89, 0.055, 0.15, 0, roof, cab.roofRear, WHITE, 0.97);
    for (const side of [1, -1]) {
      const pillar = [
        [zB + 0.055, yb],
        [zB - 0.055, yb],
        [zB - 0.055, yt],
        [zB + 0.055, yt],
      ].map(([z, y]) => [side * (halfCab(y) + 0.006), y, z]);
      det.polygon(side > 0 ? pillar : pillar.reverse(), sideNormal(side), DARK);
    }
  }
  const firstLamp = det.p.length / 3;
  if (fabia) {
    fabiaBulbs(det);
    for (const side of [1, -1]) det.box(0.211, 0.38, 0.09, side * wid * 0.419, lampY, rz + 0.012, TAIL, 0.88);
    for (const side of [1, -1]) det.box(0.136, 0.059, 0.024, side * wid * 0.417, lampY - 0.026, rz - 0.04, WHITE);
  } else {
    for (const group of ['head', 'tail', 'reverse']) {
      for (const side of [-1, 1]) fleetLightGroup(det, type, prof, group, side);
    }
  }
  panels.frontBumper = { batch: 'detail', start: det.p.length / 3, count: 36 };
  if (fabia) fabiaFrontLip(det);
  else fleetBumper(det, type, prof);
  panels.frontBumper.count = det.p.length / 3 - panels.frontBumper.start;
  panels.rearBumper = { batch: 'detail', start: det.p.length / 3, count: 36 };
  const tallBumper = ['pickup', 'van', 'suv'].includes(id);
  det.box(wid * 0.97, tallBumper ? 0.14 : 0.065, fabia ? 0.13 : 0.075, 0, ride + 0.11, rz - 0.01, DARK, 0.98, 0.8);
  // maska, značky, zrcátka, kliky, prahy a spáry dveří
  det.box(0.52, 0.12, 0.03, 0, ride + (fabia ? 0.22 : 0.18), fz + 0.001, PLATE);
  det.box(0.52, 0.12, 0.03, 0, ride + 0.33, rz - 0.015, PLATE);
  if (fabia) {
    for (const sx of [-1, 1]) {
      det.box(0.12, 0.045, 0.1, sx * (wid / 2 - 0.004), belt + 0.1, cab.front - 0.267, DARK);
      det.box(0.126, 0.075, 0.131, sx * (wid / 2 + 0.068), belt + 0.136, cab.front - 0.287, DARK, 0.9, 0.9);
      body.box(0.136, 0.084, 0.138, sx * (wid / 2 + 0.068), belt + 0.147, cab.front - 0.266, WHITE, 0.81, 0.7);
    }
  } else fleetEquipment(body, det, type, prof, halfCab);
  if (type.sign) {
    const z = (cab.roofFront + cab.roofRear) / 2;
    det.box(0.55, 0.045, 0.25, 0, h + 0.016, z, DARK);
    det.box(0.53, 0.16, 0.22, 0, h + 0.105, z, lin(0xf2c230), 0.84, 0.76);
  }
  if (type.police) {
    const zc = (cab.roofFront + cab.roofRear) / 2;
    det.box(wid * 0.55, 0.1, 0.26, 0, h + 0.09, zc, DARK);
  }

  if (fabia) {
    roundHatchRear(body, fz);
    roundHatchRear(det, fz);
  }
  return finishCarGeometry(body, det, panels, firstLamp, type, prof, lampY);
}

function simpleCarGeometry(type) {
  let g;
  const { len, wid, h, hood, trunk } = type;
  const ride = 0.3 + (type.ride || 0);
  const bodyH = Math.min(0.62, h * 0.42);
  const body = new Parts(),
    det = new Parts(SURFACE.rubber, carSurfaces);
  const wheelR = type.id === 'van' || type.ride > 0.1 ? 0.37 : 0.32;
  // karoserie
  const panels = {};
  shellPanels(body, type, ride, bodyH, panels);
  const cabL = len - hood - trunk - 0.25;
  const cabY = ride + bodyH;
  const cabH = h - cabY;
  const zc = -(hood - trunk) / 2;
  det.box(wid * 0.9, cabH - 0.06, cabL, 0, cabY + (cabH - 0.06) / 2, zc, GLASS, 0.82, 0.74, -0.08);
  body.box(wid * 0.9 * 0.84, 0.07, cabL * 0.76, 0, cabY + cabH - 0.035, zc - 0.08, WHITE);
  // střední sloupky, prahy, kliky a značky
  body.box(wid * 0.905, cabH - 0.1, 0.1, 0, cabY + (cabH - 0.1) / 2, zc - 0.04, WHITE, 0.83, 1);
  det.box(wid * 1.005, 0.1, len * 0.9, 0, ride + 0.05, 0, DARK);
  det.box(0.52, 0.12, 0.03, 0, ride + bodyH * 0.34, (len / 2) * 0.995, PLATE);
  det.box(0.52, 0.12, 0.03, 0, ride + bodyH * 0.4, (-len / 2) * 0.995, PLATE);
  for (const sx of [-1, 1]) {
    det.box(0.05, 0.11, 0.2, sx * (wid / 2 + 0.06), cabY + 0.1, zc + cabL * 0.3, DARK); // zrcátka
    det.box(0.02, 0.04, 0.16, sx * wid * 0.482, ride + bodyH * 0.78, zc - 0.25, CHROME); // klika
  }
  if (type.bed) {
    // korba pick-upu
    body.box(wid * 0.96, 0.32, trunk - 0.1, 0, cabY + 0.16, -len / 2 + trunk / 2 + 0.05, WHITE);
    det.box(wid * 0.8, 0.02, trunk - 0.3, 0, cabY + 0.33, -len / 2 + trunk / 2 + 0.05, DARK);
  }
  // světla, nárazníky, kola
  const fz = len / 2,
    lz = -len / 2;
  const firstLamp = det.p.length / 3;
  det.box(0.34, 0.14, 0.06, wid * 0.33, ride + bodyH * 0.72, fz * 0.985, HEAD);
  det.box(0.34, 0.14, 0.06, -wid * 0.33, ride + bodyH * 0.72, fz * 0.985, HEAD);
  det.box(0.32, 0.13, 0.06, wid * 0.34, ride + bodyH * 0.74, lz * 0.985, TAIL);
  det.box(0.32, 0.13, 0.06, -wid * 0.34, ride + bodyH * 0.74, lz * 0.985, TAIL);
  for (const side of [-1, 1]) det.box(0.09, 0.09, 0.07, side * wid * 0.22, ride + bodyH * 0.74, lz * 0.985, WHITE);
  panels.frontBumper = { batch: 'detail', start: det.p.length / 3, count: 36 };
  det.box(wid * 0.98, 0.14, 0.1, 0, ride + 0.09, fz * 0.99, DARK);
  panels.rearBumper = { batch: 'detail', start: det.p.length / 3, count: 36 };
  det.box(wid * 0.98, 0.14, 0.1, 0, ride + 0.09, lz * 0.99, DARK);
  det.box(wid * 0.5, 0.12, 0.05, 0, ride + bodyH * 0.45, fz * 0.99, DARK);

  if (type.sign) det.box(0.5, 0.16, 0.22, 0, h + 0.06, zc, lin(0xf2c230));
  if (type.police) {
    det.box(wid * 0.55, 0.1, 0.26, 0, h + 0.04, zc, DARK);
    det.box(wid * 1.005, 0.16, len * 0.62, 0, ride + bodyH * 0.55, 0, lin(0x1e56b3));
    det.box(wid * 1.01, 0.05, len * 0.62, 0, ride + bodyH * 0.55, 0, lin(0xd8d820));
  }
  const hazards = new Parts(SURFACE.lamp);
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      hazards.box(0.14, 0.12, 0.08, side * wid * 0.42, ride + bodyH * 0.73, end * len * 0.495, [1, 0.38, 0.01]);
    }
  g = { panels, body: body.geometry(), detail: det.geometry(), hazards: hazards.geometry(), wheelR };
  const lenses = new Float32Array(g.detail.attributes.position.count);
  for (let i = 0; i < 3; i++) lenses.fill(i + 1, firstLamp + 72 * i, firstLamp + 72 * (i + 1));
  g.detail.setAttribute('aLens', new THREE.BufferAttribute(lenses, 1));
  g.detail.setAttribute('aCrack', new THREE.BufferAttribute(new Float32Array(lenses.length), 1));
  g.body.setAttribute('aScratch', new THREE.BufferAttribute(new Float32Array(g.body.attributes.position.count), 1));
  // Samostatné poloviny směrovek používají jeden společný geometrický buffer.
  g.indicators = [-1, 1].map((side, i) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.hazards.attributes)) geometry.setAttribute(name, attr);
    geometry.setDrawRange(i * 72, 72);
    geometry.boundingSphere = g.hazards.boundingSphere;
    return geometry;
  });
  return g;
}

let beaconGeo = null,
  lightGeo = null;
export function addCarLight(group, type) {
  if (group.userData.light) return;
  if (!lightGeo) {
    lightGeo = new THREE.PlaneGeometry(1, 1);
    lightGeo.rotateX(-Math.PI / 2);
  }
  const light = new THREE.Mesh(lightGeo, getPoolMaterial());
  light.position.set(0, 0.04, type.len / 2 + 5.5);
  light.scale.set(7, 1, 13);
  light.renderOrder = 19;
  light.visible = false;
  group.add(light);
  group.userData.light = light;
}

export function setCarAppearanceQuality(group) {
  const { body, detail } = group.userData.batches;
  body.material = QUALITY.carLights ? carPaint(group.userData.paint) : getBodyMaterial(group.userData.paint);
  detail.material = QUALITY.carLights ? carLenses() : getDetailMaterial();
}

// ------------------------------------------------------ auta z Blenderu ----
// Model aut z Blenderu (E138). Bez něj, s ?modely=0, ?auta=puvodni, ?obraz=puvodni a ve vzhledu
// „puvodni“ zůstanou auta z kódu.
const ORIGINAL_CARS = PARAMS.get('auta') === 'puvodni' || PARAMS.get('obraz') === 'puvodni';
let carModel = null;
const carModelGeo = new Map();

/** Nastaví model aut z Blenderu (nebo null). Volá se před vytvořením prvního auta. */
export function installCarModel(model) {
  carModel = !ORIGINAL_CARS && validCarModel(model) ? model : null;
  carModelGeo.clear();
  return carModel !== null;
}

export const carModelActive = () => carModel !== null && pageLook() === 'novy';

function modelBuffer(part, { surface = true, lens = false } = {}) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(part.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(part.normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(part.color, 3));
  if (surface) geometry.setAttribute('aSurface', new THREE.BufferAttribute(part.surface, 2, true));
  if (lens) {
    geometry.setAttribute('aLens', new THREE.BufferAttribute(part.lens, 1));
    // E141: praskliny skla (0 až 1) a značka skla pro rozbíjení oken (jen na procesoru).
    geometry.setAttribute('aCrack', new THREE.BufferAttribute(new Float32Array(part.lens.length), 1));
    geometry.userData.glass = part.glass;
  }
  if (part.index) geometry.setIndex(new THREE.BufferAttribute(part.index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** Geometrie auta z modelu pro úroveň 'plna' nebo 'lehka'; vozy stejného typu ji sdílejí. */
export function carModelGeometry(typeId, level) {
  const key = typeId + '/' + level;
  let g = carModelGeo.get(key);
  if (g) return g;
  const car = composeCar(carModel, typeId, level);
  const body = modelBuffer(car.body, { surface: false });
  body.setAttribute('aScratch', new THREE.BufferAttribute(new Float32Array(car.body.position.length / 3), 1));
  const detail = modelBuffer(car.detail, { lens: true });
  const hazards = modelBuffer(car.hazards);
  // Levá a pravá polovina směrovek sdílejí jeden buffer, liší se jen rozsahem kreslení.
  let first = 0;
  const indicators = car.hazards.sides.map((count) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(hazards.attributes)) geometry.setAttribute(name, attr);
    geometry.setDrawRange(first, count);
    geometry.boundingSphere = hazards.boundingSphere;
    first += count;
    return geometry;
  });
  g = {
    panels: car.panels,
    body,
    detail,
    hazards,
    indicators,
    wheel: modelBuffer(car.wheel),
    // Celé vybavení se při nárazu promáčkne s plechem (sklo, světla, mřížka).
    rigidDetail: car.detail.position.length / 3,
    bar: car.bar,
  };
  carModelGeo.set(key, g);
  return g;
}

/**
 * Přepne auto z modelu na jinou úroveň podrobnosti. Poškozený vůz má vlastní kopii geometrie,
 * proto zůstane na své úrovni, dokud se neopraví. Vrátí true, když se úroveň změnila.
 */
export function setCarLevel(group, level) {
  const state = group.userData.carModel;
  if (!state || state.level === level || !carModel) return false;
  const { body, detail } = group.userData.batches;
  if (body.userData.undamaged || detail.userData.undamaged) return false;
  const g = carModelGeometry(state.typeId, level);
  body.geometry = g.body;
  detail.geometry = g.detail;
  group.userData.hazards.geometry = g.hazards;
  group.userData.indicators.forEach((lamp, i) => (lamp.geometry = g.indicators[i]));
  group.userData.wheels.geometry = g.wheel;
  group.userData.panels = g.panels;
  group.userData.rigidDetail = g.rigidDetail;
  state.level = level;
  return true;
}

/** Poškozené auto zůstane v plném modelu (na nízké předvolbě v lehkém). Volá se před promáčknutím. */
export function fullCarForDamage(group) {
  if (QUALITY.name !== 'low') setCarLevel(group, 'plna');
}
onCarDamage(fullCarForDamage);

// Majáky policie zakryjí část rampy z modelu, jinak sedí nad střechou jako u aut z kódu.
const barBeaconGeo = new Map();
function beaconGeometry(bar) {
  if (!bar) return (beaconGeo ??= new THREE.BoxGeometry(0.34, 0.12, 0.24));
  const key = bar.min.join() + '/' + bar.max.join();
  if (!barBeaconGeo.has(key))
    barBeaconGeo.set(key, new THREE.BoxGeometry(0.34, bar.max[1] - bar.min[1] + 0.008, bar.max[2] - bar.min[2] + 0.02));
  return barBeaconGeo.get(key);
}

/** Vytvoří 3D objekt auta. */
export function makeCarMesh(typeId, colorHex) {
  const type = CAR_TYPES[typeId];
  const level = carModelActive() ? (QUALITY.name === 'low' ? 'lehka' : 'plna') : null;
  const g = level ? carModelGeometry(typeId, level) : carGeometry(type);
  const group = new THREE.Group();
  if (level) {
    group.userData.carModel = { typeId, level };
    group.userData.rigidDetail = g.rigidDetail;
  }
  group.userData.paint = type.police ? 0xdfe3e6 : type.sign ? 0xe0b020 : colorHex;
  const body = new THREE.Mesh(g.body, getBodyMaterial(group.userData.paint));
  const detail = new THREE.Mesh(g.detail, getDetailMaterial());
  detail.userData.carSignals = new THREE.Vector4();
  group.userData.panels = g.panels;
  group.userData.batches = { body, detail };
  body.castShadow = true;
  detail.castShadow = true;
  const hazards = new THREE.Mesh(g.hazards, getDetailMaterial());
  hazards.visible = false;
  group.userData.hazards = hazards;
  const wheels = makeCarWheels(g.wheel, getDetailMaterial(), carChassis(type), pageLook() === 'novy');
  group.userData.wheels = wheels;
  group.add(body, detail, hazards, wheels);
  group.userData.indicators = g.indicators.map((geometry) => {
    const lamp = new THREE.Mesh(geometry, getDetailMaterial());
    lamp.visible = false;
    group.add(lamp);
    return lamp;
  });
  setCarAppearanceQuality(group);
  if (QUALITY.carLights) addCarLight(group, type);
  if (type.police) {
    const bar = g.bar ?? null;
    const geometry = beaconGeometry(bar);
    const zc = bar ? (bar.min[2] + bar.max[2]) / 2 : -(type.hood - type.trunk) / 2;
    const y = bar ? (bar.min[1] + bar.max[1]) / 2 + 0.002 : type.h + 0.14;
    const x = bar ? 0.25 : 0.3;
    const l = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0x1144ff }));
    const r = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xff2211 }));
    l.position.set(x, y, zc);
    r.position.set(-x, y, zc);
    group.add(l, r);
    group.userData.beacons = [l, r];
  }
  return group;
}

// -------------------------------------------------------------- postavy ----
const SKIN = [lin(0xe8b98f), lin(0xd9a577), lin(0xc68a5c), lin(0xf0c9a5)];
// stylizovaná postava: víc odstínů pleti a vlasů, barvy bot a podrážek
const SKIN_WIDE = [...SKIN, lin(0x9c6b46), lin(0x6e4a32)];
const HAIR = [0x30251e, 0x725237, 0xc6ac7d, 0x908a89, 0x141210, 0xb3542a].map(lin);
const SHOES = [
  [0x1e1f22, 0x2a2a2a],
  [0xe9e7e2, 0xd8d4cc],
  [0x6b4a32, 0x2c241d],
  [0x2b4a7a, 0xe0ddd5],
].map(([a, b]) => [lin(a), lin(b)]);
const SHIRTS = [0x3d6fb0, 0xb23a2e, 0x4f8a4b, 0xe6c84a, 0x8c8c8c, 0xf2f2f2, 0x7a5234, 0x6b3fa0, 0x222a33, 0xd9822b].map(
  lin,
);
const PANTS = [0x2b3a55, 0x3a3a3a, 0x5a4a3a, 0x1f2933, 0x6a6f75].map(lin);
// Duhovky (E137): hnědá, modrá, oříšková, zelená a šedá; tmavší pleť má hnědé oči.
const IRIS = [0x5a3a22, 0x4a7aa8, 0x7a5a32, 0x5c7a45, 0x7a8288].map(lin);
let pedMat = null;
// Realistické postavy (E144, krok 9): materiál s atlasem, světlem oblohy a stíny (character-material.js).
// ?textury-postav=0 a ?stiny-postav=0 viz characterSwitches.
const MH_SWITCHES = characterSwitches((name) => PARAMS.get(name));
// Úrovně podrobnosti (E144, krok 10, character-lod.js): postava začíná na L1, ?urovne-postav=0 nechá všechny na L1.
const MH_LOD = characterLodEnabled((name) => PARAMS.get(name));
const MH_LEVEL = 'L1';
const pedGeoCache = new Map();
// Geometrie L0 se skládají líně (nejvýš jedna za snímek) do mezipaměti LRU s počítáním odkazů.
const l0Cache = new L0Cache({
  limit: MH_LOD ? (L0_CACHE_LIMIT[QUALITY.name] ?? 0) : 0,
  build: (key) => mhGeometry(composeMhLevel(pedGeoCache.get(key), 'L0')),
  dispose: (geometry) => geometry.dispose(),
});
/** Časy přípravy realistických postav při instalaci modelu (ms): složení L1 a L2, čísla póz. */
export const characterInstallStats = { composeMs: 0, tuningMs: 0, shapes: 0 };
// Model postav z Blenderu (E136); bez něj, s ?modely=0 nebo s ?postava=puvodni zůstanou postavy z kódu.
let characterModel = null;
// Realistické postavy z MakeHuman (E144) jsou výchozí (?postava=stylizovana vrátí E137); řetěz náhrad
// MakeHuman → E137 → kód.
let characterModelMh = null;
const CHARACTER_STYLE = characterStyle(PARAMS.get('postava'));
// Profese z Rocketboxu (E145): model se stahuje po startu (installProfessionModel), jen s realistickými
// postavami a bez ?profese=0. Model MakeHuman s brašnou pošťáka (postaModel) vzniká s ním.
const PROFESSION_MODE = professionMode((name) => PARAMS.get(name));
let professionModel = null;
let postaModel = null;

/**
 * Nastaví modely postav (nebo null). Volá se před vytvořením hráče a chodců. Realistický model
 * (mhModel) se použije ve výchozím stylu 'realisticka', když se stáhl a projde kontrolou; jinak model
 * E137 (chybějící, poškozený nebo podvržený model MakeHuman), a když ani ten není v pořádku, postava
 * z kódu. Vrací true, když postavy kreslí některý z modelů.
 */
export function installCharacterModel(model, mhModel = null, style = CHARACTER_STYLE) {
  characterModelMh =
    !ORIGINAL_CHARACTER && style === 'realisticka' && mhModel && validMhModel(mhModel) ? mhModel : null;
  characterModel = !ORIGINAL_CHARACTER && !characterModelMh && validCharacterModel(model) ? model : null;
  professionModel = postaModel = null;
  pedGeoCache.clear();
  l0Cache.clear();
  if (characterModelMh) prepareMhShapes();
  return characterModel !== null || characterModelMh !== null;
}

/**
 * Při instalaci realistického modelu složí L1 a L2 (bez úrovní jen L1) všech 40 podob chodců a hrdiny
 * a spočítá čísla póz (poseTuning) všech typů těl, aby první chodec daného typu neztratil snímek.
 */
function prepareMhShapes() {
  const start = performance.now();
  for (const typ of Object.keys(characterModelMh.extras.typy)) characterSkeleton(mhSkeleton(characterModelMh, typ));
  const tuned = performance.now();
  for (let variant = 0; variant < 40; variant++) pedestrianShape(variant, false);
  pedestrianShape(0, true);
  characterInstallStats.tuningMs = tuned - start;
  characterInstallStats.composeMs = performance.now() - tuned;
  characterInstallStats.shapes = pedGeoCache.size;
}

export const characterModelActive = () => characterModel !== null || characterModelMh !== null;

/** Režim profesí podle adresy ('vypnuto' | 'zapnuto' | 'ukazka', viz professionMode). */
export const professionModeActive = () => PROFESSION_MODE;

/**
 * Nastaví model profesí (E145). Použije se jen s realistickými postavami MakeHuman a jen když projde
 * kontrolou (professionModelProblem: verze, sítě, stropy, otisk atlasu z manifestu vydání a návaznost
 * brašny na model MakeHuman); jinak profese chybí a hra se chová jako E144. Sítě profesí se skládají
 * až při prvním použití. Vrací true, když jsou profese k dispozici.
 */
export function installProfessionModel(model, atlasSha = graphicAssetSha256) {
  if (professionModel === model && model) return true;
  professionModel = postaModel = null;
  if (!model || !characterModelMh) return false;
  const problem = professionModelProblem(model, characterModelMh, atlasSha);
  if (problem) {
    console.warn('Vynechávám model profesí · ' + problem);
    return false;
  }
  professionModel = model;
  postaModel = withPostBags(characterModelMh, model);
  updateProfessionAtlas();
  return true;
}

/** Jsou profese k dispozici (model načtený a v pořádku)? */
export const professionsActive = () => professionModel !== null;

/** Čísla póz policistů (poseTuning), jejichž pózy zatčení scéna spočítá dopředu (E145). Bez profesí []. */
export function policeTunings() {
  if (!professionModel) return [];
  return PROFESSION_ROLES.policie.map((id) => poseTuning(professionSkeleton(professionModel, id)));
}

/**
 * Načte atlas realistických postav ve velikosti podle předvolby (souběžně se startem a po změně
 * předvolby). Bez realistických postav a s ?textury-postav=0 nic nestahuje.
 */
export function updateCharacterAtlas() {
  if (!characterModelMh) return Promise.resolve(false);
  l0Cache.setLimit(MH_LOD ? (L0_CACHE_LIMIT[QUALITY.name] ?? 0) : 0);
  updateProfessionAtlas();
  return loadCharacterAtlas(MH_SWITCHES.textures ? characterAtlasSize(QUALITY.name, IS_MOBILE) : null);
}

/** Atlas profesí (E145): telefon a nízká předvolba poloviční, bez profesí a s ?textury-postav=0 nic. */
export function updateProfessionAtlas() {
  if (!professionModel) return Promise.resolve(false);
  return loadProfessionAtlas(MH_SWITCHES.textures ? professionAtlasSize(QUALITY.name, IS_MOBILE) : null);
}

/**
 * Sítě pro zahřátí pipeline realistických postav při startu (warmup.js): hlavní postava s materiálem L0
 * (jen s texturami) a L1, aby první chodec na L0 ani první pád neztratil snímek kompilací shaderu.
 */
export function characterWarmupMeshes() {
  if (!characterModelMh) return [];
  const levels = MH_SWITCHES.textures ? ['L0', 'L1'] : ['L1'];
  // Profese (E145) mají vlastní materiály se stejnými uzly: zahřejí se spolu s chodci, i když se jejich
  // model teprve stáhne, aby první policista neztratil snímek.
  const sets = PROFESSION_MODE === 'vypnuto' ? [characterMaterial] : [characterMaterial, professionMaterial];
  return sets
    .flatMap((materialOf) => levels.map((level) => [materialOf, level]))
    .map(([materialOf, level]) => {
      const spec = characterMaterialSpec(level, { ...MH_SWITCHES, atlasReady: true });
      const mesh = makePedMesh(0, true);
      mesh.material = materialOf(spec);
      mesh.castShadow = spec.castShadow;
      mesh.receiveShadow = spec.receiveShadow;
      mesh.frustumCulled = false;
      return mesh;
    });
}

/** Materiál a stín úrovně realistické postavy podle přepínačů a stavu atlasu (viz characterMaterialSpec). */
export function mhMaterialSpec(level) {
  return characterMaterialSpec(level, { ...MH_SWITCHES, atlasReady: characterAtlasReady() });
}
// Profese mají vlastní atlas a materiály (E145).
const geoMaterialSpec = (geo, level) =>
  geo.profession
    ? characterMaterialSpec(level, { ...MH_SWITCHES, atlasReady: professionAtlasReady() })
    : mhMaterialSpec(level);
const geoMaterial = (geo, spec) => (geo.profession ? professionMaterial(spec) : characterMaterial(spec));
// Profese bez atlasu (do načtení, při chybě a s ?textury-postav=0) mají jen síť L2 s barvami stěn.
/** Kreslí se profese s atlasem (L0 a L1)? Do načtení atlasu jsou na L2. */
export const professionTextured = () => MH_SWITCHES.textures && professionAtlasReady();
/** Kreslí postavy realistický model MakeHuman (E144)? */
export const characterModelMhActive = () => characterModelMh !== null;

const scale = (rgb, k) => rgb.map((c) => Math.min(1, c * k));

/**
 * Podoba postavy z modelu: tělo, účes, doplněk a barvy skupin. Chodci se střídají po čtyřech:
 * 0–3 muži, 4–7 ženy atd.; styl (variant % 4) určuje 0 krátký rukáv, 1 košili (u žen halenku
 * s výstřihem), 2 batoh a 3 kšiltovku jako u postavy z kódu. S role 'posta' (E145) dá pošťáka:
 * pleť, vlasy a oči jako chodec stejné varianty, oblečení a brašna z palety posta (POSTA_COLORS).
 */
export function modelLook(variant, hero = false, role = '') {
  const colors = {
    oci: lin(0x141416),
    pasek: lin(0x2a211b),
    batoh: [0.12, 0.18, 0.2],
    belmo: lin(0xe6e2da),
    duhovka: IRIS[0],
    telefon: lin(0x1c1d21),
    displej: lin(0x8fb4d8),
  };
  let look;
  if (hero) {
    // Hlavní postava: žlutá rozepnutá bunda s tmavým límcem, manžetami a lemem, tmavé tričko, džíny, bílé tenisky.
    const jacket = lin(0xf2b632);
    look = { body: 'hrdina', hair: 'hrdina', accessory: null, female: false, style: 1 };
    Object.assign(colors, {
      kuze: SKIN_WIDE[0],
      vlasy: HAIR[1],
      vrsek: jacket,
      rukav: jacket,
      lem: lin(0x2b2f33),
      tricko: lin(0x3a3f45),
      vystrih: jacket,
      kalhoty: lin(0x2c3e5c),
      boty: lin(0xf4f2ee),
      podrazka: lin(0x2a2a2a),
      doplnek: jacket,
    });
  } else if (role === 'posta') {
    const female = postaFemale(variant),
      posta = (name) => lin(POSTA_COLORS[name]);
    const skin = SKIN_WIDE[variant % SKIN_WIDE.length],
      top = posta(female ? 'tricko' : 'bunda');
    look = {
      body: female ? 'zena' : 'muz',
      hair: postaHairStyle(variant),
      accessory: 'brasna',
      female,
      style: female ? 0 : 1,
      role,
      phone: false,
    };
    Object.assign(colors, {
      kuze: skin,
      vlasy: HAIR[(variant >> 1) % HAIR.length],
      vrsek: top,
      rukav: top,
      lem: female ? top : posta('lem'),
      tricko: female ? top : posta('kosile'),
      vystrih: top,
      kalhoty: posta('kalhoty'),
      boty: posta('boty'),
      podrazka: posta('podrazka'),
      doplnek: top,
      batoh: posta('brasna'),
      duhovka: variant % SKIN_WIDE.length >= 4 ? IRIS[0] : IRIS[(variant * 3 + (variant >> 2)) % IRIS.length],
    });
  } else {
    const female = Math.floor(variant / 4) % 2 === 1,
      style = variant % 4,
      hairs = female ? FEMALE_HAIR : MALE_HAIR;
    const skin = SKIN_WIDE[variant % SKIN_WIDE.length],
      shirt = SHIRTS[variant % SHIRTS.length],
      shoes = SHOES[(variant >> 2) % SHOES.length];
    look = {
      body: female ? 'zena' : 'muz',
      hair: hairs[Math.floor(variant / 8) % hairs.length],
      accessory: style === 2 ? 'batoh' : style === 3 ? 'ksiltovka' : null,
      female,
      style,
      // Telefon má asi 40 % chodců (E137); bez nových pohybů ho nikdo nevytahuje, proto ho nemá nikdo.
      phone: !ORIGINAL_MOTION && (variant * 7) % 5 < 2,
    };
    Object.assign(colors, {
      kuze: skin,
      vlasy: HAIR[(variant >> 1) % HAIR.length],
      vrsek: shirt,
      rukav: style === 0 ? skin : shirt,
      lem: style === 1 && !female ? lin(0xddd6c7) : scale(shirt, 0.82),
      tricko: shirt,
      vystrih: style === 1 && female ? skin : shirt,
      kalhoty: PANTS[(variant >> 2) % PANTS.length],
      boty: shoes[0],
      podrazka: shoes[1],
      doplnek: scale(shirt, 0.9),
      duhovka: variant % SKIN_WIDE.length >= 4 ? IRIS[0] : IRIS[(variant * 3 + (variant >> 2)) % IRIS.length],
    });
  }
  colors.rty = [colors.kuze[0] * 0.82, colors.kuze[1] * 0.52, colors.kuze[2] * 0.5];
  colors.oboci = scale(colors.vlasy, 0.8);
  look.palette = CHARACTER_SLOTS.map((slot) => colors[slot]);
  return look;
}

function modelShape(variant, hero) {
  const look = modelLook(variant, hero);
  const shade = CHARACTER_SHADING
    ? (part, x, y, z, nx, ny, nz) => characterOcclusion(PARTS_E137[part].name, x, y, z, nx, ny, nz)
    : null;
  const c = composeCharacter(characterModel, characterPieces(look), look.palette, shade);
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.BufferAttribute(c.position, 3));
  body.setAttribute('normal', new THREE.BufferAttribute(c.normal, 3));
  body.setAttribute('color', new THREE.BufferAttribute(c.color, 3));
  body.setAttribute('skinIndex', new THREE.BufferAttribute(c.skinIndex, 4));
  body.setAttribute('skinWeight', new THREE.BufferAttribute(c.skinWeight, 4));
  body.setIndex(new THREE.BufferAttribute(c.position.length / 3 > 65535 ? c.index : Uint16Array.from(c.index), 1));
  body.computeBoundingSphere();
  return {
    body,
    model: true,
    look,
    phonePivot: phonePivot(characterModel, look.body),
    ...characterSkeleton(KOSTRA_E137),
  };
}

// Realistická postava (E144, kroky 7 a 10): typ těla a kusy podle podoby, kostra typu. Geometrie L1 a L2
// vznikají hned (L2 jen s úrovněmi), L0 až na žádost v l0Cache.
function mhShape(variant, hero) {
  const look = modelLook(variant, hero);
  const podoba = hero ? podobaHrdiny() : { ...podobaChodce(variant), telefon: !!look.phone };
  const geo = { look, podoba, paleta: mhPalette(look.palette, podoba) };
  const levels = { L1: mhGeometry(composeMhLevel(geo, 'L1')) };
  if (MH_LOD) levels.L2 = mhGeometry(composeMhLevel(geo, 'L2'));
  return Object.assign(geo, {
    body: levels.L1,
    levels,
    key: hero ? 'hero' : variant,
    model: true,
    mh: true,
    phonePivot: mhPhonePivot(characterModelMh, podoba.typ),
    ...characterSkeleton(mhSkeleton(characterModelMh, podoba.typ)),
  });
}

// Oči nesou ve vrcholu 0,5 a skutečnou barvu v atlasu; zastínění characterOcclusion se nepeče.
// Profese se skládají z modelu profesí, pošťák z modelu MakeHuman s brašnou.
const composeMhLevel = (geo, level) =>
  geo.profession
    ? composeProfession(professionModel, geo.profession, level)
    : composeMh(geo.posta ? postaModel : characterModelMh, geo.podoba, level, geo.paleta, { atlas: true });

// Profese (E145): L1 a L2 se složí při prvním použití, L0 líně ve sdílené mezipaměti. Kostra z tabulky profese.
function professionShape(id) {
  const key = 'rb:' + id;
  if (pedGeoCache.has(key)) return pedGeoCache.get(key);
  const geo = { profession: id, role: professionModel.extras.profese[id].role };
  const levels = { L1: mhGeometry(composeMhLevel(geo, 'L1')), L2: mhGeometry(composeMhLevel(geo, 'L2')) };
  Object.assign(geo, {
    body: levels.L1,
    levels,
    key,
    model: true,
    mh: true,
    phonePivot: professionPhonePivot(professionModel, id),
    ...characterSkeleton(professionSkeleton(professionModel, id)),
  });
  pedGeoCache.set(key, geo);
  return geo;
}

// Pošťák (E145): typ MakeHuman, oblečení a brašna z palety posta, atlas a materiál chodců.
function postaShape(variant) {
  const key = 'posta:' + variant;
  if (pedGeoCache.has(key)) return pedGeoCache.get(key);
  const look = modelLook(variant, false, 'posta');
  const podoba = podobaPostaka(variant);
  const geo = { look, podoba, paleta: mhPalette(look.palette, podoba), posta: true };
  const levels = { L1: mhGeometry(composeMhLevel(geo, 'L1')) };
  if (MH_LOD) levels.L2 = mhGeometry(composeMhLevel(geo, 'L2'));
  Object.assign(geo, {
    body: levels.L1,
    levels,
    key,
    model: true,
    mh: true,
    phonePivot: mhPhonePivot(characterModelMh, podoba.typ),
    ...characterSkeleton(mhSkeleton(characterModelMh, podoba.typ)),
  });
  pedGeoCache.set(key, geo);
  return geo;
}

function mhGeometry(c) {
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.BufferAttribute(c.position, 3));
  body.setAttribute('normal', new THREE.BufferAttribute(c.normal, 3));
  body.setAttribute('uv', new THREE.BufferAttribute(c.uv, 2, true));
  body.setAttribute('color', new THREE.BufferAttribute(c.color, 4, true));
  body.setAttribute('skinIndex', new THREE.BufferAttribute(c.skinIndex, 4));
  body.setAttribute('skinWeight', new THREE.BufferAttribute(c.skinWeight, 4, true));
  body.setIndex(new THREE.BufferAttribute(c.index, 1));
  body.computeBoundingSphere();
  return body;
}

// Kostra postavy (E144): tabulka, díly fyzikální postavy, počátky kostí a čísla póz. Počítá se jednou
// pro každou tabulku a sítě ji nesou v userData.geo (kostra, parts, joints, tuning).
const skeletons = new WeakMap();
function characterSkeleton(kostra) {
  let skeleton = skeletons.get(kostra);
  if (!skeleton) {
    skeleton = {
      kostra,
      parts: kostra === KOSTRA_E137 ? PARTS_E137 : ragdollParts(kostra),
      joints: boneJoints(kostra),
      tuning: poseTuning(kostra),
    };
    skeletons.set(kostra, skeleton);
  }
  return skeleton;
}
// Pořadí kostí je pro všechny kostry stejné.
const jointIndex = new Map(PARTS_E137.map((part, i) => [part.name, i]));
const ORIGIN = [0, 0, 0];

function pedestrianShape(variant, hero) {
  const key = hero ? 'hero' : variant % 40;
  if (pedGeoCache.has(key)) return pedGeoCache.get(key);
  if (characterModelMh) {
    const geo = mhShape(key === 'hero' ? 0 : key, hero);
    pedGeoCache.set(key, geo);
    return geo;
  }
  if (characterModel) {
    const geo = modelShape(key === 'hero' ? 0 : key, hero);
    pedGeoCache.set(key, geo);
    return geo;
  }
  const skin = SKIN[variant % SKIN.length],
    hair = lin([0x30251e, 0x725237, 0xc6ac7d, 0x908a89][(variant >> 1) % 4]);
  const colors = {
    shirt: hero ? lin(0xf2b632) : SHIRTS[variant % SHIRTS.length],
    pants: hero ? lin(0x26323c) : PANTS[(variant >> 2) % PANTS.length],
    skin,
  };
  const style = hero ? 1 : variant % 4;
  const stylized = !ORIGINAL_CHARACTER && {
    skin: hero ? SKIN_WIDE[0] : SKIN_WIDE[variant % SKIN_WIDE.length],
    hair: hero ? HAIR[1] : HAIR[(variant >> 1) % HAIR.length],
    shirt: colors.shirt,
    pants: colors.pants,
    shoes: SHOES[hero ? 1 : (variant >> 2) % SHOES.length][0],
    sole: SHOES[hero ? 1 : (variant >> 2) % SHOES.length][1],
    hairStyle: hero ? 0 : (variant >> 3) % HAIR_STYLES.length,
    style,
  };
  // postava z kódu i ?postava=puvodni mají vždy kostru dnešních postav
  const skeleton = characterSkeleton(KOSTRA_E137);
  const fallen = skeleton.parts.map((part) => {
    if (stylized) return stylizedPart(new Parts(), part, stylized).geometry();
    const p = new Parts(),
      name = part.name;
    const shortSleeve = style === 0 && name.startsWith('predlokti');
    p.box(...part.size, 0, 0, 0, shortSleeve ? skin : colors[part.color]);
    if (name === 'hlava') {
      p.box(0.26, 0.09, 0.26, 0, 0.14, -0.01, hair);
      if (style === 3) p.box(0.28, 0.11, 0.31, 0, 0.18, 0.015, colors.shirt);
    } else if (name === 'hrudnik') {
      if (style === 1) p.box(0.14, 0.4, 0.016, 0, 0.01, 0.135, lin(0xddd6c7));
      if (style === 2) p.box(0.4, 0.36, 0.16, 0, -0.01, -0.17, lin(0x34464a));
    } else if (name.startsWith('predlokti')) p.box(0.1, 0.1, 0.12, 0, -0.15, 0, skin);
    else if (name.startsWith('lytko')) p.box(0.17, 0.08, 0.26, 0, -0.19, 0.04, lin(0x1a1a1a));
    return p.geometry();
  });
  const walking = fallen.map((geometry, i) => {
    const part = skeleton.parts[i],
      g = geometry.clone().translate(part.x, part.y, part.z);
    const n = g.attributes.position.count;
    const indices = new Uint16Array(n * 4),
      weights = new Float32Array(n * 4);
    for (let v = 0; v < n * 4; v += 4) {
      indices[v] = i;
      weights[v] = 1;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(indices, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
    return g;
  });
  const geo = { body: mergeGeometries(walking), fallen, ...skeleton };
  pedGeoCache.set(key, geo);
  return geo;
}

export function makePedMesh(variant, hero = false) {
  return makeCharacterMesh(pedestrianShape(variant, hero));
}

/**
 * Síť profese (jméno z PROFESSIONS, E145) se stejnými kostmi, pády a úrovněmi jako chodec. Do načtení
 * atlasu profesí má síť L2 s barvami stěn. Bez modelu profesí vrací null.
 */
export function makeProfessionMesh(id) {
  if (!professionModel || !PROFESSIONS.includes(id)) return null;
  return makeCharacterMesh(professionShape(id));
}

/** Kostra profese id (tabulka kostry, E144) bez skládání sítě, bez modelu profesí null. */
export function professionSkeletonOf(id) {
  if (!professionModel || !PROFESSIONS.includes(id)) return null;
  return professionSkeleton(professionModel, id);
}

/** Čísla póz profese id (poseTuning její kostry) bez skládání sítě, bez modelu profesí null. */
export function professionTuning(id) {
  if (!professionModel || !PROFESSIONS.includes(id)) return null;
  return poseTuning(professionSkeleton(professionModel, id));
}

/** Síť pošťáka varianty 0–23 (E145, mezi chodci od E147). Bez modelu profesí null. */
export function makePostaMesh(variant) {
  if (!postaModel) return null;
  return makeCharacterMesh(postaShape(((variant % 24) + 24) % 24));
}

// Doručování pošťáka (E147): úhly paže podle kostry a brašny typu těla, pro každý model a typ jednou.
const postFits = new WeakMap();

/** Úhly paže pošťáka varianty pro doručování (deliveryFit z jeho kostry a brašny). Bez profesí null. */
export function postDeliveryFit(variant) {
  if (!postaModel) return null;
  const podoba = podobaPostaka(variant);
  let fits = postFits.get(postaModel);
  if (!fits) postFits.set(postaModel, (fits = new Map()));
  if (!fits.has(podoba.typ)) {
    const bag = bagBox(placePiece(postaModel, podoba.typ, `kus-${podoba.doplnek}-L0`).position);
    fits.set(podoba.typ, deliveryFit(mhSkeleton(characterModelMh, podoba.typ), bag));
  }
  return fits.get(podoba.typ);
}

/**
 * Připraví pošťáka varianty po kouscích (při každém volání nejvýš jeden: síť, pak úhly doručování), aby
 * jeho vznik nezdržel snímek. Vrací true, když je připravený; bez modelu profesí false.
 */
export function preparePostman(variant) {
  if (!postaModel) return false;
  const v = ((variant % 24) + 24) % 24;
  if (!pedGeoCache.has('posta:' + v)) {
    postaShape(v);
    return false;
  }
  if (!postFits.get(postaModel)?.has(podobaPostaka(v).typ)) {
    postDeliveryFit(v);
    return false;
  }
  return true;
}

function makeCharacterMesh(geo) {
  pedMat ??= new THREE.MeshLambertMaterial({ vertexColors: true });
  const { joints, parts } = geo;
  const level = geo.profession && !professionTextured() ? 'L2' : MH_LEVEL;
  const spec = geo.mh ? geoMaterialSpec(geo, level) : null;
  const mesh = new THREE.SkinnedMesh(geo.mh ? geo.levels[level] : geo.body, spec ? geoMaterial(geo, spec) : pedMat);
  // kosti leží v kloubech kostry postavy (pánev v kořeni), v klidu bez natočení
  const bones = parts.map(() => new THREE.Bone());
  parts.forEach(({ name, parent }, i) => {
    const start = joints[i],
      base = joints[parent] ?? ORIGIN;
    bones[i].name = name;
    bones[i].position.set(start[0] - base[0], start[1] - base[1], start[2] - base[2]);
    (bones[parent] ?? mesh).add(bones[i]);
  });
  if (geo.model) {
    // Pomocná kost telefonu v pravé dlani (E137): po svázání se zmenší na nulu, telefon zmizí.
    const phone = new THREE.Bone(),
      hand = jointIndex.get('predlokti-1'),
      [px, py, pz] = geo.phonePivot;
    phone.name = 'telefon';
    phone.position.set(px - joints[hand][0], py - joints[hand][1], pz - joints[hand][2]);
    bones[hand].add(phone);
    bones.push(phone);
  }
  mesh.bind(new THREE.Skeleton(bones));
  if (geo.model) bones[PHONE_BONE].scale.setScalar(0);
  mesh.castShadow = spec ? spec.castShadow : true;
  mesh.receiveShadow = spec ? spec.receiveShadow : false;
  // Sdílená mez zahrnuje krajní polohy rukou, nohou i čepice; u typů MakeHuman úměrně výšce.
  const radius = geo.kostra === KOSTRA_E137 ? 1.14 : boundRadius(geo.kostra);
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(...geo.kostra.body.panev), radius);
  mesh.userData.geo = geo;
  if (geo.mh) mesh.userData.level = level;
  return mesh;
}

/**
 * Přepne realistickou postavu na úroveň: geometrii, sdílený materiál a stín (bez nové pipeline, materiály
 * L0 a L1 se zahřívají při startu i po změně předvolby). L0 se použije, jen když je její geometrie hotová;
 * jinak se zařadí do fronty skládání a postava zůstane na L1. Vrací použitou úroveň.
 */
export function setCharacterLevel(mesh, level) {
  const { geo } = mesh.userData;
  if (!geo?.mh) return null;
  if (geo.profession && !professionTextured()) level = 'L2';
  if (!geo.levels[level] && level !== 'L0') level = 'L1';
  if (level === 'L0' && geoMaterialSpec(geo, 'L0').level !== 'L0') level = 'L1'; // bez atlasu nebo textur
  let geometry = geo.levels[level];
  if (level === 'L0') {
    geometry = mesh.userData.level === 'L0' ? mesh.geometry : l0Cache.acquire(geo.key);
    if (!geometry) {
      l0Cache.request(geo.key);
      geometry = geo.levels.L1;
      level = 'L1';
    }
  }
  if (level === mesh.userData.level) return level;
  if (mesh.userData.level === 'L0') l0Cache.release(geo.key);
  const spec = geoMaterialSpec(geo, level);
  mesh.geometry = geometry;
  mesh.material = geoMaterial(geo, spec);
  mesh.castShadow = spec.castShadow;
  mesh.receiveShadow = spec.receiveShadow;
  mesh.userData.level = level;
  return level;
}

/** Uvolní odkaz postavy na geometrii L0 (chodec odchází ze scény). */
export function releaseCharacterMesh(mesh) {
  if (mesh.userData.level === 'L0') setCharacterLevel(mesh, 'L1');
}

const lodActors = [];
const lodLevels = [];
const lodState = { frame: 0 };
// Postavy mimo chodce (ukázka profesí), které se účastní výběru úrovní.
const extraCharacters = new Set();
/** Přidá síť postavy mimo seznam chodců do výběru úrovní (např. ukázka ?profese=ukazka). */
export function addCharacterMesh(mesh) {
  extraCharacters.add(mesh);
}
/** Odebere síť z výběru úrovní a uvolní její geometrii L0. */
export function removeCharacterMesh(mesh) {
  extraCharacters.delete(mesh);
  releaseCharacterMesh(mesh);
}
/**
 * Poslední výběr úrovní (pro ladění a testy): snímek, čas logiky v ms (výběr a výměna geometrie, bez
 * skládání L0), nejdelší čas logiky, čas posledního složení L0, počty postav po úrovních a složených L0.
 */
/** Měření úrovní: totalMs/frames je průměrná logika na snímek, maxBuildMs nejdelší složení L0. */
export const characterLodStats = {
  frame: 0,
  frames: 0,
  ms: 0,
  maxMs: 0,
  totalMs: 0,
  buildMs: 0,
  maxBuildMs: 0,
  levels: { L0: 0, L1: 0, L2: 0 },
  built: 0,
};

/**
 * Úrovně realistických postav v herní smyčce: každý snímek složí nejvýš jednu geometrii L0 z fronty,
 * jednou za LOD_INTERVAL snímků vybere úrovně (characterLevels) podle vzdálenosti od kamery. actors:
 * chodci (objekty s mesh), hero: síť hrdiny (nebo null). Skryté sítě (pád, vozidlo) si úroveň nechají.
 */
export function updateCharacterLevels(actors, hero, cameraPosition) {
  if (!characterModelMh) return;
  const built = performance.now();
  if (l0Cache.step() !== null) {
    characterLodStats.buildMs = performance.now() - built;
    characterLodStats.maxBuildMs = Math.max(characterLodStats.maxBuildMs, characterLodStats.buildMs);
  }
  const start = performance.now();
  if (lodState.frame++ % LOD_INTERVAL === 0) {
    lodActors.length = 0;
    if (hero?.userData.geo?.mh) pushLodActor(hero, cameraPosition, true);
    for (const actor of actors) if (actor.mesh.userData.geo?.mh) pushLodActor(actor.mesh, cameraPosition, false);
    for (const mesh of extraCharacters) if (mesh.userData.geo?.mh) pushLodActor(mesh, cameraPosition, false);
    characterLevels(lodActors, lodOptions(), lodLevels);
    const counts = characterLodStats.levels;
    counts.L0 = counts.L1 = counts.L2 = 0;
    for (let i = 0; i < lodActors.length; i++) {
      const mesh = lodActors[i].mesh;
      const level = mesh.visible ? setCharacterLevel(mesh, lodLevels[i]) : mesh.userData.level;
      counts[level]++;
    }
    characterLodStats.frame = lodState.frame;
  }
  characterLodStats.built = l0Cache.built;
  characterLodStats.ms = performance.now() - start;
  characterLodStats.maxMs = Math.max(characterLodStats.maxMs, characterLodStats.ms);
  characterLodStats.totalMs += characterLodStats.ms;
  characterLodStats.frames = lodState.frame;
}

const lodActorPool = [];
function pushLodActor(mesh, camera, hero) {
  const actor = (lodActorPool[lodActors.length] ??= { mesh: null, distance: 0, level: 'L1', hero: false });
  actor.mesh = mesh;
  actor.distance = mesh.position.distanceTo(camera);
  actor.level = mesh.userData.level;
  actor.hero = hero;
  lodActors.push(actor);
}

const lodOptionsValue = { quality: 'high', enabled: true, textures: true, atlasReady: false };
function lodOptions() {
  lodOptionsValue.quality = QUALITY.name;
  lodOptionsValue.enabled = MH_LOD;
  lodOptionsValue.textures = MH_SWITCHES.textures;
  lodOptionsValue.atlasReady = characterAtlasReady();
  return lodOptionsValue;
}

/** Bajty atributů a indexů geometrií realistických postav v paměti (L1, L2 a mezipaměť L0). */
export function characterGeometryBytes() {
  let bytes = 0;
  const count = (geometry) => {
    for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength;
    bytes += geometry.index?.array.byteLength ?? 0;
  };
  for (const geo of pedGeoCache.values()) if (geo.mh) Object.values(geo.levels).forEach(count);
  for (const entry of l0Cache.entries.values()) count(entry.value);
  return bytes;
}

/**
 * Postava při pádu: skupina s 11 potomky v pořadí dílů fyzikální postavy, které falls.js posouvá
 * podle těles ragdollu. Bere díly kostry, geometrii a materiál chodící sítě.
 */
export function makeFallenMesh(walkingMesh) {
  const group = new THREE.Group();
  const geo = walkingMesh.userData.geo,
    material = walkingMesh.material,
    parts = geo.parts;
  if (geo.model) {
    // Model z Blenderu: jedna síť s kostmi, které při pádu kopírují díly fyzikální postavy. Potomci
    // skupiny jsou jako u postavy z kódu jen díly v pořadí ragdoll.js (falls.js je posouvá), tady kosti.
    // Síť visí na kosti pánve; v režimu attached se její vlastní poloha při ohýbání odečte.
    const bones = parts.map((part) => {
      const bone = new THREE.Bone();
      bone.position.set(part.x, part.y, part.z);
      group.add(bone);
      return bone;
    });
    const inverses = parts.map((part) => new THREE.Matrix4().makeTranslation(-part.x, -part.y, -part.z));
    // Telefon při pádu není vidět: jeho kost visí na předloktí (skupina má dál jen 11 potomků) s nulovou velikostí.
    const phone = new THREE.Bone();
    phone.scale.setScalar(0);
    bones[jointIndex.get('predlokti-1')].add(phone);
    bones.push(phone);
    inverses.push(new THREE.Matrix4());
    const mesh = new THREE.SkinnedMesh(walkingMesh.geometry, material);
    mesh.castShadow = walkingMesh.castShadow;
    mesh.receiveShadow = walkingMesh.receiveShadow;
    mesh.frustumCulled = false; // kosti se pohybují ve světě, pevná mez sítě by neplatila
    bones[0].add(mesh);
    group.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
    return group;
  }
  for (const geometry of geo.fallen) {
    const limb = new THREE.Mesh(geometry, material);
    limb.castShadow = true;
    group.add(limb);
  }
  return group;
}

/**
 * Pohyby stylizované postavy (entities/character-pose.js) na kosti: natočení kloubů, posun
 * a náklon pánve. state viz characterPose(); s ?postava=puvodni se použije původní houpání.
 */
export function poseCharacter(mesh, state) {
  if (ORIGINAL_CHARACTER)
    return animatePed(mesh, state.phase, Math.min(1, (state.speed ?? 0) / (state.calm ? 2.5 : 3)));
  const { parts, tuning } = mesh.userData.geo;
  const pose = characterPose(state, !ORIGINAL_MOTION, tuning),
    bones = mesh.skeleton.bones;
  for (let i = 0; i < parts.length; i++) bones[i].rotation.set(...pose.joints[parts[i].name]);
  const root = bones[0];
  root.rotation.set(pose.root.x, pose.root.yaw, pose.root.z);
  root.position.y = tuning.root + pose.root.y;
  const phone = bones[PHONE_BONE];
  if (phone) {
    phone.scale.setScalar(pose.phone.scale);
    phone.rotation.set(...pose.phone.rotation);
  }
  return pose;
}

export function animatePed(mesh, phase, amount) {
  const bones = mesh.skeleton.bones,
    swing = Math.sin(phase) * amount;
  for (const side of [1, -1]) {
    const s = swing * side;
    bones[jointIndex.get('stehno' + side)].rotation.x = s * 0.65;
    bones[jointIndex.get('lytko' + side)].rotation.x = Math.max(0, -s) * 0.66;
    bones[jointIndex.get('paze' + side)].rotation.x = -s * 0.58;
    bones[jointIndex.get('predlokti' + side)].rotation.x = -Math.max(0, s) * 0.32;
  }
  bones[0].position.y = mesh.userData.geo.tuning.root + Math.abs(swing) * 0.025;
}

// ------------------------------------------------------------- vrtulník ----
export function makeHeliMesh() {
  const p = new Parts(SURFACE.carPaint, carSurfaces);
  const white = lin(0xf1f1ee),
    amber = lin(0xf2b632),
    dark = lin(0x22262b);
  p.box(1.7, 1.5, 3.6, 0, 1.45, 0.3, white, 0.8, 0.8);
  p.box(1.5, 0.9, 1.5, 0, 1.55, 1.75, GLASS, 0.7, 0.5, -0.3);
  p.box(1.72, 0.3, 3.0, 0, 1.0, 0.2, amber);
  p.box(0.3, 0.34, 4.2, 0, 1.9, -3.4, white, 0.7, 1);
  p.box(0.1, 1.2, 0.7, 0, 2.5, -5.3, amber, 1, 0.6);
  p.box(0.5, 0.35, 0.9, 0, 2.35, 0.1, dark);
  for (const sx of [-1, 1]) {
    p.box(0.1, 0.1, 3.4, sx * 0.95, 0.12, 0.3, dark);
    p.box(0.07, 0.7, 0.07, sx * 0.9, 0.5, 1.2, dark);
    p.box(0.07, 0.7, 0.07, sx * 0.9, 0.5, -0.6, dark);
  }
  const g = new THREE.Group();
  g.add(new THREE.Mesh(p.geometry(), getDetailMaterial()));
  const rp = new Parts(SURFACE.metal);
  rp.box(0.24, 0.05, 10.4, 0, 0, 0, dark);
  rp.box(10.4, 0.05, 0.24, 0, 0, 0, dark);
  const rotor = new THREE.Mesh(rp.geometry(), getDetailMaterial());
  rotor.position.set(0, 2.62, 0.1);
  const tp = new Parts(SURFACE.metal);
  tp.box(0.04, 1.7, 0.14, 0, 0, 0, dark);
  const tail = new THREE.Mesh(tp.geometry(), getDetailMaterial());
  tail.position.set(0.16, 2.5, -5.3);
  g.add(rotor, tail);
  g.children[0].castShadow = true;
  g.userData = { rotor, tail };
  return g;
}

// --------------------------------------------------------------- značky ----
/** Světelný sloup označující cíl. */
export function makeBeacon(colorHex) {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.6, 1.6, 60, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  beam.position.y = 30;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(2.4, 3.2, 28),
    new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  ring.renderOrder = 20;
  g.add(beam, ring);
  g.userData = { beam, ring };
  return g;
}
