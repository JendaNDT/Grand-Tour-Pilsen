// Ortografické pohledy na čtyři vlastní modely přes horní polovinu osmistěnu.
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { Vector3, Color } from 'three/webgpu';
import { TREE_FRAME, TREE_PIVOT, TREE_TYPES, SEASON_TINT, treeModel } from '../src/world/tree-models.js';
import { leafEdge, leafKept, leafTone, sampleLeaf } from '../src/world/leaf-pattern.js';

// Pohled se kreslí ve čtyřnásobném rozlišení a zprůměruje, aby okraj z listů neblikal.
const tile = 64,
  fine = 4,
  frame = tile * fine,
  grid = 5,
  width = grid * tile * TREE_TYPES.length,
  height = grid * tile * 4;
const pixels = Buffer.alloc(height * (width * 4 + 1));
const up = new Vector3(0, 1, 0),
  c = new Color();
const edge = (a, b, x, y) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
function bake(geo, type, season, ix, iy) {
  const u = (2 * ix) / (grid - 1) - 1,
    v = (2 * iy) / (grid - 1) - 1;
  const x = (u + v) * 0.5,
    z = (u - v) * 0.5;
  const dir = new Vector3(x, 1 - Math.abs(x) - Math.abs(z), z).normalize();
  const right = dir.y > 0.999 ? new Vector3(1, 0, 0) : up.clone().cross(dir).normalize();
  const top = dir.clone().cross(right);
  const depth = new Float32Array(frame * frame).fill(-Infinity),
    drawn = new Float32Array(frame * frame * 4);
  const { position, normal, color, foliage, leafPattern } = geo.attributes;
  const leafSample = [0, 0, 0];
  const bounds = new Vector3(),
    points = [];
  for (let k = 0; k < position.count; k++) {
    bounds.fromBufferAttribute(position, k);
    bounds.y -= TREE_PIVOT;
    points.push({
      x: frame * (0.5 + right.dot(bounds) / TREE_FRAME),
      y: frame * (0.5 + top.dot(bounds) / TREE_FRAME),
      d: dir.dot(bounds),
    });
  }
  for (let i = 0; i < points.length; i += 3) {
    const green = foliage.getX(i) === 1,
      leaf = green && type !== 1;
    if (leaf && season === 3) continue;
    const a = points[i],
      b = points[i + 1],
      d = points[i + 2],
      area = edge(a, b, d.x, d.y);
    // Olistěné větvičky opadavých stromů jsou vidět z obou stran, ostatní plochy jen zvenku.
    if (leaf ? Math.abs(area) < 1e-5 : area < 1e-5) continue;
    const tint = leaf ? SEASON_TINT[season] : SEASON_TINT[1];
    const r0 = color.getX(i),
      g0 = color.getY(i),
      b0 = color.getZ(i);
    const r1 = color.getX(i + 1),
      g1 = color.getY(i + 1),
      b1 = color.getZ(i + 1);
    const r2 = color.getX(i + 2),
      g2 = color.getY(i + 2),
      b2 = color.getZ(i + 2);
    const mixed = (attribute, get, w, h, u) =>
      w * attribute[get](i) + h * attribute[get](i + 1) + u * attribute[get](i + 2);
    const nx0 = normal.getX(i),
      ny0 = normal.getY(i);
    const nx1 = normal.getX(i + 1),
      ny1 = normal.getY(i + 1);
    const nx2 = normal.getX(i + 2),
      ny2 = normal.getY(i + 2);
    for (
      let row = Math.max(0, Math.floor(Math.min(a.y, b.y, d.y)));
      row < Math.min(frame, Math.ceil(Math.max(a.y, b.y, d.y)));
      row++
    ) {
      for (
        let col = Math.max(0, Math.floor(Math.min(a.x, b.x, d.x)));
        col < Math.min(frame, Math.ceil(Math.max(a.x, b.x, d.x)));
        col++
      ) {
        const w = edge(b, d, col + 0.5, row + 0.5) / area,
          h = edge(d, a, col + 0.5, row + 0.5) / area,
          u = 1 - w - h;
        if (w < 0 || h < 0 || u < 0) continue;
        const distance = w * a.d + h * b.d + u * d.d,
          k = row * frame + col;
        if (distance < depth[k]) continue;
        const ny = w * ny0 + h * ny1 + u * ny2;
        const nx = w * nx0 + h * nx1 + u * nx2;
        let tone = [1, 1, 1];
        if (green) {
          // Stejný okraj a kresba listů jako u blízkých stromů (foliageNodes ve vegetation.js).
          const rim = leafEdge(mixed(leafPattern, 'getZ', w, h, u), mixed(leafPattern, 'getW', w, h, u));
          sampleLeaf(mixed(leafPattern, 'getX', w, h, u), mixed(leafPattern, 'getY', w, h, u), leafSample);
          if (!leafKept(leafSample[1], rim)) continue;
          tone = leafTone(...leafSample);
        }
        depth[k] = distance;
        const shade = 0.72 + 0.3 * Math.max(0, ny * 0.8 + nx * 0.35);
        drawn[k * 4] = (w * r0 + h * r1 + u * r2) * shade * tint[0] * tone[0];
        drawn[k * 4 + 1] = (w * g0 + h * g1 + u * g2) * shade * tint[1] * tone[1];
        drawn[k * 4 + 2] = (w * b0 + h * b1 + u * b2) * shade * tint[2] * tone[2];
        drawn[k * 4 + 3] = 1;
      }
    }
  }
  store(drawn, type * grid + ix, season * grid + iy);
}

