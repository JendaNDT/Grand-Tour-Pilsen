// Pózy profesí a pózy zatčení (E145, krok 8). Profese berou chůzi, stání, reakce, pád a ragdoll ze své
// tabulky kostry stejnými funkcemi jako typy MakeHuman (E144). Gesto „stůj“ (policista u hráče) a ruce
// nahoru (hráč při zatčení pěšky) počítá IK pro každou kostru: E137, 12 typů MakeHuman a hrdinu
// i 10 profesí. Meze kloubů jsou meze fyzikální postavy (JOINT_LIMITS v character-pose.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Quaternion, Vector3 } from 'three/webgpu';
import { MH_MODEL_URL, mhModelParts, mhSkeleton } from '../src/entities/character-mh.js';
import { PROFESSIONS, PROFESSION_MODEL_URL, professionSkeleton } from '../src/entities/character-profession.js';
import {
  ARM_REST,
  KOSTRA_E137,
  PART_NAMES,
  akimboTarget,
  boneFrames,
  forwardKinematics,
  palmNormal,
  palmPoint,
  pointOn,
  poseTuning,
  ragdollParts,
  restContacts,
  stopTargets,
} from '../src/entities/character-skeleton.js';
import { JOINT_LIMITS, characterPose, idleActivity, phaseRate } from '../src/entities/character-pose.js';
import { apply, dot, sub, unit } from '../src/util/ik.js';
import { makePedMesh } from '../src/entities/models.js';
import { Falls } from '../src/game/falls.js';
import { loadJolt } from '../src/physics/jolt.js';
import { PhysicsWorld } from '../src/physics/world.js';

const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const KOSTRY = [
  ['E137', KOSTRA_E137],
  ...Object.keys(mh.extras.typy).map((typ) => [typ, mhSkeleton(mh, typ)]),
  ...PROFESSIONS.map((id) => [id, professionSkeleton(rb, id)]),
];
const DEG = 180 / Math.PI;
const forearm = (side) => PART_NAMES.indexOf('predlokti' + side);

/** Úhly kloubu [x, y, z] jsou v mezích fyzikální postavy. */
function inside(label, name, [x, y, z]) {
  const l = JOINT_LIMITS[name];
  for (const [v, [lo, hi]] of [
    [x, l.x],
    [y, l.y],
    [z, l.z],
  ])
    assert.ok(v >= lo - 1e-9 && v <= hi + 1e-9, `${label} ${name}: ${v} mimo [${lo}, ${hi}]`);
}

/** Absolutní úhly paže strany side z přírůstků IK (jako arrestPose v character-pose.js). */
function armAngles(side, { paze, predlokti }, mirror) {
  const k = mirror ? side : 1;
  return {
    paze: [paze[0], k * paze[1], k * paze[2] + side * ARM_REST.odklon],
    predlokti: [predlokti + ARM_REST.loket, 0, 0],
  };
}

/** Jak daleko po zemi ujede kotník během došlapu za jeden krok (jako u typů MakeHuman). */
function footSlip(kostra, speed) {
  const tuning = poseTuning(kostra),
    rate = phaseRate(speed, tuning.stride),
    steps = 720,
    period = (2 * Math.PI) / rate;
  const samples = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * period;
    const fk = forwardKinematics(
      kostra,
      characterPose({ grounded: true, calm: 1, speed, phase: rate * t }, true, tuning),
    );
    samples.push([fk.kotnik1[1], fk.kotnik1[2] + speed * t]);
  }
  const low = Math.min(...samples.map(([y]) => y));
  const ground = samples.filter(([y]) => y <= low + 0.01).map(([, z]) => z);
  return Math.max(...ground) - Math.min(...ground);
}

