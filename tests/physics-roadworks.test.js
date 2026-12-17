// Pracovní místa (E146, krok 4): tělesa kuželů, zábran a tabulí v Jolt, stav 'moved', překážky a oprava.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Breakables } from '../src/physics/breakables.js';
import { DebrisBudget } from '../src/physics/debris.js';
import { PhysicsWorld, layers } from '../src/physics/world.js';
import { loadJolt } from '../src/physics/jolt.js';
import { staticMeshBody } from '../src/physics/colliders.js';
import {
  ROADWORKS_BODY_LIMIT,
  ROADWORKS_MASS,
  ROADWORKS_MATERIAL,
  RoadworksBodies,
  coneThud,
  movedObstacles,
  pieceMoved,
  pieceObstacles,
  restRelative,
  roadworksFixtures,
  roadworksHull,
} from '../src/physics/roadworks-bodies.js';
import { ROADWORKS_SITES, roadworksLayout } from '../src/game/roadworks-sites.js';
import { sitePlacements } from '../src/world/roadworks-view.js';
import { worldFixture } from './helpers/world-fixture.js';
const Jolt = await loadJolt();

const DAY = 24 * 3600;
const REPAIR = DAY + 4 * 3600;

/** Svět s evidencí rozbitného vybavení a překážkami jako seznamem trojic. */
function fakeWorld() {
  const obstacles = [];
  return {
    breakables: new Breakables(),
    obstacles,
    chunkIndex: () => 0,
    addObstacles(list) {
      for (let k = 0; k < list.length; k += 3) obstacles.push([list[k], list[k + 1], list[k + 2]]);
    },
    removeObstacles(list) {
      for (let k = 0; k < list.length; k += 3) {
        const i = obstacles.findIndex(([x, z, r]) => x === list[k] && z === list[k + 1] && r === list[k + 2]);
        if (i >= 0) obstacles.splice(i, 1);
      }
    },
  };
}

function floorBody(physics) {
  return staticMeshBody(
    physics,
    Float32Array.from([-30, 0, -30, -30, 0, 30, 30, 0, -30, 30, 0, -30, -30, 0, 30, 30, 0, 30]),
  );
}

/** Auto jako kvádr 1,3 t bez tíže a tlumení: zpomalí ho jen náraz do dílu. */
function makeCar(physics, kmh, z = -4) {
  const half = new Jolt.Vec3(0.85, 0.5, 2.1),
    pos = new Jolt.RVec3(0, 0.62, z),
    rot = new Jolt.Quat(0, 0, 0, 1);
  const settings = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(half),
    pos,
    rot,
    Jolt.EMotionType_Dynamic,
    layers.VEHICLE,
  );
  settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  settings.mMassPropertiesOverride.mMass = 1300;
  settings.mGravityFactor = 0;
  settings.mLinearDamping = 0;
  settings.mAngularDamping = 0;
  const car = physics.bodies.CreateBody(settings);
  physics.bodies.AddBody(car.GetID(), Jolt.EActivation_Activate);
  half.Set(0, 0, kmh / 3.6);
  physics.bodies.SetLinearVelocity(car.GetID(), half);
  for (const item of [settings, half, pos, rot]) Jolt.destroy(item);
  return car;
}

function speedKmh(body) {
  const v = body.GetLinearVelocity();
  return Math.hypot(v.GetX(), v.GetY(), v.GetZ()) * 3.6;
}

function removeBody(physics, body) {
  physics.bodies.RemoveBody(body.GetID());
  physics.bodies.DestroyBody(body.GetID());
}

const key = ([x, z, r]) => `${x.toFixed(4)},${z.toFixed(4)},${r}`;

