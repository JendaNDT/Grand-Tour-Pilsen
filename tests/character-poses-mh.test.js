// Pózy podle proporcí typů MakeHuman (E144, krok 8): poseTuning() pro 12 typů a hrdinu počítá ruce
// v bok a telefon z IK, kolo podle délek končetin s posunem sedla, krabici pizzy před břichem a hloubku
// plavání z krku. Meze jsou ze zadání (docs/codex/E144.md, krok 8); E137 hlídá character-skeleton.test.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Bone, Quaternion, Vector3 } from 'three/webgpu';
import {
  MH_MODEL_URL,
  composeMh,
  mhModelParts,
  mhSkeleton,
  podobaChodce,
  podobaHrdiny,
} from '../src/entities/character-mh.js';
import { CHARACTER_SLOTS } from '../src/entities/character-model.js';
import {
  KOSTRA_E137,
  PART_NAMES,
  PIZZA_BOX,
  TUNING_E137,
  akimboTarget,
  boneFrames,
  carryAnchor,
  forwardKinematics,
  phoneGoal,
  pointOn,
  poseTuning,
  ragdollParts,
  restContacts,
} from '../src/entities/character-skeleton.js';
import {
  JOINT_LIMITS,
  WAVE_RISE,
  WAVE_HOLD,
  characterPose,
  idleActivity,
  phaseRate,
} from '../src/entities/character-pose.js';
import { RIDER_ORIGIN, fitBikeSaddle, makeBikeMesh, poseBikeRider } from '../src/entities/bike-model.js';
import {
  CHEST_TILT,
  HEAD_TILT,
  SADDLE_MAX,
  SADDLE_MIN,
  SEAT_BOTTOM,
  SEAT_TUBE,
  STEERING,
  STEM,
  bikeFrame,
  saddleTop,
} from '../src/entities/bike-geometry.js';
import { apply, dot, eulerFromMatrix, eulerXYZ, leastSquares, sub, unit } from '../src/util/ik.js';
import { makePedMesh } from '../src/entities/models.js';
import { Ragdoll, parts as PARTS_E137 } from '../src/physics/ragdoll.js';
import { Falls } from '../src/game/falls.js';
import { loadJolt } from '../src/physics/jolt.js';
import { PhysicsWorld } from '../src/physics/world.js';

const model = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const TYPES = Object.keys(model.extras.typy);
const skeleton = (typ) => mhSkeleton(model, typ);
const forearm = PART_NAMES.indexOf('predlokti-1');

/** Doba stání, po které má činnost name čekajícího chodce (semínko 0) plnou váhu. */
function idleFor(name, hasPhone) {
  let idle = 2;
  while (idleActivity(idle, 0, hasPhone)[name] < 1) idle += 0.05;
  return idle;
}
const waiting = (idle, phone, time = 0) => ({
  grounded: true,
  calm: 1,
  seed: 0,
  speed: 0,
  phase: 0,
  time,
  waiting: true,
  phone,
  idle,
});

test('util/ik.js: Eulerovy úhly tam a zpět, hledání úhlů v mezích', () => {
  for (const angles of [
    [0.3, -0.7, 1.1],
    [-1.597, -1.179, -0.956],
    [0, 0, 0],
  ]) {
    const back = eulerFromMatrix(eulerXYZ(angles));
    back.forEach((v, i) => assert.ok(Math.abs(v - angles[i]) < 1e-12, `${angles}: ${back}`));
  }
  // dvoučlánková ruka v rovině: konec (cos a + cos(a + b), sin a + sin(a + b)) na bod (1, 1)
  const end = ([a, b]) => [Math.cos(a) + Math.cos(a + b), Math.sin(a) + Math.sin(a + b)];
  const theta = leastSquares(([a, b]) => sub([...end([a, b]), 0], [1, 1, 0]), [0.1, 0.5], [-3, 0], [3, 3]);
  assert.ok(Math.hypot(end(theta)[0] - 1, end(theta)[1] - 1) < 1e-9 && theta[1] >= 0);
  // cíl mimo dosah: úhly zůstanou v mezích a ruka se natáhne co nejblíž
  const far = leastSquares(([a, b]) => sub([...end([a, b]), 0], [3, 0, 0]), [0.2, 0.4], [-1, 0], [1, 1]);
  assert.ok(far[1] >= 0 && far[1] < 1e-3 && Math.abs(far[0]) < 1e-3);
});

