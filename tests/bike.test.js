import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIKE_STATIONS, loadBikeStock } from '../src/game/bike-stations.js';
import { BikeWheelProbe, bikeTurn, pedalSpeed, slideBikeVelocity } from '../src/physics/bike-motion.js';
import { loadJolt } from '../src/physics/jolt.js';
import { layers, PhysicsWorld } from '../src/physics/world.js';

test('seznam Pilsen Bike má jedinečná stanoviště s ověřeným místem uvnitř původní zóny', () => {
  assert.equal(BIKE_STATIONS.length, 152);
  assert.equal(new Set(BIKE_STATIONS.map((station) => station.id)).size, BIKE_STATIONS.length);
  assert.equal(BIKE_STATIONS.filter((station) => station.dx !== 0 || station.dz !== 0).length, 9);
  for (const { dx, dz, parking, signSide, yaw, radius, capacity, name } of BIKE_STATIONS) {
    assert.ok(name && Number.isFinite(yaw) && Number.isSafeInteger(capacity) && capacity > 0);
    assert.ok(Math.hypot(dx, dz) + 3 <= radius, name);
    assert.ok((parking === 1 || parking === 2) && (signSide === -1 || signSide === 1), name);
  }
});

test('rozšíření sítě zachová stav pilotu a doplní počáteční kolo u nových stanovišť', () => {
  const load = (saved) => {
    const stock = loadBikeStock(BIKE_STATIONS, saved);
    assert.equal(Object.keys(stock).length, BIKE_STATIONS.length);
    for (const { id } of BIKE_STATIONS) {
      if (id !== '43' && id !== '57') assert.equal(stock[id], 1);
    }
    return { 43: stock[43], 57: stock[57] };
  };
  assert.deepEqual(load(), { 43: 1, 57: 1 });
  assert.deepEqual(load({ stock: { 43: 0, 57: 1 }, origin: '43' }), { 43: 1, 57: 1 });
  assert.deepEqual(load({ stock: { 43: 0, 57: 2 }, origin: null }), { 43: 0, 57: 2 });
  assert.deepEqual(load({ stock: { 43: -1, 57: 99 }, origin: '43' }), { 43: 1, 57: 1 });
  assert.deepEqual(load({ stock: { 43: 10, 57: 5 }, origin: '57' }), { 43: 10, 57: 5 });
  assert.equal(loadBikeStock(BIKE_STATIONS, { stock: { 165: 0 }, origin: '165' })['165'], 1);
});

test('elektrokolo se rozjede v kopci, vypne přípomoc při 25 km/h a při brzdění může zatáčet', () => {
  const step = 1 / 60;
  assert.ok(pedalSpeed(0, 1, 0, 0.18, step) > 0);
  assert.ok(pedalSpeed(2, 1, 0, 0.11, step) < pedalSpeed(2, 1, 0, 0, step));
  assert.ok(pedalSpeed(8, 1, 0, 0, step) <= 8);
  const braking = pedalSpeed(3, 0, 1, -0.1, step);
  assert.ok(braking < 3);
  assert.ok(bikeTurn(braking, 0.8) > 0);
  assert.equal(pedalSpeed(0.01, 0, 1, -0.1, step), 0);
});

test('ve stoupání elektrokolo zabrzdí dřív a v klesání dojede dál', (t) => {
  const distance = (grade) => {
    const dt = 1 / 60;
    let speed = 6;
    let travelled = 0;
    for (let i = 0; speed > 0 && i < 180; i++) {
      speed = pedalSpeed(speed, 0, 1, grade, dt);
      travelled += speed * dt;
    }
    assert.equal(speed, 0);
    return travelled;
  };
  const uphill = distance(0.18),
    flat = distance(0),
    downhill = distance(-0.18);
  t.diagnostic(
    `Brzdná dráha při 21,6 km/h: do kopce ${uphill.toFixed(2)} m, na rovině ${flat.toFixed(2)} m, z kopce ${downhill.toFixed(2)} m.`,
  );
  assert.ok(uphill < flat * 0.9 && downhill > flat * 1.15);
  assert.equal(pedalSpeed(0, 0, 1, -0.18, 1 / 60), 0);
});

test('dotyk zdi zruší jen rychlost do stěny a dovolí od ní odjet', () => {
  const velocity = { x: 2, z: 3 };
  assert.equal(slideBikeVelocity(velocity, -1, 0), true);
  assert.deepEqual(velocity, { x: 0, z: 3 });
  velocity.x = -1;
  assert.equal(slideBikeVelocity(velocity, -1, 0), false);
  assert.deepEqual(velocity, { x: -1, z: 3 });
});

test('přední kolo sklouzne podél auta a zábradlí a přejede nízký obrubník', async () => {
  const Jolt = await loadJolt();
  const physics = new PhysicsWorld(Jolt);
  const probe = new BikeWheelProbe(physics);
  function box(x, y, z, width, height, length, layer, motion = Jolt.EMotionType_Static) {
    const half = new Jolt.Vec3(width, height, length);
    const position = new Jolt.RVec3(x, y, z);
    const rotation = new Jolt.Quat(0, 0, 0, 1);
    const settings = new Jolt.BodyCreationSettings(new Jolt.BoxShape(half), position, rotation, motion, layer);
    physics.bodies.CreateAndAddBody(settings, Jolt.EActivation_DontActivate);
    for (const resource of [settings, rotation, position, half]) Jolt.destroy(resource);
  }
  try {
    box(1.25, 0.75, 0, 0.25, 0.75, 1.5, layers.VEHICLE, Jolt.EMotionType_Kinematic);
    box(-1.1, 0.5, 0, 0.1, 0.5, 4, layers.RAILING);
    box(0, 0.075, 4.5, 1, 0.075, 0.5, layers.STATIC);
    for (const side of [-1, 1]) {
      const velocity = { x: side * 2, z: 3 };
      assert.equal(probe.slide(side * 0.85, 0.33, 0, velocity), true);
      assert.ok(Math.abs(velocity.x) < 1e-5);
      assert.ok(Math.abs(velocity.z - 3) < 1e-5);
    }
    const straight = { x: 3, z: 0 };
    assert.equal(probe.slide(0.85, 0.33, 0, straight), true);
    assert.ok(Math.hypot(straight.x, straight.z) < 1e-5);
    const outside = { x: 3, z: 0 };
    assert.equal(probe.slide(0.85, 3, 0, outside), false);
    const curb = { x: 0, z: 3 };
    assert.equal(probe.slide(0, 0.33, 3.9, curb), false);
    assert.deepEqual(curb, { x: 0, z: 3 });
  } finally {
    probe.dispose();
    physics.dispose();
  }
});
