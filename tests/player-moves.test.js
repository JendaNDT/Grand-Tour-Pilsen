// Pohyby hráče (E137): náklon při rozběhu, brzdný záklon, přešlapování při otočce na místě a mávání.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accelLean,
  characterPose,
  JOINT_LIMITS,
  pivotBlend,
  pivotRate,
  renewReaction,
  RUN_SPEED,
  smoothAccel,
  STARTLE_HOLD,
  STARTLE_KEEP,
  WALK_SPEED,
  WAVE_HOLD,
  WAVE_PERIOD,
  WAVE_RISE,
  WAVE_TIME,
} from '../src/entities/character-pose.js';
import { PedManager, Player } from '../src/entities/player.js';

const TAU = Math.PI * 2;
const hero = { grounded: true, speed: 0, phase: 0, time: 3, idle: 0, seed: 0, turn: 0, accel: 0, pivotPhase: 0 };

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

/** Rozjezd nebo zastavení hráče jako v Player.update: rychlost se blíží cíli, zrychlení se vyhlazuje. */
function ramp(from, to, seconds, dt = 1 / 60) {
  let speed = from,
    last = from,
    accel = 0;
  const samples = [];
  for (let t = 0; t < seconds; t += dt) {
    speed += (to - speed) * Math.min(1, dt * 12);
    accel = smoothAccel(accel, (speed - last) / dt, dt);
    last = speed;
    samples.push({ t, speed, accel });
  }
  return samples;
}

test('rozběh z místa do běhu dá krátký předklon, který do vteřiny odezní', () => {
  const samples = ramp(0, RUN_SPEED, 1.2);
  const peak = Math.max(...samples.map((s) => s.accel));
  assert.ok(peak > 12 && peak < 30, `vrchol zrychlení ${peak}`);
  assert.ok(accelLean(peak).start > 0.7);
  const late = samples.find((s) => s.t > 1);
  assert.ok(Math.abs(late.accel) < 2, `po vteřině ${late.accel}`);
  // chůze z místa: menší náklon než běh
  const walk = Math.max(...ramp(0, WALK_SPEED, 1).map((s) => s.accel));
  assert.ok(accelLean(walk).start < accelLean(peak).start - 0.2);
});

test('předklon při rozběhu a záklon s podřepem při prudkém zastavení', () => {
  const running = { ...hero, speed: RUN_SPEED * 0.6, phase: 1.1 };
  const base = characterPose(running);
  const start = characterPose({ ...running, accel: 18 });
  assert.ok(start.root.x + start.joints.hrudnik[0] > base.root.x + base.joints.hrudnik[0] + 0.15, 'předklon');
  // stehna vyrovnají náklon pánve, nohy zůstanou svisle
  for (const side of [1, -1]) {
    const leg = (pose) => pose.root.x + pose.joints['stehno' + side][0];
    assert.ok(Math.abs(leg(start) - leg(base)) < 1e-9);
  }

  const stopping = { ...hero, speed: 1.2, phase: 2 };
  const calm = characterPose(stopping);
  const brake = characterPose({ ...stopping, accel: -18 });
  assert.ok(brake.root.x < calm.root.x - 0.15, 'záklon');
  assert.ok(brake.root.y < calm.root.y - 0.015, 'podřep');
  for (const side of [1, -1]) {
    assert.ok(brake.joints['lytko' + side][0] > calm.joints['lytko' + side][0] + 0.3, 'pokrčená kolena');
    assert.ok(brake.joints['paze' + side][0] < calm.joints['paze' + side][0] - 0.2, 'ruce před tělo');
  }
  // pozvolné zrychlení (chůze po rovině) náklon skoro nemění
  assert.ok(Math.abs(characterPose({ ...stopping, accel: 0.5 }).root.x - calm.root.x) < 0.01);
});

test('rozběh, zastavení a otočka drží meze kloubů při každé rychlosti a fázi', () => {
  let checked = 0;
  for (const speed of [0, 0.5, 1.2, WALK_SPEED, 4, RUN_SPEED])
    for (const accel of [-40, -18, -6, 0, 6, 18, 40])
      for (const turn of [-12, -3, 0, 3, 12])
        for (let k = 0; k < 8; k++) {
          const state = { ...hero, speed, accel, turn, phase: (k * TAU) / 8, pivotPhase: (k * TAU) / 8, time: k };
          assertInsideLimits(characterPose(state), `rychlost ${speed} zrychlení ${accel} otáčení ${turn}`);
          checked++;
        }
  assert.ok(checked > 1500);
});

test('otočka na místě: nohy se střídavě zvednou, hlava a ramena jdou do směru otáčení', () => {
  for (const dir of [1, -1]) {
    let left = 0,
      right = 0,
      both = 0;
    for (let k = 0; k < 24; k++) {
      const pose = characterPose({ ...hero, turn: dir * 4, pivotPhase: (k * TAU) / 24 });
      const up1 = pose.joints.lytko1[0] > 0.35,
        up2 = pose.joints['lytko-1'][0] > 0.35;
      left += up1;
      right += up2;
      both += up1 && up2;
      assert.ok(dir * pose.joints.hlava[1] > 0.1, 'hlava napřed');
      assert.ok(dir * pose.joints.hrudnik[1] > 0.05, 'ramena napřed');
    }
    assert.ok(left > 4 && right > 4, `obě nohy krokují ${left} ${right}`);
    assert.equal(both, 0, 'nikdy obě nohy ve vzduchu');
  }
  // bez otáčení nebo při běhu se nic nemění
  const base = characterPose(hero);
  assert.deepEqual(characterPose({ ...hero, pivotPhase: 1.3 }), base);
  assert.equal(pivotBlend(RUN_SPEED, 6), 0);
  assert.equal(pivotBlend(0, 0.3), 0);
  assert.equal(pivotBlend(0, 4), 1);
});

