import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { makeColorLut } from '../tools/build_luts.mjs';
import { blendLutData, lutUpdateDue, lutWeights, LUT_NAMES, parseColorLut } from '../src/world/color-luts.js';
import { parseDay } from '../src/game/clock.js';
import { solarDirection } from '../src/world/solar.js';

test('vlastní barevné tabulky jsou reprodukovatelné a zachovají černou a světlé tóny', () => {
  const midtones = [];
  for (const name of LUT_NAMES) {
    const text = readFileSync(new URL(`../public/luts/${name}.cube`, import.meta.url), 'utf8');
    assert.equal(text, makeColorLut(name));
    const { size, data } = parseColorLut(text);
    assert.equal(size, 17);
    assert.equal(data.length, 17 ** 3 * 4);
    assert.deepEqual([...data.slice(0, 4)], [0, 0, 0, 255]);
    assert.ok(data.slice(-4).every((value) => value > 244));
    const middle = (17 ** 3 - 1) * 2;
    midtones.push([...data.slice(middle, middle + 3)]);
  }
  assert.equal(new Set(midtones.map(String)).size, 3);
  assert.throws(() => parseColorLut('LUT_3D_SIZE 17\n0 0 0'), /rozměr/);
});

test('barevné ladění plynule přechází přes den, soumrak a noc', () => {
  const date = parseDay('2026-10-19');
  const read = (hour) => lutWeights(solarDirection(date, hour)[1]);
  assert.deepEqual(read(10), [1, 0, 0]);
  assert.ok(read(18 + 9 / 60)[1] > 0.9);
  assert.deepEqual(read(22), [0, 0, 1]);
  let previous = read(16);
  for (let minute = 16 * 60 + 1; minute < 20 * 60; minute++) {
    const weights = read(minute / 60);
    assert.ok(Math.abs(weights.reduce((sum, weight) => sum + weight, 0) - 1) < 1e-12);
    assert.ok(weights.every((weight, i) => Math.abs(weight - previous[i]) < 0.07));
    previous = weights;
  }
});

test('předem smíchaná texturka zachová váhy a neprůhlednost', () => {
  const result = new Uint8Array(4);
  blendLutData(
    result,
    [
      [10, 40, 0, 255],
      [70, 10, 90, 255],
      [10, 0, 30, 255],
    ],
    [0.25, 0.5, 0.25],
  );
  assert.deepEqual([...result], [40, 15, 53, 255]);
});

test('přepočet barev počká na součet drobných změn a čistou předvolbu použije přesně', () => {
  const last = { x: 0.5, y: 0.5, z: 0 };
  for (const sign of [-1, 1]) {
    for (let step = 0; step <= 8; step++) {
      const shift = (sign * step) / 1024;
      assert.equal(lutUpdateDue(last, { x: 0.5 + shift, y: 0.5 - shift, z: 0 }), step === 8);
    }
  }
  for (const pure of [
    { x: 1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 1 },
  ]) {
    const near = Object.fromEntries(Object.entries(pure).map(([k, v]) => [k, v === 1 ? 0.999 : 0.0005]));
    assert.ok(lutUpdateDue(near, pure));
    assert.equal(lutUpdateDue(pure, pure), false);
    assert.ok(lutUpdateDue({ x: -1, y: -1, z: -1 }, pure));
  }
});