test('12 typů a hrdina: čísla póz bez NaN, úhly v mezích kloubů, E137 beze změny', () => {
  assert.equal(TYPES.length, 13);
  assert.ok(TYPES.includes('hrdina'));
  for (const typ of TYPES) {
    const kostra = skeleton(typ),
      tuning = poseTuning(kostra);
    assert.equal(poseTuning(kostra), tuning, 'počítá se jednou na kostru');
    assert.ok(Object.isFrozen(tuning.ride.leg) && Object.isFrozen(tuning.phoneArm.paze));
    const numbers = JSON.stringify(tuning).match(/-?\d[\d.e+-]*|null/g);
    assert.ok(!numbers.includes('null'), `${typ}: NaN v číslech póz`);
    // přírůstky k póze v klidu (odklon paže 0,07 a loket −0,12) zůstanou v mezích kloubů
    const inside = (name, [x, y, z]) => {
      const l = JOINT_LIMITS[name];
      for (const [v, [lo, hi]] of [
        [x, l.x],
        [y, l.y],
        [z, l.z],
      ])
        assert.ok(v >= lo - 1e-9 && v <= hi + 1e-9, `${typ} ${name}: ${v} mimo [${lo}, ${hi}]`);
    };
    const { paze, predlokti } = tuning.phoneArm;
    inside('paze-1', [paze[0], paze[1], paze[2] - 0.07]);
    inside('predlokti-1', [predlokti - 0.12, 0, 0]);
    inside('paze1', [tuning.akimbo.paze[0], tuning.akimbo.paze[1], tuning.akimbo.paze[2] + 0.07]);
    inside('predlokti1', [tuning.akimbo.predlokti - 0.12, 0, 0]);
  }
  // E137 má naměřené úhly a dnešní posazení na kole přesně
  assert.deepEqual(TUNING_E137.phoneArm, KOSTRA_E137.pozy.telefonRuka);
  assert.deepEqual(TUNING_E137.ride.origin, [...RIDER_ORIGIN]);
  assert.equal(TUNING_E137.ride.saddle, 0);
  assert.equal(TUNING_E137.ride.tilt, CHEST_TILT);
  assert.equal(TUNING_E137.ride.head, HEAD_TILT);
  assert.deepEqual(TUNING_E137.ride.leg, [TUNING_E137.bike.thigh, TUNING_E137.bike.shin, -0, -0]);
  assert.deepEqual(restContacts(PARTS_E137), []);
});

test('ruce v bok: zápěstí ≤ 2 cm od boku v pasu, lokty do stran a dozadu', () => {
  const idle = idleFor('bok', false);
  for (const typ of TYPES) {
    const kostra = skeleton(typ),
      tuning = poseTuning(kostra),
      target = akimboTarget(kostra);
    const fk = forwardKinematics(kostra, characterPose(waiting(idle, false), true, tuning), tuning);
    for (const side of [1, -1]) {
      const wrist = fk['zapesti' + side],
        elbow = fk['loket' + side];
      const miss = Math.hypot(wrist[0] - side * target[0], wrist[1] - target[1], wrist[2] - target[2]);
      assert.ok(miss <= 0.02, `${typ} strana ${side}: zápěstí ${miss.toFixed(4)} m od boku`);
      // zápěstí vně kvádru pánve, loket dál do strany a za zápěstím
      assert.ok(side * wrist[0] > kostra.dily.panev.kvadr[0] / 2, `${typ} zápěstí vně boku`);
      assert.ok(side * elbow[0] > side * wrist[0] + 0.05 && elbow[2] < wrist[2] - 0.05, `${typ} loket`);
    }
  }
});

test('telefon: 0,25–0,40 m od očí a displej nejvýš 20° od směru k očím', () => {
  const idle = idleFor('telefon', true);
  for (const typ of TYPES) {
    const kostra = skeleton(typ),
      tuning = poseTuning(kostra);
    for (const time of [0, 0.7, 1.9, 3.3, 5.2]) {
      const pose = characterPose(waiting(idle, true, time), true, tuning);
      assert.equal(pose.phone.scale, 1);
      const frames = boneFrames(kostra, pose, tuning);
      const center = pointOn(kostra, frames, forearm, kostra.telefon.stred),
        { eyes } = phoneGoal(kostra, frames);
      const view = sub(eyes, center),
        distance = Math.hypot(...view);
      assert.ok(distance >= 0.25 && distance <= 0.4, `${typ}: telefon ${distance.toFixed(3)} m od očí`);
      const display = apply(frames[forearm].rotation, apply(eulerXYZ(pose.phone.rotation), kostra.telefon.osy[0]));
      const angle = (Math.acos(Math.min(1, dot(unit(view), display))) * 180) / Math.PI;
      assert.ok(angle <= 20, `${typ}: displej ${angle.toFixed(1)}° od směru k očím`);
      // telefon je pod očima a před obličejem, ne v hlavě
      assert.ok(center[1] < eyes[1] - 0.1 && center[2] > eyes[2] + 0.15, `${typ}: telefon před obličejem`);
    }
  }
});

