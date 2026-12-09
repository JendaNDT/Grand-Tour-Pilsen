import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { parseGlb, readAccessor } from '../src/util/glb.js';
import {
  appendModelPart,
  modelParts,
  SHELTER_MODEL_URL,
  SHELTER_PIECES,
  validShelterModel,
} from '../src/world/street-models.js';
import {
  drawStreetFixture,
  installStreetModels,
  STREET_MODELS,
  streetFixtures,
} from '../src/world/street-furniture.js';
import { SolidBuf } from '../src/world/solid-buffer.js';
import { loadAll } from '../src/data.js';

const raw = readFileSync('public/' + SHELTER_MODEL_URL);
const shelter = modelParts(raw);
const scene = { heightAt: () => 0, chunkIndex: () => 9 };

function bounds(part) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < part.p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], part.p[i + k]);
      max[k] = Math.max(max[k], part.p[i + k]);
    }
  return { min, max };
}

test('GLB přístřešku z Blenderu má čtyři díly kolizí a 536 trojúhelníků', () => {
  assert.deepEqual([...shelter.keys()].sort(), [...SHELTER_PIECES].sort());
  assert.ok(validShelterModel(shelter));
  const triangles = [...shelter.values()].reduce((sum, part) => sum + part.p.length / 9, 0);
  assert.equal(triangles, 536);
});

test('díly modelu leží v kolizích přístřešku, střecha nahoře lícuje s plochou pro chodce', () => {
  const { width, depth, height } = STREET_MODELS.shelter;
  const eps = 1e-4;
  for (const [name, part] of shelter) {
    const { min, max } = bounds(part);
    assert.ok(min[0] >= -width / 2 - eps && max[0] <= width / 2 + eps, name + ' napříč');
    assert.ok(min[2] >= -depth / 2 - eps && max[2] <= depth / 2 + eps, name + ' podél');
    assert.ok(min[1] >= -eps && max[1] <= height + eps, name + ' výška');
  }
  assert.ok(Math.abs(bounds(shelter.get('strecha')).max[1] - 2.35) < 1e-4);
  // Levá stojka je na −napříč a obě stojky stojí u zadní stěny (+podél), jako jejich kolize.
  for (const [name, side] of [
    ['stojka-l', -1],
    ['stojka-p', 1],
  ]) {
    const { min, max } = bounds(shelter.get(name));
    assert.ok(Math.abs((min[0] + max[0]) / 2 - side * 1.43) < 1e-4, name);
    assert.ok(Math.abs((min[2] + max[2]) / 2 - 0.45) < 1e-4, name);
    assert.ok(max[1] <= 2.3 + eps, name);
  }
  // Sklo zasahuje 1,5 cm do drážek stojek, jinak leží v kolizi skla.
  const glass = bounds(shelter.get('sklo'));
  assert.ok(glass.min[0] >= -1.365 - 0.016 && glass.max[0] <= 1.365 + 0.016);
  assert.ok(glass.min[2] >= 0.425 && glass.max[2] <= 0.475);
  assert.ok(glass.min[1] >= 0.24 - eps && glass.max[1] <= 2.22);
});

test('trojúhelníky modelu míří normálou ven podle pořadí vrcholů', () => {
  for (const [name, part] of shelter) {
    for (let i = 0; i < part.p.length; i += 9) {
      const a = [0, 1, 2].map((k) => part.p[i + k]),
        b = [0, 1, 2].map((k) => part.p[i + 3 + k]),
        c = [0, 1, 2].map((k) => part.p[i + 6 + k]);
      const u = b.map((v, k) => v - a[k]),
        v = c.map((w, k) => w - a[k]);
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const normal = [0, 1, 2].map((k) => part.n[i + k]);
      assert.ok(cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] > 0, name + ' trojúhelník ' + i / 9);
    }
  }
});

