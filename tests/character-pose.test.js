import assert from 'node:assert/strict';
import test from 'node:test';
import {
  characterPose,
  IDLE_ACTIVITIES,
  IDLE_START,
  idleActivity,
  JOINT_LIMITS,
  landingStrength,
  phaseRate,
  RUN_SPEED,
  strideLength,
  WALK_SPEED,
} from '../src/entities/character-pose.js';
import { parts } from '../src/physics/ragdoll.js';

const TAU = Math.PI * 2;
const sample = (state) => characterPose({ grounded: true, time: 3, phase: 0, ...state });

test('frekvence kroků odpovídá člověku a boty po zemi neklouzají', () => {
  const cadence = (speed) => (2 * 60 * phaseRate(speed)) / TAU; // kroků za minutu (dva na cyklus)
  assert.ok(cadence(1.3) > 95 && cadence(1.3) < 125, `chodec ${cadence(1.3)}`);
  assert.ok(cadence(WALK_SPEED) > 135 && cadence(WALK_SPEED) < 165, `chůze ${cadence(WALK_SPEED)}`);
  assert.ok(cadence(RUN_SPEED) > 165 && cadence(RUN_SPEED) < 195, `běh ${cadence(RUN_SPEED)}`);
  // za jeden cyklus (2π) urazí postava právě délku kroku
  for (const speed of [0.8, 1.4, WALK_SPEED, 4, RUN_SPEED]) {
    const seconds = TAU / phaseRate(speed);
    assert.ok(Math.abs(seconds * speed - strideLength(speed)) < 1e-9);
  }
  assert.equal(phaseRate(0), 0);
  assert.ok(strideLength(RUN_SPEED) > strideLength(WALK_SPEED));
});

test('natočení kloubů nikdy nepřekročí meze fyzikální postavy', () => {
  const names = parts.map((part) => part.name);
  let checked = 0;
  for (const swimming of [false, true])
    for (const grounded of [true, false]) {
      for (const speed of [0, 0.7, 1.5, WALK_SPEED, 4, RUN_SPEED, 8]) {
        for (let k = 0; k < 24; k++) {
          const pose = characterPose({
            speed,
            phase: (k * TAU) / 24,
            time: k * 0.7,
            idle: k,
            grounded,
            vy: (k % 7) - 5,
            swimming,
            landing: (k % 5) / 4,
            turn: (k % 3) - 1,
            seed: k,
          });
          assert.deepEqual(Object.keys(pose.joints).sort(), [...names].sort());
          for (const [name, [x, y, z]] of Object.entries(pose.joints)) {
            for (const value of [x, y, z]) assert.ok(Number.isFinite(value), name);
            const range = JOINT_LIMITS[name];
            if (!range) continue;
            assert.ok(x >= range.x[0] - 1e-9 && x <= range.x[1] + 1e-9, `${name} x ${x}`);
            assert.ok(y >= range.y[0] - 1e-9 && y <= range.y[1] + 1e-9, `${name} y ${y}`);
            assert.ok(z >= range.z[0] - 1e-9 && z <= range.z[1] + 1e-9, `${name} z ${z}`);
            checked++;
          }
        }
      }
    }
  assert.ok(checked > 1000);
  // koleno a loket se ohýbají jen jedním směrem
  assert.ok(JOINT_LIMITS.lytko1.x[1] > 2 && JOINT_LIMITS.predlokti1.x[0] < -2);
});

test('nohy a ruce se při chůzi střídají a paže jde proti noze téže strany', () => {
  const quarter = sample({ speed: WALK_SPEED, phase: Math.PI / 2 }); // noha 1 vpředu
  // záporné x = končetina vpředu
  assert.ok(quarter.joints.stehno1[0] < -0.2 && quarter.joints['stehno-1'][0] > 0.2);
  assert.ok(quarter.joints.paze1[0] > 0.15 && quarter.joints['paze-1'][0] < -0.15);
  // o půl cyklu později je to naopak
  const half = sample({ speed: WALK_SPEED, phase: Math.PI * 1.5 });
  assert.ok(half.joints.stehno1[0] > 0.2 && half.joints['stehno-1'][0] < -0.2);
  // koleno je nejvíc ohnuté, když noha jde dopředu (fáze švihu), a natažené při došlapu
  const swing = sample({ speed: WALK_SPEED, phase: 0 }).joints.lytko1[0];
  assert.ok(swing > quarter.joints.lytko1[0] + 0.3, `${swing} > ${quarter.joints.lytko1[0]}`);
});

