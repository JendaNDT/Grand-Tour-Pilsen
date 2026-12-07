import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml } from '../src/util/html.js';
import { boxesOverlap, clamp, clamp01, roundToFive } from '../src/util/math.js';
import { formatDistance, formatKilometres, formatMinutesSeconds } from '../src/util/format.js';
import { matchLandmark } from '../src/game/landmark-match.js';
import { bodyKey, readPose } from '../src/physics/body-pose.js';

test('omezení čísla vrátí příslušnou mez a zachová hodnoty uvnitř rozsahu', () => {
  assert.deepEqual(
    [-8, -3, -1.5, 4, 6].map((value) => clamp(value, -3, 4)),
    [-3, -3, -1.5, 4, 4],
  );
  assert.equal(clamp(10, 2, 2), 2);
  assert.equal(clamp(-Infinity, -3, 4), -3);
  assert.equal(clamp(Infinity, -3, 4), 4);
  assert.ok(Number.isNaN(clamp(NaN, -3, 4)));
});

test('omezení podílu použije rozsah od nuly do jedné', () => {
  assert.deepEqual([-1, -0, 0, 0.25, 1, 2].map(clamp01), [0, 0, 0, 0.25, 1, 1]);
});

test('ošetření pro HTML nahradí ampersand, ostré závorky a oba druhy uvozovek', () => {
  assert.equal(
    escapeHtml(`Nádraží & <hala> "Sever" 'Jih'`),
    'Nádraží &amp; &lt;hala&gt; &quot;Sever&quot; &#39;Jih&#39;',
  );
});

test('ošetření pro HTML zachová běžné znaky a převede hodnotu na text', () => {
  assert.equal(escapeHtml('Příští zastávka'), 'Příští zastávka');
  assert.equal(escapeHtml(''), '');
  assert.equal(escapeHtml(42), '42');
  assert.equal(escapeHtml('&&amp;'), '&amp;&amp;amp;');
});

test('zaokrouhlení částky jde na nejbližší násobek pěti', () => {
  assert.deepEqual([0, 2.4, 2.5, 7.4, 7.5, 92.6, 125.9].map(roundToFive), [0, 0, 5, 5, 10, 95, 125]);
});

test('formátování vzdálenosti používá metry do kilometru, dál kilometry s čárkou', () => {
  assert.equal(formatDistance(340.4), '340 m');
  assert.equal(formatDistance(999.4), '999 m');
  assert.equal(formatDistance(1450), '1,5 km');
  assert.equal(formatDistance(12000), '12 km');
  assert.equal(formatDistance(NaN), '');
  assert.equal(formatDistance(Infinity), '');
  assert.equal(formatKilometres(600), '0,6 km');
});

test('formátování zbývajícího času vrací m:ss a záporný čas nulu', () => {
  assert.deepEqual([0, 4.2, 59, 60, 61, 125, -3].map(formatMinutesSeconds), [
    '0:00',
    '0:05',
    '0:59',
    '1:00',
    '1:01',
    '2:05',
    '0:00',
  ]);
});

test('překryv obdélníků na osách prvního počítá s natočením i rezervou', () => {
  // První: autobus 6 m dlouhý (poloviční délka 6, šířka 1,3) ve směru osy z, druhý: auto s délkou 2 a šířkou 1.
  const overlap = (dx, dz, fx, fz, margin) => boxesOverlap(dx, dz, 0, 1, 6, 1.3, fx, fz, 2, 1, margin);
  assert.equal(overlap(0, 7.5, 0, 1, 0), true, 'za čelem uvnitř poloviční délky součtu 6 + 2');
  assert.equal(overlap(0, 8.5, 0, 1, 0), false, 'za hranicí součtu');
  assert.equal(overlap(0, 8.5, 0, 1, 1), true, 'rezerva ji posune');
  assert.equal(overlap(2.4, 0, 0, 1, 0), false, 'vedle: součet šířek 1,3 + 1 je menší než 2,4');
  assert.equal(overlap(2.2, 0, 0, 1, 0), true);
  // Příčně stojící auto zasahuje do boku svou délkou, ne šířkou.
  assert.equal(overlap(3, 0, 1, 0, 0), true);
  assert.equal(overlap(3.4, 0, 1, 0, 0), false);
});

test('hledání památky pro místo na mapě zvládne památku, blízké místo i cizí místo', () => {
  const landmarks = [{ name: 'Radnice', x: 100, z: 100 }];
  assert.equal(matchLandmark(null, landmarks), null);
  assert.equal(matchLandmark({ landmark: true, name: 'Radnice' }, landmarks), landmarks[0]);
  const unknown = { landmark: true, name: 'Neznámá' };
  assert.equal(matchLandmark(unknown, landmarks), unknown, 'chybějící památka v seznamu vrátí místo samo');
  assert.equal(matchLandmark({ name: 'Radnice', x: 130, z: 100 }, landmarks), landmarks[0]);
  assert.equal(matchLandmark({ name: 'Radnice', x: 170, z: 100 }, landmarks), null, 'dál než 60 m');
  assert.equal(matchLandmark({ name: 'Jiné', x: 100, z: 100 }, landmarks), null);
});

test('klíč a poloha tělesa Jolt se čtou z jeho identifikátoru, polohy a natočení', () => {
  const body = {
    GetID: () => ({ GetIndexAndSequenceNumber: () => 4242 }),
    GetPosition: () => ({ GetX: () => 1, GetY: () => 2, GetZ: () => 3 }),
    GetRotation: () => ({ GetX: () => 0.1, GetY: () => 0.2, GetZ: () => 0.3, GetW: () => 0.9 }),
  };
  assert.equal(bodyKey(body), 4242);
  assert.deepEqual(readPose(body), { x: 1, y: 2, z: 3, qx: 0.1, qy: 0.2, qz: 0.3, qw: 0.9 });
});
