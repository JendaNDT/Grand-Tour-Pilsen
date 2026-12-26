import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEAF_EDGE,
  LEAF_SIZE,
  leafEdge,
  leafKept,
  leafPattern,
  leafTone,
  sampleLeaf,
} from '../src/world/leaf-pattern.js';

test('vzor listí je stálý, neprůhledný a skoro bez mezer (E148)', () => {
  const data = leafPattern();
  assert.equal(data.length, LEAF_SIZE * LEAF_SIZE * 4);
  assert.equal(leafPattern(), data, 'kreslí se jen jednou');
  let gaps = 0,
    bright = 0;
  for (let k = 0; k < data.length; k += 4) {
    assert.equal(data[k + 3], 255);
    if (!data[k + 1]) gaps++;
    bright += data[k];
  }
  const area = LEAF_SIZE * LEAF_SIZE;
  assert.ok(gaps / area < 0.06, `mezery ${gaps / area}`);
  assert.ok(bright / area / 255 > 0.35 && bright / area / 255 < 0.6);
});

test('vzor se opakuje bez švu', () => {
  for (const [u, v] of [
    [0.1, 0.9],
    [0.73, 0.2],
  ]) {
    assert.deepEqual(sampleLeaf(u, v), sampleLeaf(u + 1, v - 2));
  }
  // Přes hranu opakování se vzor nemění víc než mezi kterýmikoli dvěma sousedními sloupci.
  const data = leafPattern();
  const step = (a, b) => {
    let sum = 0;
    for (let y = 0; y < LEAF_SIZE; y++)
      sum += Math.abs(data[(y * LEAF_SIZE + a) * 4 + 1] - data[(y * LEAF_SIZE + b) * 4 + 1]);
    return sum / LEAF_SIZE;
  };
  const inside = Array.from({ length: LEAF_SIZE - 1 }, (_, x) => step(x, x + 1));
  assert.ok(step(LEAF_SIZE - 1, 0) <= Math.max(...inside));
});

test('střed větvičky je plný, na okraji zůstanou jen vrchní listy', () => {
  assert.ok(Math.abs(leafEdge(1 / 3, 1 / 3)) < 1e-12);
  assert.equal(leafEdge(1, 0), 1);
  assert.equal(leafEdge(0.5, 0.5), 1);
  assert.equal(leafKept(0.05, LEAF_EDGE[0]), true);
  assert.equal(leafKept(0.99, 1), false, 'přímo na okraji nic');
  const data = leafPattern();
  let previous = 1;
  for (let edge = 0; edge <= 1.0001; edge += 0.1) {
    let kept = 0;
    for (let k = 1; k < data.length; k += 4) if (leafKept(data[k] / 255, edge)) kept++;
    kept /= LEAF_SIZE * LEAF_SIZE;
    assert.ok(kept <= previous + 1e-9, 'k okraji listí ubývá');
    previous = kept;
  }
});

test('mezery mezi listy jsou tmavší než vrchní listy', () => {
  const luma = ([r, g, b]) => 0.3 * r + 0.6 * g + 0.1 * b;
  assert.ok(luma(leafTone(0.8, 1, 0.5)) > luma(leafTone(0.2, 0.2, 0.5)) * 2);
  const [warmR, , warmB] = leafTone(0.5, 0.8, 1);
  const [coolR, , coolB] = leafTone(0.5, 0.8, 0);
  assert.ok(warmR > coolR && warmB < coolB, 'odstín listů kolísá mezi teplou a studenou zelení');
});
