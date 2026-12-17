import * as THREE from 'three/webgpu';
import { attribute, texture, uv, vec2 } from 'three/tsl';

const SYMBOL = 128;
// Průhledný okraj při filtrování z dálky odděluje sousední symboly.
const MARGIN = 16;
const CELL = SYMBOL + 2 * MARGIN;
const atlases = new WeakMap();
const RED = '#c31c22',
  WHITE = '#fdfcf5',
  BLACK = '#181818';

/** Rovnostranný trojúhelník špičkou nahoru se stranou `side`, zmenšený od těžiště o `inset` px. */
function warningTriangle(side, inset) {
  const top = 4,
    height = (side * Math.sqrt(3)) / 2;
  const cy = top + (2 * height) / 3;
  const scale = (side / (2 * Math.sqrt(3)) - inset) / (side / (2 * Math.sqrt(3)));
  return [
    [64, top],
    [64 + side / 2, top + height],
    [64 - side / 2, top + height],
  ].map(([x, y]) => [64 + (x - 64) * scale, cy + (y - cy) * scale]);
}

/**
 * Výstražná značka A15 „Práce na silnici“: červený okraj, bílé pole a černý dělník s lopatou
 * u hromady. Vlastní kresba podle vzhledu české značky v souřadnicích symbolu 128 × 128 px.
 */
export const A15_SHAPES = Object.freeze([
  { fill: RED, poly: warningTriangle(122, 0) },
  { fill: WHITE, poly: warningTriangle(122, 10) },
  // Hromada hlíny vlevo dole.
  {
    fill: BLACK,
    poly: Array.from({ length: 9 }, (_, i) => {
      const a = (Math.PI * i) / 8;
      return [42 - Math.cos(a) * 16, 99 - Math.sin(a) * 10];
    }),
  },
  // Nohy, trup a paže dělníka skloněného k hromadě.
  {
    stroke: BLACK,
    width: 6,
    line: [
      [82, 97],
      [74, 76],
      [67, 86],
      [66, 97],
    ],
  },
  {
    stroke: BLACK,
    width: 7,
    line: [
      [74, 76],
      [65, 59],
    ],
  },
  {
    stroke: BLACK,
    width: 5,
    line: [
      [65, 60],
      [59, 67],
      [51, 71],
    ],
  },
  { fill: BLACK, circle: [61, 51, 6] },
  // Násada a list lopaty zabořený do hromady.
  {
    stroke: BLACK,
    width: 3.5,
    line: [
      [61, 59],
      [38, 90],
    ],
  },
  {
    fill: BLACK,
    poly: [
      [42, 86],
      [34, 84],
      [30, 94],
      [38, 97],
    ],
  },
]);

function insidePolygon(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function nearLine(line, width, x, y) {
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i],
      [bx, by] = line[i + 1];
    const dx = bx - ax,
      dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) <= width / 2) return true;
  }
  return false;
}

/** Barva kresby v bodě symbolu (px), nebo null, kde je symbol průhledný. */
export function signShapeColorAt(shapes, x, y) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i];
    if (shape.poly && insidePolygon(shape.poly, x, y)) return shape.fill;
    if (shape.circle && Math.hypot(x - shape.circle[0], y - shape.circle[1]) <= shape.circle[2]) return shape.fill;
    if (shape.line && nearLine(shape.line, shape.width, x, y)) return shape.stroke;
  }
  return null;
}

function paintShapes(g, shapes) {
  for (const shape of shapes) {
    g.beginPath();
    if (shape.circle) g.arc(shape.circle[0], shape.circle[1], shape.circle[2], 0, Math.PI * 2);
    const pts = shape.poly ?? shape.line ?? [];
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (shape.line) {
      g.lineWidth = shape.width;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.strokeStyle = shape.stroke;
      g.stroke();
    } else {
      g.closePath();
      g.fillStyle = shape.fill;
      g.fill();
    }
  }
}