test('mávání: úhly beze změny, dlaň u hlavy nad ramenem', () => {
  for (const typ of ['E137', ...TYPES]) {
    const kostra = typ === 'E137' ? KOSTRA_E137 : skeleton(typ),
      tuning = poseTuning(kostra);
    let below = 0;
    for (let t = WAVE_RISE; t <= WAVE_HOLD; t += 0.05) {
      const pose = characterPose({ grounded: true, waveTime: t, time: 1 }, true, tuning);
      if (typ !== 'E137') {
        const e137 = characterPose({ grounded: true, waveTime: t, time: 1 });
        assert.deepEqual(pose.joints['paze-1'], e137.joints['paze-1']);
      }
      const fk = forwardKinematics(kostra, pose, tuning),
        palm = fk['dlan-1'];
      below = Math.max(below, fk.temeno[1] - palm[1]);
      assert.ok(palm[1] > fk['rameno-1'][1] + 0.15, `${typ}: dlaň nad ramenem`);
      assert.ok(Math.hypot(palm[0] - fk.temeno[0], palm[2] - fk.temeno[2]) > 0.15, `${typ}: dlaň vedle hlavy`);
    }
    // Zadání chce dlaň nad temenem; v mezích kloubů ramene (85° předpažení, 90° upažení) se dlaň nad
    // temeno nedostane u žádné kostry (ani u E137, 13,6 cm pod ním), viz odchylky v docs/codex/stav.md.
    assert.ok(below <= 0.2, `${typ}: dlaň ${below.toFixed(3)} m pod temenem`);
  }
});

/** Jak daleko po zemi ujede kotník během došlapu (kotník do 1 cm nad nejnižší polohou) za jeden krok. */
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

test('prokluz chodidla: chodec ≤ 2 cm, rychlejší chůze a běh jako E137 v měřítku kroku', () => {
  for (const typ of TYPES) {
    const kostra = skeleton(typ),
      stride = poseTuning(kostra).stride;
    // chodci chodí 1,2–1,7 m/s, většinou kolem 1,4 m/s
    for (const speed of [1, 1.4]) {
      const slip = footSlip(kostra, speed);
      assert.ok(slip <= 0.02, `${typ} při ${speed} m/s: prokluz ${slip.toFixed(4)} m`);
    }
    // rychlejší chůze a běh kloužou už u E137 (1,7 m/s 2,9 cm, 2,4 m/s 6 cm, 4 m/s 14 cm); typ nesmí
    // víc než E137 × délka kroku + 2 cm
    for (const speed of [1.7, 2.4, 4]) {
      const slip = footSlip(kostra, speed),
        e137 = footSlip(KOSTRA_E137, speed) * stride;
      assert.ok(slip <= e137 + 0.02, `${typ} při ${speed} m/s: prokluz ${slip.toFixed(3)} m, E137 ${e137.toFixed(3)}`);
    }
  }
});

