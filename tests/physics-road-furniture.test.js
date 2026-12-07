import assert from 'node:assert/strict';
import test from 'node:test';
import { streetFixtures } from '../src/world/street-furniture.js';
import { WalkingCharacter } from '../src/physics/character.js';
import { Breakables } from '../src/physics/breakables.js';
import { DebrisBudget } from '../src/physics/debris.js';
import { PhysicsWorld, layers } from '../src/physics/world.js';
import { loadJolt } from '../src/physics/jolt.js';
import { RoadFurnitureBodies } from '../src/physics/road-furniture.js';
import { TileColliders, staticMeshBody } from '../src/physics/colliders.js';
const Jolt = await loadJolt();

for (const [style, speed, broken, fullBudget] of [
  ['stone', 50, false],
  ['open', 60, true],
  ['open', 60, true, true],
  ['solid', 10, false],
  ['closure', 20, true],
  ['bench', 18, true],
  ['bin', 14, true],
  ['shelter', 18, true],
]) {
  test(`překážka ${style} při herním nárazu ${speed} km/h${fullBudget ? ' při plném rozpočtu trosek' : ''}`, () => {
    const physics = new PhysicsWorld(Jolt),
      registry = new Breakables();
    const rail = (x, id) => ({
      id: 'railing/0/' + id,
      style,
      tile: 0,
      x,
      y: 0.5,
      z: 0.05,
      height: 1,
      corners: [
        [x - 1.25, 0, 0],
        [x + 1.25, 0, 0],
        [x + 1.25, 0, 0.1],
        [x - 1.25, 0, 0.1],
      ],
    });
    const closure = {
      id: 'closure/0/0',
      tile: 0,
      x: 0,
      y: 0.44,
      z: 0,
      closure: [0, 0, 0, 1, 4],
      obstacles: [0, 0, 0.66],
    };
    const isClosure = style === 'closure',
      isStreet = ['bench', 'bin', 'shelter'].includes(style);
    const street = streetFixtures(
      { id: 'fiktivni-vzorek', kind: style, x: 0, z: 0, yaw: 0 },
      { heightAt: () => 0, chunkIndex: () => 0 },
    );
    const target = isStreet ? street.find((f) => Number.isFinite(f.impulse)) : isClosure ? closure : rail(0, 0);
    const edge = rail(2.5, 1),
      obstacles = new Set([closure.obstacles]);
    const world = {
      breakables: registry,
      heightAt: () => 0,
      bridgeEdges: new Map([[0, isClosure || isStreet ? [] : [target, edge]]]),
      streetFixtures: new Map([[0, street]]),
      closureChunks: new Map([[0, isClosure ? [closure] : []]]),
      addObstacles: (list) => obstacles.add(list),
      removeObstacles: (list) => obstacles.delete(list),
    };
    const manager = new RoadFurnitureBodies(physics, world, staticMeshBody);
    physics.onImpact = () => {};
    physics.onRailingHit = (...args) => manager.contact(...args);
    manager.load(0);
    manager.step(0);
    const floor = staticMeshBody(
      physics,
      Float32Array.from([-20, 0, -20, -20, 0, 20, 20, 0, -20, 20, 0, -20, -20, 0, 20, 20, 0, 20]),
    );
    if (fullBudget) {
      physics.debris = new DebrisBudget(
        () => 1,
        () => false,
      );
      physics.debris.add(floor, () => assert.fail('Stávající těleso má zůstat v rozpočtu.'));
    }
    const half = new Jolt.Vec3(0.7, 0.38, 1.35),
      pos = new Jolt.RVec3(0, 0.55, -2),
      rot = new Jolt.Quat(0, 0, 0, 1);
    const settings = new Jolt.BodyCreationSettings(
      new Jolt.BoxShape(half),
      pos,
      rot,
      Jolt.EMotionType_Dynamic,
      layers.VEHICLE,
    );
    settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    settings.mMassPropertiesOverride.mMass = 1000;
    const car = physics.bodies.CreateBody(settings);
    physics.bodies.AddBody(car.GetID(), Jolt.EActivation_Activate);
    half.Set(0, 0, speed / 3.6);
    physics.bodies.SetLinearVelocity(car.GetID(), half);
    try {
      for (let i = 0; i < 75; i++) {
        physics.engine.Step(1 / 60, 1);
        manager.step(i / 60);
      }
      assert.equal(registry.state(target.id), broken ? (isClosure ? 'moved' : 'broken') : 'intact');
      assert.equal(registry.state(edge.id), 'intact');
      for (const frame of street.filter((f) => !Number.isFinite(f.impulse)))
        assert.equal(registry.state(frame.id), 'intact');
      if (broken) assert.ok(car.GetPosition().GetZ() > 0);
      if (fullBudget) {
        assert.equal(manager.loose.has(target.id), false);
        assert.equal(physics.debris.items.size, 1);
        assert.ok(manager.footRails.has(0));
      }
      if (isClosure) assert.ok(!obstacles.has(closure.obstacles));
      manager.unload(0);
      manager.step(2);
      manager.load(0);
      manager.step(3);
      assert.equal(registry.state(target.id) === 'intact', !broken);
      if (broken && !isClosure && !isStreet) {
        const player = { x: 0, y: 0, z: -2, vx: 0, vy: 0, vz: 4, grounded: true, fallStart: 0 };
        const walker = new WalkingCharacter(physics, player);
        try {
          for (let i = 0; i < 90; i++) walker.move(1 / 60, player, false);
          assert.ok(player.grounded && player.z > -0.6 && player.z < 0, JSON.stringify(player));
        } finally {
          walker.dispose();
        }
      }
      manager.repair(registry.repairDue(28 * 3600));
      manager.step(28 * 3600);
      assert.equal(registry.state(target.id), 'intact');
      if (isClosure) assert.deepEqual([...obstacles], [closure.obstacles]);
    } finally {
      manager.unload(0);
      manager.step(29 * 3600);
      manager.destroyBody(car);
      manager.destroyBody(floor);
      for (const item of [settings, half, pos, rot]) Jolt.destroy(item);
      manager.dispose();
      physics.dispose();
    }
  });
}

