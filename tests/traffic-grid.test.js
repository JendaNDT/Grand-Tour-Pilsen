import assert from 'node:assert/strict';
import test from 'node:test';
import {
  beginTrafficQueries,
  endTrafficQueries,
  appendTraffic,
  removeTraffic,
  junctionTraffic,
  nearbyTraffic,
  refreshTraffic,
  trafficInBounds,
} from '../src/game/traffic-grid.js';
import { Traffic } from '../src/game/traffic.js';
import { VehicleManager } from '../src/entities/vehicles.js';

function vehicles(count) {
  return Array.from({ length: count }, (_, i) => ({
    x: ((i * 47) % 512) - 256,
    z: ((i * 73) % 384) - 192,
    y: 0,
    yaw: 0,
    halfLen: 2,
    radius: 1,
    mode: 'ai',
    vx: 0,
    vz: 0,
  }));
}

test('mřížka vybírá stejná vozidla ve stejném pořadí jako průchod celým polem', () => {
  const cars = vehicles(127);
  beginTrafficQueries(cars);
  for (const x of [-128, -64, -0.01, 0, 32, 63.99, 128]) {
    for (const radius of [0, 10, 30, 32, 65, 300]) {
      for (const z of [-96, 0, 64]) {
        const inside = (c) => Math.abs(c.x - x) <= radius && Math.abs(c.z - z) <= radius;
        assert.deepEqual(nearbyTraffic(cars, x, z, radius).filter(inside), cars.filter(inside));
      }
    }
  }
  for (const i of [1, 31, 32, 63, 64, 126]) {
    cars[i].x = cars[i].z = 0;
    refreshTraffic(cars, cars[i]);
  }
  assert.deepEqual(
    nearbyTraffic(cars, 0, 0, 0).filter((c) => !c.x && !c.z),
    cars.filter((c) => !c.x && !c.z),
  );
  const selected = cars.slice(2, 12);
  assert.equal(nearbyTraffic(selected, 0, 0, 30), selected);
  endTrafficQueries(cars);
  assert.equal(nearbyTraffic(cars, 0, 0, 30), cars);
});

test('přeřazení, výměna a zmizení vozu zachová aktuální překážky a jejich přednost', () => {
  const cars = vehicles(70);
  const a = {},
    b = {};
  const car = cars[33];
  car.trafficStop = { movement: { control: { group: a } } };
  beginTrafficQueries(cars);
  assert.deepEqual(junctionTraffic(cars, a), [car]);
  car.junctionMovement = { control: { group: b } };
  cars[64].control = { group: b };
  refreshTraffic(cars, car);
  refreshTraffic(cars, cars[64]);
  assert.deepEqual(junctionTraffic(cars, b), [car, cars[64]]);
  assert.deepEqual(junctionTraffic(cars, a), []);
  cars.splice(33, 1);
  removeTraffic(cars, car);
  cars.push({ ...car });
  appendTraffic(cars, cars.at(-1));
  assert.deepEqual(junctionTraffic(cars, b), [cars[63], cars.at(-1)]);
  removeTraffic(cars, cars.pop());
  assert.deepEqual(junctionTraffic(cars, b), [cars[63]]);
});

test('řidič dá přednost autobusu vyjíždějícímu za hranicí okolních buněk', () => {
  const obstacles = vehicles(100);
  const bus = obstacles[75];
  Object.assign(bus, { x: 0, z: 49, halfLen: 6, departureLane: { x: 0, z: 49, tx: 0, tz: 1 } });
  const car = { x: 0, y: 0, z: 0, yaw: 0, speed: 5, halfLen: 2, radius: 1, type: { wid: 2 } };
  const manager = Object.assign(Object.create(VehicleManager.prototype), { cars: [car], obstacles });
  const limit = () => manager._obstacleLimit(car, 25, null, null);
  const expected = limit();
  assert.equal(manager.lastObstacleCandidates, obstacles.length);
  assert.ok(expected < 25);
  beginTrafficQueries(obstacles);
  assert.equal(limit(), expected);
  assert.ok(manager.lastObstacleCandidates < obstacles.length / 2);
  bus.departureLane = null;
  refreshTraffic(obstacles, bus);
  assert.ok(!trafficInBounds(obstacles, -30, -30, 30, 30, 0, true).includes(bus));
  assert.equal(limit(), 25);
});

test('dlouhý článek přesahující hranici buňky stále obsazuje výjezd', () => {
  const vehiclesOnRoad = vehicles(70);
  for (const v of vehiclesOnRoad) v.x = 300;
  const section = vehiclesOnRoad[42];
  Object.assign(section, { x: 0, z: 35, halfLen: 12 });
  const traffic = Object.assign(Object.create(Traffic.prototype), {
    world: { eLen: [100], edgePoint: (_edge, s, _lane, out) => Object.assign(out, { x: 0, z: s }) },
  });
  const car = { y: 0, radius: 1 };
  const occupied = () => traffic.laneOccupied(car, 0, 0, 19, 25, [], vehiclesOnRoad);
  assert.equal(occupied(), true);
  beginTrafficQueries(vehiclesOnRoad);
  assert.equal(occupied(), true);
  section.x = 150;
  refreshTraffic(vehiclesOnRoad, section);
  assert.equal(occupied(), false);
});

test('přednost a první odbočující vůz se shodují s úplným seznamem i u vzdáleného návěstidla', () => {
  const others = vehicles(96);
  const traffic = Object.assign(Object.create(Traffic.prototype), {
    world: { eTo: [0], nodeX: [0], nodeZ: [0] },
  });
  const control = { edge: 0, x: 0, z: 0, tx: 0, tz: 1, group: {}, axis: 0 };
  const mine = { control, lane: 0, edge: 1, exitLane: 2, left: true };
  const car = { x: 0, y: 0, z: -6, halfLen: 2, radius: 1, speed: 1, type: { wid: 2 } };
  for (const i of [35, 83]) {
    const other = others[i];
    other.x = 280 + i;
    other.junctionMovement = { ...mine, lane: 1 };
  }
  Object.assign(others[57], { x: 0, z: 34, vz: -14 });
  const decisions = () => [traffic.conflict(car, control, others, []), traffic.turnInProgress(car, mine, others)];
  const expected = decisions();
  assert.equal(expected[0], true);
  assert.equal(expected[1], others[35].junctionMovement);
  beginTrafficQueries(others);
  assert.deepEqual(decisions(), expected);
  others[35].junctionMovement = null;
  refreshTraffic(others, others[35]);
  assert.equal(traffic.turnInProgress(car, mine, others), others[83].junctionMovement);
});
