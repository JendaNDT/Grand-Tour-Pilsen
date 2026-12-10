import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { assetFingerprint, loadCathedralTower, parsePack } from '../src/data.js';
import { cathedralGeometry, cathedralLocal, cathedralTile } from '../src/world/cathedral.js';
import {
  CATHEDRAL_TOWER_URL,
  TOWER_BOUNDS,
  cathedralTowerModel,
  cathedralTowerWanted,
  isTowerTriangle,
} from '../src/world/cathedral-tower.js';
import { parseGlb } from '../src/util/glb.js';

const raw = readFileSync('public/' + CATHEDRAL_TOWER_URL);
const tower = cathedralTowerModel(raw);
const tileBytes = readFileSync('public/detail/city/' + cathedralTile);

// Měřený list katedrály se stejnou přípravou jako v heritage.js.
function cathedralTileData(model) {
  const bytes = tileBytes.buffer.slice(tileBytes.byteOffset, tileBytes.byteOffset + tileBytes.byteLength);
  const pack = parsePack(bytes);
  pack.fileHash = assetFingerprint(bytes);
  if (model) pack.tower = model;
  const shell = new THREE.BufferGeometry();
  const position = Float32Array.from(pack.p, (v, i) => v * 0.02 + [pack.header.cx, 0, pack.header.cz][i % 3]);
  shell.setAttribute('position', new THREE.BufferAttribute(position, 3));
  shell.setIndex(new THREE.BufferAttribute(pack.i, 1));
  return { pack, shell };
}

function triangles(geometry) {
  const p = geometry.attributes.position.array,
    uv = geometry.attributes.uv.array;
  const list = [];
  for (let i = 0; i < p.length; i += 9) {
    const points = [0, 3, 6].map((k) => cathedralLocal([p[i + k], p[i + k + 1], p[i + k + 2]]));
    list.push({ points, uv: uv.slice((i / 9) * 6, (i / 9) * 6 + 6) });
  }
  return list;
}

// Ciferník leží v atlasu na x 1060–1214, y 655–809 (cathedral.svg).
const clockFace = (uv) =>
  [0, 2, 4].every((k) => uv[k] > 1059 / 1536 && uv[k] < 1215 / 1536 && 1 - uv[k + 1] > 654 / 1024);

test('model věže z Blenderu leží v měřeném půdorysu a sahá do výšky špice', () => {
  const count = tower.p.length / 9;
  assert.ok(count > 3000 && count < 5000, 'trojúhelníků ' + count);
  const b = TOWER_BOUNDS;
  let top = -Infinity,
    apex = Infinity;
  for (let i = 0; i < tower.p.length; i += 3) {
    const [s, t, h] = tower.p.subarray(i, i + 3);
    assert.ok(s >= b.s0 && s <= b.s1 && t >= b.t0 && t <= b.t1 && h >= b.h0 && h <= b.h1);
    top = Math.max(top, h);
    // Vrchol měděného jehlanu v ose věže, pod makovicí.
    if (Math.hypot(s + 24.41, t + 4.74) < 0.02) apex = Math.min(apex, Math.abs(h - 100.7));
  }
  assert.ok(apex < 0.3, 'vrchol špice ' + apex);
  assert.ok(top > 101 && top < 102);
  assert.ok(tower.uv.every((v) => v >= 0 && v <= 1));
});

test('model věže se nenačte z cizího nebo poškozeného souboru', () => {
  const glb = parseGlb(raw);
  assert.throws(() => cathedralTowerModel(new Uint8Array(40)), /není GLB/);
  const moved = structuredClone(glb.json);
  moved.nodes[0].translation = [0, 1, 0];
  assert.throws(() => cathedralTowerModel(rebuild(moved, glb.bin)), /neuplatněnou transformaci/);
  const bare = structuredClone(glb.json);
  delete bare.meshes[1].primitives[0].attributes.TEXCOORD_0;
  assert.throws(() => cathedralTowerModel(rebuild(bare, glb.bin)), /nepodporovaný|atlasu/);
  // První vrchol dříku posunutý o 40 m na východ a souřadnice atlasu mimo obrázek.
  const far = new Uint8Array(glb.bin);
  new DataView(far.buffer).setFloat32(0, 10, true);
  assert.throws(() => cathedralTowerModel(rebuild(glb.json, far)), /mimo půdorys/);
  const outside = new Uint8Array(glb.bin);
  new DataView(outside.buffer).setFloat32(glb.json.bufferViews[1].byteOffset, 1.5, true);
  assert.throws(() => cathedralTowerModel(rebuild(glb.json, outside)), /mimo atlas/);
});

test('model věže patří jen do střední a vyšší předvolby a jde vypnout přes ?modely=0', () => {
  const params = (search) => new URLSearchParams(search);
  assert.equal(cathedralTowerWanted({ heritageDetail: true }, params('')), true);
  assert.equal(cathedralTowerWanted({ heritageDetail: false }, params('')), false);
  assert.equal(cathedralTowerWanted({ heritageDetail: true }, params('?modely=0')), false);
});

