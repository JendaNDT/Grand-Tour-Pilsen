// Vlastní nízkopolygonové modely stromů v bohatším malovaném stylu.
// Stejnou geometrii používá hra i převodník vzdálených pohledů (tools/build_impostors.mjs).
import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { clamp01 } from '../util/math.js';
import { hash } from './hash.js';
import { LEAF_TILE } from './leaf-pattern.js';

export const TREE_TYPES = ['listnaty', 'jehlicnaty', 'ker', 'ovocny'];
export const TREE_PIVOT = 4;
export const TREE_FRAME = 10;
// Podíl celokorunové normály (zbytek drží plastičnost jednotlivých trsů).
export const CROWN_SOFTNESS = 0.52;
// Olistěná koruna (E148): každá ploška trsu je samostatná větvička, o tolik větší než původní ploška
// a nejvýš o tolik (sklon) pootočená. Větve jehličnanu jsou delší o to, co ubere roztřepený okraj.
const SPRIG_GROWTH = 1.6;
const SPRIG_TILT = 0.42;
const SPRIG_SOFTNESS = 0.64;
const TIER_GROWTH = 1.2;

const COLORS = [0x639441, 0x366640, 0x5a853a, 0x759640];
const BARK_BROAD = new Color(0x5b4837);
const BARK_CONIFER = new Color(0x4c3a2d);
const UP = new Vector3(0, 1, 0);

// Trsy listoví: [x, y, z, rx, ry, rz, semínko, [posun R, G, B]].
const TUFTS = {
  0: {
    center: [0, 5.15, 0],
    radius: 2.75,
    yRange: [3.3, 7.6],
    items: [
      [0.0, 4.75, 0.0, 1.55, 1.25, 1.5, 1.1, [0.9, 0.97, 1.05]],
      [1.45, 4.55, 0.65, 1.55, 1.12, 1.42, 2.3, [1.03, 1.01, 0.95]],
      [-1.4, 4.85, -0.7, 1.52, 1.14, 1.38, 3.7, [0.96, 1.0, 1.03]],
      [-0.85, 4.35, 1.25, 1.42, 1.05, 1.35, 4.9, [0.98, 1.01, 0.99]],
      [0.7, 5.15, -1.25, 1.45, 1.12, 1.36, 6.2, [1.02, 1.02, 0.96]],
      [0.85, 6.05, 0.25, 1.38, 1.12, 1.3, 7.5, [1.06, 1.03, 0.91]],
      [-0.85, 5.95, -0.1, 1.32, 1.08, 1.28, 8.8, [1.01, 1.02, 0.96]],
      [0.05, 6.65, 0.3, 1.28, 1.02, 1.22, 10.1, [1.08, 1.04, 0.89]],
    ],
  },
  2: {
    center: [0, 1.15, 0],
    radius: 1.85,
    yRange: [0.2, 2.3],
    items: [
      [0.0, 0.95, 0.0, 1.02, 0.72, 0.98, 1.4, [0.91, 0.98, 1.05]],
      [0.92, 0.88, 0.35, 0.88, 0.64, 0.84, 2.8, [1.03, 1.01, 0.95]],
      [-0.88, 0.92, -0.32, 0.86, 0.65, 0.82, 4.1, [0.97, 1.0, 1.02]],
      [-0.3, 0.84, 0.82, 0.82, 0.58, 0.78, 5.6, [1.0, 1.01, 0.98]],
      [0.35, 1.38, -0.58, 0.8, 0.62, 0.78, 7.0, [1.05, 1.03, 0.92]],
      [-0.12, 1.56, 0.16, 0.76, 0.58, 0.74, 8.3, [1.07, 1.03, 0.9]],
    ],
  },
  3: {
    center: [0, 3.8, 0],
    radius: 2.55,
    yRange: [2.2, 5.5],
    items: [
      [0.0, 3.5, 0.0, 1.32, 0.95, 1.28, 1.6, [0.92, 0.98, 1.04]],
      [1.48, 3.4, 0.45, 1.34, 0.88, 1.26, 2.9, [1.04, 1.02, 0.94]],
      [-1.42, 3.55, -0.35, 1.3, 0.86, 1.22, 4.3, [0.98, 1.0, 1.01]],
      [-0.55, 3.25, 1.3, 1.24, 0.84, 1.18, 5.8, [1.01, 1.01, 0.97]],
      [0.55, 3.65, -1.25, 1.24, 0.86, 1.18, 7.2, [1.03, 1.02, 0.95]],
      [0.62, 4.45, 0.2, 1.22, 0.86, 1.16, 8.6, [1.07, 1.04, 0.9]],
      [-0.55, 4.4, -0.15, 1.18, 0.84, 1.12, 9.9, [1.05, 1.03, 0.92]],
    ],
  },
};

