import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GROUND,
  PEAK_FRICTION,
  airDrag,
  driveReserve,
  groundBump,
  loadGrip,
  rollingDrag,
  stabilityTurn,
  tireGrip,
  tractionShare,
} from '../src/physics/tires.js';

const grip = (slip, degrees, used = 0, speed = 15, strength = 1) =>
  tireGrip(1, slip, (degrees * Math.PI) / 180, used, speed, strength, [0, 0]);

test('kolo má jednu mez přilnavosti pro brzdění i zatáčení', () => {
  // volně se valící kolo v přímém směru má celou přilnavost na brzdu i do strany
  const [along, aside] = grip(0, 0);
  assert.equal(along, PEAK_FRICTION);
  assert.equal(aside, 1);
  // čím víc kolo brzdí nebo táhne, tím méně drží do strany
  assert.ok(grip(0, 3, 0.5)[1] < 0.9 && grip(0, 3, 0.95)[1] < 0.35);
  // čím víc zatáčí, tím méně zbude na brzdu
  assert.ok(grip(0, 3)[0] < grip(0, 1)[0] && grip(0, 1)[0] < PEAK_FRICTION);
});

test('zablokované kolo skoro nedrží do strany, dokud auto nejede napříč', () => {
  const straight = grip(1, 5);
  assert.ok(straight[0] > 0.95 && straight[1] < 0.12, 'přímo ' + straight);
  const across = grip(1, 70);
  assert.ok(across[1] > 0.9 && across[0] < 0.4, 'napříč ' + across);
});

test('stojící auto a vypnutá vazba drží v obou směrech naplno', () => {
  for (const [along, aside] of [grip(4, 20, 1, 0.5), grip(1, 5, 1, 15, 0)]) {
    assert.equal(along, 1);
    assert.equal(aside, 1);
  }
});

test('zatížené kolo přenese víc síly, ale ne úměrně váze', () => {
  assert.equal(loadGrip(1), 1);
  assert.ok(loadGrip(2) < 1 && loadGrip(2) * 2 > 1.6);
  assert.ok(loadGrip(0) > 1 && loadGrip(0) < 1.1);
});

test('odpor vzduchu roste s druhou mocninou rychlosti a tráva brzdí několikrát víc než asfalt', () => {
  assert.ok(Math.abs(airDrag(40, 0.7, 1200) / airDrag(20, 0.7, 1200) - 4) < 1e-9);
  assert.ok(airDrag(36, 0.7, 1200) > 0.3 && airDrag(36, 0.7, 1200) < 0.6);
  assert.ok(rollingDrag(10, GROUND.trava.roll) > rollingDrag(10, GROUND.asfalt.roll) * 5);
  assert.equal(rollingDrag(0, GROUND.trava.roll), 0);
});

test('nerovnosti závisí jen na místě, na asfaltu nejsou a jinde nepřekročí svou výšku', () => {
  assert.equal(groundBump(12, 34, GROUND.asfalt), 0);
  for (const ground of Object.values(GROUND)) {
    let largest = 0;
    for (let i = 0; i < 4000; i++) largest = Math.max(largest, Math.abs(groundBump(i * 0.37, i * 0.11, ground)));
    assert.ok(largest <= ground.bump, 'výška ' + largest);
    if (ground.bump) assert.ok(largest > ground.bump * 0.5);
  }
  assert.equal(groundBump(5, 6, GROUND.kostky), groundBump(5, 6, GROUND.kostky));
});

test('regulace prokluzu ubere plyn, jen když ho kola nepřenesou', () => {
  assert.equal(tractionShare(3000, 5000), 1);
  assert.equal(tractionShare(10000, 5000), 0.5);
  assert.ok(tractionShare(10000, 5000, 1) < 0.2);
  assert.ok(driveReserve(0) === 1 && driveReserve(0.1) < 0.5);
});

test('stabilizace vrací příď do směru jízdy a běžnou jízdu nechá být', () => {
  assert.equal(stabilityTurn(0.05, 0.4, 0.09, 1.8), 0);
  assert.ok(stabilityTurn(0.3, 0, 0.09, 1.8) > 0);
  assert.ok(stabilityTurn(-0.3, 0, 0.09, 1.8) < 0);
  assert.equal(stabilityTurn(1.2, -2, 0.09, 1.8), 1.8);
});