test('profese: čísla póz bez NaN a v mezích kloubů, ruce v bok u boku, chodidla neprokluzují', () => {
  let idle = 2;
  while (idleActivity(idle, 0, false).bok < 1) idle += 0.05;
  for (const id of PROFESSIONS) {
    const kostra = professionSkeleton(rb, id),
      tuning = poseTuning(kostra);
    assert.equal(poseTuning(kostra), tuning, 'počítá se jednou na kostru');
    assert.ok(Object.isFrozen(tuning) && Object.isFrozen(tuning.akimbo.paze));
    const numbers = JSON.stringify(tuning).match(/-?\d[\d.e+-]*|null/g);
    assert.ok(!numbers.includes('null'), `${id}: NaN v číslech póz`);
    const { akimbo, phoneArm } = tuning;
    inside(id, 'paze1', [akimbo.paze[0], akimbo.paze[1], akimbo.paze[2] + ARM_REST.odklon]);
    inside(id, 'predlokti1', [akimbo.predlokti + ARM_REST.loket, 0, 0]);
    inside(id, 'paze-1', [phoneArm.paze[0], phoneArm.paze[1], phoneArm.paze[2] - ARM_REST.odklon]);
    // ruce v bok: zápěstí ≤ 2 cm od boku v pase (jako typy MakeHuman)
    const pose = characterPose(
      { grounded: true, calm: 1, seed: 0, speed: 0, time: 0, waiting: true, phone: false, idle },
      true,
      tuning,
    );
    const fk = forwardKinematics(kostra, pose, tuning),
      target = akimboTarget(kostra);
    for (const side of [1, -1]) {
      const wrist = fk['zapesti' + side];
      const miss = Math.hypot(wrist[0] - side * target[0], wrist[1] - target[1], wrist[2] - target[2]);
      assert.ok(miss <= 0.02, `${id} strana ${side}: zápěstí ${miss.toFixed(4)} m od boku`);
    }
    // hlídky chodí 1,2 m/s (zadání E145): tam ≤ 2 cm jako chodci MakeHuman při 1–1,4 m/s
    for (const speed of [1, 1.2]) {
      const slip = footSlip(kostra, speed);
      assert.ok(slip <= 0.02, `${id} při ${speed} m/s: prokluz ${slip.toFixed(4)} m`);
    }
    // rychlejší chůze a běh (policista běží k hráči 4 m/s) nesmí klouzat víc než E137 × délka kroku + 2 cm;
    // při 1,4 m/s je to u profesí 1,95–2,10 cm (krok podle výšky kyčlí jako u typů MakeHuman, viz stav.md)
    for (const speed of [1.4, 1.7, 2.4, 4]) {
      const slip = footSlip(kostra, speed),
        e137 = footSlip(KOSTRA_E137, speed) * tuning.stride;
      assert.ok(slip <= e137 + 0.02, `${id} při ${speed} m/s: prokluz ${slip.toFixed(3)} m, E137 ${e137.toFixed(3)}`);
    }
  }
});

test('dlaň: normála z tabulky profese, z os telefonu MakeHuman, u E137 k tělu; levá dlaň zrcadlově', () => {
  assert.deepEqual(palmNormal(KOSTRA_E137), [1, 0, 0]);
  assert.deepEqual(palmPoint(KOSTRA_E137, -1), KOSTRA_E137.body['dlan-1']);
  const left = palmPoint(KOSTRA_E137, 1);
  assert.ok(Math.hypot(left[0] - 0.205, left[1] - 0.78, left[2] - 0.004) < 1e-12);
  const m1 = mhSkeleton(mh, 'M1');
  assert.deepEqual(palmNormal(m1), unit(m1.telefon.osy[0]));
  for (const id of PROFESSIONS) {
    const kostra = professionSkeleton(rb, id);
    assert.deepEqual(kostra.dlan, rb.extras.profese[id].dlan_normala);
    assert.deepEqual(palmNormal(kostra), unit(kostra.dlan));
    // pravá dlaň v klidu hledí k tělu (+x)
    assert.ok(palmNormal(kostra)[0] > 0.95, id);
  }
});

test('ruce nahoru: obě dlaně nad temenem, lokty pokrčené o 30–50°, dlaně vedle hlavy a dopředu', () => {
  for (const [name, kostra] of KOSTRY) {
    const tuning = poseTuning(kostra),
      fit = tuning.arrest.ruceNahoru;
    const pose = characterPose({ grounded: true, time: 1.3, ruceNahoru: 1 }, true, tuning);
    const frames = boneFrames(kostra, pose, tuning),
      fk = forwardKinematics(kostra, pose, tuning),
      head = kostra.dily.hlava;
    const palms = [];
    for (const side of [1, -1]) {
      // úhly z IK jsou v mezích kloubů už před oříznutím, takže je póza použije beze změny
      const angles = armAngles(side, fit, true);
      inside(name, 'paze' + side, angles.paze);
      inside(name, 'predlokti' + side, angles.predlokti);
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(pose.joints['paze' + side][k] - angles.paze[k]) < 1e-12);
      const bend = -pose.joints['predlokti' + side][0] * DEG;
      assert.ok(bend >= 30 && bend <= 50, `${name} strana ${side}: loket ${bend.toFixed(1)}°`);
      const palm = pointOn(kostra, frames, forearm(side), palmPoint(kostra, side));
      palms.push(palm);
      const above = palm[1] - fk.temeno[1];
      assert.ok(above >= 0.05, `${name} strana ${side}: dlaň ${above.toFixed(3)} m nad temenem`);
      // dlaň vedle hlavy (ne v ní) a ne za hlavou
      assert.ok(side * palm[0] > head.kvadr[0] / 2 + 0.05, `${name} strana ${side}: dlaň vedle hlavy`);
      assert.ok(palm[2] > head.stred[2] - 0.05, `${name} strana ${side}: dlaň za hlavou`);
      // normála levé dlaně je zrcadlem pravé; obě dlaně hledí dopředu (k policistovi)
      const n = palmNormal(kostra),
        normal = apply(frames[forearm(side)].rotation, side > 0 ? [-n[0], n[1], n[2]] : n);
      assert.ok(normal[2] > 0.9, `${name} strana ${side}: dlaň hledí ${normal.map((v) => v.toFixed(2))}`);
    }
    // obě ruce souměrně
    assert.ok(Math.abs(palms[0][0] + palms[1][0]) < 0.02 && Math.abs(palms[0][1] - palms[1][1]) < 0.02, name);
  }
});

