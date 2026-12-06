import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, StaticDrawUsage } from 'three/webgpu';
import { LC } from '../src/config.js';
import { Grass, GRASS_SHAPES, grassPatch } from '../src/world/grass.js';

function meadow(original = false) {
  const manager = {
    scene: new Scene(),
    landIndex: { polys: [[0]] },
    world: {
      l: { cls: [LC.MEADOW] },
      heightAt: (x, z) => x / 8 - z / 4,
      chunkIndex: () => 0,
      landContains: () => true,
      isWater: () => false,
      onCarriageway: () => false,
      buildingAt: () => -1,
    },
  };
  return new Grass(manager, 16, 8, original);
}

function fill(grass, x) {
  do grass.update(x, 0, undefined, 4);
  while (grass.queue.length);
}

// Vykreslené trsy musí přesně odpovídat oběma výsevům včetně barvy, pořadí ředění a sklonu.
function verifyCells(grass) {
  const used = grass.batches.map(() => new Set());
  for (const { ring, cells } of grass.rings) {
    for (const [key, { slots }] of cells) {
      const [x, z] = key.split(',').map(Number);
      const data = grassPatch(grass.manager, x, z, () => null, { ring });
      const next = slots.map(() => 0);
      for (let i = 0; i < data.length / 4; i++) {
        const shape = grass.original ? 0 : Math.floor(data.looks[i * 6 + 3]) % 4;
        const batch = grass.batches[shape];
        const slot = slots[shape][next[shape]++];
        const from = slot * batch.stride;
        const values = data.slice(i * 4, i * 4 + 4);
        if (!grass.original) values.push(...data.looks.slice(i * 6, i * 6 + 6));
        assert.deepEqual(batch.buffer.array.subarray(from, from + batch.stride), Float32Array.from(values));
        assert.ok(!used[shape].has(slot));
        used[shape].add(slot);
      }
      assert.deepEqual(
        next,
        slots.map((list) => list.length),
      );
    }
  }
  for (const [i, batch] of grass.batches.entries()) {
    assert.equal(batch.mesh.geometry.instanceCount, used[i].size);
    assert.equal(batch.mesh.geometry.attributes.position.count / 3, GRASS_SHAPES[grass.original ? 1 : i].blades);
    for (let slot = 0; slot < used[i].size; slot++) assert.ok(used[i].has(slot));
  }
}

test('každý tvar vykreslí právě svá stébla i po růstu, vystěhování buněk a návratu', () => {
  const grass = meadow();
  for (const x of [0, 16, 64, -16, 0]) {
    fill(grass, x);
    verifyCells(grass);
  }
  grass.update(0, 0, 100, 4);
  assert.equal(grass.mesh.visible, false);
  grass.update(0, 0, 0, 0);
  assert.equal(grass.mesh.visible, true);
  grass.dispose();
  assert.equal(grass.manager.scene.children.length, 0);
});

test('původní porost má jeden tvar a ukládá jen polohu a měřítko', () => {
  const grass = meadow(true);
  fill(grass, 0);
  assert.equal(grass.batches.length, 1);
  assert.equal(grass.rings.length, 1);
  assert.equal(grass.batches[0].stride, 4);
  verifyCells(grass);
  grass.dispose();
});

test('změna po 16 m opraví kopii na GPU jen označenými rozsahy i při dvou aktualizacích mezi snímky', () => {
  const grass = meadow();
  fill(grass, 0);
  const copies = grass.batches.map(({ mesh, buffer }) => {
    assert.equal(buffer.usage, StaticDrawUsage);
    mesh.onAfterRender();
    return buffer.array.slice();
  });
  const versions = grass.batches.map(({ buffer }) => buffer.version);
  grass.update(7, 0, 0, 4);
  assert.deepEqual(
    grass.batches.map(({ buffer }) => buffer.version),
    versions,
  );
  grass.update(16, 0, 0, 1);
  grass.update(16, 0, 0, 1);
  for (const [i, { mesh, buffer, stride }] of grass.batches.entries()) {
    const copy = copies[i];
    assert.equal(copy.length, buffer.array.length);
    let uploaded = 0,
      end = -1;
    for (const { start, count } of buffer.updateRanges) {
      assert.ok(start > end);
      end = start + count;
      copy.set(buffer.array.subarray(start, end), start);
      uploaded += count;
    }
    const length = mesh.geometry.instanceCount * stride;
    assert.ok(uploaded > 0 && uploaded < length);
    assert.deepEqual(copy.subarray(0, length), buffer.array.subarray(0, length));
  }
  verifyCells(grass);
  grass.dispose();
});

test('nová maska zeleně nahradí buňky na místě a po vyprázdnění odstraní i poslední trs', () => {
  const grass = meadow();
  const manager = grass.manager;
  manager.world.l.cls[0] = LC.RESIDENTIAL;
  manager.greenery = manager.orthophotoEnabled = true;
  manager.orthophoto = { revision: 1 };
  let mask = {};
  grass.photo = () => mask;
  manager.groundCover = () => 255;
  fill(grass, 0);
  const counts = grass.batches.map(({ mesh }) => mesh.geometry.instanceCount);
  assert.ok(counts.every((n) => n > 0));
  manager.groundCover = () => 0;
  manager.orthophoto.revision++;
  mask = {};
  fill(grass, 0);
  assert.equal(grass.mesh.visible, false);
  assert.ok(grass.batches.every(({ mesh }) => mesh.geometry.instanceCount === 0));
  manager.groundCover = () => 255;
  manager.orthophoto.revision++;
  mask = {};
  fill(grass, 0);
  assert.deepEqual(
    grass.batches.map(({ mesh }) => mesh.geometry.instanceCount),
    counts,
  );
  grass.dispose();
});
