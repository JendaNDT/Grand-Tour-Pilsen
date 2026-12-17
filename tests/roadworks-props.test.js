import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HLINA,
  KUZEL,
  LOPATA,
  ROADWORKS_PROP_CAPS,
  ROADWORKS_PROP_KINDS,
  SVETLO,
  TABULE,
  VYKOP,
  ZABRANA,
  propBounds,
  roadworksPropBuffer,
  roadworksPropTriangles,
} from '../src/world/roadworks-props.js';
import { A15_SHAPES, signShapeColorAt, trafficSignAtlas } from '../src/world/traffic-sign-atlas.js';

const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual.toFixed(3)} místo ${expected}`);

function triangles(buf) {
  const out = [];
  for (let i = 0; i < buf.p.length; i += 9) {
    const pts = [0, 1, 2].map((k) => buf.p.slice(i + 3 * k, i + 3 * k + 3));
    const normals = [0, 1, 2].map((k) => buf.n.slice(i + 3 * k, i + 3 * k + 3));
    const colors = [0, 1, 2].map((k) => buf.c.slice(i + 3 * k, i + 3 * k + 3));
    out.push({ pts, normals, colors });
  }
  return out;
}

const sameColor = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
const isOrange = (c) => c[0] > 0.6 && c[1] < 0.2 && c[2] < 0.1;
const isWhite = (c) => c[0] > 0.8 && c[1] > 0.8 && c[2] > 0.7;
const isRed = (c) => c[0] > 0.45 && c[1] < 0.05 && c[2] < 0.05;

test('E146 – vybavení drží stropy trojúhelníků a zjednodušená podoba nejvýš polovinu', () => {
  assert.deepEqual(ROADWORKS_PROP_KINDS, ['vykop', 'hlina', 'zabrana', 'kuzel', 'tabule', 'svetlo', 'lopata']);
  for (const kind of ROADWORKS_PROP_KINDS) {
    const full = roadworksPropTriangles(kind),
      far = roadworksPropTriangles(kind, true);
    assert.ok(full <= ROADWORKS_PROP_CAPS[kind], `${kind}: ${full} > ${ROADWORKS_PROP_CAPS[kind]}`);
    assert.ok(full >= ROADWORKS_PROP_CAPS[kind] / 2, `${kind}: plná podoba je zbytečně hrubá (${full})`);
    assert.ok(far * 2 <= full, `${kind}: zjednodušená podoba má ${far} z ${full}`);
    assert.ok(far >= 2, kind);
  }
  // Štít tabule se kreslí z atlasu značek dvěma trojúhelníky a do stropu se započítá.
  assert.equal(roadworksPropTriangles('tabule') - roadworksPropBuffer('tabule').p.length / 9, TABULE.stitTrojuhelniku);
  assert.equal(roadworksPropBuffer('kuzel'), roadworksPropBuffer('kuzel'), 'síť se staví jednou');
  assert.throws(() => roadworksPropBuffer('jerab'), /Neznámý díl/);
});

test('E146 – normály jsou jednotkové a líc trojúhelníků míří ve směru normál', () => {
  for (const kind of ROADWORKS_PROP_KINDS)
    for (const far of [false, true]) {
      const buf = roadworksPropBuffer(kind, far);
      assert.equal(buf.p.length, buf.n.length);
      assert.equal(buf.p.length, buf.c.length);
      for (const { pts, normals } of triangles(buf)) {
        const [a, b, c] = pts;
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
          v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        assert.ok(Math.hypot(...face) > 1e-9, `${kind}: zdegenerovaný trojúhelník`);
        for (const n of normals) {
          near(Math.hypot(...n), 1, 1e-5, `${kind}: délka normály`);
          assert.ok(
            face[0] * n[0] + face[1] * n[1] + face[2] * n[2] > 0,
            `${kind}${far ? ' daleko' : ''}: obrácený líc`,
          );
        }
      }
    }
  // Kužel a hromada hlíny jsou plné tvary: všechny plochy míří od svislé osy nebo nahoru.
  for (const kind of ['kuzel', 'hlina'])
    for (const { pts, normals } of triangles(roadworksPropBuffer(kind))) {
      const cx = (pts[0][0] + pts[1][0] + pts[2][0]) / 3,
        cz = (pts[0][2] + pts[1][2] + pts[2][2]) / 3;
      const n = normals[0];
      assert.ok(n[0] * cx + n[2] * cz > -1e-6 || n[1] > 0.99, `${kind}: plocha míří dovnitř`);
    }
});

test('E146 – rozměry dílů odpovídají tabulce zadání', () => {
  const pit = propBounds(roadworksPropBuffer('vykop'));
  near(pit.max[0] - pit.min[0], VYKOP.sirka, 0.01, 'výkop šířka');
  near(pit.max[2] - pit.min[2], VYKOP.delka, 0.01, 'výkop délka');
  assert.ok(pit.max[1] <= 0.1 && pit.min[1] >= -0.05, 'výkop leží těsně nad terénem');
  assert.equal(VYKOP.delka, 2.4);
  assert.equal(VYKOP.sirka, 1.0);

  const pile = propBounds(roadworksPropBuffer('hlina'));
  near(pile.max[0] - pile.min[0], HLINA.sirka, 0.06, 'hlína šířka');
  near(pile.max[2] - pile.min[2], HLINA.delka, 0.08, 'hlína délka');
  near(pile.max[1], HLINA.vyska, 0.01, 'hlína výška');
  assert.ok(pile.max[0] - pile.min[0] <= HLINA.sirka && pile.max[2] - pile.min[2] <= HLINA.delka);
  assert.deepEqual([HLINA.delka, HLINA.sirka, HLINA.vyska], [1.4, 0.8, 0.5]);

  const barrier = roadworksPropBuffer('zabrana');
  const bb = propBounds(barrier);
  near(bb.max[2] - bb.min[2], 1.3, 1e-6, 'zábrana délka');
  near(bb.max[1], ZABRANA.horni, 1e-6, 'zábrana horní hrana');
  assert.equal(bb.min[1], 0);
  // Deska má z obou stran červené i bílé díly ve výšce uzavírek (0,28–0,88 m).
  const boardColors = triangles(barrier)
    .filter(({ normals }) => Math.abs(normals[0][0]) > 0.99)
    .filter(({ pts }) => pts.every(([, y]) => y >= ZABRANA.spodni - 1e-6))
    .map(({ colors }) => colors[0]);
  assert.ok(boardColors.filter(isRed).length >= 8 && boardColors.filter(isWhite).length >= 8);
  // Dvě nožky stojí na zemi.
  const feet = new Set();
  for (const { pts } of triangles(barrier)) for (const [, y, z] of pts) if (y === 0) feet.add(Math.sign(z));
  assert.deepEqual([...feet].sort(), [-1, 1]);

  const sign = roadworksPropBuffer('tabule');
  const sb = propBounds(sign);
  near(sb.max[0] - sb.min[0], TABULE.strana, 1e-6, 'tabule strana');
  near(sb.max[1], TABULE.spodni + (TABULE.strana * Math.sqrt(3)) / 2, 1e-6, 'tabule špička');
  assert.ok(sb.min[1] <= 0.001, 'stojan stojí na zemi');
  assert.ok(sb.min[2] < -0.4, 'zadní vzpěra sklopného stojanu');
  const plate = triangles(sign).find(({ normals }) => normals[0][2] < -0.99);
  near(Math.min(...plate.pts.map(([, y]) => y)), 0.4, 1e-6, 'spodní hrana tabule');

  const light = propBounds(roadworksPropBuffer('svetlo'));
  near(light.min[1], 0, 1e-6, 'světlo sedí na hraně');
  near(light.max[2] - light.min[2], 2 * SVETLO.polomer * Math.sin((2 * Math.PI) / 5), 1e-6, 'světlo průměr');

  const shovel = roadworksPropBuffer('lopata');
  const lb = propBounds(shovel);
  near(lb.max[1], LOPATA.horni, 0.005, 'horní hrana rukojeti');
  near(lb.min[1], LOPATA.spicka, 1e-6, 'špička listu');
  near(LOPATA.horni - (LOPATA.spicka + LOPATA.list + 0.07), 1.1, 1e-9, 'násada s rukojetí');
  // Levá ruka drží násadu 0,45 m pod rukojetí: v té výšce je jen dřevo násady.
  const atLeftHand = triangles(shovel).filter(({ pts }) => {
    const ys = pts.map(([, y]) => y);
    return Math.min(...ys) < LOPATA.leva && Math.max(...ys) > LOPATA.leva;
  });
  assert.ok(atLeftHand.length >= 6);
  for (const { pts, colors } of atLeftHand) {
    assert.ok(pts.every(([x, , z]) => Math.hypot(x, z) < 0.02));
    assert.ok(sameColor(colors[0], atLeftHand[0].colors[0]));
  }
  const blade = triangles(shovel).filter(({ pts }) => pts.every(([, y]) => y <= LOPATA.spicka + LOPATA.list + 1e-6));
  assert.ok(blade.length >= 12);
  const metal = blade[0].colors[0];
  assert.ok(Math.abs(metal[0] - metal[2]) < 0.05, 'kovový list je šedý');
});

test('E146 – kužel stojí na černé čtvercové patce a má dva bílé pruhy', () => {
  const cone = triangles(roadworksPropBuffer('kuzel'));
  const plate = cone.filter(({ colors }) => colors[0].every((v) => v < 0.02));
  assert.equal(plate.length, 2, 'patka je jeden čtverec');
  const plateY = plate[0].pts[0][1];
  assert.ok(plate.every(({ pts }) => pts.every(([, y]) => y === plateY)));
  assert.ok(plateY > 0 && plateY <= 0.03, 'patka leží na zemi');
  const half = Math.max(...plate.flatMap(({ pts }) => pts.map(([x]) => Math.abs(x))));
  near(2 * half, KUZEL.patka, 1e-6, 'patka');
  const body = cone.filter((t) => !plate.includes(t));
  const bodyPoints = body.flatMap(({ pts }) => pts);
  const lowest = Math.min(...bodyPoints.map(([, y]) => y));
  near(lowest, plateY, 1e-9, 'tělo začíná na patce');
  const baseRadius = Math.max(...bodyPoints.filter(([, y]) => y === lowest).map(([x, , z]) => Math.hypot(x, z)));
  assert.ok(baseRadius < half, 'tělo se vejde na patku');
  const apex = bodyPoints.reduce((a, b) => (b[1] > a[1] ? b : a));
  near(apex[1], KUZEL.vyska, 1e-9, 'výška kužele');
  near(Math.hypot(apex[0], apex[2]), 0, 1e-9, 'špička nad středem patky');
  // Pruhy: barvy pásů zdola nahoru jsou oranžová, bílá, oranžová, bílá, oranžová.
  const bands = [];
  for (const { pts, colors } of body) {
    const mid = (Math.min(...pts.map(([, y]) => y)) + Math.max(...pts.map(([, y]) => y))) / 2;
    const name = isOrange(colors[0]) ? 'o' : isWhite(colors[0]) ? 'b' : '?';
    bands.push([mid, name]);
  }
  bands.sort((a, b) => a[0] - b[0]);
  const order = bands.map(([, name]) => name).filter((name, i, all) => name !== all[i - 1]);
  assert.deepEqual(order, ['o', 'b', 'o', 'b', 'o']);
  // Bílé plochy leží přesně ve výškách pruhů.
  for (const { pts, colors } of body)
    if (isWhite(colors[0])) {
      const ys = pts.map(([, y]) => y);
      assert.ok(KUZEL.pruhy.some(([a, b]) => Math.min(...ys) >= a - 1e-9 && Math.max(...ys) <= b + 1e-9));
    }
});

test('E146 – tabule A15 má červený okraj, bílé pole a černý piktogram', () => {
  const red = A15_SHAPES[0].fill,
    white = A15_SHAPES[1].fill;
  assert.equal(red, '#c31c22');
  assert.equal(white, '#fdfcf5');
  const at = (x, y) => signShapeColorAt(A15_SHAPES, x, y);
  // Okraj kolem dokola: u každé strany trojúhelníku je červená.
  assert.equal(at(64, 106), red, 'spodní okraj');
  assert.equal(at(64, 12), red, 'u špičky');
  assert.equal(at(30, 70), red, 'levá strana');
  assert.equal(at(98, 70), red, 'pravá strana');
  // Bílé pole nad hlavou dělníka a vedle jeho nohou.
  assert.equal(at(64, 36), white);
  assert.equal(at(95, 95), white);
  assert.equal(at(40, 75), white);
  // Piktogram: hlava, trup, nohy, násada a hromada.
  for (const [x, y] of [
    [61, 51],
    [70, 68],
    [82, 96],
    [50, 73],
    [42, 95],
  ])
    assert.equal(at(x, y), '#181818', `bod ${x}, ${y}`);
  // Mimo trojúhelník je symbol průhledný.
  assert.equal(at(4, 6), null);
  assert.equal(at(124, 6), null);
  assert.equal(at(64, 125), null);
  // Plocha: okraj tvoří zhruba třetinu trojúhelníku, piktogram nevybočí z bílého pole.
  let redCount = 0,
    whiteCount = 0,
    blackCount = 0;
  for (let y = 0.5; y < 128; y++)
    for (let x = 0.5; x < 128; x++) {
      const color = at(x, y);
      if (color === red) redCount++;
      else if (color === white) whiteCount++;
      else if (color) {
        blackCount++;
        assert.ok(signShapeColorAt(A15_SHAPES.slice(0, 2), x, y) === white, `piktogram na okraji v ${x}, ${y}`);
      }
    }
  assert.ok(redCount > 0.3 * (redCount + whiteCount + blackCount) && redCount < 0.6 * (redCount + whiteCount));
  assert.ok(blackCount > 0.12 * (whiteCount + blackCount) && blackCount < 0.45 * (whiteCount + blackCount));
  // Rozměr štítu ve hře odpovídá symbolu: základna trojúhelníku je 0,4 m nad zemí.
  const base = Math.max(...A15_SHAPES[0].poly.map(([, y]) => y));
  const side = Math.max(...A15_SHAPES[0].poly.map(([x]) => x)) - Math.min(...A15_SHAPES[0].poly.map(([x]) => x));
  const metersPerPx = TABULE.stit.velikost / 128;
  near(side * metersPerPx, TABULE.strana, 1e-9, 'strana štítu');
  near(TABULE.stit.y + TABULE.stit.velikost / 2 - base * metersPerPx, TABULE.spodni, 1e-9, 'spodní hrana štítu');
});

test('E146 – atlas značek obsahuje tabuli A15 i bez dopravních značek v datech', () => {
  const calls = [];
  const context = new Proxy(
    {},
    {
      get: (target, name) =>
        name in target ? target[name] : (...args) => calls.push([name, ...args.map((a) => String(a))]),
      set: (target, name, value) => {
        calls.push(['set', name, String(value)]);
        return true;
      },
    },
  );
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
  try {
    const atlas = trafficSignAtlas({ traffic: { chunks: new Map() } });
    assert.ok(atlas.fragment({ kind: 'prace' }).geometry.getAttribute('signOffset'));
  } finally {
    globalThis.document = previous;
  }
  const fills = calls.filter(([name, prop]) => name === 'set' && prop === 'fillStyle').map(([, , v]) => v);
  assert.deepEqual([...new Set(fills)], ['#c31c22', '#fdfcf5', '#181818']);
  assert.ok(calls.some(([name]) => name === 'stroke'));
  assert.ok(calls.some(([name]) => name === 'arc'));
});
