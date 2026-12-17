import * as THREE from 'three/webgpu';
import { hash } from './hash.js';
import { SolidBuf } from './solid-buffer.js';

/**
 * Vybavení pracovních míst (E146): výkop, hromada hlíny, zábrana, kužel, stojan tabule A15,
 * výstražné světlo a lopata. Díly se staví v místních souřadnicích s počátkem na zemi uprostřed
 * půdorysu: délka leží v ose z, šířka v ose x, y míří nahoru. Natočení z rozložení míst
 * (`yaw`, směr osy z) se tak předá přímo do rotace kolem osy y.
 */

/** Stropy trojúhelníků plné podoby podle zadání E146. */
export const ROADWORKS_PROP_CAPS = Object.freeze({
  vykop: 24,
  hlina: 160,
  zabrana: 64,
  kuzel: 48,
  tabule: 40,
  svetlo: 16,
  lopata: 60,
});
export const ROADWORKS_PROP_KINDS = Object.freeze(Object.keys(ROADWORKS_PROP_CAPS));
/** Od této vzdálenosti se kreslí zjednodušená podoba (m). */
export const ROADWORKS_FAR = 60;

/** Označení dílu v evidenci rozbitného vybavení: `prace/<místo>/<pořadí umístění>`. */
export function roadworksPieceId(layout, placement) {
  return `prace/${layout.site.id}/${placement}`;
}

export const VYKOP = Object.freeze({ delka: 2.4, sirka: 1.0, hrana: 0.07, dno: 0.045 });
export const HLINA = Object.freeze({ delka: 1.4, sirka: 0.8, vyska: 0.5 });
export const ZABRANA = Object.freeze({ delka: 1.3, sirka: 0.3, spodni: 0.28, horni: 0.88, tloustka: 0.04 });
export const KUZEL = Object.freeze({
  vyska: 0.5,
  patka: 0.38,
  patkaVyska: 0.02,
  polomer: 0.14,
  pruhy: Object.freeze([Object.freeze([0.21, 0.28]), Object.freeze([0.34, 0.41])]),
});
// Velikost štítu odpovídá symbolu atlasu značek: trojúhelník o straně 122 px ve čtverci 128 px.
const SIGN_SIDE_PX = 122,
  SIGN_SYMBOL_PX = 128,
  SIGN_TOP_PX = 4;
const signSide = 0.9;
const signPlane = (signSide * SIGN_SYMBOL_PX) / SIGN_SIDE_PX;
const signBaseFromPlaneBottom =
  ((SIGN_SYMBOL_PX - SIGN_TOP_PX - (SIGN_SIDE_PX * Math.sqrt(3)) / 2) / SIGN_SYMBOL_PX) * signPlane;
export const TABULE = Object.freeze({
  strana: signSide,
  spodni: 0.4,
  // Štít z atlasu: střed a velikost čtverce `PlaneGeometry(1, 1)`, líc míří po ose +z.
  stit: Object.freeze({ y: 0.4 - signBaseFromPlaneBottom + signPlane / 2, z: 0.002, velikost: signPlane }),
  stitTrojuhelniku: 2,
});
export const SVETLO = Object.freeze({ polomer: 0.09, hloubka: 0.07 });
// Lopata: počátek v rukojeti (pravá dlaň), násada míří po ose -y, vydutá strana listu po ose +z.
// Násada s rukojetí je dlouhá 1,1 m od horní hrany rukojeti po objímku listu.
const shovelTop = 0.014,
  shovelLength = 1.1,
  shovelBlade = 0.3;
export const LOPATA = Object.freeze({
  delka: shovelLength,
  horni: shovelTop,
  leva: -0.45,
  list: shovelBlade,
  sirka: 0.24,
  spicka: shovelTop - shovelLength - 0.07 - shovelBlade,
});

