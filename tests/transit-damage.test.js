import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three/webgpu';
import { carModelParts } from '../src/entities/car-model.js';
import { TRANSIT_MODEL_URL, TRANSIT_PARTS } from '../src/entities/transit-model.js';
import { applyQualityProfile } from '../src/config.js';
import {
  BUS_SECTION,
  TRAM_SECTIONS,
  installTransitModel,
  makeSorBus,
  makeTramSection,
  setTransitDrivers,
  setTransitLevel,
  transitDriversOn,
} from '../src/entities/transit-models.js';
import { TRANSIT_DENT, dentTransit, releaseTransit, transitShell } from '../src/entities/transit-damage.js';

applyQualityProfile('high');
const model = carModelParts(readFileSync('public/' + TRANSIT_MODEL_URL));

// Bez řidičů (E147, ?ridici=0) je sklo kabiny v karoserii jako v E146.
const DRIVERS_DEFAULT = transitDriversOn();
function withModel(fn, drivers = false) {
  setTransitDrivers(drivers);
  assert.equal(installTransitModel(model), true);
  try {
    return fn();
  } finally {
    installTransitModel(null);
    setTransitDrivers(DRIVERS_DEFAULT);
  }
}

// Největší posun vrcholu proti nepoškozené geometrii (odpadlé kusy v nule se nepočítají).
function peakDent(group) {
  const damage = group.userData.transitDamage;
  const before = damage.original.attributes.position,
    after = transitShell(group).geometry.attributes.position;
  const a = new Vector3(),
    b = new Vector3();
  let peak = 0;
  for (let i = 0; i < before.count; i++) {
    b.fromBufferAttribute(after, i);
    if (b.lengthSq() === 0) continue;
    peak = Math.max(peak, b.distanceTo(a.fromBufferAttribute(before, i)));
  }
  return peak;
}

test('model MHD má zrcátka a kryty nárazníků jako samostatné díly a vozy je skládají do karoserie', () =>
  withModel(() => {
    // Zrcátka a kryty mají od E141 díly 6 a 7; díly stanoviště řidiče (E147) přibyly za ně.
    assert.deepEqual(TRANSIT_PARTS.slice(6, 8), ['zrcatka', 'kryt-narazniku']);
    const bus = makeSorBus();
    const parts = transitShell(bus).geometry.userData.parts;
    for (const name of ['zrcatka', 'kryt-narazniku']) assert.ok(parts.includes(TRANSIT_PARTS.indexOf(name)), name);
    assert.ok(transitShell(bus).geometry.userData.glass.some((g) => g === 1));
  }));

test('náraz auta do autobusu promáčkne skříň nejvýš o 25 cm, ulomí zrcátko a čelní sklo zbělá', () =>
  withModel(() => {
    const bus = makeSorBus();
    const shared = transitShell(bus).geometry;
    const half = BUS_SECTION.length / 2;
    const spawned = [];
    const spawn = (mesh, center) => spawned.push({ mesh, center });
    // slabý dotek nic neudělá
    assert.equal(dentTransit(bus, 2.5, new Vector3(-1.3, 2.3, half - 0.2), new Vector3(1, 0, 0), spawn), false);
    assert.equal(bus.userData.transitDamage, undefined);
    // boční náraz u levého zrcátka ve 36 km/h
    assert.equal(dentTransit(bus, 10, new Vector3(-1.35, 2.35, half), new Vector3(1, 0, 0), spawn), true);
    const damage = bus.userData.transitDamage;
    assert.notEqual(transitShell(bus).geometry, shared, 'poškozený autobus má vlastní kopii geometrie');
    assert.equal(transitShell(makeSorBus()).geometry, shared, 'ostatní autobusy zůstanou celé');
    assert.equal(damage.levels['zrcatkal'], 1, 'levé zrcátko se ulomilo');
    assert.ok(!damage.torn.has('zrcatkap'), 'pravé zůstalo');
    assert.equal(spawned.length, 1);
    assert.ok(spawned[0].mesh.geometry.index.count > 0);
    assert.ok(spawned[0].center.x < -1.2);
    // čelní náraz v 90 km/h: kryt nárazníku vydrží první náraz, ne druhý; skříň nejvýš 25 cm
    const front = new Vector3(0, 0.45, half + 0.05),
      inward = new Vector3(0, 0, -1);
    dentTransit(bus, 25, front, inward, spawn);
    assert.ok(peakDent(bus) <= TRANSIT_DENT.max + 1e-6, 'promáčknutí ' + peakDent(bus));
    assert.ok(peakDent(bus) > 0.15);
    // E142: nově popraskané sklo hra ozvučí, stejný náraz podruhé sklo nepopraská
    assert.ok(damage.cracked > 0.05, 'čelní sklo nově popraskalo ' + damage.cracked);
    dentTransit(bus, 25, front, inward, spawn);
    assert.equal(damage.cracked, 0, 'stejný náraz znovu nic nepopraskal');
    assert.equal(damage.levels['kryt-narazniku'], 1, 'kryt nárazníku odpadl');
    assert.ok(!damage.torn.has('kryt-narazniku-zad'));
    assert.ok(peakDent(bus) <= TRANSIT_DENT.max + 1e-6);
    // sklo v okolí nárazu zbělalo
    const { glass } = damage.original.userData;
    const colors = transitShell(bus).geometry.attributes.color,
      source = damage.original.attributes.color;
    let frosted = 0;
    for (let i = 0; i < glass.length; i++) if (glass[i] && colors.getX(i) > source.getX(i) + 0.2) frosted++;
    assert.ok(frosted > 3, 'popraskaná skla ' + frosted);
    // poškozený článek nepřepne úroveň podrobnosti; konec jízdy vrátí společnou geometrii
    assert.equal(setTransitLevel(bus, 'lehka'), false);
    releaseTransit(bus);
    assert.equal(transitShell(bus).geometry, shared);
    assert.equal(bus.userData.transitDamage, undefined);
    assert.equal(setTransitLevel(bus, 'lehka'), true);
  }));

