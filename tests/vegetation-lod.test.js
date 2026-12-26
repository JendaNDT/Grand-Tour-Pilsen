import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaneGeometry } from 'three/webgpu';
import { applyQualityProfile, QUALITY } from '../src/config.js';
import {
  NEAR_BAND,
  NEAR_TREE,
  nearTree,
  TREE_LOD_HEIGHT,
  treeSpread,
  updateTreeSeason,
  vegetationBatch,
} from '../src/world/vegetation.js';

test('plný model stromu podle prostorové vzdálenosti od kamery (E114)', () => {
  assert.equal(NEAR_TREE, 150);
  assert.equal(TREE_LOD_HEIGHT, true, 'bez ?lodStromu=0 platí výška kamery');
  // Ze země (kamera 2 m nad stromem) beze změny proti vodorovné vzdálenosti.
  assert.ok(nearTree(149, 0, 2));
  assert.ok(!nearTree(151, 0, 2));
  // Z vrtulníku ve 120 m nad stromem jen vodorovně do 90 m.
  assert.ok(nearTree(89, 0, 120));
  assert.ok(!nearTree(91, 0, 120));
  // Ze 300 m žádný plný model ani přímo pod kamerou.
  assert.ok(!nearTree(0, 0, 300));
  // Kamera pod stromem (strom na kopci) se počítá jako ve stejné výšce.
  assert.ok(nearTree(140, 0, -80));
});

test('bez výšky kamery nebo s ?lodStromu=0 platí vodorovná vzdálenost (E114)', () => {
  assert.ok(nearTree(149, 0));
  assert.ok(nearTree(10, 0, 300, false), 'výška se nezapočítá');
  assert.ok(!nearTree(151, 0, 0, false));
});

test('přechod strom–silueta se rozprostře do pásu kolem 150 m a stromy se nepřepínají naráz', () => {
  // Posun je stálý, leží v ± polovině pásu a pro různé stromy se liší.
  const spreads = Array.from({ length: 400 }, (_, i) => treeSpread(i * 7.3, i * 3.1 - 50));
  assert.equal(treeSpread(12.5, -30), treeSpread(12.5, -30));
  assert.ok(spreads.every((value) => value >= -0.5 && value < 0.5));
  assert.ok(new Set(spreads.map((value) => value.toFixed(3))).size > 300);
  assert.ok(Math.min(...spreads) < -0.4 && Math.max(...spreads) > 0.4);
  // Bez posunu platí hranice přesně na NEAR_TREE, s posunem se hranice pohne o ± polovinu pásu.
  assert.ok(nearTree(149, 0, 0, true, 0) && !nearTree(151, 0, 0, true, 0));
  assert.ok(nearTree(NEAR_TREE + NEAR_BAND / 2 - 1, 0, 0, true, 0.5));
  assert.ok(!nearTree(NEAR_TREE + NEAR_BAND / 2 + 1, 0, 0, true, 0.5));
  assert.ok(nearTree(NEAR_TREE - NEAR_BAND / 2 - 1, 0, 0, true, -0.5));
  assert.ok(!nearTree(NEAR_TREE - NEAR_BAND / 2 + 1, 0, 0, true, -0.5));
  // Ve vzdálenosti 150 m je plným modelem jen část stromů, dál než pás nikdo a blíž než pás každý.
  const share = (distance) =>
    spreads.filter((spread) => nearTree(distance, 0, 0, true, spread)).length / spreads.length;
  assert.equal(share(NEAR_TREE - NEAR_BAND / 2 - 0.1), 1);
  assert.equal(share(NEAR_TREE + NEAR_BAND / 2 + 0.1), 0);
  assert.ok(share(NEAR_TREE) > 0.35 && share(NEAR_TREE) < 0.65);
  assert.ok(share(NEAR_TREE - 7) > share(NEAR_TREE) && share(NEAR_TREE + 7) < share(NEAR_TREE));
});

const trees = [0, 1, 2, 3].map((type) => ({ type, x: type * 3, y: 1, z: 0, rotation: 0.3, size: 1 }));
const day = (date) => Date.parse(date) / 86400000;

test('zimní opad funguje při startu i při změně data na načtených stromech', () => {
  updateTreeSeason(day('2026-12-01'));
  const tile = vegetationBatch(trees);
  const [broadleaf, conifer, bush, fruit, far] = tile.meshes.map((mesh) => mesh.material);
  assert.equal(broadleaf, bush);
  assert.equal(broadleaf, fruit);
  assert.notEqual(broadleaf, conifer);
  const winterOpacity = broadleaf.opacityNode;
  assert.ok(winterOpacity);
  const start = broadleaf.version;
  for (const [date, winter, transitions] of [
    ['2027-02-28', true, 0],
    ['2027-03-01', false, 1],
    ['2027-06-17', false, 1],
    ['2027-11-30', false, 1],
    ['2027-12-01', true, 2],
  ]) {
    updateTreeSeason(day(date));
    assert.equal(broadleaf.alphaTest, winter ? 0.5 : 0);
    assert.equal(broadleaf.opacityNode, winter ? winterOpacity : null);
    assert.equal(broadleaf.version, start + transitions);
    assert.equal(conifer.alphaTest, 0);
    assert.equal(far.alphaTest, 0.4);
  }
  tile.dispose();
});

test('vzdálené stromy převezmou čtyři vrcholy a dvě plošky a dlaždice je uvolní samostatně', (t) => {
  const dispose = t.mock.method(PlaneGeometry.prototype, 'dispose');
  const first = vegetationBatch(trees),
    second = vegetationBatch(trees);
  assert.equal(dispose.mock.callCount(), 2);
  const a = first.meshes.at(-1).geometry,
    b = second.meshes.at(-1).geometry;
  assert.equal(a.index.count, 6);
  assert.equal(a.attributes.position.count, 4);
  assert.equal(a.attributes.uv, dispose.mock.calls[0].this.attributes.uv);
  assert.notEqual(a.attributes.position, b.attributes.position);
  const released = [];
  a.addEventListener('dispose', () => released.push('první'));
  b.addEventListener('dispose', () => released.push('druhá'));
  first.dispose();
  assert.deepEqual(released, ['první']);
  second.dispose();
  assert.deepEqual(released, ['první', 'druhá']);
});

test('nízká předvolba má plné koruny a přepnutí kvality za běhu stromy vymění (E148)', () => {
  const previous = QUALITY.name;
  try {
    applyQualityProfile('high');
    const leafy = vegetationBatch(trees).meshes[0];
    assert.ok(leafy.material.maskNode && leafy.material.maskShadowNode, 'okraj větviček je průhledný i ve stínu');
    assert.equal(vegetationBatch(trees).meshes[0].geometry, leafy.geometry, 'model je pro všechny dlaždice jeden');
    let released = 0;
    leafy.geometry.addEventListener('dispose', () => released++);
    leafy.material.addEventListener('dispose', () => released++);
    applyQualityProfile('low');
    const plain = vegetationBatch(trees).meshes[0];
    assert.equal(released, 2, 'staré modely se uvolní');
    assert.equal(plain.material.maskNode, null);
    assert.equal(plain.geometry.attributes.position.count, leafy.geometry.attributes.position.count);
    applyQualityProfile('medium');
    assert.ok(vegetationBatch(trees).meshes[0].material.maskNode);
  } finally {
    applyQualityProfile(previous);
  }
});
