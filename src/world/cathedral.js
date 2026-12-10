import * as THREE from 'three/webgpu';
import { texture } from 'three/tsl';
import { landmarkSnow, landmarkTexture } from './landmark-materials.js';
import { isTowerTriangle } from './cathedral-tower.js';

export const cathedralTile = '-128-128.bin';
const axis = Math.hypot(31.44, 6.98);
const east = 31.44 / axis,
  south = 6.98 / axis;
// Podélná osa s míří od západního portálu k závěru. Kladné t vede k jižní kapli.
const point = (s, t, h) => [east * s - south * t, h, south * s + east * t];
export const cathedralLocal = ([x, h, z]) => [east * x + south * z, -south * x + east * z, h];
const uv = (x, y) => [x / 1536, 1 - y / 1024];
const ink = (i) => uv(1257 + i * 27, 817);
const trim = ink(0),
  light = ink(1),
  shade = ink(2),
  slate = ink(3);
const brass = ink(6),
  iron = ink(7);
const clockFaces = [
  [-24.55, -9.54, 0, -1],
  [-19.28, -4.69, 1, 0],
  [-24.42, 0.25, 0, 1],
  [-29.28, -4.66, -1, 0],
];

const wall = (s, t, ns, nt) => (x, y, d) => point(s + x * nt + ns * d, t - x * ns + nt * d, y);

// Koncové body zaměřených stěn presbytáře a boční kaple v místních souřadnicích.
const choirBays = [
  [20.51, -1.44, 23.42, -1.46],
  [24.41, -1.47, 26.63, -0.57],
  [27.46, 0.01, 28.8, 2.03],
  [29.07, 2.98, 29.05, 5.37],
  [28.85, 6.3, 27.24, 8.3],
  [26.37, 8.81, 24.09, 9.55],
  [23.09, 9.83, 20.85, 9.84],
  [20.02, 9.83, 12.85, 9.75],
  [12.71, -1.4, 20.51, -1.46],
];
const chapelBays = [
  [21.61, 11.69, 21.54, 14.1],
  [21.24, 14.88, 19.44, 16.58],
  [18.55, 16.93, 16.15, 16.88],
];