// Stupňovitá patra větví jehličnanu: [spodek, výška, poloměr, svěšení špiček, vrcholové posunutí].
const CONIFER_TIERS = [
  [1.85, 1.85, 2.15, 0.24, 0.14],
  [3.05, 1.75, 1.88, 0.22, 0.13],
  [4.2, 1.65, 1.56, 0.19, 0.12],
  [5.3, 1.5, 1.22, 0.15, 0.1],
  [6.3, 1.35, 0.88, 0.11, 0.08],
];

// Větve opadavých stromů zůstávají vidět v zimě po opadu listů.
const LIMBS = {
  0: [
    [[0.06, 2.35, 0.0], [1.25, 4.35, 0.55], 0.115, 0.042, 4],
    [[0.05, 2.65, -0.02], [-1.2, 4.65, -0.58], 0.11, 0.04, 4],
    [[0.08, 3.05, 0.03], [-0.75, 4.25, 1.05], 0.095, 0.036, 4],
    [[0.09, 3.25, 0.02], [0.62, 4.95, -1.05], 0.095, 0.036, 4],
    [[0.11, 4.25, 0.03], [0.75, 5.85, 0.22], 0.072, 0.024, 3],
    [[0.11, 4.35, 0.03], [-0.72, 5.75, -0.1], 0.072, 0.024, 3],
  ],
  2: [
    [[0, -0.2, 0], [0.58, 0.95, 0.22], 0.085, 0.032, 4],
    [[0, -0.2, 0], [-0.56, 0.98, -0.22], 0.085, 0.032, 4],
    [[0, -0.2, 0], [-0.18, 0.88, 0.55], 0.075, 0.028, 4],
    [[0, -0.2, 0], [0.24, 1.28, -0.35], 0.075, 0.028, 4],
  ],
  3: [
    [[0.04, 1.65, 0.0], [1.25, 3.25, 0.38], 0.105, 0.04, 4],
    [[0.03, 1.8, -0.02], [-1.22, 3.38, -0.3], 0.105, 0.04, 4],
    [[0.05, 1.95, 0.02], [-0.45, 3.15, 1.08], 0.092, 0.035, 4],
    [[0.06, 2.25, 0.01], [0.48, 3.55, -1.05], 0.082, 0.03, 3],
    [[0.07, 2.6, 0.02], [0.55, 4.2, 0.16], 0.068, 0.024, 3],
    [[0.07, 2.65, 0.02], [-0.48, 4.18, -0.14], 0.068, 0.024, 3],
  ],
};

function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Čistý výpočet intenzity prosvítání slunce skrz korunu (shodný s uzly v vegetation.js). */
export function foliageBacklight(viewDotNegSun, sunElevation, night, shell) {
  const facing = Math.pow(clamp01(viewDotNegSun), 3.6);
  const sunUp = smoothstep(0.02, 0.18, sunElevation) * (1 - clamp01(night));
  return facing * sunUp * clamp01(shell);
}