test('model věže se stáhne s podepsaným otiskem, jinak hra zůstane u měřené věže', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const serve = (change) => async (url) => {
    assert.equal(url, '/' + CATHEDRAL_TOWER_URL);
    return new Response(change(new Uint8Array(await readFile('public/' + CATHEDRAL_TOWER_URL))));
  };
  const loaded = await loadCathedralTower(
    serve((bytes) => bytes),
    '/',
  );
  assert.deepEqual(loaded.p, tower.p);
  const tampered = await loadCathedralTower(
    serve((bytes) => {
      bytes[bytes.length - 1] ^= 1;
      return bytes;
    }),
    '/',
  );
  assert.equal(tampered, null);
  const offline = await loadCathedralTower(async () => {
    throw new Error('bez sítě');
  }, '/');
  assert.equal(offline, null);
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every((message) => message.includes(CATHEDRAL_TOWER_URL)));
});

test('z měřené katedrály odpadne 330 trojúhelníků věže, střecha lodi u věže zůstane', async () => {
  const data = await readFile(new URL('../public/detail/city/' + cathedralTile, import.meta.url));
  const pack = parsePack(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  const point = (i) =>
    cathedralLocal([
      pack.header.cx + pack.p[3 * i] * 0.02,
      pack.p[3 * i + 1] * 0.02,
      pack.header.cz + pack.p[3 * i + 2] * 0.02,
    ]);
  let removed = 0,
    pierStages = 0;
  for (let j = 0; j < 3351; j += 3) {
    const points = [0, 1, 2].map((k) => point(pack.i[j + k]));
    if (!isTowerTriangle(points)) continue;
    removed++;
    // Spodní stupně pilířů vystupují za dřík: západně od s = −31 nebo severně od t = −11.
    if (points.every(([s, t]) => s < -30.2 || t < -10.6)) pierStages++;
  }
  assert.equal(removed, 330);
  assert.ok(pierStages >= 20);
  assert.equal(
    isTowerTriangle([
      [-21.4, 1.25, 33.12],
      [-21.48, 0.14, 33.12],
      [-29.24, 0.24, 25.08],
    ]),
    false,
  );
});

test('katedrála s modelem kreslí věž jen z modelu a ponechá ciferníky na místě', () => {
  const plain = cathedralTileData();
  const measured = triangles(cathedralGeometry(plain.pack, plain.shell));
  const modeled = cathedralTileData(tower);
  const stone = cathedralGeometry(modeled.pack, modeled.shell);
  const drawn = triangles(stone);
  // Kolize a zbytek městské dlaždice zůstávají stejné.
  assert.deepEqual(modeled.shell.index.array, plain.shell.index.array);

  // Model leží na konci geometrie ve stejném pořadí a na stejném místě jako v GLB.
  const count = tower.p.length / 9;
  const own = drawn.slice(-count),
    rest = drawn.slice(0, -count);
  let worst = 0;
  own.forEach((triangle, i) =>
    triangle.points.forEach((p, k) =>
      p.forEach((v, axis) => (worst = Math.max(worst, Math.abs(v - tower.p[i * 9 + k * 3 + axis])))),
    ),
  );
  assert.ok(worst < 1e-3, 'odchylka modelu ' + worst);
  assert.deepEqual(Array.from(stone.attributes.uv.array.slice(-count * 6)), Array.from(tower.uv));
  // Před modelem nezbyl v oblasti věže žádný měřený díl ani starý detail, jen čtyři ciferníky.
  assert.equal(rest.filter((triangle) => clockFace(triangle.uv)).length, 8);
  assert.equal(rest.filter((triangle) => !clockFace(triangle.uv) && isTowerTriangle(triangle.points)).length, 0);
  assert.equal(measured.filter((triangle) => clockFace(triangle.uv)).length, 8);
  assert.ok(measured.filter((triangle) => isTowerTriangle(triangle.points)).length > 330);

  // Ciferníky leží na stejném místě s modelem i bez něj.
  const key = (points) =>
    points
      .map((p) => p.map((v) => Math.round(v * 100)).join(','))
      .sort()
      .join(';');
  const clockKeys = (list) =>
    list
      .filter((triangle) => clockFace(triangle.uv))
      .map((triangle) => key(triangle.points))
      .sort();
  assert.deepEqual(clockKeys(rest), clockKeys(measured));

  stone.computeBoundingBox();
  assert.ok(stone.boundingBox.max.y > 101 && stone.boundingBox.max.y < 102);
  assert.ok(stone.attributes.uv.array.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
  // Rozpočet: věž přidá nejvýš 4 000 trojúhelníků do stejného vykreslovacího volání.
  assert.ok(drawn.length - measured.length < 4000, 'přírůstek ' + (drawn.length - measured.length));
});

function rebuild(json, bin) {
  let text = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  padded.set(text);
  text = padded;
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, text.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  view.setUint32(20 + text.length, bin.length, true);
  view.setUint32(24 + text.length, 0x004e4942, true);
  out.set(bin, 28 + text.length);
  return out;
}
