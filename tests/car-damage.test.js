import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Matrix4, Quaternion, Vector3, Scene } from 'three/webgpu';
import {
  CRUSH,
  crashHealthLoss,
  crumpleNoise,
  crushDepth,
  crushLimit,
  crushZones,
  dentCar,
  enginePower,
  panelLevels,
  restorePanels,
  steeringPull,
  WHEEL_LOSS,
  WHEELS,
} from '../src/entities/damage.js';
import { loadJolt } from '../src/physics/jolt.js';
import { layers, PhysicsWorld } from '../src/physics/world.js';
import { DebrisBudget } from '../src/physics/debris.js';
import { CarFragments } from '../src/physics/car-fragments.js';
import { withBrowserSearch } from './helpers/browser.js';

await withBrowserSearch('?quality=low', () => import('../src/config.js'));
const { Car } = await import('../src/entities/vehicles.js');
const { Garage } = await import('../src/game/garage.js');
const car = () => new Car('hatch', 0x508080);
const side = new Vector3(-0.84, 0.6, 0),
  inward = new Vector3(1, 0, 0);

test('promáčknutí patří jedinému vozu a každý vrchol ustoupí nejvýše o čtvrt metru', () => {
  const a = car(),
    b = car();
  const body = a.mesh.userData.batches.body,
    original = b.mesh.userData.batches.body.geometry;
  assert.equal(body.geometry, original);
  dentCar(a, 15, side, inward);
  assert.ok(a.damage.leftDoor > 0);
  assert.notEqual(body.geometry, original);
  const before = original.attributes.position,
    after = body.geometry.attributes.position;
  const p = new Vector3(),
    q = new Vector3();
  let max = 0;
  for (let i = 0; i < before.count; i++)
    max = Math.max(max, p.fromBufferAttribute(before, i).distanceTo(q.fromBufferAttribute(after, i)));
  assert.ok(max > 0.03 && max <= 0.250001);
  restorePanels(a, {});
  assert.equal(body.geometry, original);
});

test('odpojené dveře žijí jako samostatný fyzikální díl i po opravě původního auta', async () => {
  const a = car(),
    physics = new PhysicsWorld(await loadJolt());
  physics.debris = new DebrisBudget(
    () => 1,
    () => false,
  );
  const fragments = new CarFragments(physics, new Scene());
  try {
    const pose = {
      position: new Vector3(5, 3, 7),
      rotation: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2),
    };
    const height = 0.7;
    a.mesh.position.copy(pose.position);
    a.mesh.quaternion.copy(pose.rotation);
    a.mesh.translateY(-height);
    dentCar(a, 31, side, inward, (car, mesh, center) => {
      const expected = a.mesh.localToWorld(center.clone());
      fragments.queue(car, mesh, center, pose, height);
      assert.ok(mesh.position.distanceTo(expected) < 1e-6);
      assert.ok(mesh.quaternion.angleTo(pose.rotation) < 1e-6);
    });
    assert.equal(a.damage.leftDoor, 1);
    const { leftDoor } = a.mesh.userData.panels;
    const pos = a.mesh.userData.batches.body.geometry.attributes.position;
    assert.ok(pos.array.slice(leftDoor.start * 3, (leftDoor.start + leftDoor.count) * 3).every((v) => v === 0));
    fragments.step(0, a);
    assert.equal(fragments.active.size, 0);
    fragments.step(1, a);
    assert.equal(fragments.active.size, 1);
    const [body] = fragments.active.keys();
    assert.equal(body.GetObjectLayer(), layers.DEBRIS);
    restorePanels(a, {});
    physics.engine.Step(1 / 60, 1);
    fragments.step(1, a);
    assert.equal(physics.debris.items.size, 1);
    fragments.step(1, { x: 500, z: 0 });
    assert.equal(physics.debris.items.size, 0);
  } finally {
    fragments.dispose();
    physics.dispose();
  }
});