/** Model stromu; leafy = koruna z malovaného listí s roztřepeným okrajem (E148), jinak plné trsy. */
export function treeModel(type, leafy = true) {
  const pos = [],
    nor = [],
    rgb = [],
    leaf = [],
    shell = [],
    pattern = [];
  const tierGrowth = leafy ? TIER_GROWTH : 1;
  const tint = new Color(COLORS[type]);
  const bark = type === 1 ? BARK_CONIFER : BARK_BROAD;
  const normal = new Vector3(),
    radial = new Vector3(),
    tuftNormal = new Vector3();

  // u, v = místo ve vzoru listí; a, b = podíl prvního a druhého rohu plošky, z nich plyne vzdálenost
  // k okraji větvičky (leafEdge v leaf-pattern.js).
  function pushVertex(x, y, z, nx, ny, nz, r, g, b, isLeaf, shellWeight, u = 0, v = 0, a = 0, b2 = 0) {
    pos.push(x, y, z);
    nor.push(nx, ny, nz);
    rgb.push(r, g, b);
    leaf.push(isLeaf);
    shell.push(shellWeight);
    pattern.push(u, v, a, b2);
  }

  function addWood(geo) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position,
      n = g.attributes.normal;
    for (let j = 0; j < p.count; j++) {
      const y = p.getY(j);
      // Kmen je u paty i v podrostu koruny tmavší, uprostřed teplejší.
      const shade = 0.78 + 0.22 * smoothstep(0.0, 2.4, y) - 0.12 * smoothstep(3.2, 5.8, y);
      pushVertex(
        p.getX(j),
        y,
        p.getZ(j),
        n.getX(j),
        n.getY(j),
        n.getZ(j),
        bark.r * shade,
        bark.g * shade,
        bark.b * shade,
        0,
        0,
      );
    }
    if (g !== geo) g.dispose();
    geo.dispose();
  }

  function branch(a, b, rBottom, rTop, sides = 4) {
    const start = new Vector3(...a),
      end = new Vector3(...b);
    const dir = end.clone().sub(start);
    const g = new CylinderGeometry(rTop, rBottom, dir.length(), sides, 1, true);
    g.applyQuaternion(new Quaternion().setFromUnitVectors(UP, dir.normalize()));
    const mid = start.lerp(end, 0.5);
    addWood(g.translate(mid.x, mid.y, mid.z));
  }

  function addTuft(item, crown) {
    const [cx, cy, cz, rx, ry, rz, seed, shift] = item;
    const [ox, oy, oz] = crown.center;
    const [yMin, yMax] = crown.yRange;
    const base = new IcosahedronGeometry(1, 0);
    const g = base.index ? base.toNonIndexed() : base;
    const p = g.attributes.position;
    const corner = [new Vector3(), new Vector3(), new Vector3()],
      middle = new Vector3(),
      outward = new Vector3(),
      along = new Vector3(),
      across = new Vector3();
    for (let j = 0; j < p.count; j += 3) {
      for (let c = 0; c < 3; c++) {
        const ux = p.getX(j + c),
          uy = p.getY(j + c),
          uz = p.getZ(j + c);
        // Deterministické organické členění z jednotkového směru → sdílené vrcholy přesně sedí.
        const lobe =
          1 + 0.13 * Math.sin(ux * 3.1 + uy * 2.5 + seed) + 0.08 * Math.cos(uz * 3.7 - uy * 2.1 + seed * 1.7);
        corner[c].set(cx + ux * rx * lobe, cy + uy * ry * lobe, cz + uz * rz * lobe);
      }
      if (leafy) {
        // Plošku zvětšíme kolem středu a pootočíme: z hladkého trsu je věnec překrytých větviček,
        // které přečnívají přes obrys. Jejich okraj roztřepí vzor listí.
        const id = j / 3 + seed * 100;
        middle.copy(corner[0]).add(corner[1]).add(corner[2]).divideScalar(3);
        outward.set(middle.x - cx, middle.y - cy, middle.z - cz).normalize();
        along.copy(corner[0]).sub(middle).normalize();
        across.copy(outward).cross(along).normalize();
        const tiltA = (hash(id, 511) - 0.5) * 2 * SPRIG_TILT,
          tiltB = (hash(id, 512) - 0.5) * 2 * SPRIG_TILT;
        for (const point of corner) {
          point.sub(middle).multiplyScalar(SPRIG_GROWTH);
          const lift = point.dot(along) * tiltA + point.dot(across) * tiltB;
          point.addScaledVector(outward, lift).add(middle);
        }
      }
      for (let c = 0; c < 3; c++) {
        const { x, y, z } = corner[c];
        // Normály určuje celý trs, ne natočení větvičky, takže koruna svítí měkce jako jeden objem.
        tuftNormal.set((x - cx) / (rx * rx), (y - cy) / (ry * ry), (z - cz) / (rz * rz)).normalize();
        radial.set(x - ox, y - oy, z - oz);
        const dist = radial.length();
        if (dist > 1e-4) radial.divideScalar(dist);
        else radial.copy(tuftNormal);
        normal
          .copy(tuftNormal)
          .lerp(radial, leafy ? SPRIG_SOFTNESS : CROWN_SOFTNESS)
          .normalize();
        const heightRatio = clamp01((y - yMin) / (yMax - yMin));
        const shellWeight = clamp01(0.26 + 0.54 * (dist / crown.radius) + 0.22 * ((y - cy) / ry));
        const wave = 1 + 0.045 * Math.sin(x * 2.4 + z * 1.9 + y * 1.6);
        const shade = (0.58 + 0.48 * heightRatio) * (0.76 + 0.3 * shellWeight) * wave;
        // Teplejší sluneční světla nahoře, chladnější stín ve spodku koruny.
        const r = tint.r * shade * shift[0] * (0.94 + 0.12 * heightRatio);
        const gCol = tint.g * shade * shift[1] * (0.98 + 0.04 * heightRatio);
        const b = tint.b * shade * shift[2] * (1.08 - 0.14 * heightRatio);
        middle.copy(corner[c]).sub(corner[0]);
        const u = middle.dot(along) / LEAF_TILE + hash(j / 3 + seed * 100, 513),
          v = middle.dot(across) / LEAF_TILE + hash(j / 3 + seed * 100, 514);
        pushVertex(
          x,
          y,
          z,
          normal.x,
          normal.y,
          normal.z,
          r,
          gCol,
          b,
          1,
          shellWeight,
          u,
          v,
          c === 0 ? 1 : 0,
          c === 1 ? 1 : 0,
        );
      }
    }
    if (g !== base) g.dispose();
    base.dispose();
  }

  function addConiferTier(yBase, height, radius, droop, underLift, phase, sides, closeUnder) {
    const rim = [];
    const apex = [0, yBase + height, 0];
    const under = [0, yBase + height * underLift, 0];
    const hApex = clamp01((apex[1] - 1.5) / 7.3);
    for (let i = 0; i < sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2;
      const tip = i % 2 === 0;
      const r = radius * tierGrowth * (tip ? 1.1 : 0.86);
      const y = yBase - (tip ? droop : -droop * 0.22);
      const x = Math.cos(a) * r,
        z = Math.sin(a) * r;
      const h = clamp01((y - 1.5) / 7.3);
      const nTop = new Vector3(x, height * 0.42, z).normalize();
      // Podhled olistěných větví míří víc do stran, aby na něj dopadlo světlo oblohy a nezčernal.
      const side = leafy ? 1 : 0.35;
      const nUnder = new Vector3(x * side, -1, z * side).normalize();
      const rimShell = clamp01((tip ? 0.88 : 0.56) * (0.65 + 0.35 * h));
      rim.push({ x, y, z, h, tip, nTop, nUnder, rimShell });
    }
    const shadeColor = (h, boost, cool) => {
      const s = (0.6 + 0.46 * h) * boost;
      return [
        tint.r * s * (cool ? 0.88 : 0.96 + 0.1 * h),
        tint.g * s * (cool ? 0.96 : 1.0),
        tint.b * s * (cool ? 1.12 : 1.04 - 0.1 * h),
      ];
    };
    const [ar, ag, ab] = shadeColor(hApex, 1.04, false);
    const [ur, ug, ubl] = shadeColor(Math.max(0, hApex - 0.25), leafy ? 1.25 : 0.52, true);
    for (let i = 0; i < sides; i++) {
      const a = rim[i],
        b = rim[(i + 1) % sides];
      const ca = shadeColor(a.h, a.tip ? 1.02 : 0.82, false);
      const cb = shadeColor(b.h, b.tip ? 1.02 : 0.82, false);
      // Jehličí jsou úzké tahy od kmene ven: vzor je napříč větví stlačený, podél ní natažený.
      const ua = (i * 0.62 + phase) * 2.6,
        ub = ua + 0.62 * 2.6,
        reach = Math.hypot(radius, height) / (LEAF_TILE * 0.95);
      // Horní plocha patra větví (CCW směrem ven a nahoru).
      pushVertex(
        apex[0],
        apex[1],
        apex[2],
        0,
        1,
        0,
        ar,
        ag,
        ab,
        1,
        clamp01(0.62 + 0.35 * hApex),
        (ua + ub) / 2,
        0,
        1 / 3,
        1 / 3,
      );
      pushVertex(b.x, b.y, b.z, b.nTop.x, b.nTop.y, b.nTop.z, cb[0], cb[1], cb[2], 1, b.rimShell, ub, reach);
      pushVertex(a.x, a.y, a.z, a.nTop.x, a.nTop.y, a.nTop.z, ca[0], ca[1], ca[2], 1, a.rimShell, ua, reach);
      if (closeUnder) {
        // Stinný podhled svěšených větví při pohledu zespodu. Jehličí světlo zčásti propouští, proto je
        // olistěný podhled světlejší než plný; samotné světlo oblohy by ho nechalo skoro černý.
        const ca = shadeColor(a.h, leafy ? 1.35 : 0.58, true);
        const cb = shadeColor(b.h, leafy ? 1.35 : 0.58, true);
        pushVertex(under[0], under[1], under[2], 0, -1, 0, ur, ug, ubl, 1, 0.18, (ua + ub) / 2, 0, 1 / 3, 1 / 3);
        pushVertex(
          a.x,
          a.y,
          a.z,
          a.nUnder.x,
          a.nUnder.y,
          a.nUnder.z,
          ca[0],
          ca[1],
          ca[2],
          1,
          a.rimShell * 0.45,
          ua,
          reach,
        );
        pushVertex(
          b.x,
          b.y,
          b.z,
          b.nUnder.x,
          b.nUnder.y,
          b.nUnder.z,
          cb[0],
          cb[1],
          cb[2],
          1,
          b.rimShell * 0.45,
          ub,
          reach,
        );
      }
    }
  }

  if (type === 1) {
    // Jehličnan: rozšířená pata kmene, pět zubatých svěšených pater větví a špička.
    branch([0, -0.35, 0], [0, 0.9, 0], 0.3, 0.21, 5);
    branch([0, 0.9, 0], [0, 7.6, 0], 0.21, 0.045, 5);
    for (const [i, [yBase, height, radius, droop, underLift]] of CONIFER_TIERS.entries()) {
      addConiferTier(yBase, height, radius, droop, underLift, i * 2.39996, 10, true);
    }
    addConiferTier(7.2, 1.55, 0.56, 0.06, 0.05, 1.1, 8, false);
  } else {
    if (type !== 2) {
      const trunkTop = type === 3 ? [0.08, 3.05, 0.02] : [0.12, 4.95, 0.04];
      const baseR = type === 3 ? 0.29 : 0.32;
      const midR = type === 3 ? 0.2 : 0.23;
      branch([0, -0.35, 0], [0.04, 0.85, -0.01], baseR, midR, 5);
      branch([0.04, 0.85, -0.01], trunkTop, midR, 0.072, 5);
    }
    for (const [a, b, r0, r1, sides] of LIMBS[type]) branch(a, b, r0, r1, sides);
    const crown = TUFTS[type];
    for (const item of crown.items) addTuft(item, crown);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new Float32BufferAttribute(rgb, 3));
  geo.setAttribute('foliage', new Float32BufferAttribute(leaf, 1));
  geo.setAttribute('crownShell', new Float32BufferAttribute(shell, 1));
  geo.setAttribute('leafPattern', new Float32BufferAttribute(pattern, 4));
  return geo;
}

export const SEASON_TINT = [
  [1.22, 1.38, 0.87],
  [1, 1, 1],
  [2.5, 0.63, 0.28],
  [1, 1, 1],
];
export function treeSeason(day) {
  const month = new Date(day * 86400000).getUTCMonth();
  return month < 2 || month === 11 ? 3 : Math.floor((month - 2) / 3);
}
export function treeType(leaf, area, variation) {
  if (leaf === 1) return 0;
  if (leaf === 2) return 1;
  if (area === 'garden') return 3;
  if (area === 'scrub') return 2;
  if (area === 'forest') return variation < 0.58 ? 1 : 0;
  return 0;
}
