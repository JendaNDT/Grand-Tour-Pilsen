// Reakce a gesta postav (E137): uskočení před autem, leknutí z klaksonu a mávání.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  characterPose,
  DODGE_TIME,
  JOINT_LIMITS,
  reactionWeight,
  STARTLE_TIME,
  WAVE_TIME,
} from '../src/entities/character-pose.js';
import { PedManager } from '../src/entities/player.js';

const still = { grounded: true, speed: 0, phase: 0, time: 3, idle: 0, seed: 0, calm: 1 };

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

test('váha reakce plynule naběhne, drží a odezní, mimo svůj čas je nulová', () => {
  assert.equal(reactionWeight(undefined, 0.1, 0.5, 1), 0);
  assert.equal(reactionWeight(-0.2, 0.1, 0.5, 1), 0);
  assert.equal(reactionWeight(0.3, 0.1, 0.5, 1), 1);
  assert.equal(reactionWeight(1, 0.1, 0.5, 1), 0);
  let last = 0;
  for (let t = 0; t <= 1; t += 0.01) {
    const w = reactionWeight(t, 0.1, 0.5, 1);
    assert.ok(w >= 0 && w <= 1 && Math.abs(w - last) < 0.2);
    last = w;
  }
});

test('uskočení: chodec zvedne ruce před sebe a zakloní se, pak běží jako dřív', () => {
  const running = { ...still, speed: 4.6, phase: 1.2, calm: 1 };
  const base = characterPose(running);
  const dodge = characterPose({ ...running, dodgeTime: 0.15 });
  for (const side of [1, -1]) {
    assert.ok(dodge.joints['paze' + side][0] < -0.9, 'paže dopředu nahoru');
    assert.ok(dodge.joints['predlokti' + side][0] < -1.2, 'předloktí před obličejem');
  }
  assert.ok(dodge.root.x < base.root.x - 0.15, 'záklon');
  assert.deepEqual(characterPose({ ...running, dodgeTime: DODGE_TIME + 0.01 }), base);
  for (const t of [0.05, 0.15, 0.3, 0.5]) assertInsideLimits(characterPose({ ...running, dodgeTime: t }), 'uskočení');
});

test('leknutí: trhnutí a pak otočení hlavy ke zdroji zvuku na správnou stranu', () => {
  const base = characterPose(still);
  const flinch = characterPose({ ...still, startleTime: 0.12, lookYaw: 1 });
  assert.ok(flinch.root.y < base.root.y - 0.02, 'přikrčení');
  assert.ok(flinch.joints['predlokti1'][0] < base.joints['predlokti1'][0] - 0.4, 'ruce k tělu');
  for (const side of [1, -1]) {
    const look = characterPose({ ...still, startleTime: 1, lookYaw: side * 1.2 });
    assert.ok(side * look.joints.hlava[1] > 0.6, 'hlava k autu');
    assert.ok(side * look.joints.hrudnik[1] > 0.2, 'hrudník se natočí s ní');
  }
  assert.deepEqual(characterPose({ ...still, startleTime: STARTLE_TIME, lookYaw: 1 }), base);
  for (const t of [0.05, 0.12, 0.4, 1, 2]) {
    assertInsideLimits(characterPose({ ...still, startleTime: t, lookYaw: 3 }), 'leknutí vlevo');
    assertInsideLimits(characterPose({ ...still, startleTime: t, lookYaw: -3 }), 'leknutí vpravo');
  }
});

test('mávání: pravá paže nahoře, ruka kmitá ze strany na stranu, levá zůstane dole', () => {
  const base = characterPose(still);
  const swings = new Set();
  for (let t = 0.5; t < 1.8; t += 0.07) {
    const pose = characterPose({ ...still, waveTime: t, lookYaw: 0.3 });
    assert.ok(pose.joints['paze-1'][0] < -1.3 && pose.joints['paze-1'][2] < -0.9, 'paže nahoru do strany');
    assert.ok(pose.joints['predlokti-1'][0] < -1.6, 'předloktí svisle');
    assert.deepEqual(pose.joints.paze1, base.joints.paze1);
    swings.add(Math.sign(Math.round(pose.joints['paze-1'][1] * 10)));
    assertInsideLimits(pose, 'mávání');
  }
  assert.deepEqual(swings, new Set([-1, 0, 1]));
  assert.deepEqual(characterPose({ ...still, waveTime: WAVE_TIME }), base);
});

test('?animace=puvodni: bez nových pohybů reakce nic nemění', () => {
  const state = { ...still, dodgeTime: 0.2, startleTime: 0.5, waveTime: 1, lookYaw: 0.8 };
  assert.deepEqual(characterPose(state, false), characterPose(still));
});

function manager(peds) {
  const m = new PedManager(null, null, { falls: { active: new Set() } });
  m.peds.push(...peds);
  return m;
}

test('klakson vylekají jen chodce do 15 m a hlavu otočí za autem', () => {
  const near = { id: 1, x: 10, z: 0, yaw: 0, state: 'walk' },
    far = { id: 2, x: 20, z: 0, yaw: 0, state: 'walk' },
    down = { id: 3, x: 2, z: 0, yaw: 0, state: 'down' };
  const car = { x: 0, z: 0 };
  manager([near, far, down]).hearHorn(car);
  assert.ok(near.startleTime < 0 && near.startleTime > -0.25, 'krátké zpoždění');
  assert.equal(near.lookAt, car);
  assert.equal(far.startleTime, undefined);
  assert.equal(down.startleTime, undefined);
});

test('na zamávání odpoví chodci do 12 m, kteří hráče vidí, se zpožděním', () => {
  const player = { x: 0, z: 0 };
  // facing = směr pohledu: yaw 0 míří na +z, yaw π na −z
  const facing = { id: 1, x: 0, z: -8, yaw: 0, state: 'walk' },
    away = { id: 2, x: 0, z: -8, yaw: Math.PI, state: 'walk' },
    far = { id: 3, x: 0, z: -14, yaw: 0, state: 'walk' },
    fleeing = { id: 4, x: 0, z: -5, yaw: 0, state: 'flee' };
  manager([facing, away, far, fleeing]).answerWave(player);
  assert.ok(facing.waveTime <= -0.4 && facing.waveTime >= -0.9);
  assert.equal(facing.lookAt, player);
  for (const p of [away, far, fleeing]) assert.equal(p.waveTime, undefined);
});
