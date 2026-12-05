import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Object3D } from 'three/webgpu';
import { TransitBodies } from '../src/physics/transit-bodies.js';
import { loadJolt } from '../src/physics/jolt.js';
import { layers, PhysicsWorld } from '../src/physics/world.js';
import { TrafficBodies } from '../src/physics/traffic-bodies.js';

test('kapsle do 80 m zaznamená průjezd auta, v jiném patře střet nenastane', async () => {
  const physics = new PhysicsWorld(await loadJolt()),
    traffic = new TrafficBodies(physics);
  const ped = { x: 80, y: 0, z: 0, state: 'walk' };
  const car = { isCar: true, x: 80, y: 0, z: -4, yaw: 0, type: { wid: 2, h: 1.5, len: 4 } };
  const game = { focus: { x: 0, z: 0 }, peds: { peds: [ped] }, vehicles: { cars: [car] } };
  let hits = 0;
  physics.onPedContact = (person, vehicle) => {
    assert.equal(person.GetObjectLayer(), layers.CHARACTER);
    assert.equal(traffic.owners.get(person.GetID().GetIndexAndSequenceNumber()), ped);
    assert.equal(traffic.carForBody(vehicle.GetID().GetIndexAndSequenceNumber()), car);
    if (Math.abs(vehicle.GetLinearVelocity().GetZ()) > 9.9) hits++;
  };
  function frame() {
    traffic.update(game, 1 / 60);
    physics.update(1 / 60);
  }
  try {
    frame();
    assert.equal(traffic.active.size, 2);
    for (let i = 0; i < 48; i++) {
      car.z += 10 / 60;
      frame();
    }
    assert.ok(hits > 0);
    car.y = 5;
    frame();
    hits = 0;
    for (let i = 0; i < 48; i++) {
      car.z -= 10 / 60;
      frame();
    }
    assert.equal(hits, 0);
    ped.x += 0.1;
    frame();
    assert.equal(traffic.active.has(ped), false);
    game.vehicles.cars.length = 0;
    frame();
    assert.equal(traffic.owners.size, 0);
  } finally {
    physics.Jolt.destroy(traffic.pos);
    physics.Jolt.destroy(traffic.rotation);
    physics.dispose();
  }
});

test('stojící auta, chodci a MHD vynechají pohyb kolizního tělesa a po dojezdu zastaví', async () => {
  const physics = new PhysicsWorld(await loadJolt());
  const traffic = new TrafficBodies(physics);
  const transit = new TransitBodies(physics);
  const ped = { x: 2, y: 0, z: 0, state: 'walk' };
  const car = { isCar: true, x: 4, y: 0, z: 0, yaw: 0, pitch: 0.2, roll: 0.1, type: { wid: 2, h: 1.5, len: 4 } };
  const mesh = new Object3D();
  mesh.position.x = 8;
  const bus = { visible: true, meshes: [mesh], sections: [{ length: 10 }] };
  const game = { focus: { x: 0, z: 0 }, peds: { peds: [ped] }, vehicles: { cars: [car] } };
  const move = physics.bodies.MoveKinematic.bind(physics.bodies);
  let moves = 0;
  physics.bodies.MoveKinematic = (...args) => {
    moves++;
    move(...args);
  };
  const dt = 1 / 60;
  const frame = () => {
    traffic.update(game, dt);
    transit.update([bus], game.focus, dt);
    physics.update(dt);
  };
  try {
    frame();
    frame();
    assert.equal(moves, 0);
    const body = traffic.active.get(car).body;
    assert.ok(Math.abs(body.GetRotation().GetX()) > 0.08 && Math.abs(body.GetRotation().GetZ()) > 0.04);
    ped.x += 0.1;
    car.pitch += 0.1;
    mesh.position.x += 0.1;
    frame();
    assert.equal(moves, 3);
    frame();
    frame();
    assert.equal(moves, 3);
    for (const entry of [...traffic.active.values(), ...transit.sections.values()]) {
      assert.equal(entry.body.GetLinearVelocity().LengthSq(), 0);
      assert.equal(entry.body.GetAngularVelocity().LengthSq(), 0);
    }
    assert.ok(Math.abs(traffic.active.get(ped).body.GetPosition().GetX() - ped.x) < 1e-6);
    assert.ok(Math.abs(transit.sections.get(mesh).body.GetPosition().GetX() - mesh.position.x) < 1e-6);
  } finally {
    traffic.removeProxy(car);
    traffic.removeProxy(ped);
    const entry = transit.sections.get(mesh);
    if (entry) transit.remove(mesh, entry);
    for (const value of [traffic.pos, traffic.rotation, transit.pos, transit.rotation]) physics.Jolt.destroy(value);
    physics.dispose();
  }
});