const _color = new THREE.Color();
function lin(hex) {
  _color.setHex(hex);
  return [_color.r, _color.g, _color.b];
}
const COLORS = {
  povrch: lin(0x7d746a),
  drn: lin(0x5c5a3a),
  stena: lin(0x4a3727),
  dno: lin(0x2f2219),
  hlina: lin(0x6e4f35),
  hlinaSucha: lin(0x7f6044),
  pisek: lin(0x86796a),
  pisekSuchy: lin(0x9a8e7e),
  bila: lin(0xf5ede0),
  cervena: lin(0xc92320),
  zaklad: lin(0x545357),
  oranzova: lin(0xe8501c),
  reflexe: lin(0xf2f0ea),
  cerna: lin(0x1c1c1e),
  zinek: lin(0x9a9ea2),
  zadniStit: lin(0x8a8d90),
  svetlo: lin(0xffa21a),
  drevo: lin(0x8a6440),
  rukojet: lin(0x262626),
  ocel: lin(0x6d7175),
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Trojúhelník s vlastními normálami a barvami ve vrcholech; pořadí obrátí, aby líc mířil ven. */
function tri(buf, pts, normals, colors) {
  const face = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
  const mean = [0, 1, 2].map((k) => normals[0][k] + normals[1][k] + normals[2][k]);
  const order = dot(face, mean) < 0 ? [0, 2, 1] : [0, 1, 2];
  for (const i of order) {
    buf.p.push(...pts[i]);
    buf.n.push(...unit(normals[i]));
    buf.c.push(...colors[i]);
  }
}

/** Plochý trojúhelník nebo čtyřúhelník s lícem ve směru `out`. */
function flat(buf, pts, col, out) {
  let face = unit(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
  if (dot(face, out) < 0) face = face.map((v) => -v);
  const n = [face, face, face];
  const c = [col, col, col];
  tri(buf, [pts[0], pts[1], pts[2]], n, c);
  if (pts.length === 4) tri(buf, [pts[0], pts[2], pts[3]], n, c);
}

/** Hranol nebo komolý jehlan mezi body a a b (bez podstav), plochy míří od osy. */
function strut(buf, a, b, ra, rb, sides, col, phase = 0) {
  const axis = unit(sub(b, a));
  const ref = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(axis, ref)),
    v = cross(axis, u);
  const ring = (center, r) =>
    Array.from({ length: sides }, (_, k) => {
      const angle = phase + (2 * Math.PI * k) / sides;
      const c = Math.cos(angle) * r,
        s = Math.sin(angle) * r;
      return [center[0] + u[0] * c + v[0] * s, center[1] + u[1] * c + v[1] * s, center[2] + u[2] * c + v[2] * s];
    });
  const ringA = ring(a, ra),
    ringB = ring(b, rb);
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    const mid = [0, 1, 2].map((i) => (ringA[k][i] + ringA[k1][i] + ringB[k][i] + ringB[k1][i]) / 4);
    const center = [0, 1, 2].map((i) => (a[i] + b[i]) / 2);
    flat(buf, [ringA[k], ringA[k1], ringB[k1], ringB[k]], col, sub(mid, center));
  }
}

/** Kvádr se čtyřmi boky a volitelně horní a spodní plochou. */
function block(buf, x0, x1, y0, y1, z0, z1, col, { top = true, bottom = false, sides = null } = {}) {
  const P = (x, y, z) => [x, y, z];
  const faces = [
    [
      [P(x0, y0, z0), P(x0, y1, z0), P(x0, y1, z1), P(x0, y0, z1)],
      [-1, 0, 0],
    ],
    [
      [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)],
      [1, 0, 0],
    ],
    [
      [P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0)],
      [0, 0, -1],
    ],
    [
      [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)],
      [0, 0, 1],
    ],
  ];
  faces.forEach(([pts, out], i) => flat(buf, pts, sides?.[i] ?? col, out));
  if (top) flat(buf, [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], col, [0, 1, 0]);
  if (bottom) flat(buf, [P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)], col, [0, -1, 0]);
}

/** Obdélník půdorysu [x, z] ve výšce y; rohy jdou dokola. */
const rect = (hx, hz, y) => [
  [-hx, y, -hz],
  [-hx, y, hz],
  [hx, y, hz],
  [hx, y, -hz],
];