test('kolo: pánev na sedle, sedlo podle délky nohou, ruce dosáhnou předklonem', () => {
  const e137 = TUNING_E137.ride;
  for (const typ of TYPES) {
    const kostra = skeleton(typ),
      tuning = poseTuning(kostra),
      { ride, bike } = tuning;
    assert.equal(ride.frame, 'mh');
    // sedlo se posune podél sedlové trubky v mezích rámu (bez oříznutí na mez)
    assert.ok(ride.saddle > SADDLE_MIN && ride.saddle < SADDLE_MAX, `${typ}: sedlo ${ride.saddle}`);
    // spodek kvádru pánve je 0–3 cm nad horní plochou sedla, kyčel nad středem sedla
    const [seatY, seatZ] = saddleTop(ride.saddle),
      pelvis = kostra.dily.panev;
    const above = ride.origin[1] + pelvis.stred[1] - pelvis.kvadr[1] / 2 - seatY;
    assert.ok(above >= 0 && above <= 0.03, `${typ}: pánev ${above.toFixed(3)} m nad sedlem`);
    assert.ok(Math.abs(ride.origin[2] + bike.hip[1] - seatZ) < 1e-12);
    // předklon 0,58–0,95 rad, hlava ho vyrovná
    assert.ok(ride.tilt > e137.tilt && ride.tilt < 0.95, `${typ}: předklon ${ride.tilt}`);
    assert.ok(Math.abs(ride.head + ride.tilt - (e137.head + e137.tilt)) < 1e-12);
    // v dolní úvrati je noha natažená na stejný díl délky jako u E137 (ne propnutá)
    const rider = new Map(PART_NAMES.map((name) => [name, new Bone()]));
    poseBikeRider(rider, 0, tuning);
    const knee = rider.get('lytko-1').rotation.x;
    poseBikeRider(rider, 0, TUNING_E137);
    assert.ok(Math.abs(knee - rider.get('lytko-1').rotation.x) < 0.12, `${typ}: koleno v dolní úvrati ${knee}`);
  }
  // nejmenší typ má sedlo nejníž, největší nejvýš
  const saddle = (typ) => poseTuning(skeleton(typ)).ride.saddle;
  assert.ok(saddle('Z5') < saddle('Z6') && saddle('Z6') < saddle('M6'));
});

test('kolo: rám po fitBikeSaddle drží tvar kola, rám E137 beze změny', () => {
  // rám E137: čísla z bike-model.js před E144 a sdílená geometrie pro jezdce E137
  const e137 = bikeFrame(0);
  assert.deepEqual(
    e137.tubes.map((t) => [t.from, t.to, t.radius]),
    [
      [[0.33, -0.56], [0.31, -0.08], 0.021],
      [[0.33, -0.56], [0.92, -0.29], 0.022],
      [[0.31, -0.08], [0.92, -0.29], 0.024],
      [[0.31, -0.08], [0.86, 0.4], 0.048],
      [[0.55, -0.195], [0.75, 0.39], 0.031],
    ],
  );
  assert.deepEqual(e137.boxes[0], { size: [0.18, 0.053, 0.245], center: [0.927, -0.29], shade: 'black' });
  assert.equal(TUNING_E137.ride.frame, 'e137');
  const shared = makeBikeMesh();
  const bike = makeBikeMesh();
  fitBikeSaddle(bike, poseTuning(skeleton('M6')).ride);
  assert.notEqual(bike.userData.solid.geometry, shared.userData.solid.geometry);
  fitBikeSaddle(bike, TUNING_E137.ride);
  assert.equal(bike.userData.solid.geometry, shared.userData.solid.geometry);
  assert.deepEqual(bike.userData.seat, [0.9535, -0.29]);

  const length = (t) => Math.hypot(t.to[0] - t.from[0], t.to[1] - t.from[1]);
  // vzdálenost bodu p od úsečky a–b v rovině y–z
  const offSegment = (p, a, b) => {
    const d = [b[0] - a[0], b[1] - a[1]],
      t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
    return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
  };
  const stem = STEM.map(([y, z]) => [STEERING[0] + y, STEERING[1] + z]);
  for (const typ of TYPES) {
    const { ride } = poseTuning(skeleton(typ));
    fitBikeSaddle(bike, ride);
    const mm = Math.round(ride.saddle * 1000) / 1000;
    assert.deepEqual(bike.userData.seat, saddleTop(mm));
    const { tubes, boxes } = bikeFrame(mm, true);
    const [chain, stay, seatTube, down, top] = tubes,
      post = tubes[5],
      seat = boxes[0];
    // sedlo leží nad středovým složením ve směru sedlové trubky a sedlová trubka míří k sedlu
    const rel = [seat.center[0] - SEAT_BOTTOM[0], seat.center[1] - SEAT_BOTTOM[1]];
    assert.ok(rel[0] * SEAT_TUBE[0] + rel[1] * SEAT_TUBE[1] > 0.45, `${typ}: sedlo nad šlapáním`);
    assert.ok(Math.abs(rel[0] * SEAT_TUBE[1] - rel[1] * SEAT_TUBE[0]) < 0.01, `${typ}: sedlo mimo osu trubky`);
    assert.ok(seat.center[0] > 0.8 && seat.center[0] < 1.15, `${typ}: výška sedla ${seat.center[0]}`);
    assert.deepEqual(seatTube.from, [...SEAT_BOTTOM]);
    assert.deepEqual(stay.to, seatTube.to);
    // sedlovka jen při vysunutí, nejvýš SADDLE_MAX, pokračuje ve směru sedlové trubky ke spodku sedla
    if (mm > 0.003) {
      assert.ok(post && post.shade === 'steel' && Math.abs(length(post) - mm) < 1e-9);
      assert.ok(post.to[0] - seat.center[0] < 0.01 && seat.center[0] - post.to[0] < 0.03);
    } else assert.equal(tubes.length, 5, `${typ}: sedlovka při zasunutém sedle`);
    // sedlová trubka končí nad napojením horní trubky, žádný díl se neprodlouží mimo rozumné meze
    assert.ok(seatTube.to[0] > top.from[0] + 0.15, `${typ}: sedlová trubka ${seatTube.to[0]}`);
    // (zadní trojúhelník se zkrátí nejvýš o pětinu, spodní a horní trubka se prodlouží jen k představci)
    e137.tubes.forEach((old, i) => {
      const ratio = length(tubes[i]) / length(old),
        [lo, hi] = i < 3 ? [0.8, 1.2] : [1, 1.35];
      assert.ok(ratio >= lo && ratio <= hi, `${typ}: trubka ${i} ${ratio.toFixed(2)}× délky E137`);
    });
    for (const t of tubes)
      for (const [y, z] of [t.from, t.to])
        assert.ok(y > 0.25 && y < 1.2 && z > -0.6 && z < 0.6, `${typ}: konec trubky ${y}, ${z} mimo kolo`);
    // spodní a horní trubka dosáhnou na představec (rám E137 končí 14 cm za ním)
    for (const t of [down, top]) assert.ok(offSegment(t.to, ...stem) < 0.015, `${typ}: trubka mimo představec`);
    assert.ok(offSegment(e137.tubes[3].to, ...stem) > 0.1);
    assert.deepEqual(chain, { ...e137.tubes[0] });
  }
});

