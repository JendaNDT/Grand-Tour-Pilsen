// Pěší hlídky a policisté u služeben (E145, krok 9): čistá pravidla a simulace chodců na skutečné mapě.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { QUALITY, RF, applyQualityProfile } from '../src/config.js';
import { MH_MODEL_URL, mhModelParts } from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import { PROFESSION_MODEL_URL, PROFESSION_ROLES } from '../src/entities/character-profession.js';
import { installCharacterModel, installProfessionModel, professionsActive } from '../src/entities/models.js';
import { PedManager } from '../src/entities/player.js';
import { POLICE_STATIONS } from '../src/game/police-stations.js';
import {
  DOUBLE_POSTS,
  PATROL_GAP,
  PATROL_GAP_RANGE,
  PATROL_ZONES,
  POST_RADIUS,
  crowdPolice,
  freeSpot,
  inPatrolZone,
  nearPatrolZone,
  partnerSide,
  patrolCrew,
  patrolHours,
  patrolPairs,
  patrolPause,
  policeQuota,
  postsAt,
  stationPosts,
} from '../src/game/police-patrols.js';
import { worldFixture } from './helpers/world-fixture.js';

const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const square = PATROL_ZONES[0];
const station = (name) => POLICE_STATIONS.find((s) => s.name === name);

test('oblasti a časy hlídek: náměstí, nádraží a okolí služeben, 6:00–22:00', () => {
  assert.ok(inPatrolZone(square.x, square.z));
  assert.ok(inPatrolZone(square.x + 590, square.z));
  assert.equal(inPatrolZone(square.x + 610, square.z), false);
  const rokycany = station('Policie ČR – Rokycany');
  assert.ok(inPatrolZone(rokycany.x + 140, rokycany.z));
  assert.equal(inPatrolZone(rokycany.x + 160, rokycany.z), false);
  assert.ok(nearPatrolZone(rokycany.x + 300, rokycany.z));
  assert.equal(nearPatrolZone(rokycany.x + 400, rokycany.z), false);
  assert.equal(inPatrolZone(8000, 8000), false);
  assert.deepEqual([5.99, 6, 12, 21.99, 22, 23.5, 30, -1].map(patrolHours), [
    false,
    true,
    true,
    true,
    false,
    false,
    true,
    false,
  ]);
  assert.deepEqual(['ultra', 'high', 'medium', 'low', 'jina'].map(patrolPairs), [2, 2, 1, 1, 1]);
});

test('dvojice: dva muži nebo muž a žena, odstup 1,1 m blíž k vozovce, stání ze semínka', () => {
  for (let n = 0; n < 6; n++) {
    const crew = patrolCrew(n);
    assert.equal(crew.length, 2);
    assert.notEqual(crew[0], crew[1]);
    assert.ok(
      crew.some((id) => id.startsWith('policista')),
      `dvojice ${n} má muže`,
    );
  }
  assert.ok(PATROL_GAP >= PATROL_GAP_RANGE[0] && PATROL_GAP <= PATROL_GAP_RANGE[1]);
  assert.equal(partnerSide(4.75), 4.75 - PATROL_GAP);
  assert.equal(partnerSide(-4.75), -4.75 + PATROL_GAP);
  for (let n = 0; n < 4; n++)
    for (let count = 0; count < 5; count++) {
      const { walk, stand } = patrolPause(n, count);
      assert.ok(walk >= 40 && walk <= 80 && stand >= 6 && stand <= 10);
      assert.deepEqual(patrolPause(n, count), { walk, stand });
    }
});

test('policisté berou nejvýš polovinu chodců, přednost mají služebny', () => {
  assert.deepEqual(policeQuota(32, 2, 2), { posts: 2, pairs: 2 });
  assert.deepEqual(policeQuota(10, 2, 1), { posts: 2, pairs: 1 });
  assert.deepEqual(policeQuota(6, 2, 1), { posts: 2, pairs: 0 });
  assert.deepEqual(policeQuota(5, 4, 2), { posts: 2, pairs: 0 });
  assert.deepEqual(policeQuota(1, 1, 1), { posts: 0, pairs: 0 });
  assert.deepEqual(policeQuota(20, 0, 0), { posts: 0, pairs: 0 });
  for (let target = 0; target <= 32; target++) {
    const { posts, pairs } = policeQuota(target, 4, 2);
    assert.ok(posts + 2 * pairs <= target / 2, `cíl ${target}`);
  }
});