test('přešlapování zrychluje s otáčením a má horní mez', () => {
  assert.equal(pivotRate(0), 0);
  assert.ok(pivotRate(2) > pivotRate(1));
  assert.equal(pivotRate(-2), pivotRate(2));
  // pomalá otočka: krok na každých 24°, takže o 57° (1 rad) za vteřinu jsou to asi 2,4 kroku
  const slow = pivotRate(1) / Math.PI;
  assert.ok(slow > 2.2 && slow < 2.6, `${slow} kroků`);
  // otočka o 180° tempem 3 rad/s trvá asi vteřinu a dá 3 kroky jako u člověka (jeden cyklus fáze = dva kroky)
  const steps = (pivotRate(3) * (Math.PI / 3)) / Math.PI;
  assert.ok(steps >= 2.5 && steps <= 4, `${steps} kroků`);
  assert.ok(pivotRate(12) / TAU <= 1.5 + 1e-9, 'nejvýš 3 kroky za sekundu');
});

test('?animace=puvodni: rozběh, zastavení ani otočka pohyb nemění', () => {
  const state = { ...hero, speed: 1, phase: 0.7, turn: 3 };
  assert.deepEqual(characterPose({ ...state, accel: 25, pivotPhase: 1.4 }, false), characterPose(state, false));
});

test('opakovaný podnět prodlouží běžící reakci bez skoku, čekající ani doznívající nemění', () => {
  assert.equal(renewReaction(undefined, -0.2, 0.5, 1.5), -0.2);
  assert.equal(renewReaction(-0.1, -0.2, 0.5, 1.5), -0.1, 'ještě nezačala');
  assert.equal(renewReaction(0.3, 0, 0.5, 1.5), 0.3, 'nabíhá');
  assert.equal(renewReaction(1, 0, 0.5, 1.5), 0.5, 'drží: zpět na začátek plné síly');
  assert.equal(renewReaction(2, 0, 0.5, 1.5), 2, 'doznívá');
  // mávání: návrat o celé kmity, ruka zůstane ve stejné poloze
  for (const t of [0.4, 0.9, 1.33, 1.8]) {
    const renewed = renewReaction(t, 0, WAVE_RISE, WAVE_HOLD, WAVE_PERIOD);
    assert.ok(renewed >= WAVE_RISE && renewed < WAVE_RISE + WAVE_PERIOD + 1e-9, `${t} → ${renewed}`);
    const pose = (time) => characterPose({ ...hero, waveTime: time }).joints['paze-1'];
    pose(t).forEach((angle, k) => assert.ok(Math.abs(angle - pose(renewed)[k]) < 1e-9, `${t} osa ${k}`));
  }
});

test('opakovaný klakson nechá chodce dívat se dál bez nového trhnutí, opakované mávání mává dál', () => {
  const ped = { id: 5, x: 3, z: 0, yaw: -Math.PI / 2, state: 'walk' };
  const m = new PedManager(null, null, { falls: { active: new Set() } });
  m.peds.push(ped);
  const car = { x: 0, z: 0 };
  m.hearHorn(car);
  const first = ped.startleTime;
  m.hearHorn(car);
  assert.equal(ped.startleTime, first, 'čekající reakce se neposune');
  ped.startleTime = 1.2;
  m.hearHorn(car);
  assert.equal(ped.startleTime, STARTLE_KEEP);
  ped.startleTime = STARTLE_HOLD + 0.3;
  m.hearHorn(car);
  assert.equal(ped.startleTime, STARTLE_HOLD + 0.3, 'doznívající reakce doběhne');

  const player = { x: 0, z: 0 };
  ped.waveTime = 1.5;
  m.answerWave(player);
  assert.ok(ped.waveTime >= WAVE_RISE && ped.waveTime < WAVE_RISE + WAVE_PERIOD + 1e-9);
});

test('hráč zamává klávesou H: nové mávání, prodloužení, ve vodě a po zásahu ne', () => {
  const player = Object.assign(Object.create(Player.prototype), { swimming: false, stun: 0, waveTime: undefined });
  assert.equal(player.wave(), true);
  assert.equal(player.waveTime, 0);
  assert.equal(player.wave(), false, 'ruka se teprve zvedá');
  player.waveTime = 1.2;
  assert.equal(player.wave(), true, 'prodloužení');
  assert.ok(player.waveTime >= WAVE_RISE && player.waveTime < WAVE_RISE + WAVE_PERIOD + 1e-9);
  player.waveTime = WAVE_TIME - 0.2;
  assert.equal(player.wave(), false, 'ruka už klesá');
  for (const blocked of [{ swimming: true }, { stun: 0.5 }]) {
    const p = Object.assign(
      Object.create(Player.prototype),
      { swimming: false, stun: 0, waveTime: undefined },
      blocked,
    );
    assert.equal(p.wave(), false);
    assert.equal(p.waveTime, undefined);
  }
});
