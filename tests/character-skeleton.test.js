// Kostra postavy z tabulky (E144, krok 2): pro KOSTRA_E137 musí vyjít přesně čísla dnešních postav.
// Snímek tests/fixtures/postava-e137.json vznikl z kódu před E144 (díly ragdoll.js, póza na kole,
// telefon, kosti chodící a padající sítě a pád v Joltu).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Bone, BufferGeometry, Quaternion, Vector3 } from 'three/webgpu';
import {
  KOSTRA_E137,
  PART_NAMES,
  POINT_BONES,
  SKELETON_POINTS,
  TUNING_E137,
  boneJoints,
  carryAnchor,
  forwardKinematics,
  poseTuning,
  ragdollParts,
} from '../src/entities/character-skeleton.js';
import { Ragdoll, parts } from '../src/physics/ragdoll.js';
import { RIDER_ORIGIN, poseBikeRider } from '../src/entities/bike-model.js';
import { characterPose, idleActivity, phaseRate, strideLength } from '../src/entities/character-pose.js';
import { CHARACTER_MODEL_URL, PHONE_BONE, characterModelParts } from '../src/entities/character-model.js';
import { installCharacterModel, makeFallenMesh, makePedMesh, poseCharacter } from '../src/entities/models.js';
import { Falls } from '../src/game/falls.js';
import { loadJolt } from '../src/physics/jolt.js';
import { PhysicsWorld } from '../src/physics/world.js';

const snapshot = JSON.parse(readFileSync(new URL('./fixtures/postava-e137.json', import.meta.url), 'utf8'));
const model = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const partIndex = new Map(PART_NAMES.map((name, i) => [name, i]));
const TAU = Math.PI * 2;