test('místa u služeben: před bodem, jinak vedle něj, zády k domu; dvojice 1,1 m od sebe', () => {
  const s = { name: 'Zkušební služebna', x: 100, z: 50, yaw: 0 };
  // yaw 0 míří na jih (+z) k domu; policista stojí 2,5 m před bodem čelem na sever
  const [one] = postsAt(s, 0, () => true);
  assert.equal(one.key, 'Zkušební služebna#0');
  assert.ok(Math.abs(one.x - 100) < 1e-9 && Math.abs(one.z - 52.5) < 1e-9);
  assert.ok(Math.abs(Math.abs(one.yaw) - Math.PI) < 1e-9);
  assert.equal(postsAt({ ...s, yaw: 1 }, 1, () => true)[0].profession, 'policistka');
  assert.equal(one.profession, 'policista2');
  // u zdi 1,5 m před bodem: vedle bodu
  const [side] = postsAt(s, 0, (x, z) => z < 51.5);
  assert.ok(Math.abs(Math.hypot(side.x - 100, side.z - 50) - 2) < 1e-9 && Math.abs(side.z - 50) < 1e-9);
  assert.deepEqual(
    postsAt(s, 0, () => false),
    [],
  );
  const double = postsAt({ ...s, name: DOUBLE_POSTS[0] }, 0, () => true);
  assert.deepEqual(
    double.map((p) => p.profession),
    ['policista1', 'policistka'],
  );
  assert.ok(Math.abs(Math.hypot(double[0].x - double[1].x, double[0].z - double[1].z) - PATROL_GAP) < 1e-9);
  // nejvýš dvě nejbližší služebny do 150 m, bližší první
  const stations = [
    { ...s, name: 'A', x: 0, z: 0 },
    { ...s, name: 'B', x: 0, z: 60 },
    { ...s, name: 'C', x: 0, z: 100 },
    { ...s, name: 'D', x: 0, z: 400 },
  ];
  assert.deepEqual(
    stationPosts(0, 90, () => true, { stations }).map((p) => p.station),
    ['C', 'B'],
  );
  assert.deepEqual(
    stationPosts(300, 200, () => true, { stations }).map((p) => p.station),
    [],
  );
});

test('u každé služebny je na mapě volné místo pro policistu (u tří hlavních pro dva)', async () => {
  const world = await worldFixture();
  POLICE_STATIONS.forEach((s, index) => {
    const posts = postsAt(s, index, (x, z) => freeSpot(world, x, z));
    assert.equal(posts.length, DOUBLE_POSTS.includes(s.name) ? 2 : 1, s.name);
    for (const post of posts) {
      const d = Math.hypot(post.x - s.x, post.z - s.z);
      assert.ok(d >= 1.9 && d <= 3.2, `${s.name}: ${d.toFixed(2)} m od bodu návratu`);
      assert.ok(freeSpot(world, post.x, post.z), s.name);
      assert.ok(world.buildingAt(post.x, post.z) < 0 && !world.isWater(post.x, post.z), s.name);
    }
  });
});