test('E146 – hmotnosti, materiály a obaly dílů podle zadání', () => {
  assert.deepEqual(ROADWORKS_MASS, { kuzel: 3, zabrana: 20, tabule: 8 });
  assert.equal(ROADWORKS_MATERIAL.kuzel, 'plast');
  for (const druh of ['kuzel', 'zabrana', 'tabule']) {
    const hull = roadworksHull(druh);
    const ys = hull.map(([, y]) => y);
    assert.equal(Math.min(...ys), 0, `${druh} stojí na zemi`);
  }
  // Kužel se k špičce zužuje, zábrana je nahoře úzká jako deska.
  const cone = roadworksHull('kuzel');
  const width = (points, y) => Math.max(...points.filter((p) => p[1] === y).map(([x]) => Math.abs(x)));
  assert.ok(width(cone, 0.5) < width(cone, 0) / 4);
  const barrier = roadworksHull('zabrana');
  assert.ok(width(barrier, 0.88) < width(barrier, 0) / 4);
  assert.throws(() => roadworksHull('vykop'), /bez tělesa/);
  // Lehký náraz kužele je slabý, ale slyšitelný.
  assert.ok(coneThud(0) > 0.1 && coneThud(1e6) <= 0.45 && coneThud(40) > coneThud(5));
});

test('E146 – překážky se s dílem otáčejí a posouvají, díl na místě není posunutý', () => {
  const item = { druh: 'zabrana', x: 10, y: 2, z: -5, yaw: 0.7 };
  const fixture = { ...item, obstacles: pieceObstacles(item) };
  const rest = { x: 10, y: 2, z: -5, qx: 0, qy: Math.sin(0.35), qz: 0, qw: Math.cos(0.35) };
  assert.deepEqual(
    restRelative(rest, item.yaw).map((v) => +v.toFixed(12)),
    [0, 0, 0, 1],
  );
  assert.equal(pieceMoved(fixture, rest), false);
  movedObstacles(fixture, rest).forEach((v, i) => assert.ok(Math.abs(v - fixture.obstacles[i]) < 1e-9));
  assert.equal(pieceMoved(fixture, { ...rest, x: 10.02 }), true);
  // Otočení o 90° kolem svislé osy: překážky podél zábrany se otočí kolem jejího středu.
  const turn = 0.7 + Math.PI / 2;
  const turned = { x: 12, y: 2, z: -5, qx: 0, qy: Math.sin(turn / 2), qz: 0, qw: Math.cos(turn / 2) };
  assert.equal(pieceMoved(fixture, { ...turned, x: 10 }), true);
  const list = movedObstacles(fixture, turned);
  for (let i = 0; i < list.length; i += 3) {
    const dx = fixture.obstacles[i] - 10,
      dz = fixture.obstacles[i + 1] + 5;
    // rotace o +90° kolem osy y: (dx, dz) → (dz, −dx)
    assert.ok(Math.abs(list[i] - (12 + dz)) < 1e-9 && Math.abs(list[i + 1] - (-5 - dx)) < 1e-9);
    assert.equal(list[i + 2], fixture.obstacles[i + 2]);
  }
  // Převržená zábrana (o 90° kolem své délky) má překážky stále podél své délky.
  // q = q_yaw · q_kolem_místní_z(90°)
  const sh = Math.sin(Math.PI / 4),
    ch = Math.cos(Math.PI / 4),
    c = Math.cos(0.35),
    s = Math.sin(0.35);
  const lyingPose = { x: 10, y: 2.1, z: -5, qx: s * sh, qy: s * ch, qz: c * sh, qw: c * ch };
  assert.equal(pieceMoved(fixture, lyingPose), true);
  const lying = movedObstacles(fixture, lyingPose);
  lying.forEach((v, i) => assert.ok(Math.abs(v - fixture.obstacles[i]) < 1e-9));
});

