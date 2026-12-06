import * as THREE from 'three/webgpu';
import { attribute, texture, uv, vec2 } from 'three/tsl';

const SYMBOL = 128;
// Průhledný okraj při filtrování z dálky odděluje sousední symboly.
const MARGIN = 16;
const CELL = SYMBOL + 2 * MARGIN;
const atlases = new WeakMap();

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
  const red = '#c31c22',
    white = '#fdfcf5';
  if (kind === 'stop') {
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
