import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARTICULATED_CABIN,
  BUS_CABIN,
  TATRA_CABIN,
  TROLLEY_CABIN,
  boardingDoor,
  CABIN_DOORS,
  TramCabin,
} from '../src/game/tram-cabin.js';

test('nástup připouští jen pravou stranu a otvor konkrétních dveří', () => {
  for (const z of CABIN_DOORS) {
    assert.equal(boardingDoor(2.6, z), z);
    assert.equal(boardingDoor(-2.6, z), null);
    assert.equal(boardingDoor(2.6, z + 1), null);
  }
});

test('cestující zůstává na podlaze a ulička vede od zadních dveří až ke kabině', () => {
  const cabin = new TramCabin(CABIN_DOORS[2], {});
  const walk = (x, y, steps) => {
    for (let i = 0; i < steps; i++) cabin.walk(1 / 60, x, y);
  };
  walk(0, 1, 180);
  assert.ok(cabin.z < -5.35);
  walk(-1, 0, 28);
  walk(0, 1, 600);
  assert.ok(cabin.z > 6.43 && cabin.z <= 6.48);
  walk(1, 0, 100);
  assert.ok(cabin.x >= -1.04 && cabin.x < -1);
  assert.equal(cabin.action, 'Vystoupit');
});

test('u sedadla lze sedět i vstát na původním místě v uličce', () => {
  const cabin = new TramCabin(2.6, {});
  cabin.x = 0.1;
  assert.equal(cabin.action, 'Sednout si');
  cabin.seat = cabin.nearbySeat();
  assert.deepEqual(cabin.seat, { x: 0.81, z: 2.6 });
  cabin.walk(1 / 60, 1, 1);
  assert.equal(cabin.action, 'Vstát');
  assert.equal(cabin.x, 0.1);
  assert.equal(cabin.z, 2.6);
});

test('ulička spojuje tři články oběma směry a drží cestujícího uvnitř měchu', () => {
  const cabin = new TramCabin(2.36, {}, ARTICULATED_CABIN);
  cabin.x = 0;
  function walk(steps, forward) {
    for (let i = 0; i < steps; i++) cabin.walk(1 / 60, 0, forward);
  }
  walk(270, 1);
  assert.equal(cabin.section, 1);
  assert.ok(cabin.z > 4 && cabin.z < 4.5);
  walk(650, 1);
  assert.equal(cabin.section, 2);
  assert.ok(cabin.z >= -3.05 && cabin.z < -3);
  walk(1100, -1);
  assert.equal(cabin.section, 0);
  assert.ok(cabin.z > 3 && cabin.z <= 3.05);
  cabin.z = -3.8;
  cabin.x = 0.94;
  walk(120, 1);
  assert.equal(cabin.section, 0);
  assert.ok(cabin.z > -4);
});

test('cestující v autobusu projde ke všem třem dveřím a nemůže vkročit do podběhu kola', () => {
  const [section] = BUS_CABIN;
  const cabin = new TramCabin(4.69, {}, BUS_CABIN);
  for (const z of section.doors) {
    assert.equal(boardingDoor(2.6, z, section.doors), z);
    assert.equal(boardingDoor(-2.6, z, section.doors), null);
    cabin.x = 0;
    for (let i = 0; i < 400 && cabin.z > z + 0.03; i++) cabin.walk(1 / 60, 0, 1);
    for (let i = 0; i < 25; i++) cabin.walk(1 / 60, -1, 0);
    assert.equal(cabin.door, z);
  }
  cabin.z = section.wheelWells[0] + 0.59;
  cabin.x = 0;
  for (let i = 0; i < 45; i++) cabin.walk(1 / 60, 1, 0);
  assert.ok(cabin.x > 0.6 && cabin.x <= 0.68);
});