test('krabice pizzy: 0–6 cm před břichem každého typu v každém oblečení, E137 beze změny', () => {
  assert.deepEqual(carryAnchor(KOSTRA_E137), [0.22, 0.96, 0.27]);
  const grey = Array.from({ length: CHARACTER_SLOTS.length }, () => [0.5, 0.5, 0.5]);
  const looks = new Map();
  for (let v = 0; v < 40; v++) looks.set(podobaChodce(v).typ + podobaChodce(v).obleceni, podobaChodce(v));
  looks.set('hrdina', podobaHrdiny());
  const typesSeen = new Set();
  for (const podoba of looks.values()) {
    const anchor = carryAnchor(skeleton(podoba.typ)),
      p = composeMh(model, podoba, 'L1', grey).position;
    typesSeen.add(podoba.typ);
    // nejpřednější bod oblečené postavy v pásu výšky krabice (± 5 cm) pod krabicí
    let belly = -Infinity;
    for (let i = 0; i < p.length; i += 3)
      if (Math.abs(p[i + 1] - anchor[1]) < 0.05 && Math.abs(p[i] - anchor[0]) < PIZZA_BOX / 2 && Math.abs(p[i]) < 0.25)
        belly = Math.max(belly, p[i + 2]);
    const gap = anchor[2] - PIZZA_BOX / 2 - belly;
    assert.ok(
      gap >= -0.005 && gap <= 0.06,
      `${podoba.typ} ${podoba.obleceni}: krabice ${gap.toFixed(3)} m před břichem`,
    );
  }
  assert.equal(typesSeen.size, 13);
});