function paintSign(g, kind, speed) {
  const path = (pts, fill) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  const circle = (radius, color) => {
    g.beginPath();
    g.arc(64, 64, radius, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
  };
  const text = (s, size, color) => {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `bold ${size}px Arial, sans-serif`;
    g.fillStyle = color;
    g.fillText(s, 64, 66);
  };
  const red = RED,
    white = WHITE;
  if (kind === 'prace') paintShapes(g, A15_SHAPES);
  else if (kind === 'stop') {
    const octagon = (r) =>
      Array.from({ length: 8 }, (_, i) => {
        const a = (Math.PI * (i + 0.5)) / 4;
        return [64 + Math.sin(a) * r, 64 + Math.cos(a) * r];
      });
    path(octagon(64), white);
    path(octagon(59), red);
    text('STOP', 33, white);
  } else if (kind === 'yield') {
    path(
      [
        [3, 19],
        [125, 19],
        [64, 123],
      ],
      red,
    );
    path(
      [
        [20, 30],
        [108, 30],
        [64, 104],
      ],
      white,
    );
  } else if (kind === 'priority') {
    path(
      [
        [64, 4],
        [124, 64],
        [64, 124],
        [4, 64],
      ],
      '#353535',
    );
    path(
      [
        [64, 8],
        [120, 64],
        [64, 120],
        [8, 64],
      ],
      white,
    );
    path(
      [
        [64, 20],
        [108, 64],
        [64, 108],
        [20, 64],
      ],
      '#efc330',
    );
  } else if (kind === 'oneway') {
    path(
      [
        [10, 10],
        [118, 10],
        [118, 118],
        [10, 118],
      ],
      white,
    );
    path(
      [
        [15, 15],
        [113, 15],
        [113, 113],
        [15, 113],
      ],
      '#1d57a3',
    );
    path(
      [
        [64, 23],
        [92, 59],
        [74, 59],
        [74, 102],
        [54, 102],
        [54, 59],
        [36, 59],
      ],
      white,
    );
  } else {
    circle(62, white);
    circle(58, red);
    if (kind === 'noEntry')
      path(
        [
          [19, 53],
          [109, 53],
          [109, 75],
          [19, 75],
        ],
        white,
      );
    else circle(44, white);
    if (kind === 'speed') text(String(speed), speed >= 100 ? 34 : 43, '#181818');
  }
}

function symbolKey({ kind, speed }) {
  return kind === 'speed' ? 'speed/' + speed : kind;
}

export function trafficSignAtlas(world) {
  if (atlases.has(world)) return atlases.get(world);
  const symbols = new Map();
  for (const { signs } of world.traffic.chunks.values()) for (const sign of signs) symbols.set(symbolKey(sign), sign);
  // Tabule A15 pracovních míst (E146) nemá v datech dopravních značek žádný výskyt.
  symbols.set('prace', { kind: 'prace' });
  const columns = Math.ceil(Math.sqrt(symbols.size));
  const rows = Math.ceil(symbols.size / columns);
  const canvas = document.createElement('canvas');
  canvas.width = columns * CELL;
  canvas.height = rows * CELL;
  const g = canvas.getContext('2d');
  const offsets = new Map();
  for (const [key, sign] of symbols) {
    const index = offsets.size;
    const x = (index % columns) * CELL + MARGIN;
    const y = Math.floor(index / columns) * CELL + MARGIN;
    g.save();
    g.translate(x, y);
    paintSign(g, sign.kind, sign.speed);
    g.restore();
    // Canvas má počátek nahoře, UV souřadnice textury ho mají dole.
    offsets.set(key, [x / canvas.width, 1 - (y + SYMBOL) / canvas.height]);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicNodeMaterial({ map, alphaTest: 0.45 });
  const offset = attribute('signOffset', 'vec2');
  material.colorNode = texture(
    map,
    uv()
      .mul(vec2(SYMBOL / canvas.width, SYMBOL / canvas.height))
      .add(offset),
  );
  const fragments = new Map();
  const atlas = {
    batch(signs) {
      const geometry = new THREE.PlaneGeometry(1, 1);
      const offsetsBySign = new Float32Array(signs.length * 2);
      signs.forEach((sign, i) => offsetsBySign.set(offsets.get(symbolKey(sign)), 2 * i));
      geometry.setAttribute('signOffset', new THREE.InstancedBufferAttribute(offsetsBySign, 2));
      return new THREE.InstancedMesh(geometry, material, signs.length);
    },
    fragment(sign) {
      const key = symbolKey(sign);
      if (!fragments.has(key)) {
        const geometry = new THREE.PlaneGeometry(1, 1);
        const offset = offsets.get(key);
        geometry.setAttribute(
          'signOffset',
          new THREE.Float32BufferAttribute([...offset, ...offset, ...offset, ...offset], 2),
        );
        fragments.set(key, geometry);
      }
      return new THREE.Mesh(fragments.get(key), material);
    },
  };
  atlases.set(world, atlas);
  return atlas;
}
