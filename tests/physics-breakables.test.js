import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three/webgpu';
import { Breakables } from '../src/physics/breakables.js';
import { DebrisBudget } from '../src/physics/debris.js';
import { LampBodies } from '../src/physics/lamp-bodies.js';
import { loadJolt } from '../src/physics/jolt.js';
import { PhysicsWorld, layers } from '../src/physics/world.js';

const Jolt = await loadJolt();

for (const [kmh, expected, fullBudget] of [
  [10, 'intact'],
  [30, 'broken'],
  [60, 'broken'],
  [60, 'broken', true],
]) {
  test(`malé auto při ${kmh} km/h narazí do pouliční lampy${fullBudget ? ' při plném rozpočtu trosek' : ''}`, () => {
    const physics = new PhysicsWorld(Jolt),
      registry = new Breakables();
    const lamps = new LampBodies(physics, registry, new Scene());
    const lamp = { id: 'lamp/0/0', height: 6.2, head: 0.5, x: 0, y: 0, z: 0 };
    lamps.load([lamp]);
    lamps.step(0);
    const half = new Jolt.Vec3(0.85, 0.6, 1.7),
      pos = new Jolt.RVec3(0, 1.5, -2.3);
    const rotation = new Jolt.Quat(0, 0, 0, 1);
    const settings = new Jolt.BodyCreationSettings(
      new Jolt.BoxShape(half),
      pos,
      rotation,
      Jolt.EMotionType_Dynamic,
      layers.VEHICLE,
    );
    settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    settings.mMassPropertiesOverride.mMass = 1000;
    const car = physics.bodies.CreateBody(settings);
    physics.bodies.AddBody(car.GetID(), Jolt.EActivation_Activate);
    const v = new Jolt.Vec3(0, 0, kmh / 3.6);
    physics.bodies.SetLinearVelocity(car.GetID(), v);
    if (fullBudget) {
      physics.debris = new DebrisBudget(
        () => 1,
        () => false,
      );
      physics.debris.add(car, () => assert.fail('Stávající těleso má zůstat v rozpočtu.'));
    }
    physics.onBreakableHit = (...args) => lamps.contact(...args);
    let breakSpeed;
    for (let i = 0; i < 45; i++) {
      physics.step(1 / 60);
      lamps.step(i / 60, fullBudget && i < 10 ? 0 : 20);
      if (registry.state(lamp.id) === 'broken') breakSpeed ??= car.GetLinearVelocity().GetZ();
    }
    assert.equal(registry.state(lamp.id), expected);
    assert.equal(lamps.bodies.has(lamp.id), expected === 'intact');
    assert.equal(lamps.debris.get(lamp.id)?.length ?? 0, expected === 'intact' || fullBudget ? 0 : 2);
    if (expected === 'broken') {
      assert.ok(breakSpeed > (kmh / 3.6) * 0.85 && breakSpeed < kmh / 3.6, `Rychlost po kontaktu ${breakSpeed}`);
      assert.ok(car.GetPosition().GetZ() > 2);
    } else assert.ok(car.GetPosition().GetZ() < -1);
    lamps.unload([lamp]);
    lamps.step(1);
    for (const object of [settings, half, pos, rotation, v]) Jolt.destroy(object);
    lamps.dispose();
    physics.dispose();
  });
}

test('lampy a jejich trosky se při ukončení hry uvolní právě jednou', (t) => {
  const physics = new PhysicsWorld(Jolt);
  const scene = new Scene();
  const lamps = new LampBodies(physics, new Breakables(), scene);
  const lamp = { id: 'lamp/0/0', height: 6.2, head: 0.5, x: 0, y: 0, z: 0 };
  const empty = physics.system.GetNumBodies();
  lamps.load([lamp, { ...lamp, id: 'lamp/0/1', x: 4 }]);
  lamps.step(0);
  lamps.scatter({ ...lamp, id: 'lamp/0/2', x: 8 }, { vx: 3, vz: 0 });
  assert.equal(physics.system.GetNumBodies(), empty + 4);
  assert.equal(scene.children.length, 2);
  const destroy = t.mock.method(Jolt, 'destroy');
  try {
    physics.disposeManagers();
    lamps.dispose();
    assert.equal(physics.system.GetNumBodies(), empty);
    assert.equal(scene.children.length, 0);
    assert.deepEqual([lamps.bodies.size, lamps.byBody.size, lamps.debris.size], [0, 0, 0]);
    for (const resource of [lamps.position, lamps.rotation, lamps.vector]) {
      assert.equal(destroy.mock.calls.filter((call) => call.arguments[0] === resource).length, 1);
    }
  } finally {
    destroy.mock.restore();
    physics.dispose();
  }
});