test('plavání: oči nad hladinou, pánev pod ní, ramena u hladiny', () => {
  for (const typ of ['E137', ...TYPES]) {
    const kostra = typ === 'E137' ? KOSTRA_E137 : skeleton(typ),
      tuning = poseTuning(kostra);
    // hladina je v y = 0, postava v hloubce tuning.swim (plave) nebo tuning.tread (šlape vodu)
    for (const [speed, depth] of [
      [1.2, tuning.swim],
      [0, tuning.tread],
    ])
      for (let time = 0; time < 3; time += 0.25) {
        const pose = characterPose({ swimming: true, speed, time, phase: time * 4.8 }, true, tuning);
        const fk = forwardKinematics(kostra, pose, tuning),
          y = (name) => fk[name][1] - depth;
        assert.ok((y('oko1') + y('oko-1')) / 2 > 0.05, `${typ} ${speed}: oči nad hladinou`);
        assert.ok(y('panev') < -0.2, `${typ} ${speed}: pánev pod hladinou`);
        assert.ok(Math.abs(y('rameno1')) < 0.12, `${typ} ${speed}: rameno ${y('rameno1').toFixed(3)} u hladiny`);
      }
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

test('ragdoll typů: předloktí a stehno se v klidu překrývají, srážky mezi nimi jsou vypnuté', async () => {
  let deepest = 0;
  for (const typ of TYPES) {
    const parts = ragdollParts(skeleton(typ)),
      names = restContacts(parts).map(([a, b]) => parts[a].name + '/' + parts[b].name);
    assert.ok(names.includes('predlokti1/stehno1') && names.includes('predlokti-1/stehno-1'), typ);
    const [a, b] = [parts[PART_NAMES.indexOf('predlokti1')], parts[PART_NAMES.indexOf('stehno1')]];
    deepest = Math.max(deepest, (a.size[0] + b.size[0]) / 2 - Math.abs(a.x - b.x));
  }
  assert.ok(deepest > 0.015 && deepest < 0.02, `největší překryv ${deepest}`);
  const world = await physicsWithFloor();
  const parts = ragdollParts(skeleton('Z3'));
  const doll = new Ragdoll(world.physics, { x: 0, y: 0, z: 0, yaw: 0 }, 0, 0, 0, () => 0, parts);
  try {
    const { Jolt } = world.physics;
    const filter = Jolt.castObject(doll.links[0].GetCollisionGroup().GetGroupFilter(), Jolt.GroupFilterTable);
    for (const [a, b] of restContacts(parts)) assert.equal(filter.IsCollisionEnabled(a, b), false);
    // dvojice, které se nedotýkají, kolidují dál (obě stehna, hlava a pánev)
    assert.equal(filter.IsCollisionEnabled(PART_NAMES.indexOf('stehno1'), PART_NAMES.indexOf('stehno-1')), true);
    assert.equal(filter.IsCollisionEnabled(0, PART_NAMES.indexOf('hlava')), true);
  } finally {
    doll.dispose();
    world.dispose();
  }
});

test('Jolt: nejmenší a největší typ spadnou bez výbuchu a NaN, do 4 s se uklidní a vstanou na místě', async () => {
  const height = (typ) => skeleton(typ).body.temeno[1];
  const sorted = TYPES.filter((typ) => typ !== 'hrdina').sort((a, b) => height(a) - height(b));
  const extremes = [sorted[0], sorted.at(-1)];
  assert.deepEqual(extremes, ['Z5', 'M6']);
  for (const typ of extremes) {
    const world = await physicsWithFloor();
    const parts = ragdollParts(skeleton(typ));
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
    const actor = { x: 2, y: 0, z: -1, yaw: 0.6, mesh };
    try {
      falls.start(actor, 1.5, 1, -0.5);
      const { doll, mesh: fallen } = falls.active.get(actor);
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
            assert.ok([v.GetX(), v.GetY(), v.GetZ(), p.GetX(), p.GetY(), p.GetZ()].every(Number.isFinite), typ);
            fastest = Math.max(fastest, Math.hypot(v.GetX(), v.GetY(), v.GetZ()));
          }
          if (doll.rest > 0 && calm === Infinity) calm = step / 60;
        } else lying ??= entry.rise.from[0].position.clone();
        falls.step(1 / 60);
      }
      // počáteční rychlost je 1,9 m/s, pád z výšky postavy přidá do 4 m/s
      assert.ok(fastest < 6, `${typ}: největší rychlost dílu ${fastest.toFixed(2)} m/s`);
      assert.ok(calm <= 4, `${typ}: uklidní se za ${calm} s`);
      assert.ok(!falls.active.has(actor), `${typ}: vstal`);
      // pánev stojící postavy je do 5 cm od místa, kde ležela
      const standing = fallen.children[0].position;
      const moved = Math.hypot(standing.x - lying.x, standing.z - lying.z);
      assert.ok(moved <= 0.05, `${typ}: po vstání ${moved.toFixed(3)} m od místa pádu`);
      const upright = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), actor.yaw);
      for (const limb of fallen.children) assert.ok(limb.quaternion.angleTo(upright) < 1e-6);
    } finally {
      if (falls.active.has(actor)) falls.finish(actor);
      world.dispose();
    }
  }
});