/** Simulace chodců s profesemi: hodiny, předvolba, hráč a kamera; vrací měření. */
async function simulate({
  quality = 'high',
  hour = 10,
  x,
  z,
  fx = 1,
  fz = 0,
  seconds = 300,
  models = true,
  cars,
  step,
}) {
  const world = await worldFixture();
  installCharacterModel(e137, mh, 'realisticka');
  assert.equal(installProfessionModel(models ? rb : null), models);
  applyQualityProfile(quality);
  const game = {
    clock: { hour, now: 0, day: 0 },
    trafficRhythm: { pedestrianWeight: () => 1 },
    transit: { vehicles: [], timetable: { stops: [] }, obstacles: [] },
    falls: { active: new Map(), enabled: false, start() {}, finish() {} },
  };
  const manager = new PedManager({ add() {}, remove() {} }, world, game);
  const player = { x, z };
  const cam = { x: x - fx * 5, z: z - fz * 5, fx, fz };
  const dt = 1 / 20;
  const result = { frames: 0, gapOk: 0, maxPeds: 0, maxPolice: 0, inside: [], patrolsSeen: 0, posts: new Set() };
  for (let k = 0; k < seconds / dt; k++) {
    game.clock.now += dt;
    step?.(k * dt, game, manager);
    manager.update(dt, player, cam, cars?.(k * dt) ?? []);
    result.maxPeds = Math.max(result.maxPeds, manager.peds.length);
    const police = manager.peds.filter((p) => p.police);
    result.maxPolice = Math.max(result.maxPolice, police.length);
    for (const patrol of manager.police?.patrols ?? []) {
      const { leader, follower } = patrol;
      const gap = Math.hypot(leader.x - follower.x, leader.z - follower.z);
      result.frames++;
      if (gap >= PATROL_GAP_RANGE[0] && gap <= PATROL_GAP_RANGE[1]) result.gapOk++;
      result.patrolsSeen = Math.max(result.patrolsSeen, patrol.n + 1);
    }
    for (const p of police) {
      if (p.post) result.posts.add(p.post.key);
      const bridge = p.edge >= 0 && world.r.flags[world.eRoad[p.edge]] & RF.BRIDGE;
      if (world.buildingAt(p.x, p.z) >= 0 || (world.isWater(p.x, p.z) && !bridge))
        result.inside.push(`${p.police} ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
    }
  }
  result.manager = manager;
  result.world = world;
  return result;
}

test('hlídky na náměstí: dvojice drží odstup, nevejdou do domu ani do vody, počet postav nepřibude', async () => {
  for (const quality of ['high', 'low']) {
    const r = await simulate({ quality, x: square.x, z: square.z });
    assert.ok(r.patrolsSeen >= 1, `${quality}: hlídka nevznikla`);
    assert.ok(r.frames > 1000, `${quality}: hlídka chodila jen ${r.frames} snímků`);
    assert.ok(r.gapOk / r.frames >= 0.95, `${quality}: odstup v ${((100 * r.gapOk) / r.frames).toFixed(1)} % snímků`);
    assert.deepEqual(r.inside.slice(0, 5), [], quality);
    assert.ok(r.maxPeds <= QUALITY.peds, `${quality}: ${r.maxPeds} postav`);
    assert.ok(r.maxPolice <= 2 * patrolPairs(quality), quality);
    for (const p of r.manager.peds.filter((p) => p.patrol)) assert.equal(p.mesh.userData.geo.role, 'policie');
  }
});

test('u služebny stojí policisté i v noci, hlídky v noci nechodí', async () => {
  const s = station('Policie ČR – Plzeň-střed');
  // hráč 40 m od služebny, kamera od ní odvrácená
  const night = await simulate({ hour: 23, x: s.x + 30, z: s.z - 26, fx: 1, fz: 0, seconds: 120 });
  assert.deepEqual([...night.posts].sort(), [`${s.name}#0`, `${s.name}#1`]);
  assert.equal(night.patrolsSeen, 0);
  assert.equal(night.maxPolice, 2);
  for (const p of night.manager.peds.filter((p) => p.post)) {
    assert.ok(Math.hypot(p.x - p.post.x, p.z - p.post.z) < 0.05, 'stojí na svém místě');
    assert.ok(Math.abs(Math.atan2(Math.sin(p.yaw - p.post.yaw), Math.cos(p.yaw - p.post.yaw))) < 0.05);
    assert.equal(p.pose.waiting, true);
  }
  assert.deepEqual(night.inside, []);
  // po 22:00 hlídky mimo záběr zmizí, policisté u služebny zůstanou
  const late = await simulate({
    hour: 21,
    x: square.x,
    z: square.z,
    seconds: 400,
    step: (t, game) => (game.clock.hour = t < 200 ? 21.9 : 22.1),
  });
  assert.ok(late.patrolsSeen >= 1);
  assert.equal(late.manager.police.patrols.length, 0);
  assert.equal(late.manager.peds.filter((p) => p.patrol).length, 0);
});

test('policista u služebny uskočí před autem a vrátí se na místo', async () => {
  const s = station('Policie ČR – Plzeň-střed');
  let officer,
    fled = false;
  const r = await simulate({
    hour: 23,
    x: s.x + 30,
    z: s.z - 26,
    seconds: 40,
    step: (t, game, manager) => {
      officer ??= manager.peds.find((p) => p.post);
      fled ||= officer?.state === 'flee';
    },
    // auto jede 12 m/s přímo na prvního policistu u služebny mezi 10. a 11. sekundou
    cars: (t) => {
      if (!officer || t < 10 || t > 11) return [];
      const d = 7 - (t - 10) * 12;
      return [{ x: officer.post.x - d, y: officer.y, z: officer.post.z, vx: 12, vz: 0, yaw: Math.PI / 2 }];
    },
  });
  assert.ok(officer, 'policista u služebny vznikl');
  assert.ok(r.manager.peds.includes(officer), 'po úskoku nezmizel');
  assert.ok(fled, 'uskočil');
  assert.equal(officer.state, 'walk');
  assert.ok(Math.hypot(officer.x - officer.post.x, officer.z - officer.post.z) < 0.05, 'vrátil se na místo');
});

test('bez modelu profesí chodí jen běžní chodci jako v E144', async () => {
  const r = await simulate({ x: square.x, z: square.z, seconds: 120, models: false });
  assert.equal(professionsActive(), false);
  assert.equal(r.manager.police, undefined);
  assert.equal(r.maxPolice, 0);
  assert.ok(r.maxPeds > 0);
  installCharacterModel(null);
});

test('měřicí dav: čtyři policisté místo chodců ve stejném počtu, všechny tři policejní postavy', async () => {
  for (const count of [32, 20, 10]) {
    const slots = crowdPolice(count);
    assert.equal(slots.length, 4);
    const indices = slots.map(([i]) => i);
    assert.equal(new Set(indices).size, 4);
    assert.ok(indices.every((i) => i > 0 && i < count));
    assert.deepEqual([...new Set(slots.map(([, id]) => id))].sort(), [...PROFESSION_ROLES.policie].sort());
    // dvojice hlídky stojí vedle sebe blízko kamery, dva od služeben uprostřed davu
    assert.deepEqual(patrolCrew(2), [slots[0][1], slots[1][1]]);
    assert.equal(indices[2], Math.floor(count / 2));
  }
  const world = await worldFixture();
  installCharacterModel(e137, mh, 'realisticka');
  const manager = new PedManager({ add() {}, remove() {} }, world, {
    clock: { hour: 10, now: 0, day: 0 },
    trafficRhythm: { pedestrianWeight: () => 1 },
    transit: { vehicles: [], timetable: { stops: [] }, obstacles: [] },
    falls: { active: new Map(), enabled: false, start() {}, finish() {} },
  });
  assert.equal(installProfessionModel(null), false);
  assert.equal(manager.spawnProfessionAt('policistka', square.x, square.z, 0), null);
  assert.ok(installProfessionModel(rb));
  const p = manager.spawnProfessionAt('policistka', square.x + 1, square.z, 0.5);
  assert.equal(p.mesh.userData.geo.profession, 'policistka');
  assert.deepEqual([p.x, p.z, p.yaw], [square.x + 1, square.z, 0.5]);
  assert.ok(manager.peds.includes(p));
  installCharacterModel(null);
});

test('policisté u služebny vzniknou jen do 150 m od hráče a mimo jeho pohled', async () => {
  const s = station('Policie ČR – Plzeň-střed');
  // hráč 120 m od služebny a dívá se na ni: policisté nevzniknou
  const facing = await simulate({ hour: 23, x: s.x - 120, z: s.z, fx: 1, fz: 0, seconds: 20 });
  assert.equal(facing.posts.size, 2, 've 120 m už se smí objevit');
  const far = await simulate({ hour: 23, x: s.x - POST_RADIUS - 20, z: s.z, fx: -1, fz: 0, seconds: 20 });
  assert.equal(far.posts.size, 0);
  const watching = await simulate({ hour: 23, x: s.x - 40, z: s.z, fx: 1, fz: 0, seconds: 20 });
  assert.equal(watching.posts.size, 0, 'před očima hráče se neobjeví');
});