for (const [druh, limit, yaw] of [
  ['kuzel', 1, 0],
  ['zabrana', 3, Math.PI / 2],
  ['tabule', 3, Math.PI],
]) {
  test(`E146 – auto 1,3 t ve 30 km/h po nárazu do dílu ${druh} zpomalí nejvýš o ${limit} km/h`, () => {
    const physics = new PhysicsWorld(Jolt),
      world = fakeWorld();
    physics.debris = new DebrisBudget(
      () => 1,
      () => false,
    );
    const layouts = [{ site: { id: 'zkouska' } }];
    const { fixtures } = roadworksFixtures(world, layouts, [[{ druh, x: 0, y: 0, z: 0, yaw }]]);
    const manager = new RoadworksBodies(physics, world, fixtures);
    const damage = [];
    physics.onImpact = (first, second, impulse) => manager.bump(first, second, impulse);
    physics.onFurnitureDamage = (fixture, hit, material) => damage.push({ id: fixture.id, material, hit });
    const floor = floorBody(physics);
    manager.load(0);
    manager.step(0);
    assert.equal(manager.bodies.size, 1);
    const piece = manager.bodies.get(fixtures[0].id).body;
    assert.equal(piece.IsActive(), false, 'díl do nárazu spí');
    const car = makeCar(physics, 30);
    try {
      for (let i = 0; i < 90; i++) {
        physics.engine.Step(1 / 60, 1);
        manager.step(i / 60);
      }
      const loss = 30 - speedKmh(car);
      assert.ok(loss >= 0 && loss <= limit, `zpomalení ${loss.toFixed(2)} km/h`);
      assert.ok(car.GetPosition().GetZ() > 4, 'auto díl projelo');
      assert.equal(world.breakables.state(fixtures[0].id), 'moved');
      assert.equal(damage.length, 1);
      assert.equal(damage[0].material, druh === 'kuzel' ? 'plast' : 'metal');
      assert.equal(damage[0].hit.car, car.GetID().GetIndexAndSequenceNumber());
      // Díly pracovních míst nejsou v rozpočtu trosek.
      assert.equal(physics.debris.items.size, 0);
      assert.ok(manager.changed.has(0));
    } finally {
      removeBody(physics, car);
      removeBody(physics, floor);
      manager.dispose();
      physics.dispose();
    }
  });
}

/** Díly největšího skutečného místa přenesené na rovnou podlahu kolem počátku. */
async function flatSite() {
  const world = await worldFixture();
  const index = ROADWORKS_SITES.findIndex((site) => site.druh === 'silnice' && site.velikost === 'velke');
  const site = ROADWORKS_SITES[index];
  const layout = roadworksLayout(site, world);
  const placements = sitePlacements(world, layout).map((item) => ({
    ...item,
    x: item.x - site.x,
    y: 0,
    z: item.z - site.z,
  }));
  return { layout, placements };
}