/** Pás mezi dvěma soustřednými obdélníky; normála míří nahoru. */
function ring(buf, outer, inner, col) {
  for (let k = 0; k < 4; k++) {
    const k1 = (k + 1) % 4;
    const pts = [outer[k], outer[k1], inner[k1], inner[k]];
    let face = unit(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
    if (face[1] < 0) face = face.map((v) => -v);
    flat(buf, pts, col, face);
  }
}

/** Povrch pod místem mění barvu okraje výkopu a hlíny: 'trava' (drn, hlína), nebo 'dlazba' (štěrk, písek). */
export const ROADWORKS_SURFACES = Object.freeze(['trava', 'dlazba']);

function buildPit(far, surface) {
  const buf = new SolidBuf();
  const hx = VYKOP.sirka / 2,
    hz = VYKOP.delka / 2;
  if (far) {
    flat(buf, rect(hx, hz, 0.05), COLORS.dno, [0, 1, 0]);
    return buf;
  }
  // Okraj z rozkopaného povrchu klesá pod terén, aby na mírném svahu nevznikla mezera.
  const outer = rect(hx, hz, -0.02),
    crest = rect(hx - 0.08, hz - 0.1, VYKOP.hrana),
    floor = rect(hx - 0.2, hz - 0.25, VYKOP.dno);
  ring(buf, outer, crest, surface === 'trava' ? COLORS.drn : COLORS.povrch);
  ring(buf, crest, floor, COLORS.stena);
  flat(buf, floor, COLORS.dno, [0, 1, 0]);
  return buf;
}

/** Plocha z kroužků kolem osy y uzavřená vrcholem; normály vrcholů jsou průměrem ploch. */
function dome(buf, rings, top, colorOf) {
  const sides = rings[0].length;
  const verts = [...rings.flat(), top];
  const normals = verts.map(() => [0, 0, 0]);
  const faces = [];
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      const a = r * sides + k,
        b = r * sides + k1,
        c = (r + 1) * sides + k1,
        d = (r + 1) * sides + k;
      faces.push([a, b, c], [a, c, d]);
    }
  }
  const apex = verts.length - 1,
    last = (rings.length - 1) * sides;
  for (let k = 0; k < sides; k++) faces.push([last + k, last + ((k + 1) % sides), apex]);
  for (const face of faces) {
    let n = cross(sub(verts[face[1]], verts[face[0]]), sub(verts[face[2]], verts[face[0]]));
    // Plochy míří od osy kopce a nahoru.
    const center = [0, 1, 2].map((i) => (verts[face[0]][i] + verts[face[1]][i] + verts[face[2]][i]) / 3);
    if (dot(n, [center[0], 0.15, center[2]]) < 0) {
      face.reverse();
      n = n.map((v) => -v);
    }
    for (const i of face) for (let k = 0; k < 3; k++) normals[i][k] += n[k];
  }
  for (const face of faces)
    tri(
      buf,
      face.map((i) => verts[i]),
      face.map((i) => normals[i]),
      face.map((i) => colorOf(verts[i])),
    );
}

function buildPile(far, surface) {
  const buf = new SolidBuf();
  const sides = far ? 8 : 16;
  // Profil valu: poměr poloměru a výška kroužku; spodní kroužek je těsně pod terénem.
  const profile = far
    ? [
        [1, -0.06],
        [0.82, 0.2],
        [0.45, 0.41],
      ]
    : [
        [1, -0.06],
        [0.93, 0.12],
        [0.78, 0.27],
        [0.55, 0.4],
        [0.28, 0.47],
      ];
  const hx = HLINA.sirka / 2,
    hz = HLINA.delka / 2;
  const rings = profile.map(([scale, y], r) =>
    Array.from({ length: sides }, (_, k) => {
      const angle = (2 * Math.PI * k) / sides;
      // Hrudky: deterministické zvlnění, spodní kroužek nevybočí z půdorysu.
      const wobble = r === 0 ? 1 - 0.05 * hash(k, 3) : 1 + 0.07 * (hash(k + 17 * r, 5) - 0.5);
      const lift = r === 0 ? 0 : 0.025 * (hash(k + 31 * r, 7) - 0.5);
      return [Math.cos(angle) * hx * scale * wobble, y + lift, Math.sin(angle) * hz * scale * wobble];
    }),
  );
  const top = [0.03, HLINA.vyska, -0.05];
  dome(buf, rings, top, ([x, y, z]) => {
    const t = Math.max(0, Math.min(1, y / HLINA.vyska));
    const spot = 0.9 + 0.2 * hash(Math.round(x * 97 + z * 61), 11);
    const [wet, dry] = surface === 'trava' ? [COLORS.hlina, COLORS.hlinaSucha] : [COLORS.pisek, COLORS.pisekSuchy];
    return wet.map((v, i) => (v + (dry[i] - v) * t) * spot);
  });
  return buf;
}

