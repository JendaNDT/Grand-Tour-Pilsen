import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three/webgpu';
import {
  CLUSTER_CONFIG,
  NightLights,
  lightEdgeFade,
  nearestLights,
  windowSchedule,
} from '../src/world/night-lights.js';

test('večer svítí domácnosti, pracovní doba a zavření obchodu ve 20 hodin mají vlastní průběh', () => {
  const noon = windowSchedule(12),
    evening = windowSchedule(21);
  assert.ok(evening[0] > noon[0]);
  assert.ok(noon[1] > evening[1]);
  assert.ok(windowSchedule(19.99)[2] > 0);
  assert.equal(windowSchedule(20)[2], 0);
  assert.deepEqual(windowSchedule(0), windowSchedule(24));
});

test('výběr světel respektuje vzdálenost v prostoru, limit, pozici svítidla a stav lampy', () => {
  const list = [
    { x: 0, z: 0, intact: false },
    { x: 1, z: 1 },
    { x: 5, z: 0 },
    { x: 2, z: 0, y: 40 },
    { x: 99, z: 0 },
  ];
  assert.deepEqual(nearestLights(list, { x: 0, z: 0, y: 0 }, 2, 35), [list[1], list[2]]);

  // Převěsné lampy mají kotvu na fasádě (x, z), ale svítidlo nad silnicí (lightX, lightZ).
  const spanLamp = { x: 25, z: 0, lightX: 2, lightZ: 0 };
  const poleLamp = { x: 8, z: 0, lightX: 8, lightZ: 0 };
  assert.deepEqual(nearestLights([poleLamp, spanLamp], { x: 0, z: 0, y: 0 }, 1, 50), [spanLamp]);
});

test('útlum na okraji fondu lamp je uvnitř plný, na okraji plynule klesá na nulu', () => {
  assert.equal(lightEdgeFade(50, Infinity), 1);
  assert.equal(lightEdgeFade(0, 100), 1);
  assert.equal(lightEdgeFade(72, 100), 1);
  const mid = lightEdgeFade(86, 100);
  assert.ok(mid > 0.45 && mid < 0.55, `střed přechodu čekal ~0,5, vyšlo ${mid}`);
  assert.ok(lightEdgeFade(80, 100) > mid && mid > lightEdgeFade(92, 100));
  assert.equal(lightEdgeFade(100, 100), 0);
  assert.equal(lightEdgeFade(120, 100), 0);
});

test('mřížka ClusteredLighting má kapacitu pro husté osvětlení centra', () => {
  assert.ok(CLUSTER_CONFIG.tileSize <= 48);
  assert.ok(CLUSTER_CONFIG.zSlices >= 20);
  assert.ok(CLUSTER_CONFIG.maxLightsPerCluster >= 48);
});

test('světlomety obsadí nejbližší způsobilá auta a při shodě zůstane první v pořadí', () => {
  const rig = new NightLights({}, new Group(), 0, 3);
  try {
    const car = (x, extra = {}) => ({ x, z: 0, mesh: { visible: true }, ...extra });
    const camera = { x: 0, y: 0, z: 0 };
    const a = car(-8),
      b = car(8),
      later = car(0, { y: 8 }),
      close = car(2);
    const player = car(0);
    const traffic = [
      car(60),
      a,
      b,
      later,
      close,
      player,
      car(0, { mode: 'parked' }),
      car(1, { noLights: true }),
      car(0, { mesh: { visible: false } }),
      car(0, { intact: false }),
    ];
    const selected = rig.selectCars(traffic, camera, player);
    assert.deepEqual(selected, [close, a, b]);
    assert.deepEqual(rig.selectCars([later, b, a, close], camera, player), [close, later, b]);
    const edge = car(144.999),
      outside = car(145),
      above = car(100, { y: 110 });
    assert.equal(rig.selectCars([outside, above, edge], camera, player), selected);
    assert.deepEqual(selected, [edge]);
    assert.deepEqual(rig.selectCars([], camera, player), []);
  } finally {
    rig.dispose();
  }
});

test('předvolba bez světlometů okolní auta vůbec neprochází', () => {
  const rig = new NightLights({}, new Group(), 0, 0);
  try {
    const traffic = {
      [Symbol.iterator]() {
        throw Error('Seznam se neměl číst.');
      },
    };
    assert.deepEqual(rig.selectCars(traffic, { x: 0, z: 0 }, null), []);
  } finally {
    rig.dispose();
  }
});
