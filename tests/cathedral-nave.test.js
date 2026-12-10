import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { assetFingerprint, loadCathedralNave, parsePack } from '../src/data.js';
import { cathedralGeometry, cathedralLocal, cathedralTile } from '../src/world/cathedral.js';
import {
  CATHEDRAL_NAVE_URL,
  NAVE_BOUNDS,
  cathedralNaveModel,
  cathedralNaveWanted,
} from '../src/world/cathedral-nave.js';
import { TOWER_BOUNDS, cathedralTowerModel, isTowerTriangle } from '../src/world/cathedral-tower.js';
import { parseGlb } from '../src/util/glb.js';

const raw = readFileSync('public/' + CATHEDRAL_NAVE_URL);
const nave = cathedralNaveModel(raw);
const tower = cathedralTowerModel(readFileSync('public/models/landmarks/vez-katedraly.glb'));
const tileBytes = readFileSync('public/detail/city/' + cathedralTile);
const naveCount = nave.p.length / 9;
const towerCount = tower.p.length / 9;

// Měřený list katedrály se stejnou přípravou jako v heritage.js.
function cathedralTileData(models = {}) {
  const bytes = tileBytes.buffer.slice(tileBytes.byteOffset, tileBytes.byteOffset + tileBytes.byteLength);
  const pack = parsePack(bytes);
  pack.fileHash = assetFingerprint(bytes);
  if (models.tower) pack.tower = models.tower;
  if (models.nave) pack.nave = models.nave;
  const shell = new THREE.BufferGeometry();
  const position = Float32Array.from(pack.p, (v, i) => v * 0.02 + [pack.header.cx, 0, pack.header.cz][i % 3]);
  shell.setAttribute('position', new THREE.BufferAttribute(position, 3));
  shell.setIndex(new THREE.BufferAttribute(pack.i, 1));
  return { pack, shell, stone: cathedralGeometry(pack, shell) };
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

const digest = (geometry) =>
  createHash('sha256')
    .update(new Uint8Array(geometry.attributes.position.array.buffer))
    .update(new Uint8Array(geometry.attributes.uv.array.buffer))
    .digest('hex');

// Ciferník leží v atlasu na x 1060–1214, y 655–809 (cathedral.svg).
const clockFace = (uv) =>
  [0, 2, 4].every((k) => uv[k] > 1059 / 1536 && uv[k] < 1215 / 1536 && 1 - uv[k + 1] > 654 / 1024);

// Nejvyšší místo povrchu modelu nad bodem (s, t): průsečík svislice s trojúhelníky.
function topAt(s0, t0) {
  let top = -Infinity;
  const p = nave.p;
  for (let i = 0; i < p.length; i += 9) {
    const [as, at, ah, bs, bt, bh, cs, ct, ch] = p.subarray(i, i + 9);
    const d = (bt - ct) * (as - cs) + (cs - bs) * (at - ct);
    if (Math.abs(d) < 1e-9) continue;
    const wa = ((bt - ct) * (s0 - cs) + (cs - bs) * (t0 - ct)) / d,
      wb = ((ct - at) * (s0 - cs) + (as - cs) * (t0 - ct)) / d,
      wc = 1 - wa - wb;
    if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
    top = Math.max(top, wa * ah + wb * bh + wc * ch);
  }
  return top;
}

test('model lodi leží v měřeném půdorysu a drží měřené výšky okapů a hřebenů', () => {
  assert.ok(naveCount > 5000 && naveCount < 7000, 'trojúhelníků ' + naveCount);
  const b = NAVE_BOUNDS;
  const range = { s: [Infinity, -Infinity], t: [Infinity, -Infinity], h: [Infinity, -Infinity] };
  for (let i = 0; i < nave.p.length; i += 3) {
    const [s, t, h] = nave.p.subarray(i, i + 3);
    assert.ok(s >= b.s0 && s <= b.s1 && t >= b.t0 && t <= b.t1 && h >= b.h0 && h <= b.h1);
    for (const [axis, v] of [
      ['s', s],
      ['t', t],
      ['h', h],
    ]) {
      range[axis][0] = Math.min(range[axis][0], v);
      range[axis][1] = Math.max(range[axis][1], v);
    }
  }
  // Pilíř před západním průčelím (s = −31,84), pilíř závěru (31,1), přístavek a předsíň.
  assert.ok(range.s[0] < -31.5 && range.s[1] > 30.9, 'délka ' + range.s);
  assert.ok(range.t[0] < -13.4 && range.t[1] > 23.5, 'šířka ' + range.t);
  // Zdi sahají pod dlažbu, nejvyšší je makovice sanktusníku nad hřebenem lodi.
  assert.ok(range.h[0] < -2.5 && range.h[1] > 50 && range.h[1] < 51.5, 'výška ' + range.h);
  // Hřeben lodi 43,8 m mezi štíty (s −20,91 až 12,95) a presbytáře 32,56 m, s hřebenáčem do 0,1 m.
  for (const s of [-16, -8, 6]) assert.ok(Math.abs(topAt(s, 4.17) - 43.85) < 0.15, 'hřeben lodi ' + topAt(s, 4.17));
  for (const s of [14, 18]) assert.ok(Math.abs(topAt(s, 4.11) - 32.56) < 0.15, 'hřeben presbytáře ' + topAt(s, 4.11));
  assert.ok(nave.uv.every((v) => v >= 0 && v <= 1));
});

test('model lodi se nenačte z cizího nebo poškozeného souboru', () => {
  const glb = parseGlb(raw);
  assert.throws(() => cathedralNaveModel(new Uint8Array(40)), /není GLB/);
  const moved = structuredClone(glb.json);
  moved.nodes[0].translation = [0, 1, 0];
  assert.throws(() => cathedralNaveModel(rebuild(moved, glb.bin)), /neuplatněnou transformaci/);
  const bare = structuredClone(glb.json);
  delete bare.meshes[1].primitives[0].attributes.TEXCOORD_0;
  assert.throws(() => cathedralNaveModel(rebuild(bare, glb.bin)), /nepodporovaný|atlasu/);
  // První vrchol prvního dílu posunutý o 80 m na východ a souřadnice atlasu mimo obrázek.
  const first = glb.json.accessors[glb.json.meshes[0].primitives[0].attributes.POSITION];
  const far = new Uint8Array(glb.bin);
  new DataView(far.buffer).setFloat32(glb.json.bufferViews[first.bufferView].byteOffset ?? 0, 80, true);
  assert.throws(() => cathedralNaveModel(rebuild(glb.json, far)), /mimo půdorys lodi/);
  const coord = glb.json.accessors[glb.json.meshes[0].primitives[0].attributes.TEXCOORD_0];
  const outside = new Uint8Array(glb.bin);
  new DataView(outside.buffer).setFloat32(glb.json.bufferViews[coord.bufferView].byteOffset ?? 0, 1.5, true);
  assert.throws(() => cathedralNaveModel(rebuild(glb.json, outside)), /mimo atlas/);
  // Věž v půdorysu lodi neprojde a loď v půdorysu věže také ne.
  assert.throws(() => cathedralTowerModel(raw), /mimo půdorys věže/);
  assert.throws(
    () => cathedralNaveModel(readFileSync('public/models/landmarks/vez-katedraly.glb')),
    /mimo půdorys lodi/,
  );
});

test('model lodi patří jen do střední a vyšší předvolby a jde vypnout přes ?modely=0', () => {
  const params = (search) => new URLSearchParams(search);
  assert.equal(cathedralNaveWanted({ heritageDetail: true }, params('')), true);
  assert.equal(cathedralNaveWanted({ heritageDetail: false }, params('')), false);
  assert.equal(cathedralNaveWanted({ heritageDetail: true }, params('?modely=0')), false);
});

test('model lodi se stáhne s podepsaným otiskem, jinak hra zůstane u měřené lodi', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const serve = (change) => async (url) => {
    assert.equal(url, '/' + CATHEDRAL_NAVE_URL);
    return new Response(change(new Uint8Array(await readFile('public/' + CATHEDRAL_NAVE_URL))));
  };
  const loaded = await loadCathedralNave(
    serve((bytes) => bytes),
    '/',
  );
  assert.deepEqual(loaded.p, nave.p);
  const tampered = await loadCathedralNave(
    serve((bytes) => {
      bytes[bytes.length - 1] ^= 1;
      return bytes;
    }),
    '/',
  );
  assert.equal(tampered, null);
  const offline = await loadCathedralNave(async () => {
    throw new Error('bez sítě');
  }, '/');
  assert.equal(offline, null);
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every((message) => message.includes(CATHEDRAL_NAVE_URL)));
});