/** Čísla (i v polích a objektech) se shodují do tolerance. */
function close(actual, expected, tolerance = 1e-9, label = '') {
  if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} ≠ ${expected}`);
    return;
  }
  if (Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, label);
    expected.forEach((value, i) => close(actual[i], value, tolerance, `${label}[${i}]`));
    return;
  }
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label);
  for (const key of Object.keys(expected)) close(actual[key], expected[key], tolerance, `${label}.${key}`);
}

/**
 * Kostra ve tvaru tabulek MakeHuman: o 6 % vyšší než E137, horní polovina těla posunutá dopředu
 * (z ≠ 0 u kloubů i středů dílů) a bez naměřených úhlů póz.
 */
function shiftedSkeleton() {
  const k = 1.06;
  const point = ([x, y, z]) => [x * k, y * k, z + 0.1 * Math.max(0, y * k - 1)];
  return {
    body: Object.fromEntries(Object.entries(KOSTRA_E137.body).map(([name, p]) => [name, point(p)])),
    dily: Object.fromEntries(
      Object.entries(KOSTRA_E137.dily).map(([name, d]) => [
        name,
        { stred: point(d.stred), kvadr: d.kvadr.map((v) => v * k) },
      ]),
    ),
  };
}

test('ragdollParts(KOSTRA_E137) se rovná dnešním dílům fyzikální postavy, jen ve 3D', () => {
  // Snímek je 2D (x, y); ve 3D přibude z = 0 u středu i kloubu, nic jiného se nemění.
  const expected = snapshot.parts.map((part) => ({ ...part, z: 0, ...(part.joint && { joint: [...part.joint, 0] }) }));
  assert.equal(expected.length, 11);
  assert.deepStrictEqual(ragdollParts(KOSTRA_E137), expected);
  assert.deepStrictEqual(parts, expected);
  assert.deepEqual(
    PART_NAMES,
    expected.map((part) => part.name),
  );
  const mass = parts.reduce((sum, part) => sum + part.mass, 0);
  assert.ok(Math.abs(mass - 69.2) < 1e-9, `hmotnost ${mass}`);
  // každé volání dá nové pole, které jde měnit bez vlivu na tabulku
  const copy = ragdollParts(KOSTRA_E137);
  copy[3].joint[0] = 9;
  copy[3].size[1] = 9;
  assert.equal(KOSTRA_E137.body.rameno1[0], 0.3);
  assert.equal(ragdollParts(KOSTRA_E137)[3].size[1], 0.29);
});

test('tabulka E137 je úplná, souměrná a zamčená proti změně', () => {
  assert.deepEqual(Object.keys(KOSTRA_E137.body).sort(), [...SKELETON_POINTS].sort());
  assert.equal(SKELETON_POINTS.length, 19);
  assert.deepEqual(Object.keys(KOSTRA_E137.dily).sort(), [...PART_NAMES].sort());
  for (const name of SKELETON_POINTS) assert.ok(PART_NAMES.includes(POINT_BONES[name]), name);
  for (const [name, [x, y, z]] of Object.entries(KOSTRA_E137.body)) {
    if (!name.endsWith('1') || name.endsWith('-1')) continue;
    assert.deepEqual(KOSTRA_E137.body[name.slice(0, -1) + '-1'], [-x, y, z], name);
  }
  for (const [name, part] of Object.entries(KOSTRA_E137.dily))
    if (name.endsWith('1') && !name.endsWith('-1')) {
      const mirror = KOSTRA_E137.dily[name.slice(0, -1) + '-1'];
      assert.deepEqual(mirror.stred, [-part.stred[0], part.stred[1], part.stred[2]], name);
      assert.deepEqual(mirror.kvadr, part.kvadr, name);
    }
  assert.ok(Object.isFrozen(KOSTRA_E137) && Object.isFrozen(KOSTRA_E137.body.panev));
  assert.ok(Object.isFrozen(KOSTRA_E137.dily.hlava.kvadr) && Object.isFrozen(KOSTRA_E137.pozy.telefon));
  assert.throws(() => {
    KOSTRA_E137.body.krk[1] = 2;
  }, TypeError);
  // kosti chodící sítě leží v kloubech dílů, pánev v bodě pánve
  assert.deepEqual(
    boneJoints(KOSTRA_E137),
    parts.map((part) => part.joint ?? [part.x, part.y, part.z]),
  );
});

test('poseTuning(KOSTRA_E137) dává dnešní čísla póz, kola, pizzy a plavání', () => {
  const tuning = poseTuning(KOSTRA_E137);
  assert.deepEqual(TUNING_E137, tuning);
  assert.equal(tuning.root, 0.91); // výška pánve v pózách (dříve joints[0][1])
  assert.equal(tuning.stride, 1); // délka kroku beze změny
  assert.equal(tuning.swim, 1.17); // hloubka při plavání (player.js)
  assert.equal(tuning.tread, 1.3); // hloubka při šlapání vody
  assert.deepEqual(tuning.carry, [0.22, 0.96, 0.27]); // krabice pizzy (missions.js)
  assert.deepEqual(carryAnchor(KOSTRA_E137), [0.22, 0.96, 0.27]);
  assert.deepEqual(tuning.phone, snapshot.telefon.rotace); // PHONE_ROTATION z character-pose.js
  assert.deepEqual(tuning.phone, [-1.238, -0.946, -1.323]);
  assert.deepEqual(tuning.akimbo, { paze: [0.78, -0.6, 0.43], predlokti: -1.28 });
  // délky a výšky, se kterými počítala póza na kole (0,4; 0,36; 0,275; 0,29; kyčel 0,945 − 0,105)
  close(
    tuning.bike,
    { hip: [0.84, 0], waist: [1, 0], shoulder: [0.42, 0], thigh: 0.4, shin: 0.36, arm: 0.275, forearm: 0.29 },
    1e-9,
    'kolo',
  );
  assert.ok(Object.isFrozen(tuning.bike.hip) && Object.isFrozen(tuning.phone));
});

test('délka kroku se u dnešních postav nemění a u vyšší kostry roste s výškou kyčlí', () => {
  for (const speed of [0, 0.01, 0.5, 1.4, 2.4, 4, 6.4, 8]) {
    assert.equal(strideLength(speed, TUNING_E137.stride), strideLength(speed));
    assert.equal(phaseRate(speed, TUNING_E137.stride), phaseRate(speed));
  }
  const tall = poseTuning(shiftedSkeleton());
  assert.ok(Math.abs(tall.stride - 1.06) < 1e-12, `násobek ${tall.stride}`);
  for (const speed of [1.4, 4]) {
    assert.ok(Math.abs(strideLength(speed, tall.stride) - 1.06 * strideLength(speed)) < 1e-12);
    // za jeden cyklus urazí postava právě svou delší délku kroku
    assert.ok(Math.abs((TAU / phaseRate(speed, tall.stride)) * speed - strideLength(speed, tall.stride)) < 1e-9);
  }
  // tabulka bez naměřených úhlů dostane úhly E137, výška kořene a plavání plynou z kloubů
  assert.deepEqual(tall.phone, TUNING_E137.phone);
  assert.ok(Math.abs(tall.root - 0.91 * 1.06) < 1e-12);
  assert.ok(Math.abs(tall.swim - (1.46 * 1.06 - 0.29)) < 1e-12);
  assert.ok(Math.abs(tall.tread - (1.46 * 1.06 - 0.16)) < 1e-12);
});

test('póza na kole se v 16 fázích kliky shoduje s dnešní (1e-9) a dosáhne na pedály a řídítka', () => {
  assert.equal(snapshot.kolo.length, 16);
  const rider = new Map(PART_NAMES.map((name) => [name, new Bone()]));
  for (const { crank, kosti } of snapshot.kolo) {
    for (const tuning of [undefined, TUNING_E137]) {
      for (const bone of rider.values()) {
        bone.rotation.set(0, 0, 0);
        bone.position.set(0, 0, 0);
      }
      poseBikeRider(rider, crank, tuning);
      for (const [name, [y, x]] of Object.entries(kosti)) {
        close(rider.get(name).position.y, y, 1e-9, `${name} y při klice ${crank}`);
        close(rider.get(name).rotation.x, x, 1e-9, `${name} úhel při klice ${crank}`);
      }
    }
    // dopředná kinematika v soustavě kola: kotník na pedálu (kde noha dosáhne), zápěstí na úchopu
    const pose = {
      joints: Object.fromEntries([...rider].map(([name, bone]) => [name, [bone.rotation.x, 0, 0]])),
      root: { y: 0 },
    };
    const fk = forwardKinematics(KOSTRA_E137, pose);
    const bike = (name) => [fk[name][1] + RIDER_ORIGIN[1], fk[name][2] + RIDER_ORIGIN[2]];
    for (const side of [1, -1]) {
      const pedal = [0.37 + side * 0.14 * Math.cos(crank), -0.08 + side * 0.14 * Math.sin(crank)];
      const [hipY, hipZ] = bike('kycel' + side),
        [ankleY, ankleZ] = bike('kotnik' + side);
      const reach = Math.hypot(pedal[0] - hipY, pedal[1] - hipZ),
        leg = TUNING_E137.bike.thigh + TUNING_E137.bike.shin - 0.001;
      if (reach < leg) assert.ok(Math.hypot(ankleY - pedal[0], ankleZ - pedal[1]) < 1e-6, `kotník ${side}`);
      else {
        // natažená noha míří k pedálu
        assert.ok(Math.abs(Math.hypot(ankleY - hipY, ankleZ - hipZ) - leg) < 1e-6);
        const cross = (ankleY - hipY) * (pedal[1] - hipZ) - (ankleZ - hipZ) * (pedal[0] - hipY);
        assert.ok(Math.abs(cross) < 1e-6, `směr nohy ${side}`);
      }
      const [wristY, wristZ] = bike('zapesti' + side);
      assert.ok(Math.hypot(wristY - 1.17, wristZ - 0.39) < 1e-6, `zápěstí ${side} při klice ${crank}`);
    }
  }
});

test('telefon: natočení i poloha v pravé ruce jsou jako dřív', () => {
  assert.equal(installCharacterModel(model), true);
  try {
    const walker = makePedMesh(snapshot.telefon.variant);
    let idle = 2;
    while (idleActivity(idle, 0, true).telefon < 1) idle += 0.05;
    const state = { grounded: true, calm: 1, seed: 0, speed: 0, phase: 0, time: 2, waiting: true, phone: true, idle };
    assert.deepEqual(characterPose(state).phone.rotation, snapshot.telefon.rotace);
    assert.deepEqual(characterPose(state, true, TUNING_E137), characterPose(state));
    const pose = poseCharacter(walker, state);
    assert.equal(pose.phone.scale, 1);
    assert.deepEqual(pose.phone.rotation, snapshot.telefon.rotace);
    walker.updateMatrixWorld(true);
    const phone = walker.skeleton.bones[PHONE_BONE];
    close(phone.position.toArray(), snapshot.telefon.kost, 1e-9, 'kost telefonu');
    close(phone.matrixWorld.toArray(), snapshot.telefon.svet, 1e-9, 'telefon v ruce');
  } finally {
    installCharacterModel(null);
  }
});

test('kosti chodící i padající sítě leží v kloubech a středech kostry jako dřív', () => {
  assert.equal(installCharacterModel(model), true);
  try {
    const walker = makePedMesh(snapshot.telefon.variant),
      hero = makePedMesh(0, true);
    for (const [mesh, expected] of [
      [walker, snapshot.kosti.chodec],
      [hero, snapshot.kosti.hrdina],
    ]) {
      assert.equal(mesh.userData.geo.kostra, KOSTRA_E137);
      assert.equal(mesh.userData.geo.parts, parts);
      assert.deepEqual(mesh.userData.geo.tuning, TUNING_E137);
      assert.deepEqual(
        mesh.skeleton.bones.map((bone) => bone.name),
        expected.map(([name]) => name),
      );
      mesh.skeleton.bones.forEach((bone, i) => close(bone.position.toArray(), expected[i][1], 1e-9, bone.name));
    }
    // čísla póz se počítají jednou pro kostru, ne pro každou podobu
    assert.equal(walker.userData.geo.tuning, hero.userData.geo.tuning);
    close(hero.boundingSphere.center.toArray(), snapshot.kosti.koule[0]);
    assert.equal(hero.boundingSphere.radius, snapshot.kosti.koule[1]);

    const fall = makeFallenMesh(walker);
    assert.equal(fall.children.length, 11);
    fall.children.forEach((bone, i) => close(bone.position.toArray(), snapshot.kosti.padModel[i], 1e-9, PART_NAMES[i]));
    // pád bere geometrii i materiál chodící sítě
    const skinned = fall.children[0].children.find((child) => child.isSkinnedMesh);
    assert.equal(skinned.geometry, walker.geometry);
    assert.equal(skinned.material, walker.material);
  } finally {
    installCharacterModel(null);
  }
  // postava z kódu (bez modelu) má tutéž kostru, díly pádu nesou materiál chodící sítě
  const plain = makePedMesh(3);
  assert.equal(plain.userData.geo.kostra, KOSTRA_E137);
  plain.skeleton.bones.forEach((bone, i) => close(bone.position.toArray(), snapshot.kosti.bezModelu[i][1]));
  const plainFall = makeFallenMesh(plain);
  assert.equal(plainFall.children.length, 11);
  plainFall.children.forEach((limb, i) => {
    close(limb.position.toArray(), snapshot.kosti.padBezModelu[i]);
    assert.equal(limb.material, plain.material);
  });
});

test('dopředná kinematika v klidu vrací body tabulky a v pohybu sedí na kosti three.js', () => {
  for (const kostra of [KOSTRA_E137, shiftedSkeleton()]) {
    const rest = forwardKinematics(kostra);
    assert.deepEqual(Object.keys(rest).sort(), [...SKELETON_POINTS].sort());
    for (const name of SKELETON_POINTS) close(rest[name], kostra.body[name], 1e-12, name);
    // posun kořene posune celou postavu
    const raised = forwardKinematics(kostra, { joints: {}, root: { y: 0.1 } });
    for (const name of SKELETON_POINTS)
      close(
        raised[name],
        kostra.body[name].map((c, k) => c + (k === 1 ? 0.1 : 0)),
      );
  }
  // póza z characterPose na kostech sítě (Euler XYZ jako three.js) a z dopředné kinematiky
  const mesh = makePedMesh(5),
    bones = mesh.skeleton.bones;
  const joints = boneJoints(KOSTRA_E137);
  for (const state of [
    { speed: 1.4, phase: 0.7 },
    { speed: 6, phase: 2.1, turn: 0.8 },
    { swimming: true, speed: 1.2, time: 1.3 },
    { grounded: false, vy: -4 },
    { waiting: true, phone: true, idle: 30, seed: 2 },
    { waveTime: 0.9, lookYaw: 0.5 },
  ]) {
    const pose = poseCharacter(mesh, { grounded: true, time: 3, phase: 0, ...state });
    mesh.updateMatrixWorld(true);
    const fk = forwardKinematics(KOSTRA_E137, pose);
    for (const name of SKELETON_POINTS) {
      const i = partIndex.get(POINT_BONES[name]),
        local = new Vector3(...KOSTRA_E137.body[name]).sub(new Vector3(...joints[i]));
      const world = local.applyMatrix4(bones[i].matrixWorld);
      close(fk[name], world.toArray(), 1e-9, `${name} ${JSON.stringify(state)}`);
    }
  }
  // délky končetin se v pohybu nemění
  const pose = characterPose({ grounded: true, speed: 5, phase: 1.1, time: 2 });
  const fk = forwardKinematics(KOSTRA_E137, pose);
  const length = (a, b) => Math.hypot(...fk[a].map((c, k) => c - fk[b][k]));
  close(length('loket-1', 'zapesti-1'), TUNING_E137.bike.forearm);
  close(length('koleno1', 'kotnik1'), TUNING_E137.bike.shin);
});

async function physicsWithFloor() {
  const physics = new PhysicsWorld(await loadJolt());
  const { Jolt, bodies } = physics;
  const half = new Jolt.Vec3(40, 0.5, 40),
    pos = new Jolt.RVec3(0, -0.5, 0),
    rot = new Jolt.Quat(0, 0, 0, 1);
  const settings = new Jolt.BodyCreationSettings(new Jolt.BoxShape(half), pos, rot, Jolt.EMotionType_Static, 0);
  const floor = bodies.CreateAndAddBody(settings, Jolt.EActivation_DontActivate);
  for (const object of [settings, half, pos, rot]) Jolt.destroy(object);
  return {
    physics,
    dispose() {
      bodies.RemoveBody(floor);
      bodies.DestroyBody(floor);
      physics.dispose();
    },
  };
}

const bodyState = (body) => {
  const p = body.GetPosition(),
    q = body.GetRotation();
  return [p.GetX(), p.GetY(), p.GetZ(), q.GetX(), q.GetY(), q.GetZ(), q.GetW()];
};

test('pád s kostrou E137 je v Joltu stejný jako před E144', async () => {
  const world = await physicsWithFloor();
  try {
    for (const { yaw, vx, vz, telesa } of snapshot.jolt.pady) {
      const doll = new Ragdoll(
        world.physics,
        { x: 1.5, y: 0.1, z: -2, yaw },
        vx,
        1.8,
        vz,
        (x, z) => 0.05 * x - 0.02 * z,
      );
      try {
        const records = [];
        for (let step = 1; step <= 180; step++) {
          world.physics.update(1 / 60);
          doll.update(1 / 60);
          if (snapshot.jolt.kroky.includes(step)) records.push(doll.links.map(bodyState));
        }
        close(records, telesa, 1e-9, `pád ${yaw}`);
      } finally {
        doll.dispose();
      }
    }
  } finally {
    world.dispose();
  }
});

test('kostra se z ≠ 0 dá ragdoll s 3D klouby, který drží pohromadě a uklidní se bez NaN', async () => {
  const bodyParts = ragdollParts(shiftedSkeleton());
  assert.ok(bodyParts.some((part) => part.z > 0.03) && bodyParts.some((part) => part.joint?.[2] > 0.03));
  const world = await physicsWithFloor();
  const actor = { x: 3, y: 0, z: -1, yaw: 0.7 };
  const doll = new Ragdoll(world.physics, actor, 0.5, 0.2, -0.4, () => 0, bodyParts);
  try {
    assert.equal(doll.links.length, 11);
    assert.equal(doll.doll.GetConstraintCount(), 10);
    const cos = Math.cos(actor.yaw),
      sin = Math.sin(actor.yaw);
    const base = doll.links[0].GetPosition().GetY() - bodyParts[0].y;
    // Jolt počítá v jednoduché přesnosti
    bodyParts.forEach((part, i) => {
      const [x, y, z] = bodyState(doll.links[i]);
      close(
        [x, y, z],
        [actor.x + cos * part.x + sin * part.z, base + part.y, actor.z - sin * part.x + cos * part.z],
        1e-5,
        part.name,
      );
    });
    // kloub leží na stejném místě v rodiči i v dítěti (místní poloha kloubu vůči středu dílu)
    const anchor = (i, joint) => {
      const [x, y, z, qx, qy, qz, qw] = bodyState(doll.links[i]);
      const part = bodyParts[i];
      return new Vector3(joint[0] - part.x, joint[1] - part.y, joint[2] - part.z)
        .applyQuaternion(new Quaternion(qx, qy, qz, qw))
        .add(new Vector3(x, y, z));
    };
    const gap = () =>
      Math.max(
        ...bodyParts.map((part, i) =>
          part.parent < 0 ? 0 : anchor(i, part.joint).distanceTo(anchor(part.parent, part.joint)),
        ),
      );
    assert.ok(gap() < 1e-5, `rozchod kloubů na začátku ${gap()}`);
    for (let step = 0; step < 240; step++) {
      world.physics.update(1 / 60);
      doll.update(1 / 60);
      if (step === 30) assert.ok(gap() < 0.02, `rozchod kloubů za půl sekundy ${gap()}`);
    }
    assert.ok(doll.links.every((body) => bodyState(body).every(Number.isFinite)));
    assert.ok(gap() < 0.02, `rozchod kloubů ${gap()}`);
    assert.ok(doll.rest > 0, 'po čtyřech sekundách v klidu');
  } finally {
    doll.dispose();
    world.dispose();
  }
});

test('po pádu se díly vrátí do klidové polohy postavy i s posunem v z', async () => {
  const world = await physicsWithFloor();
  const shifted = ragdollParts(shiftedSkeleton());
  const mesh = makePedMesh(2);
  // síť nese díly jiné kostry; tvar dílů pádu zůstane z postavy z kódu
  mesh.userData = { geo: { ...mesh.userData.geo, parts: shifted } };
  const game = {
    physics: world.physics,
    mode: 'foot',
    player: {},
    scene: { add() {}, remove() {} },
    colliders: { update() {}, exitHeight: () => 0 },
    world: { surfaceAt: () => 0 },
  };
  const falls = new Falls(game);
  const actor = { x: 2, y: 0, z: -1, yaw: -0.9, mesh };
  try {
    falls.start(actor, 1.5, 1, -0.5);
    const { mesh: fallen, parts: used } = falls.active.get(actor);
    assert.equal(used, shifted);
    assert.equal(fallen.children.length, 11);
    for (let step = 0; step < 60 * 15 && falls.active.has(actor); step++) {
      world.physics.update(1 / 60);
      falls.step(1 / 60);
    }
    assert.ok(!falls.active.has(actor), 'chodec vstal');
    const cos = Math.cos(actor.yaw),
      sin = Math.sin(actor.yaw);
    fallen.children.forEach((limb, i) => {
      const part = shifted[i];
      close(
        limb.position.toArray(),
        [actor.x + cos * part.x + sin * part.z, part.y, actor.z - sin * part.x + cos * part.z],
        1e-9,
        part.name,
      );
    });
    // díly mají v klidu natočení postavy
    const upright = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), actor.yaw);
    for (const limb of fallen.children) assert.ok(limb.quaternion.angleTo(upright) < 1e-6);
  } finally {
    if (falls.active.has(actor)) falls.finish(actor);
    world.dispose();
  }
  // padající síť postavy z kódu dostane geometrii dílů a materiál chodící sítě
  assert.ok(makeFallenMesh(mesh).children.every((limb) => limb.geometry instanceof BufferGeometry));
});

test('hráč ve vodě a krabice pizzy berou čísla z kostry sítě ve správné větvi', async () => {
  const { Player } = await import('../src/entities/player.js');
  const { Jobs } = await import('../src/game/missions.js');
  const mesh = makePedMesh(0, true);
  const player = Object.assign(Object.create(Player.prototype), {
    mesh,
    swimming: true,
    world: { improvedWater: false },
    water: { level: 0 },
    x: 1,
    y: 5,
    z: -2,
    yaw: 0,
    pose: {},
    phase: 0,
    time: 0,
    idle: 0,
    grounded: false,
    vy: 0,
    turn: 0,
    accel: 0,
    pivotPhase: 0,
    waveTime: undefined,
    landing: 0,
  });
  // plavání (rychlost nad 0,2 m/s) je mělčeji než šlapání vody
  player.sync(0.5);
  assert.ok(Math.abs(mesh.position.y - (5 - TUNING_E137.swim)) < 1e-12);
  assert.ok(Math.abs(mesh.position.y - (5 - 1.17)) < 1e-9);
  player.sync(0.1);
  assert.ok(Math.abs(mesh.position.y - (5 - TUNING_E137.tread)) < 1e-12);
  assert.ok(Math.abs(mesh.position.y - (5 - 1.3)) < 1e-9);
  player.swimming = false;
  player.sync(0.5);
  assert.equal(mesh.position.y, 5);

  // pěšky nese krabici podle kostry, na kole leží na nosiči
  const bikeVisual = new Bone();
  const game = { mode: 'foot', player: { mesh }, bikes: { visual: bikeVisual } };
  const jobs = Object.assign(Object.create(Jobs.prototype), { game });
  jobs._carryPizza();
  assert.equal(jobs.box.parent, mesh);
  assert.deepEqual(jobs.box.position.toArray(), carryAnchor(KOSTRA_E137));
  for (const [a, b] of zip(jobs.box.position.toArray(), [0.22, 0.96, 0.27])) assert.ok(Math.abs(a - b) < 1e-9);
  game.mode = 'bike';
  jobs._carryPizza();
  assert.equal(jobs.box.parent, bikeVisual);
  assert.deepEqual(jobs.box.position.toArray(), [0, 0.738, -0.56]);
});

function zip(a, b) {
  return a.map((x, i) => [x, b[i]]);
}