function furnitureWorld(tile, registry = new Breakables()) {
  const rail = {
    id: `railing/${tile}/0`,
    style: 'open',
    tile,
    x: 0,
    y: 0.5,
    z: 0.05,
    height: 1,
    corners: [
      [-1.25, 0, 0],
      [1.25, 0, 0],
      [1.25, 0, 0.1],
      [-1.25, 0, 0.1],
    ],
  };
  const closure = {
    id: `closure/${tile}/0`,
    tile,
    x: 6,
    y: 0.44,
    z: 0,
    closure: [6, 0, 0, 1, 4],
    obstacles: [6, 0, 0.66],
  };
  return {
    minX: 0,
    minZ: 0,
    rows: 0,
    cols: 0,
    rails: [],
    tunnels: [],
    breakables: registry,
    heightAt: () => 0,
    bridgeEdges: new Map([[tile, [rail]]]),
    streetFixtures: new Map(),
    closureChunks: new Map([[tile, [closure]]]),
    addObstacles() {},
    removeObstacles() {},
  };
}

test('ukončení zábradlí a zátarasů odstraní jejich tělesa a evidenci rozbití ponechá', (t) => {
  const physics = new PhysicsWorld(Jolt);
  const world = furnitureWorld(0);
  world.breakables.damage('closure/0/0', 'moved', 5);
  const manager = new RoadFurnitureBodies(physics, world, staticMeshBody);
  const empty = physics.system.GetNumBodies();
  manager.load(0);
  manager.step(0);
  assert.equal(manager.rails.size, 1);
  assert.equal(manager.loose.size, 1);
  assert.equal(physics.system.GetNumBodies(), empty + 2);
  const destroy = t.mock.method(Jolt, 'destroy');
  try {
    manager.dispose();
    manager.dispose();
    assert.equal(physics.system.GetNumBodies(), empty);
    assert.deepEqual(
      [manager.rails, manager.footRails, manager.loose, manager.byBody, manager.closureBodies, manager.tiles].map(
        (list) => list.size,
      ),
      [0, 0, 0, 0, 0, 0],
    );
    assert.equal(world.breakables.state('closure/0/0'), 'moved');
    assert.equal(physics.managers.has(manager), false);
    for (const resource of [manager.position, manager.vector, manager.rotation]) {
      assert.equal(destroy.mock.calls.filter((call) => call.arguments[0] === resource).length, 1);
    }
  } finally {
    destroy.mock.restore();
    physics.dispose();
  }
});

test('ukončení dlaždic odstraní kolizní sítě i zábradlí a dotaz pro výstup ponechá světu', (t) => {
  const physics = new PhysicsWorld(Jolt);
  const world = furnitureWorld(3);
  const unloaded = [];
  const lamps = { unload: (list) => unloaded.push(list) };
  const signs = { unload: (ci) => unloaded.push(ci) };
  const tiles = new TileColliders(physics, world, { heritage: { tiles: [] } }, null, lamps, signs);
  const empty = physics.system.GetNumBodies();
  const floor = Float32Array.of(-9, 0, -9, -9, 0, 9, 9, 0, -9, 9, 0, -9, -9, 0, 9, 9, 0, 9);
  tiles.tiles.set(3, [staticMeshBody(physics, floor)]);
  tiles.lampTiles.set(3, ['lampa']);
  tiles.roadFurniture.load(3);
  tiles.roadFurniture.step(0);
  assert.equal(physics.system.GetNumBodies(), empty + 3);
  const { ray } = tiles.exitHeightQuery;
  const furniture = tiles.roadFurniture;
  const destroy = t.mock.method(Jolt, 'destroy');
  try {
    tiles.dispose();
    tiles.dispose();
    assert.equal(physics.system.GetNumBodies(), empty);
    assert.deepEqual(
      [tiles.tiles.size, tiles.lampTiles.size, furniture.rails.size, furniture.loose.size],
      [0, 0, 0, 0],
    );
    assert.deepEqual(unloaded, [['lampa'], 3]);
    assert.equal(physics.managers.has(tiles) || physics.managers.has(furniture), false);
    assert.equal(destroy.mock.calls.filter((call) => call.arguments[0] === furniture.rotation).length, 1);
    assert.equal(destroy.mock.calls.filter((call) => call.arguments[0] === ray).length, 0);
    assert.equal(physics.exitHeightQuery, tiles.exitHeightQuery);
    physics.dispose();
    assert.equal(destroy.mock.calls.filter((call) => call.arguments[0] === ray).length, 1);
  } finally {
    destroy.mock.restore();
  }
});

test('ukončení světa zruší kolize dlaždic a vybavení ulic dřív než fyziku', (t) => {
  const physics = new PhysicsWorld(Jolt);
  const tiles = new TileColliders(physics, furnitureWorld(0), { heritage: { tiles: [] } });
  tiles.roadFurniture.load(0);
  tiles.roadFurniture.step(0);
  const destroy = t.mock.method(Jolt, 'destroy');
  physics.dispose();
  const order = destroy.mock.calls.map((call) => call.arguments[0]);
  const { position, vector, rotation } = tiles.roadFurniture;
  for (const resource of [position, vector, rotation]) {
    assert.equal(order.filter((value) => value === resource).length, 1);
    assert.ok(order.indexOf(resource) < order.indexOf(physics.engine));
  }
  assert.equal(physics.managers.size, 0);
});