test('trolejbus 26Tr má délku, troje dveře a nápravy podle výkresu výrobce', () => {
  // Výkres boku z produktového listu: vůz 12,0 m = 1 444 bodů obrazu, střed v bodě 914, čelo vpravo.
  const metres = (px) => ((px - 914) * 12) / 1444;
  const [section] = TROLLEY_CABIN;
  assert.equal(section.length, 12);
  const drawn = { doors: [1501.5, 979.5, 403.5], wheelWells: [1311.5, 602] };
  for (const key of ['doors', 'wheelWells']) {
    assert.equal(section[key].length, drawn[key].length, key);
    section[key].forEach((z, i) => assert.ok(Math.abs(z - metres(drawn[key][i])) < 0.05, key + ' ' + z));
  }
  // Otvor dveří (1,2 m) ani sedadlo neleží na podběhu kola (poloměr 0,54 m).
  for (const door of section.doors) {
    assert.ok(
      section.wheelWells.every((axle) => Math.abs(door - axle) > 0.6 + 0.54),
      door,
    );
    for (const seat of section.seats.filter((s) => s.x < 0)) assert.ok(Math.abs(seat.z - door) > 0.6 + 0.47, seat.z);
  }
  // Nad každým kolem je na obou stranách zvýšené sedadlo, naproti prostředním dveřím volná plocha.
  for (const axle of section.wheelWells)
    for (const side of [-1, 1]) assert.ok(section.seats.some((s) => s.x * side > 0 && Math.abs(s.z - axle) < 0.78));
  assert.ok(!section.seats.some((s) => s.x > 0 && Math.abs(s.z - section.doors[1]) < 1.2));
  assert.equal(section.seats.length, 10);
});

test('cestující v trolejbusu dojde ke všem sedadlům, vystoupí každými dveřmi a nevkročí do podběhu', () => {
  const [section] = TROLLEY_CABIN;
  const cabin = new TramCabin(section.doors[0], {}, TROLLEY_CABIN);
  const walkTo = (z) => {
    cabin.x = 0;
    for (let i = 0; i < 600 && cabin.z > z + 0.03; i++) cabin.walk(1 / 60, 0, 1);
    assert.ok(Math.abs(cabin.z - z) < 0.06, 'ulička k ' + z);
  };
  for (const z of section.doors) {
    walkTo(z);
    for (let i = 0; i < 25; i++) cabin.walk(1 / 60, -1, 0);
    assert.equal(cabin.door, z);
    assert.equal(cabin.action, 'Vystoupit');
  }
  cabin.z = section.doors[0];
  for (const seat of [...section.seats].sort((a, b) => b.z - a.z || a.x - b.x)) {
    walkTo(seat.z);
    for (let i = 0; i < 20; i++) cabin.walk(1 / 60, Math.sign(seat.x), 0);
    assert.equal(cabin.nearbySeat(), seat, seat.x + ' ' + seat.z);
  }
  // Ulička vede od kabiny řidiče až k zadní plošině.
  walkTo(section.min);
  for (let i = 0; i < 60; i++) cabin.walk(1 / 60, 0, 1);
  assert.ok(Math.abs(cabin.z - section.min) < 0.04);
  // Před sedadlem nad předním kolem zůstává kus podběhu volný; zadní podběh celý kryjí sedadla.
  for (const side of [-1, 1]) {
    cabin.z = section.wheelWells[0] + 0.55;
    cabin.x = 0;
    for (let i = 0; i < 45; i++) cabin.walk(1 / 60, side, 0);
    assert.ok(Math.abs(cabin.x) > 0.6 && Math.abs(cabin.x) <= 0.68, 'podběh ' + side + ' ' + cabin.x);
  }
});

test('každý vůz spřažené Tatry má vlastní uličku zakončenou stěnou', () => {
  const car = { ...TATRA_CABIN[0], length: 16.2 };
  for (const index of [0, 1]) {
    const cabin = new TramCabin(car.doors[0], {}, [car, car], index);
    cabin.x = 0;
    for (const direction of [1, -1]) {
      for (let i = 0; i < 650; i++) cabin.walk(1 / 60, 0, direction);
      assert.equal(cabin.section, index);
      assert.ok(Math.abs(cabin.z - (direction === 1 ? car.min : car.max)) < 0.04);
    }
  }
});