test('garáž načte staré uložení, oddělí kopii úrovní a omezí hodnoty dílů', () => {
  const garage = new Garage({});
  garage.load({ model: 'hatch', health: 79 });
  assert.deepEqual(garage.snapshot().damage, {});
  const a = car();
  garage.active = a;
  restorePanels(a, { leftDoor: 2, hood: 0.4, rearBumper: -1, unknown: 1 });
  const saved = garage.snapshot();
  assert.deepEqual(saved.damage, { leftDoor: 1, hood: 0.4 });
  restorePanels(a, {});
  assert.deepEqual(panelLevels(saved.damage), { leftDoor: 1, hood: 0.4 });
});

test('poškozený motor ztrácí výkon a řízení táhne ke zničeným dveřím', () => {
  assert.equal(enginePower({ health: 61 }), 1);
  assert.equal(enginePower({ health: 30 }), 0.5);
  assert.equal(enginePower({ health: 0 }), 0);
  const a = { health: 40, damage: { leftDoor: 1 } };
  assert.equal(steeringPull(a), 0);
  a.health = 15;
  assert.ok(steeringPull(a) > 0);
  a.damage = { rightDoor: 1 };
  assert.ok(steeringPull(a) < 0);
});

test('kolo upadne po silném nárazu rohem, ne po nárazu doprostřed boku', () => {
  const a = car();
  const wheels = a.mesh.userData.wheels,
    { wheelX, wheelZ, wheelR } = wheels.userData;
  const visible = (i) => {
    const m = new Matrix4();
    wheels.getMatrixAt(i, m);
    return Math.abs(m.determinant()) > 1e-6;
  };
  const len = a.type.len / 2,
    corner = new Vector3(-wheelX - 0.1, 0.5, len - 0.3),
    normal = new Vector3(0.7, 0, -0.7).normalize();
  const pieces = [];
  const spawn = (c, mesh, at) => pieces.push({ mesh, at: at.clone() });
  dentCar(a, 12, corner, normal, spawn);
  assert.notEqual(a.damage.wheelFL, 1, 'jeden náraz rohem ve 43 km/h kolo neutrhne');
  assert.ok([0, 1, 2, 3].every(visible));
  const before = pieces.length;
  dentCar(a, 12, corner, normal, spawn);
  assert.equal(a.damage.wheelFL, 1, 'druhý náraz do stejného rohu kolo utrhne');
  assert.equal(WHEELS[1], 'wheelFL');
  assert.equal(wheels.userData.lost, 2);
  assert.ok(!visible(1) && visible(0) && visible(2) && visible(3), 'upadlé kolo zmizí z auta');
  const wheel = pieces
    .slice(before)
    .find((p) => p.mesh.geometry.attributes.position.count === wheels.geometry.attributes.position.count);
  assert.ok(wheel, 'kolo odletí jako úlomek');
  assert.ok(wheel.at.distanceTo(new Vector3(-wheelX, wheelR, wheelZ)) < 0.05);
  assert.notEqual(wheel.mesh.geometry, wheels.geometry, 'úlomek má vlastní kopii geometrie kola');
  // bez kola auto ztratí třetinu výkonu a táhne k chybějícímu kolu i se zdravým motorem
  assert.equal(enginePower({ health: 100, damage: { wheelFL: 1 } }), 0.7);
  assert.ok(steeringPull({ health: 100, damage: { wheelFL: 1 } }) > 0);
  assert.ok(steeringPull({ health: 100, damage: { wheelRR: 1 } }) < 0);
  // uložená hra kolo znovu sundá bez úlomku, prázdné uložení ho vrátí
  const saved = panelLevels(a.damage);
  assert.equal(saved.wheelFL, 1);
  const b = car();
  restorePanels(b, saved);
  assert.equal(b.damage.wheelFL, 1);
  assert.equal(b.mesh.userData.wheels.userData.lost, 2);
  restorePanels(b, {});
  assert.equal(b.mesh.userData.wheels.userData.lost, 0);
  restorePanels(a, {});
  assert.ok([0, 1, 2, 3].every(visible), 'oprava kolo vrátí');
  // ani tři nárazy doprostřed boku v 72 km/h ani čelní náraz do zdi v 56 km/h kolo neutrhnou
  const c = car();
  for (let i = 0; i < 3; i++) dentCar(c, 20, new Vector3(-0.9, 0.9, 0), new Vector3(1, 0, 0), () => {});
  const d = car();
  dentCar(d, wall56, new Vector3(0, 0.5, len), new Vector3(0, 0, -1), () => {});
  for (const x of [c, d]) assert.ok(WHEELS.every((name) => x.damage[name] !== 1));
  assert.ok(WHEEL_LOSS.hub < 0.2 && WHEEL_LOSS.friction < 0.5);
});

