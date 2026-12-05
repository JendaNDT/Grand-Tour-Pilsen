import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadJolt } from '../src/physics/jolt.js';
import { layers, PhysicsWorld } from '../src/physics/world.js';

test('těleso padá, narazí do podložky a zůstane na ní stát', async () => {
  const Jolt = await loadJolt();
  const world = new PhysicsWorld(Jolt);
  const contacts = [];
  world.onImpact = (a, b, impulse) => contacts.push(impulse);
  const createBox = (height, dynamic) => {
    const half = new Jolt.Vec3(0.5, 0.5, 0.5);
    const shape = new Jolt.BoxShape(half);
    const pos = new Jolt.RVec3(0, height, 0);
    const rotation = new Jolt.Quat(0, 0, 0, 1);
    const settings = new Jolt.BodyCreationSettings(
      shape,
      pos,
      rotation,
      dynamic ? Jolt.EMotionType_Dynamic : Jolt.EMotionType_Static,
      dynamic ? layers.VEHICLE : layers.STATIC,
    );
    const body = world.bodies.CreateBody(settings);
    world.bodies.AddBody(body.GetID(), dynamic ? Jolt.EActivation_Activate : Jolt.EActivation_DontActivate);
    for (const value of [settings, pos, rotation, half]) Jolt.destroy(value);
    return body;
  };
  const floor = createBox(0, false);
  const box = createBox(4, true);
  try {
    for (let i = 0; i < 20; i++) world.engine.Step(1 / 60, 1);
    assert.ok(box.GetPosition().GetY() < 3.6);
    for (let i = 0; i < 220; i++) world.engine.Step(1 / 60, 1);
    assert.ok(Math.abs(box.GetPosition().GetY() - 1) < 0.025);
    assert.ok(Math.abs(box.GetLinearVelocity().GetY()) < 0.01);
    assert.ok(contacts.some((impulse) => impulse > 0));
  } finally {
    for (const body of [box, floor]) {
      const id = body.GetID();
      world.bodies.RemoveBody(id);
      world.bodies.DestroyBody(id);
    }
    world.dispose();
  }
});

test('do odhadu nárazu se promítne otáčení karoserie na místě', async () => {
  const Jolt = await loadJolt();
  const world = new PhysicsWorld(Jolt);
  const create = (dynamic) => {
    const half = dynamic ? new Jolt.Vec3(0.25, 0.25, 1.3) : new Jolt.Vec3(3, 2, 0.1);
    const pos = new Jolt.RVec3(0, 2, dynamic ? -1.24 : 0.1);
    const rotation = new Jolt.Quat(0, dynamic ? Math.sin(Math.PI / 8) : 0, 0, dynamic ? Math.cos(Math.PI / 8) : 1);
    const settings = new Jolt.BodyCreationSettings(
      new Jolt.BoxShape(half),
      pos,
      rotation,
      dynamic ? Jolt.EMotionType_Dynamic : Jolt.EMotionType_Static,
      dynamic ? layers.VEHICLE : layers.STATIC,
    );
    if (dynamic) {
      settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
      settings.mMassPropertiesOverride.mMass = 1000;
    }
    const body = world.bodies.CreateBody(settings);
    world.bodies.AddBody(body.GetID(), dynamic ? Jolt.EActivation_Activate : Jolt.EActivation_DontActivate);
    for (const value of [settings, rotation, pos, half]) Jolt.destroy(value);
    return body;
  };
  const wall = create(false);
  const car = create(true);
  const angular = new Jolt.Vec3(0, -7, 0);
  try {
    car.SetAngularVelocity(angular);
    let collision;
    world.onImpact = (_first, _second, impulse) => {
      collision ??= { forward: car.GetLinearVelocity().GetZ(), impulse };
    };
    for (let i = 0; i < 15 && !collision; i++) world.step(1 / 60);
    assert.ok(collision);
    assert.equal(collision.forward, 0);
    assert.ok(collision.impulse > 1000, JSON.stringify(collision));
  } finally {
    for (const body of [car, wall]) {
      const id = body.GetID();
      world.bodies.RemoveBody(id);
      world.bodies.DestroyBody(id);
    }
    Jolt.destroy(angular);
    world.dispose();
  }
});