export function cathedralGeometry(pack, shell) {
  if (pack.fileHash !== 'b9ad9ff6') return null;
  const tower = pack.tower;
  // Loď z Blenderu (pack.nave, E135) nahradí všechny měřené díly mimo věž i kreslené detaily lodi.
  const nave = pack.nave;
  const positions = [],
    coords = [];
  const original = shell.getAttribute('position');
  function triangle(points, inks) {
    for (let i = 0; i < 3; i++) {
      positions.push(...points[i]);
      coords.push(...inks[i]);
    }
  }
  function quad(points, inks) {
    triangle([points[0], points[1], points[2]], [inks[0], inks[1], inks[2]]);
    triangle([points[0], points[2], points[3]], [inks[0], inks[2], inks[3]]);
  }
  function solid(points, color) {
    quad(points, [color, color, color, color]);
  }

  // Prvních 1 117 trojúhelníků ověřeného listu tvoří výhradně městský model katedrály.
  // Střechy si ponechávají i svou samostatnou síť pro fyziku.
  for (let j = 0; j < 3351; j += 3) {
    const ids = pack.i.subarray(j, j + 3);
    const points = Array.from(ids, (i) => [original.getX(i), original.getY(i), original.getZ(i)]);
    const cart = points.map(cathedralLocal);
    // Věž z Blenderu (pack.tower, E134) nahradí měřenou věž včetně pilířů a špice.
    if (isTowerTriangle(cart) ? tower : nave) continue;
    const first = ids[0] * 3;
    const across = Math.abs(pack.n[first] * east + pack.n[first + 2] * south) > 0.72 * 127;
    const roof = pack.c[first] === 23;
    const spire = cart.every((p) => p[2] >= 56.25) && cart.some((p) => p[2] > 56.28);
    triangle(
      points,
      cart.map(([s, t, h]) => {
        const along = across ? t : s;
        if (spire) return uv(920 + (across ? t + 4.7 : s + 24.4) * 18, 983 - (h - 56) * 9.7);
        if (roof) return uv(1155 + along * 9.6, 500 - Math.min(h, 45) * 10.1 - (across ? s : t) * 1.3);
        return uv(392 + 10.4 * along, 680 - h * 10.4);
      }),
    );
  }
  shell.setIndex(new THREE.BufferAttribute(pack.i.slice(3351), 1));

  // Lomený oblouk má svislé ostění a dvě kružnicová ramena. Šířky říms se měří v metrech.
  function opening(place, bottom, height, radius, kind) {
    const glyph = [70, 221, 372, 523][kind];
    const rise = Math.min(radius * 1.78, height * 0.36);
    // Krátké oblouky stačí rozdělit na čtyři úseky na každé straně, široké portály na šest.
    const segments = radius > 1.8 ? 6 : 4;
    function outline(offset, depth) {
      const r = radius + offset,
        base = bottom - offset,
        crown = rise + offset;
      const rows = [
        { w: r, h: base, y: 998 },
        { w: r, h: bottom + height - rise, y: 818 },
      ];
      for (let i = 1; i <= segments; i++) {
        const t = i / segments;
        rows.push({ w: r * (Math.sqrt(4 - 3 * t * t) - 1), h: bottom + height - rise + crown * t, y: 818 - 84 * t });
      }
      const side = (row, sign) => place(sign * row.w, row.h, depth);
      const edge = [
        ...rows.map((row) => side(row, -1)),
        ...rows
          .slice(0, -1)
          .reverse()
          .map((row) => side(row, 1)),
      ];
      return { rows, edge };
    }
    const glass = outline(0, 0.12);
    const texturePoint = (w, row) => uv(glyph + (w / radius) * 61, row.y);
    for (let i = 1; i < glass.rows.length; i++) {
      const a = glass.rows[i - 1],
        b = glass.rows[i];
      const vertices = [place(-a.w, a.h, 0.12), place(a.w, a.h, 0.12), place(b.w, b.h, 0.12), place(-b.w, b.h, 0.12)];
      const tex = [texturePoint(-a.w, a), texturePoint(a.w, a), texturePoint(b.w, b), texturePoint(-b.w, b)];
      if (i === glass.rows.length - 1) triangle(vertices.slice(0, 3), tex.slice(0, 3));
      else quad(vertices, tex);
    }
    let inner = glass.edge;
    const profiles =
      kind === 3
        ? [
            [0.09, 0.23, shade],
            [0.19, 0.37, light],
            [0.29, 0.31, trim],
            [0.42, 0.48, light],
            [0.56, 0.27, trim],
          ]
        : [
            [0.14, 0.29, light],
            [0.28, 0.1, trim],
          ];
    for (const [offset, d, color] of profiles) {
      const outer = outline(offset, d).edge;
      for (let i = 0; i < inner.length; i++) {
        const next = (i + 1) % inner.length;
        solid([inner[i], inner[next], outer[next], outer[i]], color);
      }
      inner = outer;
    }
  }

  // Větší prostřední pole má čtyřdílnou kružbu. Západní pole nízké jižní věže je slepé.
  for (const [s, t, sign, r] of nave
    ? []
    : [
        [-16.38, 17.23, 1, 1.3],
        [-7.82, 17.12, 1, 2.12],
        [0.68, 17.0, 1, 1.32],
        [8.55, 16.91, 1, 1.35],
        [-16.15, -9.33, -1, 1.36],
        [-7.7, -9.34, -1, 1.91],
        [0.71, -9.3, -1, 1.35],
        [8.23, -9.22, -1, 1.36],
      ]) {
    opening(wall(s, t, 0, sign), 3.35, 19.55, r, r > 1.8 ? 1 : 0);
  }
  function measuredWindow([a, b, c, d], base, h, r) {
    const length = Math.hypot(c - a, d - b);
    opening(
      wall((a + c) / 2, (b + d) / 2, (d - b) / length, (a - c) / length),
      base,
      h,
      Math.min(r, length * 0.405),
      0,
    );
  }
  if (!nave) {
    for (const bay of choirBays) measuredWindow(bay, 2.55, 18.2, 1.32);
    for (const bay of chapelBays) measuredWindow(bay, 2.35, 7.0, 0.96);
    opening(wall(-29.37, 4.2, -1, 0), 10.0, 14.1, 2.22, 1);
    opening(wall(-29.38, 4.2, -1, 0), -0.36, 8.32, 2.15, 3);
    opening(wall(-29.32, 12.6, -1, 0), 2.7, 7.65, 0.75, 0);
  }
  if (!tower) opening(wall(-29.32, -4.65, -1, 0), 2.8, 7.4, 0.83, 0);
  if (!nave) {
    measuredWindow([20.7, -10.98, 21.8, -10.92], 2.8, 5.8, 0.48);
    opening(wall(-5.85, 21.79, 0.734, 0.68), -0.35, 5.5, 1.05, 3);
    opening(wall(-9.52, 22.05, -0.656, 0.755), 1.24, 3.65, 0.64, 0);
    for (const s of [-11.25, -8.95, -6.6, -4.35]) opening(wall(s, -13.05, 0, -1), 0.25, 5.15, 0.55, 2);
  }

  for (const settings of clockFaces) {
    const place = wall(...settings);
    if (!tower) opening(place, 43.45, 6.66, 1.2, 2);
    const size = 2.03,
      y = 53.38;
    quad(
      [
        place(-size, y - size, 0.16),
        place(size, y - size, 0.16),
        place(size, y + size, 0.16),
        place(-size, y + size, 0.16),
      ],
      [uv(1060, 809), uv(1214, 809), uv(1214, 655), uv(1060, 655)],
    );
  }
  for (const index of tower ? [] : [0, 3]) {
    const place = wall(...clockFaces[index]);
    for (const y of [16.6, 26.7, 35.9]) opening(place, y, 1.85, 0.18, 2);
  }

  function prismFootprint(corners, height, thickness, color) {
    const bottom = corners.map(([s, t]) => point(s, t, height));
    const top = corners.map(([s, t]) => point(s, t, height + thickness));
    for (let i = 0; i < corners.length; i++) {
      const j = (i + 1) % corners.length;
      solid([bottom[i], bottom[j], top[j], top[i]], color);
      if (i > 0 && i + 1 < corners.length) triangle([top[0], top[i], top[j]], [color, color, color]);
    }
  }
  // Odkapy obíhají také vyčnívající pilíře. Rozměry líců pocházejí ze stejného městského listu.
  const towerPiers = [
    [
      [-30.6, -9.3],
      [-29.1, -10.8],
      [-27.7, -9.4],
      [-29.2, -7.9],
    ],
    [
      [-21.7, -10.8],
      [-19.4, -10.8],
      [-19.3, -9.5],
      [-21.6, -9.5],
    ],
    [
      [-30.4, -1.9],
      [-29.2, -1.9],
      [-29.2, 0.2],
      [-30.4, 0.2],
    ],
    [
      [-21.5, 0.1],
      [-19.5, 0.1],
      [-19.5, 1.2],
      [-21.4, 1.2],
    ],
  ];
  function drip(corners, levels) {
    const center = corners.reduce(([s, t], [x, z]) => [s + x / corners.length, t + z / corners.length], [0, 0]);
    const lip = corners.map(([s, t]) => [s + 0.12 * Math.sign(s - center[0]), t + 0.12 * Math.sign(t - center[1])]);
    for (const h of levels) prismFootprint(lip, h, 0.17, trim);
  }
  if (!tower) for (const corners of towerPiers) drip(corners, [5.55, 15.2, 25.6, 34.8, 42.82, 51.2]);
  for (const [s, t, depth] of nave
    ? []
    : [
        [-12.35, 17.2, 2.0],
        [-3.18, 17.04, 1.86],
        [4.4, 16.93, 1.91],
        [-12.37, -9.28, -2.02],
        [-2.9, -9.31, -2.07],
        [4.41, -9.23, -2.04],
        [12.2, -9.2, -2.05],
      ]) {
    drip(
      [
        [s - 0.7, t],
        [s + 0.7, t],
        [s + 0.7, t + depth],
        [s - 0.7, t + depth],
      ],
      [2.75, 10.1, 17.8],
    );
  }
  const rim = [
    [-29.4, -8.03],
    [-27.76, -9.64],
    [-19.12, -9.64],
    [-19.28, 0.32],
    [-29.4, 0.45],
  ];
  for (const h of tower ? [] : [5.55, 15.2, 25.6, 34.8, 42.82, 55.95])
    prismFootprint(rim, h, 0.18, h > 55 ? shade : trim);
  for (const place of tower ? [] : clockFaces.map((f) => wall(...f))) {
    const beam = (left, right, low, high, d, color) =>
      solid([place(left, low, d), place(right, low, d), place(right, high, d), place(left, high, d)], color);
    beam(-4.92, 4.92, 56.08, 56.48, 0.3, shade);
    beam(-4.84, 4.84, 57.55, 57.72, 0.26, iron);
    for (let i = -4; i <= 4; i++) beam(i * 1.12 - 0.055, i * 1.12 + 0.055, 56.46, 57.58, 0.25, iron);
  }
  // Světlý štít nad presbytářem je vidět z východní strany náměstí.
  const gable = wall(12.91, 4.14, 1, 0);
  // S modelem lodi odpadne celý štít včetně okének: model má vlastní štít s obrubou.
  const end = nave
    ? []
    : [
        [-13.08, 25.5],
        [-5.62, 33.49],
        [-5.62, 34.55],
        [0, 43.75],
        [5.5, 34.55],
        [5.5, 33.49],
        [13.3, 25.5],
      ];
  for (let i = 1; i < end.length - 1; i++) {
    const vertices = [end[0], end[i], end[i + 1]];
    triangle(
      vertices.map(([x, h]) => gable(x, h, 0.065)),
      vertices.map(([x, h]) => uv(1280 + x * 10, 614 - (h - 25) * 4)),
    );
  }
  for (const [x, h] of nave
    ? []
    : [
        [-2, 37.8],
        [1.65, 37.8],
        [2.1, 32.7],
      ]) {
    solid(
      [
        gable(x - 0.18, h, 0.09),
        gable(x + 0.18, h, 0.09),
        gable(x + 0.18, h + 0.72, 0.09),
        gable(x - 0.18, h + 0.72, 0.09),
      ],
      shade,
    );
  }
  function turned(s, t, profile, sides) {
    for (let j = 1; j < profile.length; j++) {
      const [h, r] = profile[j - 1],
        [high, r2, color] = profile[j];
      const at = (i, y, radius) =>
        point(s + radius * Math.cos((i * 2 * Math.PI) / sides), t + radius * Math.sin((i * 2 * Math.PI) / sides), y);
      for (let i = 0; i < sides; i++)
        solid([at(i, h, r), at(i + 1, h, r), at(i + 1, high, r2), at(i, high, r2)], color);
    }
  }
  function lantern(s, t, h, size) {
    const tier = (rows, n) =>
      turned(
        s,
        t,
        rows.map(([y, r, c]) => [h + y * size, r * size, c]),
        n,
      );
    tier(
      [
        [-1.55, 0.83],
        [0.42, 0.83, slate],
        [0.63, 1.0, trim],
        [0.75, 0.87, slate],
      ],
      8,
    );
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      turned(
        s + 0.71 * size * Math.cos(angle),
        t + 0.71 * size * Math.sin(angle),
        [
          [h + 0.7 * size, 0.096 * size],
          [h + 2.07 * size, 0.09 * size, iron],
        ],
        6,
      );
    }
    tier(
      [
        [2.04, 0.84],
        [2.26, 0.94, slate],
        [2.76, 0.63, slate],
        [5.8, 0.065, slate],
        [6.02, 0.11, brass],
        [6.72, 0.014, iron],
      ],
      8,
    );
  }
  // Baldachýn nad hlavním portálem a kamenná konzola pod ním.
  const west = wall(-29.38, 4.2, -1, 0);
  function canopy(y, r, h) {
    const corners = [west(-r, y, 0.18), west(r, y, 0.18), west(r * 0.7, y, 0.76), west(-r * 0.7, y, 0.76)];
    solid(corners, trim);
    for (let i = 0; i < 4; i++)
      triangle([corners[i], corners[(i + 1) % 4], west(0, y + h, 0.39)], [light, light, trim]);
  }
  if (!nave) {
    canopy(9.93, 0.59, 0.61);
    canopy(8.64, 0.43, -0.32);
    lantern(-3, 4.17, 43.77, 1.02);
    lantern(20.5, 4.12, 32.53, 0.82);
  }
  if (!tower)
    turned(
      -24.39,
      -4.72,
      [
        [100.47, 0.095],
        [100.74, 0.145, brass],
        [100.94, 0.05, brass],
        [101.51, 0.012, brass],
      ],
      10,
    );

  function dormer(s, t, sign, h, size) {
    const place = wall(s, t, 0, sign);
    const a = place(-size, h, 0),
      b = place(size, h, 0),
      c = place(0, h + size * 1.7, 0),
      ridge = place(0, h + size * 2.1, -size * 2);
    triangle([a, b, c], [iron, iron, iron]);
    triangle([a, c, ridge], [slate, slate, slate]);
    triangle([c, b, ridge], [slate, slate, slate]);
  }
  for (const s of nave ? [] : [-16.4, -8, 0.4, 8.6]) {
    dormer(s, 13.3, 1, 29.25, 0.65);
    dormer(s, -5.9, -1, 29.1, 0.65);
    dormer(s, 8.63, 1, 36.45, 0.39);
    dormer(s, -0.4, -1, 36.2, 0.39);
  }
  // Modely leží na konci geometrie: nejdřív věž, potom loď.
  for (const model of [tower, nave]) {
    if (!model) continue;
    for (let i = 0; i < model.p.length; i += 3) positions.push(...point(model.p[i], model.p[i + 1], model.p[i + 2]));
    for (const v of model.uv) coords.push(v);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function cathedralMaterial() {
  const map = landmarkTexture(new URL('./cathedral.svg', import.meta.url).href);
  const material = new THREE.MeshStandardNodeMaterial({ map, side: THREE.DoubleSide, roughness: 0.86 });
  const painted = texture(map);
  material.colorNode = landmarkSnow(painted.rgb, painted.a);
  return material;
}

// Čtyři ciferníky sdílejí jednu geometrii ručiček a aktualizují se jednou za herní minutu.
export function cathedralHands() {
  const places = clockFaces.map((f) => wall(...f));
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.Float32BufferAttribute(new Float32Array(4 * 2 * 6 * 3), 3).setUsage(
    THREE.DynamicDrawUsage,
  );
  geometry.setAttribute('position', positions);
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute(Array.from({ length: positions.count }, () => brass).flat(), 2),
  );
  let previous = -1;
  function setTime(hour) {
    const minute = Math.floor(hour * 60 + 1e-8);
    if (minute === previous) return;
    previous = minute;
    let index = 0;
    for (const place of places) {
      for (const [angle, length, width, d] of [
        [(minute * Math.PI) / 360, 1.09, 0.095, 0.19],
        [(minute * Math.PI) / 30, 1.61, 0.068, 0.22],
      ]) {
        for (const [x, y] of [
          [0, -0.21],
          [width, length * 0.39],
          [0, length],
          [0, length],
          [-width, length * 0.39],
          [0, -0.21],
        ]) {
          const across = x * Math.cos(angle) + y * Math.sin(angle),
            up = y * Math.cos(angle) - x * Math.sin(angle);
          positions.setXYZ(index++, ...place(across, 53.38 + up, d));
        }
      }
    }
    positions.needsUpdate = true;
  }
  setTime(0);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += 2;
  return { geometry, setTime };
}