test('stůj: pravá dlaň zvednutá před ramenem a natočená k hráči, levé zápěstí u opasku', () => {
  for (const [name, kostra] of KOSTRY) {
    const tuning = poseTuning(kostra),
      { prava, leva } = tuning.arrest.stuj,
      targets = stopTargets(kostra);
    const pose = characterPose({ grounded: true, calm: 1, time: 1.3, stuj: 1 }, true, tuning);
    for (const [side, fit] of [
      [-1, prava],
      [1, leva],
    ]) {
      const angles = armAngles(side, fit, false);
      inside(name, 'paze' + side, angles.paze);
      inside(name, 'predlokti' + side, angles.predlokti);
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(pose.joints['paze' + side][k] - angles.paze[k]) < 1e-12);
    }
    const frames = boneFrames(kostra, pose, tuning),
      fk = forwardKinematics(kostra, pose, tuning);
    const palm = pointOn(kostra, frames, forearm(-1), palmPoint(kostra, -1)),
      shoulder = fk['rameno-1'];
    const [out, up, ahead] = sub(palm, shoulder);
    assert.ok(ahead >= 0.2, `${name}: dlaň ${ahead.toFixed(3)} m před ramenem`);
    assert.ok(up >= 0.2 && up <= 0.45, `${name}: dlaň ${up.toFixed(3)} m nad ramenem`);
    assert.ok(out < 0, `${name}: dlaň vně pravého ramene`);
    // loket ohnutý (ne natažená paže), dlaň do 25° od směru k hrudníku hráče 1,2 m před policistou
    const bend = -pose.joints['predlokti-1'][0] * DEG;
    assert.ok(bend >= 35, `${name}: loket ${bend.toFixed(1)}°`);
    const normal = apply(frames[forearm(-1)].rotation, palmNormal(kostra)),
      toward = unit(sub(targets.hrac, palm));
    const angle = Math.acos(Math.min(1, dot(normal, toward))) * DEG;
    assert.ok(angle <= 25, `${name}: dlaň ${angle.toFixed(1)}° od směru k hráči`);
    // levé zápěstí ≤ 2 cm od opasku, před břichem (před přední stěnou kvádru pánve)
    const wrist = fk.zapesti1,
      panev = kostra.dily.panev;
    const miss = Math.hypot(...sub(wrist, targets.opasek));
    assert.ok(miss <= 0.02, `${name}: levé zápěstí ${miss.toFixed(4)} m od opasku`);
    assert.ok(wrist[2] > panev.stred[2] + panev.kvadr[2] / 2, `${name}: zápěstí před břichem`);
  }
});