test('běh má delší krok, předklon, pokrčené lokty a víc pohupování než chůze', () => {
  const walk = sample({ speed: WALK_SPEED, phase: Math.PI / 2 });
  const run = sample({ speed: RUN_SPEED, phase: Math.PI / 2 });
  assert.ok(Math.abs(run.joints.stehno1[0]) > Math.abs(walk.joints.stehno1[0]) + 0.15);
  assert.ok(run.root.x > walk.root.x + 0.1, 'předklon při běhu');
  assert.ok(run.joints.predlokti1[0] < -1.2 && walk.joints.predlokti1[0] > -0.5, 'lokty');
  const bob = (speed) => {
    let low = Infinity,
      high = -Infinity;
    for (let k = 0; k < 32; k++) {
      const y = sample({ speed, phase: (k * TAU) / 32 }).root.y;
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    return high - low;
  };
  assert.ok(bob(RUN_SPEED) > bob(WALK_SPEED) * 1.8);
  assert.ok(bob(WALK_SPEED) > 0.02 && bob(RUN_SPEED) < 0.12);
});

test('vestoje postava dýchá, přenáší váhu a po chvíli se rozhlédne', () => {
  const breathe = [0, 1, 2].map((t) => sample({ speed: 0, time: t }).joints.hrudnik[0]);
  assert.ok(Math.max(...breathe) - Math.min(...breathe) > 0.01, 'dýchání');
  assert.ok(Math.max(...breathe.map(Math.abs)) < 0.05, 'jen nepatrně');
  const heads = (idle) => [0, 3, 6, 9, 12].map((t) => sample({ speed: 0, time: t, idle }).joints.hlava[1]);
  const span = (values) => Math.max(...values) - Math.min(...values);
  assert.ok(span(heads(0)) < 1e-9, 'hned po zastavení se nerozhlíží');
  assert.ok(span(heads(10)) > 0.2, 'po chvíli stání se rozhlíží');
  // nohy rovně, ruce volně podél těla mírně od boků
  const idle = sample({ speed: 0 });
  assert.ok(Math.abs(idle.joints.stehno1[0]) < 0.05 && idle.joints.lytko1[0] < 0.1);
  assert.ok(idle.joints.paze1[2] > 0 && idle.joints['paze-1'][2] < 0);
});

test('ve skoku pokrčí nohy, při pádu je natáhne a roztáhne ruce, dopad je podřep', () => {
  const rising = sample({ speed: 2, grounded: false, vy: 4 });
  const falling = sample({ speed: 2, grounded: false, vy: -8 });
  assert.ok(rising.joints.lytko1[0] > falling.joints.lytko1[0] + 0.4, 'kolena');
  assert.ok(falling.joints.paze1[2] > rising.joints.paze1[2] + 0.3, 'ruce do stran');
  const soft = sample({ speed: 0, landing: 0.2 }),
    hard = sample({ speed: 0, landing: 1 });
  assert.ok(hard.root.y < soft.root.y - 0.08, 'hlubší podřep po tvrdém dopadu');
  assert.ok(hard.joints.lytko1[0] > 0.7);
  assert.equal(landingStrength(-1), 0, 'obyčejný krok není dopad');
  assert.ok(landingStrength(-9) === 1 && landingStrength(-5) > 0.2);
});

test('ve vodě postava plave: v pohybu se skloní a dělá tempa, na místě šlape vodu', () => {
  const tread = sample({ swimming: true, speed: 0, time: 1 });
  const swim = sample({ swimming: true, speed: 1.7, phase: 1, time: 1 });
  assert.ok(swim.root.x > tread.root.x + 0.5, 'při plavání skoro vodorovně');
  const arms = (speed) =>
    [0, 1, 2, 3].map((k) => sample({ swimming: true, speed, phase: k * 1.6, time: k * 0.4 }).joints.paze1[0]);
  const span = (values) => Math.max(...values) - Math.min(...values);
  assert.ok(span(arms(1.7)) > 0.4, 'tempa pažemi');
  assert.ok(swim.joints.hlava[0] < -0.3, 'hlava zvednutá nad hladinu');
});

test('při rychlém běhu do zatáčky se postava nakloní dovnitř, při chůzi téměř ne', () => {
  const left = sample({ speed: RUN_SPEED, phase: 1, turn: 2 }).root.z;
  const right = sample({ speed: RUN_SPEED, phase: 1, turn: -2 }).root.z;
  assert.ok(left < -0.1 && right > 0.1, `${left} ${right}`);
  assert.ok(Math.abs(sample({ speed: 1.2, phase: 1, turn: 2 }).root.z) < 0.03);
});

/** Klouby pózy leží uvnitř mezí a nenarážejí do nich (pohyb je navržený v mezích, ne oříznutý). */
function assertInsideLimits(pose, label) {
  for (const [name, angles] of Object.entries(pose.joints)) {
    const range = JOINT_LIMITS[name];
    if (!range) continue;
    ['x', 'y', 'z'].forEach((axis, k) => {
      const [min, max] = range[axis];
      if (max - min < 1e-9) return;
      assert.ok(angles[k] > min + 1e-6 && angles[k] < max - 1e-6, `${label}: ${name} ${axis} ${angles[k]}`);
    });
  }
}

/** První doba stání, kdy je činnost naplno. */
function peak(name, seed = 0, phone = true) {
  for (let idle = IDLE_START; idle < 200; idle += 0.05) if (idleActivity(idle, seed, phone)[name] === 1) return idle;
  throw new Error('činnost ' + name + ' nenastala');
}

test('čekající chodec po chvíli střídá telefon, ruce v bok, přešlapování a rozhlížení', () => {
  for (const seed of [0, 1.7, 3.2, 5.9]) {
    for (const phone of [true, false]) {
      const seen = new Set();
      let last = null;
      for (let idle = 0; idle < 120; idle += 0.05) {
        const weights = idleActivity(idle, seed, phone);
        const active = Object.entries(weights).filter(([, v]) => v > 0);
        if (idle <= IDLE_START) assert.equal(active.length, 0, 'na začátku jen stojí');
        assert.ok(active.length <= 1, 'vždy nejvýš jedna činnost');
        for (const [name, value] of active) {
          assert.ok(value <= 1);
          if (value === 1) seen.add(name);
        }
        // plynulý přechod: za 0,05 s se váha změní nejvýš o 0,15
        if (last) for (const name of IDLE_ACTIVITIES) assert.ok(Math.abs(weights[name] - last[name]) <= 0.15, name);
        last = weights;
      }
      const expected = phone ? IDLE_ACTIVITIES : IDLE_ACTIVITIES.filter((name) => name !== 'telefon');
      assert.deepEqual(seen, new Set(expected), `semínko ${seed}, telefon ${phone}`);
    }
  }
});

test('činnosti v klidu drží meze kloubů a telefon je vidět jen při telefonování', () => {
  for (const name of IDLE_ACTIVITIES)
    for (let k = 0; k < 12; k++) {
      const pose = characterPose({
        grounded: true,
        speed: 0,
        time: k * 0.37,
        idle: peak(name),
        seed: 0,
        waiting: true,
        phone: true,
      });
      assertInsideLimits(pose, name);
      assert.equal(pose.phone.scale, name === 'telefon' ? 1 : 0, name);
    }
  const phone = characterPose({ grounded: true, speed: 0, time: 1, idle: peak('telefon'), waiting: true, phone: true });
  assert.ok(phone.joints['predlokti-1'][0] < -1.2 && phone.joints['paze-1'][0] < -0.6, 'ruka s telefonem před tělem');
  assert.ok(phone.joints.hlava[0] > 0.2, 'hlava skloněná k telefonu');
  const hips = characterPose({ grounded: true, speed: 0, time: 1, idle: peak('bok'), waiting: true, phone: true });
  for (const side of [1, -1]) assert.ok(side * hips.joints['paze' + side][2] > 0.4, 'lokty do stran');
  // chodec v pohybu nic z toho nedělá, i kdyby měl nastavené čekání
  const walking = characterPose({ grounded: true, speed: 1.4, time: 1, idle: 0, waiting: true, phone: true });
  assert.equal(walking.phone.scale, 0);
});

test('?animace=puvodni: bez nových pohybů je čekající chodec stejný jako v E136', () => {
  for (const name of IDLE_ACTIVITIES) {
    const base = { grounded: true, speed: 0, time: 4.2, idle: peak(name), seed: 0 };
    const extras = characterPose({ ...base, waiting: true, phone: true });
    assert.deepEqual(characterPose({ ...base, waiting: true, phone: true }, false), characterPose(base));
    assert.notDeepEqual(extras.joints, characterPose(base).joints, name);
  }
});

test('pohyby 32 čekajících chodců zaberou méně než 0,5 ms na snímek', () => {
  const peds = Array.from({ length: 32 }, (_, i) => ({
    grounded: true,
    calm: 1,
    seed: i * 0.7,
    speed: i % 3 ? 0 : 1.3,
    phase: i,
    time: 0,
    idle: 0,
    waiting: i % 3 !== 0,
    phone: i % 2 === 0,
  }));
  const frames = 600;
  const start = performance.now();
  for (let f = 0; f < frames; f++)
    for (const s of peds) {
      s.time += 1 / 60;
      s.idle = s.speed ? 0 : s.idle + 1 / 60;
      s.phase += 0.2;
      characterPose(s);
    }
  const perFrame = (performance.now() - start) / frames;
  assert.ok(perFrame < 0.5, `${perFrame.toFixed(3)} ms na snímek`);
});