test('E146 – díly rozházené po místě se do 4 s uklidní bez NaN a ve 4:00 se vrátí i s překážkami', async () => {
  const { layout, placements } = await flatSite();
  const physics = new PhysicsWorld(Jolt),
    world = fakeWorld();
  const { fixtures, obstacles } = roadworksFixtures(world, [layout], [placements]);
  assert.ok(fixtures.length <= ROADWORKS_BODY_LIMIT && fixtures.length >= 10, `${fixtures.length} těles`);
  const manager = new RoadworksBodies(physics, world, fixtures, obstacles);
  const restKeys = world.obstacles.map(key).sort();
  const floor = floorBody(physics);
  manager.load(0);
  manager.step(0, 100);
  assert.equal(manager.bodiesAt(0), fixtures.length);
  try {
    // Každý díl dostane jiný rozběh a roztočení, jako by do místa vjelo auto.
    fixtures.forEach((fixture, k) => {
      const id = manager.bodies.get(fixture.id).body.GetID();
      physics.bodies.ActivateBody(id);
      manager.vector.Set(Math.sin(k) * 4, 1.5 + (k % 3), Math.cos(k * 1.7) * 4);
      physics.bodies.SetLinearVelocity(id, manager.vector);
      manager.vector.Set((k % 4) - 1.5, k % 2 ? 3 : -2, ((k * 7) % 5) - 2);
      physics.bodies.SetAngularVelocity(id, manager.vector);
    });
    let settled = Infinity;
    for (let i = 1; i <= 240; i++) {
      physics.engine.Step(1 / 60, 1);
      manager.step(10 + i / 60);
      const active = [...manager.bodies.values()].some(({ body }) => body.IsActive());
      if (!active && settled === Infinity) settled = i / 60;
    }
    assert.ok(settled <= 4, `uklidnění za ${settled} s`);
    for (const fixture of fixtures) {
      const pose = world.breakables.damaged.get(fixture.id)?.pose;
      assert.equal(world.breakables.state(fixture.id), 'moved');
      assert.ok(Object.values(pose).every(Number.isFinite), JSON.stringify(pose));
      assert.ok(pose.y > -0.05 && pose.y < 1, `${fixture.id} leží na zemi`);
    }
    // Překážky jdou s díly; pevné překážky výkopu a hlíny zůstávají.
    const movedKeys = world.obstacles.map(key).sort();
    assert.equal(movedKeys.length, restKeys.length);
    assert.notDeepEqual(movedKeys, restKeys);
    for (let i = 0; i < obstacles.length; i += 3) assert.ok(movedKeys.includes(key(obstacles.slice(i, i + 3))));
    // Odjezd a návrat k místu: tělesa vzniknou znovu na posunutém místě.
    const before = fixtures.map((f) => world.breakables.damaged.get(f.id).pose);
    manager.unload(0);
    manager.step(20, 100);
    assert.equal(manager.bodies.size, 0);
    manager.load(0);
    manager.step(21, 100);
    fixtures.forEach((fixture, k) => {
      const p = manager.bodies.get(fixture.id).body.GetPosition();
      assert.ok(Math.hypot(p.GetX() - before[k].x, p.GetZ() - before[k].z) < 1e-4);
    });
    // Další den ve 4:00 se vše vrátí na původní místo.
    manager.changed.clear();
    assert.deepEqual(world.breakables.repairDue(REPAIR - 1), []);
    manager.repair(world.breakables.repairDue(REPAIR));
    manager.step(REPAIR, 100);
    assert.ok(manager.changed.has(0));
    for (const fixture of fixtures) {
      assert.equal(world.breakables.state(fixture.id), 'intact');
      const body = manager.bodies.get(fixture.id).body;
      const p = body.GetPosition();
      assert.ok(Math.hypot(p.GetX() - fixture.x, p.GetY() - fixture.y, p.GetZ() - fixture.z) < 1e-5);
      assert.equal(body.IsActive(), false);
    }
    assert.deepEqual(world.obstacles.map(key).sort(), restKeys);
  } finally {
    removeBody(physics, floor);
    manager.dispose();
    assert.equal(world.obstacles.length, 0, 'ukončení odebere všechny překážky');
    physics.dispose();
  }
});

test('E146 – každé skutečné místo má nejvýš 14 těles, výkop a hlína těleso nemají', async () => {
  const world = await worldFixture();
  const layouts = ROADWORKS_SITES.map((site) => roadworksLayout(site, world));
  const placements = layouts.map((layout) => sitePlacements(world, layout));
  const { fixtures, obstacles } = roadworksFixtures(world, layouts, placements);
  layouts.forEach((layout, site) => {
    const own = fixtures.filter((f) => f.site === site);
    assert.ok(own.length <= ROADWORKS_BODY_LIMIT, `${layout.site.id}: ${own.length}`);
    assert.ok(own.every((f) => ['kuzel', 'zabrana', 'tabule'].includes(f.druh)));
    assert.equal(
      own.filter((f) => f.druh === 'kuzel').length,
      layout.site.druh === 'koleje' ? 0 : own.length > 11 ? 6 : 4,
    );
    for (const f of own) {
      assert.equal(f.tile, world.chunkIndex(f.x, f.z));
      assert.ok(f.id.startsWith(`prace/${layout.site.id}/`));
    }
  });
  assert.equal(new Set(fixtures.map((f) => f.id)).size, fixtures.length);
  // Výkop 3 kruhy a hlína 2 kruhy na každém místě.
  assert.equal(obstacles.length / 3, layouts.length * 5);
});