test('místní škrábance a špína z polní cesty zůstanou na jediném autě', async () => {
  const { trackCarDirt } = await import('../src/entities/car-appearance.js');
  const a = car(),
    b = car();
  const world = { isSoft: () => true, onRoad: () => false, isWater: () => false };
  a.x = 17;
  trackCarDirt(a, world);
  assert.equal(a.dirt, 0.02);
  world.onRoad = () => true;
  a.z = 8;
  trackCarDirt(a, world);
  assert.equal(a.dirt, 0.02);
  world.onRoad = () => false;
  a.x += 200;
  trackCarDirt(a, world);
  assert.equal(a.dirt, 0.02);
  dentCar(a, 12, side, inward);
  const attr = (c) => c.mesh.userData.batches.body.geometry.attributes.aScratch.array;
  assert.ok(attr(a).some((v) => v > 0) && attr(a).some((v) => v === 0));
  assert.ok(attr(b).every((v) => v === 0));
  restorePanels(a, {});
  assert.ok(attr(a).every((v) => v === 0));
  const garage = new Garage({});
  garage.load({ model: 'hatch' });
  assert.equal(garage.snapshot().dirt, 0);
  garage.active = a;
  assert.equal(garage.snapshot().dirt, 0.02);
});

// E141: zmačkání podle nárazových zkoušek NHTSA NCAP (náraz do zdi v 56 km/h zmačká předek o 38 až 64 cm).
const wall56 = 56 / 3.6;
const moves = (a) => {
  const before = a.mesh.userData.batches.body.userData.undamaged.attributes.position,
    after = a.mesh.userData.batches.body.geometry.attributes.position;
  const p = new Vector3(),
    q = new Vector3();
  return Array.from({ length: before.count }, (_, i) => {
    p.fromBufferAttribute(before, i);
    q.fromBufferAttribute(after, i);
    // vrcholy utržených dílů leží v nule a do zmačkání se nepočítají
    return { z: p.z, y: p.y, x: p.x, d: q.lengthSq() === 0 ? 0 : p.distanceTo(q) };
  });
};

test('hloubka zmačkání odpovídá nárazovým zkouškám a strop drží kabinu', () => {
  assert.equal(crushDepth(3), 0);
  assert.ok(crushDepth(3.5) > 0 && crushDepth(3.5) < 0.06);
  const depth = crushDepth(wall56);
  assert.ok(depth > 0.38 / 1.3 && depth * 1.3 < 0.64, `hloubka ${depth}`);
  assert.equal(crushDepth(60), CRUSH.zone);
  const zones = crushZones({ len: 3.9, hood: 0.9, trunk: 0.25 });
  assert.ok(zones.front > 0.5 && zones.front < 1.25 && zones.rear < -1 && zones.rear > -1.6);
  assert.equal(crushLimit(0, zones), CRUSH.cabin);
  assert.equal(crushLimit(0, zones, true), CRUSH.roof);
  assert.equal(crushLimit(1.9, zones), CRUSH.zone);
  assert.equal(crushLimit(-1.9, zones), CRUSH.zone);
  const mid = crushLimit(zones.front + CRUSH.blend / 2, zones);
  assert.ok(mid > CRUSH.cabin && mid < CRUSH.zone, 'plynulý přechod');
  // obálka bez typu: deformační zóny na koncích vozu
  const box = crushZones(null, { min: { z: -2 }, max: { z: 2 } });
  assert.ok(box.front > 0 && box.front < 2 && box.rear < 0 && box.rear > -2);
  assert.equal(Math.round(crashHealthLoss(wall56)), 38);
  assert.equal(crashHealthLoss(2), 0);
});

