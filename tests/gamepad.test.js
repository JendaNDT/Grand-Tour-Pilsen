import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GamepadReader, PAD, radialStick, trigger } from '../src/game/gamepad.js';

function pad(index = 0, axes = [0, 0, 0, 0], mask = 0, rt = 0) {
  return {
    id: 'Ovladač ' + index,
    index,
    connected: true,
    mapping: 'standard',
    axes,
    buttons: Array.from({ length: 16 }, (_, button) => ({
      pressed: Boolean(mask & (1 << button)),
      value: mask & (1 << button) ? 1 : button === 7 ? rt : 0,
    })),
  };
}

test('mrtvá zóna je kruhová, diagonála nepřekročí rozsah a spoušť jde dávkovat', () => {
  assert.deepEqual(radialStick(0.13, -0.13), [0, 0]);
  assert.deepEqual(radialStick(NaN, Infinity), [0, 0]);
  const [x, y] = radialStick(1, -1);
  assert.ok(Math.abs(Math.hypot(x, y) - 1) < 1e-10);
  assert.ok(x > 0 && y < 0);
  assert.equal(trigger({ value: 0.05, pressed: false }), 0);
  assert.ok(trigger({ value: 0.55, pressed: false }) > 0.5);
  assert.equal(trigger({ value: 1, pressed: true }), 1);
});

test('neutrální a nestandardní ovladač se nevyberou, první záměrný stisk platí', () => {
  const r = new GamepadReader();
  r.poll([pad(0, [0.24, 0, 0, 0]), { ...pad(1, [], PAD.south), mapping: '' }], 10, 'menu');
  assert.equal(r.active, undefined);
  const p = r.poll([pad(0, [], PAD.south)], 20, 'menu');
  assert.equal(p.pressed, PAD.south);
  assert.equal(r.poll([pad(0, [], PAD.south)], 30, 'menu').pressed, 0);
});

test('směrový kříž má vlastní opakování, potvrzení se neopakuje', () => {
  const r = new GamepadReader();
  const p = [pad(0, [], PAD.up | PAD.south)];
  assert.equal(r.poll(p, 0, 'menu').navigation, PAD.up);
  assert.equal(r.poll(p, 329, 'menu').navigation, 0);
  assert.equal(r.poll(p, 330, 'menu').navigation, PAD.up);
  assert.equal(r.poll(p, 439, 'menu').pressed, 0);
  assert.equal(r.poll(p, 440, 'menu').navigation, PAD.up);
  assert.equal(r.poll(p, 800, 'foot').navigation, 0);
  assert.equal(r.poll([pad()], 900, 'foot').held, 0);
  assert.equal(r.poll(p, 910, 'foot').pressed, PAD.up | PAD.south);
});

test('přepnutí režimu a ztráta okna vyžadují nový stisk i nový plyn', () => {
  const r = new GamepadReader();
  const p = [pad(0, [0.8, 0, 0, 0], PAD.south, 0.8)];
  assert.ok(r.poll(p, 0, 'foot').rt > 0);
  assert.equal(r.poll(p, 20, 'car').rt, 0);
  assert.equal(r.poll(p, 30, 'car').pressed, 0);
  r.poll([pad(0, [], PAD.south)], 40, 'car');
  assert.ok(r.poll(p, 50, 'car').x > 0);
  r.clear();
  assert.equal(r.poll(p, 60, 'car').rt, 0);
  r.poll([pad()], 70, 'car');
  const again = r.poll(p, 80, 'car');
  assert.equal(again.pressed, PAD.south | PAD.rightTrigger);
  assert.ok(again.rt > 0);
});

test('druhý ovladač nepřebírá používaný a odpojení zastaví plyn i držené akce', () => {
  const r = new GamepadReader();
  const a = pad(0, [], 0, 0.8),
    b = pad(1, [], PAD.south, 0.9);
  r.poll([a, pad(1)], 0, 'car');
  assert.equal(r.poll([a, b], 10, 'car').pressed, 0);
  assert.equal(r.active.key, 0);
  assert.equal(r.poll([null, b], 20, 'car').rt, 0);
  assert.equal(r.poll([null, b], 30, 'car').held, 0);
  r.poll([null, pad(1)], 40, 'car');
  assert.equal(r.poll([null, b], 50, 'car').pressed, PAD.south | PAD.rightTrigger);
  assert.equal(r.active.key, 1);
  assert.equal(r.poll([], 60, 'car').rt, 0);
  assert.ok(r.poll([a], 70, 'car').rt > 0);
});

test('jiný ovladač převezme řízení vlastním novým stiskem po uvolnění prvního', () => {
  const r = new GamepadReader();
  r.poll([pad(0, [], PAD.north), pad(1)], 0, 'car');
  assert.equal(r.active.key, 0);
  r.poll([pad(0), pad(1)], 20, 'car');
  const next = r.poll([pad(0), pad(1, [], PAD.south)], 40, 'car');
  assert.equal(r.active.key, 1);
  assert.equal(next.pressed, PAD.south);
  assert.equal(next.rt, 0);
});

test('páčka přepíše obě souřadnice i při návratu do mrtvé zóny', () => {
  const out = [0, 0];
  const previous = radialStick(0.5, -0.75);
  assert.equal(radialStick(0.5, -0.75, out), out);
  assert.deepEqual(out, previous);
  assert.equal(radialStick(-0.19, 0, out), out);
  assert.deepEqual(out, [0, 0]);
  assert.ok(previous[0] > 0 && previous[1] < 0);
});

test('opakované čtení obou páček odděluje aktivní ovladač od druhého a zachová dřívější výstup', () => {
  const reader = new GamepadReader();
  const first = pad(0, [1, 0, 0, -1]);
  const second = pad(1, [-1, 0, 0, 1]);
  const frame = reader.poll([first, second], 0, 'car');
  const raw = reader.active.raw;
  assert.equal(reader.active.key, 0);
  assert.deepEqual([frame.x, frame.ry], [1, -1]);
  first.axes = [0, 1, -1, 0];
  const next = reader.poll([first, second], 16, 'car');
  assert.equal(reader.active.raw, raw);
  assert.deepEqual([next.x, next.y, next.rx, next.ry], [0, -1, -1, 0]);
  assert.deepEqual([frame.x, frame.ry], [1, -1]);
  reader.poll([pad(0), pad(1)], 32, 'car');
  const other = reader.poll([pad(0), second], 48, 'car');
  assert.notEqual(reader.active.raw, raw);
  assert.deepEqual([other.x, other.ry], [-1, 1]);
});