test('pózy zatčení: váha 0 nic nemění, plynulý náběh, přednost před chůzí a máváním, i s ?animace=puvodni', () => {
  const kostra = professionSkeleton(rb, 'policista1'),
    tuning = poseTuning(kostra);
  // pózy zatčení se počítají až při prvním čtení, pak se pamatují
  const property = Object.getOwnPropertyDescriptor(tuning, 'arrest');
  assert.equal(typeof property.get, 'function');
  assert.equal(property.enumerable, false);
  assert.equal(tuning.arrest, tuning.arrest);
  assert.ok(Object.isFrozen(tuning.arrest) && Object.isFrozen(tuning.arrest.stuj.prava.paze));
  const walk = { grounded: true, calm: 1, time: 2, speed: 1.4, phase: 1.1, seed: 3 };
  assert.deepEqual(characterPose({ ...walk, stuj: 0, ruceNahoru: 0 }, true, tuning), characterPose(walk, true, tuning));
  assert.deepEqual(characterPose({ ...walk, stuj: NaN }, true, tuning), characterPose(walk, true, tuning));
  const arms = ['paze1', 'predlokti1', 'paze-1', 'predlokti-1'];
  for (const name of ['stuj', 'ruceNahoru']) {
    const still = characterPose({ grounded: true, [name]: 1 }, true, tuning);
    const base = characterPose(walk, true, tuning),
      full = characterPose({ ...walk, [name]: 1 }, true, tuning),
      half = characterPose({ ...walk, [name]: 0.5 }, true, tuning);
    for (const joint of arms)
      for (let k = 0; k < 3; k++) {
        // plná váha: paže přesně v póze zatčení i při chůzi, mávání a s ?animace=puvodni
        assert.ok(Math.abs(full.joints[joint][k] - still.joints[joint][k]) < 1e-12, `${name} ${joint}`);
        const waving = characterPose({ ...walk, waveTime: 1, [name]: 1 }, true, tuning);
        assert.ok(Math.abs(waving.joints[joint][k] - still.joints[joint][k]) < 1e-12, `${name} ${joint} mávání`);
        const original = characterPose({ grounded: true, [name]: 1 }, false, tuning);
        assert.ok(Math.abs(original.joints[joint][k] - still.joints[joint][k]) < 1e-12, `${name} ${joint} E136`);
        // poloviční váha: přesně v půli mezi chůzí a pózou
        const mid = (base.joints[joint][k] + full.joints[joint][k]) / 2;
        assert.ok(Math.abs(half.joints[joint][k] - mid) < 1e-12, `${name} ${joint} půl`);
      }
    // nohy, trup a kořen se nemění, váha nad 1 se ořízne
    for (const joint of ['stehno1', 'lytko-1', 'hrudnik', 'hlava'])
      assert.deepEqual(full.joints[joint], base.joints[joint]);
    assert.deepEqual(full.root, base.root);
    assert.deepEqual(characterPose({ ...walk, [name]: 3 }, true, tuning), full);
  }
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

test('Jolt: policisté a nejmenší a největší profese spadnou bez NaN, do 4 s se uklidní a vstanou do 5 cm', async () => {
  const height = (id) => professionSkeleton(rb, id).body.temeno[1];
  const sorted = [...PROFESSIONS].sort((a, b) => height(a) - height(b));
  assert.deepEqual([sorted[0], sorted.at(-1)], ['policistka', 'policista1']);
  for (const id of ['policista1', 'policista2', 'policistka', sorted[1]]) {
    const world = await physicsWithFloor();
    const parts = ragdollParts(professionSkeleton(rb, id));
    const mesh = makePedMesh(2);
    mesh.userData = { geo: { ...mesh.userData.geo, parts } };
    const game = {
      physics: world.physics,
      mode: 'foot',
      player: {},
      scene: { add() {}, remove() {} },
      colliders: { update() {}, exitHeight: () => 0 },
      world: { surfaceAt: () => 0 },
    };
    const falls = new Falls(game);
    const actor = { x: -1, y: 0, z: 2, yaw: -0.9, mesh };
    try {
      falls.start(actor, 1.5, -1, 0.5);
      const { doll, mesh: fallen } = falls.active.get(actor);
      // díly, které se v klidu překrývají (předloktí a stehno), spolu nekolidují
      const { Jolt } = world.physics;
      const filter = Jolt.castObject(doll.links[0].GetCollisionGroup().GetGroupFilter(), Jolt.GroupFilterTable);
      for (const [a, b] of restContacts(parts)) assert.equal(filter.IsCollisionEnabled(a, b), false, id);
      let fastest = 0,
        calm = Infinity,
        lying = null;
      for (let step = 1; step <= 60 * 15 && falls.active.has(actor); step++) {
        world.physics.update(1 / 60);
        const entry = falls.active.get(actor);
        if (!entry.rise) {
          for (const body of doll.links) {
            const v = body.GetLinearVelocity(),
              p = body.GetPosition();
            assert.ok([v.GetX(), v.GetY(), v.GetZ(), p.GetX(), p.GetY(), p.GetZ()].every(Number.isFinite), id);
            fastest = Math.max(fastest, Math.hypot(v.GetX(), v.GetY(), v.GetZ()));
          }
          if (doll.rest > 0 && calm === Infinity) calm = step / 60;
        } else lying ??= entry.rise.from[0].position.clone();
        falls.step(1 / 60);
      }
      assert.ok(fastest < 6, `${id}: největší rychlost dílu ${fastest.toFixed(2)} m/s`);
      assert.ok(calm <= 4, `${id}: uklidní se za ${calm} s`);
      assert.ok(!falls.active.has(actor), `${id}: vstal`);
      const standing = fallen.children[0].position;
      const moved = Math.hypot(standing.x - lying.x, standing.z - lying.z);
      assert.ok(moved <= 0.05, `${id}: po vstání ${moved.toFixed(3)} m od místa pádu`);
      const upright = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), actor.yaw);
      for (const limb of fallen.children) assert.ok(limb.quaternion.angleTo(upright) < 1e-6);
    } finally {
      if (falls.active.has(actor)) falls.finish(actor);
      world.dispose();
    }
  }
});
