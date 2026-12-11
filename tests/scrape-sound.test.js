import assert from 'node:assert/strict';
import test from 'node:test';
import { SCRAPE, scrapeKind, tangentialSpeed, uprightness } from '../src/physics/scrape.js';
import { loadJolt } from '../src/physics/jolt.js';
import { layers, PhysicsWorld } from '../src/physics/world.js';

test('dření: rychlost po povrchu nepočítá složku do překážky', () => {
  // Auto jede podél zdi (osa z) 8 m/s a tlačí do ní (osa x) 2 m/s.
  assert.equal(tangentialSpeed(2, 0, 8, 1, 0, 0), 8);
  // Čelní náraz nemá žádnou složku po povrchu.
  assert.equal(tangentialSpeed(5, 0, 0, -1, 0, 0), 0);
  assert.ok(Math.abs(tangentialSpeed(3, 4, 0, 0, 0, 1) - 5) < 1e-12);
});

test('dření: bok o zeď skřípe, převrácené auto po zemi drhne, dosednutí na kolech mlčí', () => {
  const up = uprightness(0, 0);
  const roof = uprightness(1, 0);
  const side = uprightness(Math.SQRT1_2, 0);
  assert.equal(up, 1);
  assert.equal(roof, -1);
  assert.ok(Math.abs(side) < 1e-12);
  // Zeď, svodidlo nebo jiné auto: normála vodorovná.
  assert.equal(scrapeKind(true, 0.1, up), 'scrape');
  assert.equal(scrapeKind(false, 0.9, up), 'scrape');
  // Zem: auto na kolech nedrhne (obrubník, hrbol), na boku a na střeše ano.
  assert.equal(scrapeKind(true, 0.95, up), null);
  assert.equal(scrapeKind(true, -0.95, up), null);
  assert.equal(scrapeKind(true, 0.95, side), 'grind');
  assert.equal(scrapeKind(true, 0.95, roof), 'grind');
  assert.equal(scrapeKind(true, SCRAPE.ground - 0.01, roof), 'scrape');
});

// Statická zem, zeď podél osy z na x = 3 a kvádr velikosti auta na vrstvě aut.
async function scene(position, rotation, velocity) {
  const physics = new PhysicsWorld(await loadJolt());
  const { Jolt, bodies } = physics;
  const statics = [
    [40, 0.5, 40, 0, -0.5, 0],
    [0.5, 2, 40, 3.5, 2, 0],
  ];
  for (const [hx, hy, hz, x, y, z] of statics) {
    const half = new Jolt.Vec3(hx, hy, hz),
      pos = new Jolt.RVec3(x, y, z),
      rot = new Jolt.Quat(0, 0, 0, 1);
    const settings = new Jolt.BodyCreationSettings(
      new Jolt.BoxShape(half),
      pos,
      rot,
      Jolt.EMotionType_Static,
      layers.STATIC,
    );
    bodies.CreateAndAddBody(settings, Jolt.EActivation_DontActivate);
    for (const value of [settings, half, pos, rot]) Jolt.destroy(value);
  }
  const half = new Jolt.Vec3(0.9, 0.7, 2.2),
    pos = new Jolt.RVec3(...position),
    rot = new Jolt.Quat(...rotation);
  const settings = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(half),
    pos,
    rot,
    Jolt.EMotionType_Dynamic,
    layers.VEHICLE,
  );
  const car = bodies.CreateAndAddBody(settings, Jolt.EActivation_Activate);
  for (const value of [settings, half, pos, rot]) Jolt.destroy(value);
  const v = new Jolt.Vec3(...velocity);
  bodies.SetLinearVelocity(car, v);
  Jolt.destroy(v);
  const events = [];
  physics.onScrape = (body, kind, speed, x, y, z) => events.push({ kind, speed, x, y, z });
  for (let i = 0; i < 30; i++) physics.engine.Step(1 / 60, 1);
  physics.dispose();
  return events;
}

test('dření v Jolt: auto podél zdi skřípe, stání a čelní náraz ne, převrácené auto po zemi drhne', async () => {
  // Kvádr stojí na zemi těsně u zdi, jede podél ní 8 m/s a mírně do ní.
  const along = await scene([2.1, 0.7, 0], [0, 0, 0, 1], [0.5, 0, 8]);
  assert.ok(along.length > 10, `hlášení ${along.length}`);
  assert.ok(
    along.every((e) => e.kind === 'scrape'),
    'jen skřípění',
  );
  assert.ok(along.every((e) => Math.abs(e.x - 3) < 0.2 && e.y > 0 && e.y < 1.5));
  assert.ok(Math.max(...along.map((e) => e.speed)) > 6);

  // Stojí u zdi bez pohybu, nebo jede po zemi na kolech: žádné dření.
  assert.deepEqual(await scene([2.1, 0.7, 0], [0, 0, 0, 1], [0, 0, 0]), []);
  assert.deepEqual(await scene([-10, 0.7, 0], [0, 0, 0, 1], [0, 0, 8]), []);

  // Čelní náraz do zdi: rychlost je kolmo na zeď, po povrchu skoro žádná.
  const front = await scene([0, 0.7, 0], [0, Math.SQRT1_2, 0, Math.SQRT1_2], [6, 0, 0]);
  assert.equal(front.filter((e) => e.kind === 'scrape').length, 0);

  // Na střeše klouže po zemi: drhne.
  const roof = await scene([-10, 0.7, 0], [0, 0, 1, 0], [0, 0, 8]);
  assert.ok(roof.length > 10, `hlášení ${roof.length}`);
  assert.ok(roof.every((e) => e.kind === 'grind' && e.y < 0.2));
});