test('přístřešek z modelu se kreslí na místě kolizí i po otočení', () => {
  installStreetModels({ shelter });
  try {
    const yaw = 0.4;
    const pieces = streetFixtures(
      { id: 'vzorek', kind: 'shelter', x: 12, z: -7, yaw },
      { ...scene, heightAt: () => 3 },
    );
    for (const piece of pieces) {
      const solid = new SolidBuf();
      drawStreetFixture(solid, piece);
      assert.equal(solid.p.length, shelter.get(piece.piece).p.length, piece.piece);
      assert.ok(solid.p.every(Number.isFinite) && solid.n.every(Number.isFinite));
      for (let i = 0; i < solid.n.length; i += 3)
        assert.ok(Math.abs(Math.hypot(solid.n[i], solid.n[i + 1], solid.n[i + 2]) - 1) < 1e-3);
      if (piece.piece !== 'sklo') continue;
      // Střed vykresleného skla leží ve středu kolize skla.
      let x = 0,
        y = 0,
        z = 0;
      const count = solid.p.length / 3;
      for (let i = 0; i < solid.p.length; i += 3) {
        x += solid.p[i] / count;
        y += solid.p[i + 1] / count;
        z += solid.p[i + 2] / count;
      }
      assert.ok(Math.hypot(x - piece.x, z - piece.z) < 0.01);
      assert.ok(Math.abs(y - (piece.y + piece.height / 2)) < 0.1);
    }
    // Nízká předvolba v památkových úsecích a chybějící model kreslí původní kvádry.
    const quads = (detailed) => {
      let count = 0;
      drawStreetFixture({ quad: () => count++ }, pieces[0], detailed);
      return count;
    };
    assert.ok(quads(false) > 0);
    installStreetModels(null);
    assert.ok(quads(true) > 0);
  } finally {
    installStreetModels(null);
  }
});

test('appendModelPart otáčí polohy i normály stejně jako kolize', () => {
  const part = { p: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1), n: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1) };
  part.c = new Float32Array(9).fill(0.5);
  const solid = new SolidBuf();
  appendModelPart(solid, part, [10, 2, 20], Math.PI / 2);
  const round = (list) => list.map((v) => Math.round(v * 1e6) / 1e6 + 0);
  // napříč 1 → +z, podél 1 → −x (stejně jako part() ve streetFixtures)
  assert.deepEqual(round(solid.p), [10, 2, 21, 10, 3, 20, 9, 2, 20]);
  assert.deepEqual(round(solid.n), [0, 0, 1, 0, 1, 0, -1, 0, 0]);
});

test('čtečka GLB odmítne cizí, zkrácený a poškozený soubor', () => {
  assert.throws(() => parseGlb(new Uint8Array(40)), /není GLB/);
  assert.throws(() => parseGlb(raw.subarray(0, 200)), /zkrácený/);
  const glb = parseGlb(raw);
  assert.throws(() => readAccessor(glb, 999), /nepodporovaný/);
  assert.throws(() => readAccessor({ json: glb.json, bin: glb.bin.subarray(0, 16) }, 0), /mimo data/);
  const broken = structuredClone(glb.json);
  broken.nodes[0].translation = [1, 0, 0];
  assert.throws(() => modelParts(rebuild(broken, glb.bin)), /neuplatněnou transformaci/);
  const partial = new Map(shelter);
  partial.delete('sklo');
  assert.ok(!validShelterModel(partial));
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

function mockFiles(t, change = (url, bytes) => bytes) {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return new Response(change(url, await readFile('public' + url)));
  });
  return urls;
}

test('hra načte model přístřešku, ?modely=0 ho vynechá a podvržený soubor odmítne', async (t) => {
  const urls = mockFiles(t);
  const city = await loadAll(() => {}, undefined, { canopy: false });
  assert.ok(validShelterModel(city.shelterModel));
  assert.equal(city.shelterModel.get('sklo').p.length, shelter.get('sklo').p.length);

  globalThis.location = { search: '?modely=0' };
  t.after(() => delete globalThis.location);
  urls.length = 0;
  const plain = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(plain.shelterModel, undefined);
  assert.ok(!urls.some((url) => url.endsWith('.glb')));
  delete globalThis.location;

  t.mock.restoreAll();
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  mockFiles(t, (url, bytes) => {
    if (!url.endsWith('.glb')) return bytes;
    const copy = new Uint8Array(bytes);
    copy[copy.length - 5] ^= 1;
    return copy;
  });
  const tampered = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(tampered.shelterModel, undefined);
  assert.ok(warnings.some((message) => message.includes(SHELTER_MODEL_URL) && message.includes('otisk')));
});