function buildBarrier(far) {
  const buf = new SolidBuf();
  const { delka, spodni, horni, tloustka } = ZABRANA;
  const hz = delka / 2,
    hx = tloustka / 2;
  // Deska: čtyři střídavé červenobílé díly jako u uzavírek, z obou stran.
  const sections = 4;
  for (let i = 0; i < sections; i++) {
    const z0 = -hz + (delka * i) / sections,
      z1 = -hz + (delka * (i + 1)) / sections;
    const col = i % 2 ? COLORS.bila : COLORS.cervena;
    for (const side of [-1, 1])
      flat(
        buf,
        [
          [side * hx, spodni, z0],
          [side * hx, spodni, z1],
          [side * hx, horni, z1],
          [side * hx, horni, z0],
        ],
        col,
        [side, 0, 0],
      );
  }
  flat(buf, rect(hx, hz, horni), COLORS.bila, [0, 1, 0]);
  const posts = [-hz + 0.15, hz - 0.15];
  if (far) {
    for (const z of posts) strut(buf, [0, 0, z], [0, spodni + 0.05, z], 0.035, 0.035, 3, COLORS.zaklad);
    return buf;
  }
  flat(buf, rect(hx, hz, spodni), COLORS.bila, [0, -1, 0]);
  for (const side of [-1, 1])
    flat(
      buf,
      [
        [-hx, spodni, side * hz],
        [hx, spodni, side * hz],
        [hx, horni, side * hz],
        [-hx, horni, side * hz],
      ],
      COLORS.bila,
      [0, 0, side],
    );
  for (const z of posts) {
    // Nožka: sloupek tenčí než deska končí uvnitř ní, patka napříč přesahuje do obou stran.
    const post = hx - 0.004;
    block(buf, -post, post, 0.05, spodni + 0.03, z - 0.022, z + 0.022, COLORS.zaklad, { top: false });
    block(buf, -ZABRANA.sirka / 2, ZABRANA.sirka / 2, 0, 0.05, z - 0.04, z + 0.04, COLORS.zaklad);
  }
  return buf;
}

function buildCone(far) {
  const buf = new SolidBuf();
  const { vyska, patka, patkaVyska: base, polomer } = KUZEL;
  const h = patka / 2;
  flat(buf, rect(h, h, base), COLORS.cerna, [0, 1, 0]);
  const sides = far ? 4 : 5;
  const bands = far
    ? [
        [base, 0.28, COLORS.oranzova],
        [0.28, 0.38, COLORS.reflexe],
      ]
    : [
        [base, KUZEL.pruhy[0][0], COLORS.oranzova],
        [...KUZEL.pruhy[0], COLORS.reflexe],
        [KUZEL.pruhy[0][1], KUZEL.pruhy[1][0], COLORS.oranzova],
        [...KUZEL.pruhy[1], COLORS.reflexe],
      ];
  const radius = (y) => (polomer * (vyska - y)) / (vyska - base);
  const slope = polomer / (vyska - base);
  const point = (k, y) => {
    const angle = (2 * Math.PI * k) / sides + Math.PI / 4;
    return [Math.cos(angle) * radius(y), y, Math.sin(angle) * radius(y)];
  };
  const normal = (k) => {
    const angle = (2 * Math.PI * k) / sides + Math.PI / 4;
    return unit([Math.cos(angle), slope, Math.sin(angle)]);
  };
  for (const [y0, y1, col] of bands) {
    for (let k = 0; k < sides; k++) {
      const c = [col, col, col];
      tri(buf, [point(k, y0), point(k + 1, y0), point(k + 1, y1)], [normal(k), normal(k + 1), normal(k + 1)], c);
      tri(buf, [point(k, y0), point(k + 1, y1), point(k, y1)], [normal(k), normal(k + 1), normal(k)], c);
    }
  }
  // Špička: vějíř od horního okraje posledního pruhu.
  const tipBase = bands[bands.length - 1][1];
  for (let k = 0; k < sides; k++) {
    const c = [COLORS.oranzova, COLORS.oranzova, COLORS.oranzova];
    tri(buf, [point(k, tipBase), point(k + 1, tipBase), [0, vyska, 0]], [normal(k), normal(k + 1), normal(k + 0.5)], c);
  }
  return buf;
}