test('vzdálená tramvaj se při nárazu přepne na plný model; tramvaj z kódu se jen promáčkne', () => {
  withModel(() => {
    const tram = makeTramSection(TRAM_SECTIONS[0]);
    setTransitLevel(tram, 'lehka');
    assert.ok(dentTransit(tram, 12, new Vector3(1.3, 1.2, 0), new Vector3(-1, 0, 0), () => {}));
    assert.equal(tram.userData.transitModel.level, 'plna');
    assert.ok(peakDent(tram) > 0.05 && peakDent(tram) <= TRANSIT_DENT.max + 1e-6);
    releaseTransit(tram);
  });
  const old = makeTramSection(TRAM_SECTIONS[0]);
  assert.ok(transitShell(old), 'tramvaj z kódu má karoserii');
  assert.ok(dentTransit(old, 15, new Vector3(1.3, 1.2, 0), new Vector3(-1, 0, 0), () => {}));
  assert.ok(peakDent(old) > 0.05 && peakDent(old) <= TRANSIT_DENT.max + 1e-6);
  assert.deepEqual(old.userData.transitDamage.levels, {}, 'vůz z kódu nemá odnímatelné díly');
  releaseTransit(old);
});

test('náraz auta do rohu autobusu ulomí zrcátko nad ním, náraz doprostřed čela ne', () =>
  withModel(() => {
    const half = BUS_SECTION.length / 2,
      inward = new Vector3(0, 0, -1);
    const middle = makeSorBus();
    dentTransit(middle, 14, new Vector3(0, 0.7, half + 0.05), inward, () => {});
    assert.ok(!middle.userData.transitDamage.torn.size, 'čelní náraz doprostřed zrcátka neulomí');
    const corner = makeSorBus();
    const spawned = [];
    dentTransit(corner, 14, new Vector3(1.15, 0.7, half), inward, (mesh, center) => spawned.push(center));
    const { torn } = corner.userData.transitDamage;
    assert.ok(torn.has('zrcatkap') && !torn.has('zrcatkal'), [...torn].join());
    assert.ok(spawned.length === 1 && spawned[0].y > 1.8, 'odpadlé zrcátko je nahoře');
  }));

test('s řidiči se promáčkne a popraská i samostatné sklo kabiny a konec jízdy ho vrátí', () =>
  withModel(() => {
    const bus = makeSorBus();
    const { cabGlass } = bus.userData.transitModel;
    const shared = cabGlass.geometry;
    const half = BUS_SECTION.length / 2;
    const front = new Vector3(0.4, 1.6, half + 0.05),
      inward = new Vector3(0, 0, -1);
    assert.equal(
      dentTransit(bus, 20, front, inward, () => {}),
      true,
    );
    const damage = bus.userData.transitDamage;
    assert.notEqual(cabGlass.geometry, shared, 'poškozený autobus má vlastní kopii skla kabiny');
    assert.equal(makeSorBus().userData.transitModel.cabGlass.geometry, shared, 'ostatní autobusy zůstanou celé');
    assert.ok(damage.cracked > 0.05, 'čelní sklo nově popraskalo ' + damage.cracked);
    const colors = cabGlass.geometry.attributes.color,
      source = shared.attributes.color,
      after = cabGlass.geometry.attributes.position,
      before = shared.attributes.position;
    let frosted = 0,
      moved = 0;
    for (let i = 0; i < colors.count; i++) {
      if (colors.getX(i) > source.getX(i) + 0.2) frosted++;
      const shift = Math.hypot(
        after.getX(i) - before.getX(i),
        after.getY(i) - before.getY(i),
        after.getZ(i) - before.getZ(i),
      );
      assert.ok(shift <= TRANSIT_DENT.max + 1e-6);
      if (shift > 0.02) moved++;
    }
    assert.ok(frosted > 3, 'popraskané vrcholy skla kabiny ' + frosted);
    assert.ok(moved > 3, 'promáčknuté vrcholy skla kabiny ' + moved);
    // Sklo zůstane i po nárazu sklem: stejný náraz podruhé ho znovu nepopraská.
    dentTransit(bus, 20, front, inward, () => {});
    assert.equal(damage.cracked, 0);
    releaseTransit(bus);
    assert.equal(cabGlass.geometry, shared);
    assert.equal(cabGlass.visible, true);
  }, true));