test('bez modelu lodi zůstane katedrála bit po bitu stejná jako v E134', () => {
  // Otisky polohy a souřadnic atlasu z E134 (bez modelů 4 729 trojúhelníků, s věží 7 038).
  const plain = cathedralTileData().stone;
  assert.equal(plain.attributes.position.count / 3, 4729);
  assert.equal(digest(plain), '20e5388317e83610bca20b27ecc554e1b448ab275aa81e96efde073462d1cf3d');
  const towerOnly = cathedralTileData({ tower }).stone;
  assert.equal(towerOnly.attributes.position.count / 3, 7038);
  assert.equal(digest(towerOnly), '8336a10bc6f084a0d6b43347c6cb37f162d0660d44f8b9d2346297d9f2d99dbb');
});

test('loď z modelu nahradí měřené díly i staré detaily lodi a nezávisí na věži', () => {
  const plain = cathedralTileData();
  const measured = triangles(plain.stone);

  // Jen loď: věž zůstane z měření a se starými detaily věže, všechno ostatní je z modelu.
  const naveOnly = cathedralTileData({ nave });
  assert.deepEqual(naveOnly.shell.index.array, plain.shell.index.array);
  const drawn = triangles(naveOnly.stone);
  const own = drawn.slice(-naveCount),
    rest = drawn.slice(0, -naveCount);
  let worst = 0;
  own.forEach((triangle, i) =>
    triangle.points.forEach((p, k) =>
      p.forEach((v, axis) => (worst = Math.max(worst, Math.abs(v - nave.p[i * 9 + k * 3 + axis])))),
    ),
  );
  assert.ok(worst < 1e-3, 'odchylka modelu ' + worst);
  assert.deepEqual(Array.from(naveOnly.stone.attributes.uv.array.slice(-naveCount * 6)), Array.from(nave.uv));
  const b = TOWER_BOUNDS;
  const inTower = (triangle) => triangle.points.every(([s, t]) => s >= b.s0 && s <= b.s1 && t >= b.t0 && t <= b.t1);
  assert.equal(rest.filter((triangle) => !inTower(triangle)).length, 0);
  assert.ok(rest.filter((triangle) => isTowerTriangle(triangle.points) && !clockFace(triangle.uv)).length > 330);
  assert.equal(rest.filter((triangle) => clockFace(triangle.uv)).length, 8);

  // Věž i loď: modely leží na konci v pořadí věž, loď. Před nimi zbudou jen čtyři ciferníky.
  const both = cathedralTileData({ tower, nave });
  const all = triangles(both.stone);
  assert.equal(all.length, 8 + towerCount + naveCount);
  assert.ok(all.slice(0, 8).every((triangle) => clockFace(triangle.uv)));
  assert.deepEqual(
    Array.from(both.stone.attributes.uv.array.slice(8 * 6)),
    Array.from(tower.uv).concat(Array.from(nave.uv)),
  );
  // Ciferníky leží na stejném místě s modely i bez nich.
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
  assert.deepEqual(clockKeys(all.slice(0, 8)), clockKeys(measured));
  assert.deepEqual(clockKeys(rest), clockKeys(measured));

  // Rozpočet: loď přidá k věži z E134 nejvýš 3 000 trojúhelníků ve stejném vykreslovacím volání.
  const towerOnly = triangles(cathedralTileData({ tower }).stone);
  assert.ok(all.length - towerOnly.length < 3000, 'přírůstek ' + (all.length - towerOnly.length));
  assert.ok(all.length < 10_000, 'celkem ' + all.length);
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