function buildSignStand(far) {
  const buf = new SolidBuf();
  const { strana, spodni } = TABULE;
  const top = spodni + (strana * Math.sqrt(3)) / 2;
  const back = -0.012;
  const plate = [
    [-strana / 2, spodni, back],
    [strana / 2, spodni, back],
    [0, top, back],
  ];
  flat(buf, plate, COLORS.zadniStit, [0, 0, -1]);
  // Rám stojanu je celý za štítem: nohy končí pod šikmými hranami, zadní vzpěra se opírá o horní příčku.
  const legX = 0.3,
    legTop = top - ((legX + 0.03) / (strana / 2)) * (top - spodni),
    frameZ = back - 0.02;
  const foot = [0, 0, -0.45];
  if (far) {
    for (const x of [-legX, legX]) strut(buf, [x, 0, frameZ], [x, legTop, frameZ], 0.02, 0.02, 3, COLORS.zinek);
    return buf;
  }
  // Hrany štítu.
  const front = plate.map(([x, y]) => [x, y, 0]);
  for (let k = 0; k < 3; k++) {
    const k1 = (k + 1) % 3;
    const mid = [(plate[k][0] + plate[k1][0]) / 2, (plate[k][1] + plate[k1][1]) / 2, 0];
    const center = [0, (2 * spodni + top) / 3, 0];
    flat(buf, [plate[k], plate[k1], front[k1], front[k]], COLORS.zadniStit, sub(mid, center));
  }
  // Sklopný stojan: dvě přední nohy, horní příčka a zadní vzpěra na kloubu uprostřed příčky.
  for (const x of [-legX, legX]) strut(buf, [x, 0, frameZ], [x, legTop, frameZ], 0.016, 0.016, 4, COLORS.zinek);
  strut(buf, [-legX, legTop - 0.02, frameZ], [legX, legTop - 0.02, frameZ], 0.012, 0.012, 3, COLORS.zinek);
  strut(buf, foot, [0, legTop - 0.02, frameZ - 0.012], 0.018, 0.018, 4, COLORS.zinek);
  return buf;
}

function buildLight(far) {
  const buf = new SolidBuf();
  const { polomer, hloubka } = SVETLO;
  const sides = far ? 3 : 5;
  // Kulatá svítilna s osou napříč deskou (míří k vozovce i od ní), sedí na horní hraně.
  const center = polomer * Math.cos(Math.PI / sides);
  const pts = (x) =>
    Array.from({ length: sides }, (_, k) => {
      const angle = Math.PI / 2 + (2 * Math.PI * k) / sides;
      return [x, center + Math.sin(angle) * polomer, Math.cos(angle) * polomer];
    });
  const a = pts(-hloubka / 2),
    b = pts(hloubka / 2);
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    const mid = [0, (a[k][1] + a[k1][1]) / 2 - center, (a[k][2] + a[k1][2]) / 2];
    flat(buf, [a[k], a[k1], b[k1], b[k]], COLORS.svetlo, mid);
  }
  for (const [cap, out] of [
    [a, [-1, 0, 0]],
    [b, [1, 0, 0]],
  ])
    for (let k = 1; k + 1 < sides; k++) flat(buf, [cap[0], cap[k], cap[k + 1]], COLORS.svetlo, out);
  return buf;
}