test('náraz do zdi v 56 km/h zmačká předek o 38 až 64 cm, kabina ustoupí nejvýš o 22 cm', () => {
  const a = car();
  dentCar(a, wall56, new Vector3(0, 0.5, 1.95), new Vector3(0, 0, -1), () => {});
  const all = moves(a);
  const front = all.filter((v) => v.z > 1.5 && v.d > 0);
  const peak = Math.max(...front.map((v) => v.d));
  assert.ok(peak >= 0.38 && peak <= 0.64, `největší zmačkání ${peak}`);
  const zones = crushZones(a.type);
  const cabin = all.filter((v) => crushLimit(v.z, zones) === CRUSH.cabin);
  assert.ok(cabin.length > 20);
  assert.ok(Math.max(...cabin.map((v) => v.d)) <= CRUSH.cabin + 1e-6);
  // ani tři nárazy v 110 km/h kabinu nezmačkají víc
  for (let i = 0; i < 3; i++) dentCar(a, 30, new Vector3(0, 0.5, 1.95), new Vector3(0, 0, -1), () => {});
  const again = moves(a).filter((v) => crushLimit(v.z, zones) === CRUSH.cabin);
  assert.ok(Math.max(...again.map((v) => v.d)) <= CRUSH.cabin + 1e-6);
  assert.ok(Math.max(...moves(a).map((v) => v.d)) <= CRUSH.zone + 1e-6);
});

test('zmačkaný plech má vrásy, ale shodné vrcholy na hraně zůstanou spojené', () => {
  const [force, wx, wy, wz] = crumpleNoise(0.3, 0.5, 1.2);
  assert.ok(force >= 0.7 && force <= 1.3 && Math.abs(wx) <= 1 && Math.abs(wy) <= 1 && Math.abs(wz) <= 1);
  assert.deepEqual(crumpleNoise(0.3, 0.5, 1.2), crumpleNoise(0.3, 0.5, 1.2));
  const a = car();
  dentCar(a, 16, new Vector3(0, 0.5, 1.95), new Vector3(0, 0, -1), () => {});
  // vrcholy stejně daleko od bodu nárazu se posunou různě
  const ring = moves(a).filter((v) => v.d > 0.05 && v.z > 1.4);
  const spread = Math.max(...ring.map((v) => v.d)) - Math.min(...ring.map((v) => v.d));
  assert.ok(spread > 0.1, `rozptyl ${spread}`);
  const before = a.mesh.userData.batches.body.userData.undamaged.attributes.position,
    after = a.mesh.userData.batches.body.geometry.attributes.position;
  const seen = new Map();
  for (let i = 0; i < before.count; i++) {
    const key = [before.getX(i), before.getY(i), before.getZ(i)].join();
    const now = [after.getX(i), after.getY(i), after.getZ(i)].join();
    if (seen.has(key) && now !== '0,0,0' && seen.get(key) !== '0,0,0') assert.equal(now, seen.get(key));
    seen.set(key, now);
  }
});

test('čelní náraz utrhne nárazník, kapotu jen poškodí a promáčkne i díl daleko od nejbližšího', () => {
  const a = car(),
    torn = [];
  dentCar(a, 13, new Vector3(0, 0.45, 1.95), new Vector3(0, 0, -1), (c, mesh) => torn.push(mesh));
  assert.equal(a.damage.frontBumper, 1);
  assert.equal(torn.length, 1);
  assert.ok(a.damage.hood > 0.2 && a.damage.hood < 1, `kapota ${a.damage.hood}`);
  assert.ok(!a.damage.rearBumper);
  // náraz do zadního blatníku daleko od dílů dřív nic nepromáčkl
  const b = car();
  dentCar(b, 10, new Vector3(-0.84, 0.7, -1.3), new Vector3(1, 0, 0));
  assert.ok(Math.max(...moves(b).map((v) => v.d)) > 0.05);
  // slabé ťuknutí při parkování nic neudělá
  const c = car();
  dentCar(c, 2.9, new Vector3(0, 0.45, 1.95), new Vector3(0, 0, -1));
  assert.deepEqual(c.damage ?? {}, {});
  assert.equal(c.mesh.userData.batches.body.userData.undamaged, undefined);
});
