import assert from 'node:assert/strict';
import test from 'node:test';
import { Frustum, PerspectiveCamera, WebGPUCoordinateSystem } from 'three/webgpu';
import { attachDamageEvents } from '../src/game/contact-events.js';
import { DebrisBudget } from '../src/physics/debris.js';

test('při přeplnění zmizí nejdřív nejstarší spící úlomky mimo záběr', () => {
  let limit = 5;
  const removed = [],
    pool = new DebrisBudget(
      () => limit,
      (b) => b.visible,
    );
  for (const [id, active, visible] of [
    [1, true, true],
    [2, false, true],
    [3, false, false],
    [4, true, false],
    [5, false, false],
  ]) {
    const body = { IsActive: () => active, visible };
    pool.add(body, () => removed.push(id));
  }
  assert.equal(pool.room(2), false);
  assert.equal(pool.step(20), 18);
  assert.deepEqual(removed, [3, 5]);
  assert.equal(pool.room(2), true);
  limit = 1;
  assert.equal(pool.step(1), 0);
  assert.equal(pool.step(20), 19);
  assert.deepEqual(removed, [3, 5, 2, 4]);
});

test('úklid sdílí zorné pole v průchodu a po otočení kamery je přepočítá', (t) => {
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.coordinateSystem = WebGPUCoordinateSystem;
  camera.updateProjectionMatrix();
  const physics = {};
  attachDamageEvents({ camera }, physics);
  const pool = physics.debris;
  const removed = [];
  for (const [id, z] of [
    [1, -20],
    [2, 20],
    [3, 25],
    [4, -25],
  ]) {
    const position = { GetX: () => 0, GetY: () => 0, GetZ: () => z };
    const shape = { GetInnerRadius: () => 1 };
    pool.add({ IsActive: () => false, GetPosition: () => position, GetShape: () => shape }, () => removed.push(id));
  }
  const prepare = t.mock.method(Frustum.prototype, 'setFromProjectionMatrix');
  assert.equal(pool.step(1), 1);
  assert.equal(prepare.mock.callCount(), 0);

  assert.equal(pool.room(pool.limit() - 3), false);
  assert.equal(pool.step(1), 0);
  assert.deepEqual(removed, [2]);
  assert.equal(prepare.mock.callCount(), 1);

  camera.rotation.y = Math.PI;
  camera.updateMatrixWorld();
  assert.equal(pool.room(pool.limit() - 2), false);
  assert.equal(pool.step(1), 0);
  assert.deepEqual(removed, [2, 1]);
  assert.equal(prepare.mock.callCount(), 2);

  assert.equal(pool.room(pool.limit()), false);
  assert.equal(pool.step(0), 0);
  assert.equal(prepare.mock.callCount(), 2);
  assert.deepEqual(removed, [2, 1]);
});