function buildShovel(far) {
  const buf = new SolidBuf();
  const shaftTop = -0.13,
    shaftEnd = LOPATA.horni - LOPATA.delka;
  const bladeTop = shaftEnd - 0.07,
    bladeMid = bladeTop - 0.6 * LOPATA.list,
    tip = LOPATA.spicka;
  const w = LOPATA.sirka / 2;
  if (far) {
    strut(buf, [0, 0, 0], [0, shaftEnd, 0], 0.02, 0.02, 3, COLORS.drevo);
    strut(buf, [-0.055, 0, 0], [0.055, 0, 0], 0.016, 0.016, 3, COLORS.rukojet);
    const blade = [
      [-w, bladeTop, 0.02],
      [w, bladeTop, 0.02],
      [w * 0.95, bladeMid, 0.015],
      [0, tip, 0],
    ];
    flat(buf, [blade[0], blade[1], blade[2]], COLORS.ocel, [0, 0, 1]);
    flat(buf, [blade[0], blade[2], [-w * 0.95, bladeMid, 0.015]], COLORS.ocel, [0, 0, 1]);
    flat(buf, [[-w * 0.95, bladeMid, 0.015], blade[2], blade[3]], COLORS.ocel, [0, 0, 1]);
    // Rub listu: stejné trojúhelníky s opačnou normálou.
    const end = buf.p.length;
    for (let i = end - 27; i < end; i += 9) {
      const t = [0, 1, 2].map((k) => buf.p.slice(i + 3 * k, i + 3 * k + 3));
      flat(buf, t, COLORS.ocel, [0, 0, -1]);
    }
    return buf;
  }
  // Rukojeť do tvaru D: příčka pro dlaň a dvě boční vzpěry k násadě.
  strut(buf, [-0.055, 0, 0], [0.055, 0, 0], 0.014, 0.014, 4, COLORS.rukojet, Math.PI / 4);
  for (const x of [-0.055, 0.055]) strut(buf, [x, 0, 0], [x * 0.2, shaftTop, 0], 0.01, 0.01, 4, COLORS.rukojet);
  strut(buf, [0, shaftTop, 0], [0, shaftEnd + 0.02, 0], 0.017, 0.017, 6, COLORS.drevo);
  strut(buf, [0, shaftEnd + 0.03, 0], [0, bladeTop - 0.02, 0], 0.022, 0.03, 4, COLORS.ocel, Math.PI / 4);
  // List prohnutý do lopatky: střed je o kousek dál od vyduté strany.
  const grid = [
    [
      [-w, bladeTop, 0.03],
      [0, bladeTop, -0.01],
      [w, bladeTop, 0.03],
    ],
    [
      [-w * 0.96, bladeMid, 0.025],
      [0, bladeMid, -0.015],
      [w * 0.96, bladeMid, 0.025],
    ],
  ];
  const point = [0, tip, 0];
  const faces = [
    [grid[0][0], grid[1][0], grid[1][1]],
    [grid[0][0], grid[1][1], grid[0][1]],
    [grid[0][1], grid[1][1], grid[1][2]],
    [grid[0][1], grid[1][2], grid[0][2]],
    [grid[1][0], point, grid[1][1]],
    [grid[1][1], point, grid[1][2]],
  ];
  for (const face of faces) flat(buf, face, COLORS.ocel, [0, 0, 1]);
  for (const face of faces)
    flat(
      buf,
      face.map(([x, y, z]) => [x, y, z - 0.003]),
      COLORS.ocel,
      [0, 0, -1],
    );
  return buf;
}

const BUILDERS = {
  vykop: buildPit,
  hlina: buildPile,
  zabrana: buildBarrier,
  kuzel: buildCone,
  tabule: buildSignStand,
  svetlo: buildLight,
  lopata: buildShovel,
};
const cache = new Map();

/**
 * Barevná síť dílu (`SolidBuf`); `far` vrátí zjednodušenou podobu pro vzdálenost nad 60 m. `surface`
 * (ROADWORKS_SURFACES) mění jen barvy výkopu a hlíny.
 */
export function roadworksPropBuffer(kind, far = false, surface = 'trava') {
  if (!ROADWORKS_SURFACES.includes(surface)) throw new Error('Neznámý povrch: ' + surface);
  // Barva podle povrchu se týká jen výkopu a hlíny; ostatní díly mají jednu síť.
  const variant = kind === 'vykop' || kind === 'hlina' ? surface : 'trava';
  const key = kind + (far ? '/far' : '') + '/' + variant;
  if (!cache.has(key)) {
    if (!BUILDERS[kind]) throw new Error('Neznámý díl vybavení: ' + kind);
    cache.set(key, BUILDERS[kind](far, variant));
  }
  return cache.get(key);
}

export function propTriangles(buf) {
  return buf.p.length / 9;
}

/** Trojúhelníky dílu včetně štítu tabule, který se kreslí z atlasu značek. */
export function roadworksPropTriangles(kind, far = false) {
  return propTriangles(roadworksPropBuffer(kind, far)) + (kind === 'tabule' ? TABULE.stitTrojuhelniku : 0);
}

/** Obálka vrcholů dílu: { min: [x, y, z], max: [x, y, z] }. */
export function propBounds(buf) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < buf.p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], buf.p[i + k]);
      max[k] = Math.max(max[k], buf.p[i + k]);
    }
  return { min, max };
}
