import assert from 'node:assert/strict';
import test from 'node:test';
import { Traffic } from '../src/game/traffic.js';

function setup() {
  const traffic = Object.create(Traffic.prototype);
  traffic.world = {
    eLen: [60],
    samples: 0,
    edgePoint(edge, s, lane, point) {
      this.samples++;
      point.x = edge + lane;
      point.z = s;
    },
  };
  return traffic;
}

test('uložené výjezdy rozlišují přesný začátek, konec i pruh uvnitř stejného metru', () => {
  const traffic = setup();
  const car = { y: 0, radius: 1 };
  const obstacle = { x: 0, y: 0, z: 12, halfLen: 2, radius: 1, yaw: 0 };
  const occupied = (lane, start, end) => traffic.laneOccupied(car, 0, lane, start, end, [obstacle], []);
  assert.equal(occupied(0, 0.1, 10), false);
  assert.equal(occupied(0, 0.1, 10.001), true);
  obstacle.z = 0;
  assert.equal(occupied(0, 2, 10), false);
  assert.equal(occupied(0, 1.999, 10), true);
  obstacle.z = 5;
  obstacle.x = -2;
  assert.equal(occupied(0.149, 0, 10), true);
  assert.equal(occupied(0.151, 0, 10), false);
});

test('přes dva tisíce různých výjezdů nevytlačí průběžně používanou trasu', () => {
  const traffic = setup();
  const hot = () => traffic.exitSegments(17, 1.625, 0, 12.25);
  const original = hot();
  for (let i = 0; i < 2200; i++) {
    traffic.exitSegments(40 + i, 1.625, 0, 12.25);
    const before = traffic.world.samples;
    assert.equal(hot(), original);
    assert.equal(traffic.world.samples, before);
  }
});

test('při výměně výjezdu zmizí staré úseky i meze a další shodný dotaz už nevzorkuje', () => {
  const traffic = setup();
  const get = (end) => traffic.exitSegments(0, -1.25, 0, end);
  // Čtyři varianty mají stejnou skupinu, ale různé přesné koncové body.
  const path = get(8.5);
  const last = path.segments[2];
  for (const end of [8.6, 8.7, 8.8]) get(end);
  assert.equal(get(8.001), path);
  assert.equal(path.segments.length, 2);
  assert.equal(path.maxZ, 8);
  get(8.6);
  get(8.7);
  get(8.8);
  assert.equal(get(8.75), path);
  assert.equal(path.segments[2], last);
  assert.equal(last.length, 0.75);
  const samples = traffic.world.samples;
  assert.equal(get(8.75), path);
  assert.equal(traffic.world.samples, samples);
  const empty = traffic.exitSegments(0, 0, 11, 10);
  assert.equal(empty.segments.length, 0);
  assert.equal(empty.maxZ, -Infinity);
});

test('na zalomeném výjezdu se od přesného začátku měří čtyřmetrové úseky a přesný zbytek', () => {
  const traffic = setup();
  traffic.world.edgePoint = (_edge, s, lane, point) => {
    point.x = lane + Math.max(0, s - 6);
    point.z = Math.min(s, 6);
  };
  const path = traffic.exitSegments(5, -2, 1, 10.25);
  const diagonal = Math.hypot(3, 1);
  assert.deepEqual(path.segments, [
    { x: -2, z: 1, length: 4, tx: 0, tz: 1 },
    { x: -2, z: 5, length: diagonal, tx: 3 / diagonal, tz: 1 / diagonal },
    { x: 1, z: 6, length: 1.25, tx: 1, tz: 0 },
  ]);
  assert.equal(path.minX, -6);
  assert.equal(path.maxZ, 5 + diagonal);
});