// Zmenší pohled do políčka atlasu. Prázdné body dostanou průměrnou barvu stromu, aby při zmenšování
// v dálce neztmavl okraj koruny.
function store(drawn, column, line) {
  const mean = [0, 0, 0, 0];
  for (let k = 0; k < drawn.length; k++) mean[k % 4] += drawn[k];
  for (let row = 0; row < tile; row++)
    for (let col = 0; col < tile; col++) {
      const sum = [0, 0, 0, 0];
      for (let j = 0; j < fine; j++)
        for (let i = 0; i < fine; i++) {
          const k = ((row * fine + j) * frame + col * fine + i) * 4;
          for (let n = 0; n < 4; n++) sum[n] += drawn[k + n];
        }
      const [r, g, b, count] = sum[3] ? sum : mean;
      c.setRGB(r / count, g / count, b / count).convertLinearToSRGB();
      const offset = (height - 1 - (line * tile + row)) * (width * 4 + 1) + 1 + 4 * (column * tile + col);
      pixels[offset] = Math.round(255 * Math.min(1, c.r));
      pixels[offset + 1] = Math.round(255 * Math.min(1, c.g));
      pixels[offset + 2] = Math.round(255 * Math.min(1, c.b));
      pixels[offset + 3] = Math.round((255 * sum[3]) / (fine * fine));
    }
}
for (let type = 0; type < TREE_TYPES.length; type++) {
  const geo = treeModel(type);
  for (let season = 0; season < 4; season++)
    for (let iy = 0; iy < grid; iy++) for (let ix = 0; ix < grid; ix++) bake(geo, type, season, ix, iy);
  geo.dispose();
}
function chunk(name, data) {
  const payload = Buffer.concat([Buffer.from(name), data]),
    length = Buffer.alloc(4),
    sum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(payload));
  return Buffer.concat([length, payload, sum]);
}
const output = process.argv[2];
if (!output) throw Error('Zadejte cestu k výslednému atlasu PNG.');
const hdr = Buffer.alloc(13);
hdr.writeUInt32BE(width);
hdr.writeUInt32BE(height, 4);
hdr[8] = 8;
hdr[9] = 6;
await mkdir(dirname(output), { recursive: true });
await writeFile(
  output,
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', hdr),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]),
);
