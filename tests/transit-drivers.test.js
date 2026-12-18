// Řidiči MHD ve vozech (E147, krok 4): čistá pravidla výběru a posazení postav do skutečných vozů.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three/webgpu';
import { applyQualityProfile } from '../src/config.js';
import { carModelParts } from '../src/entities/car-model.js';
import { MH_MODEL_URL, mhModelParts } from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import { PROFESSION_MODEL_URL, PROFESSION_ROLES } from '../src/entities/character-profession.js';
import { installCharacterModel, installProfessionModel } from '../src/entities/models.js';
import { TRANSIT_MODEL_URL, transitCabs } from '../src/entities/transit-model.js';
import {
  TRAM_SECTIONS,
  installTransitModel,
  makeSorBus,
  makeTatraCar,
  makeTramSection,
  makeTrolleybus,
  setTransitDrivers,
  setTransitLevel,
  transitDriversOn,
} from '../src/entities/transit-models.js';
import { DRIVER_VEHICLES, TransitDrivers, driverFit, warmDriverFits } from '../src/entities/transit-drivers.js';
import {
  DRIVER_CAPS,
  DRIVER_DISTANCE,
  DRIVER_IDS,
  chooseDrivers,
  driverLevel,
  driverProfession,
} from '../src/game/transit-drivers.js';
import { BUS_CABIN, DRIVER_PARTITION, STAND_GAP, TROLLEY_CABIN, TramCabin, canStand } from '../src/game/tram-cabin.js';

const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const transit = carModelParts(readFileSync('public/' + TRANSIT_MODEL_URL));

test('postava řidiče: stejný spoj má vždy stejnou postavu, obě postavy se střídají', () => {
  assert.deepEqual([...DRIVER_IDS].sort(), [...PROFESSION_ROLES.ridic].sort());
  const counts = Object.fromEntries(DRIVER_IDS.map((id) => [id, 0]));
  for (let trip = 685000; trip < 685400; trip++) {
    const id = driverProfession(String(trip));
    assert.equal(driverProfession(String(trip)), id);
    assert.equal(driverProfession(trip), id, 'číslo i text spoje dají totéž');
    counts[id]++;
  }
  for (const id of DRIVER_IDS) assert.ok(counts[id] > 150, `${id}: ${counts[id]}`);
  assert.ok(DRIVER_IDS.includes(driverProfession(undefined)));
});

test('úroveň řidiče: L1 do 30 m, L2 do 75 m, dál nic; při svezení vždy L0', () => {
  assert.deepEqual(
    [0, 29.9, 30, 74.9, 75, 200, NaN].map((d) => driverLevel(d)),
    ['L1', 'L1', 'L2', 'L2', null, null, null],
  );
  assert.equal(driverLevel(500, true), 'L0');
  assert.equal(DRIVER_DISTANCE.l1, 30);
  assert.equal(DRIVER_DISTANCE.l2, 75);
});

const candidate = (distance, extra = {}) => ({ distance, full: true, riding: false, manual: false, ...extra });

test('výběr řidičů: strop podle předvolby, nejbližší mají přednost, jen v plné úrovni', () => {
  assert.deepEqual(DRIVER_CAPS, { ultra: 8, high: 8, medium: 4, low: 0 });
  // dvanáct vozů v náhodném pořadí do 60 m
  const distances = [55, 3, 41, 12, 60, 8, 27, 33, 19, 48, 1, 70];
  const many = distances.map((d) => candidate(d));
  for (const [quality, cap] of Object.entries(DRIVER_CAPS)) {
    const out = chooseDrivers(many, quality);
    const chosen = distances.filter((_, i) => out[i]);
    assert.equal(chosen.length, cap, quality);
    const nearest = [...distances].sort((a, b) => a - b).slice(0, cap);
    assert.deepEqual(
      [...chosen].sort((a, b) => a - b),
      nearest,
      quality,
    );
    out.forEach((level, i) => level && assert.equal(level, driverLevel(distances[i]), quality));
  }
  // lehká úroveň (daleko nebo nízká předvolba) řidiče nemá; neznámá předvolba = vysoká
  const light = [candidate(5, { full: false }), candidate(6)];
  assert.deepEqual(chooseDrivers(light, 'high'), [null, 'L1']);
  assert.equal(chooseDrivers(many, 'jina').filter(Boolean).length, DRIVER_CAPS.high);
  // výstup se znovu používá
  const out = ['x', 'y', 'z', 'w'];
  assert.equal(chooseDrivers(light, 'high', out), out);
  assert.deepEqual(out, [null, 'L1']);
});

test('výběr řidičů: ve voze, kterým hráč jede, vždy L0, i v nízké předvolbě; vůz hráče na směně bez řidiče', () => {
  const ride = [candidate(2), candidate(300, { riding: true, full: false }), candidate(4)];
  assert.deepEqual(chooseDrivers(ride, 'low'), [null, 'L0', null]);
  // svezení bere místo ze stropu: ve střední předvolbě zbydou tři
  const many = [candidate(200, { riding: true }), ...[1, 2, 3, 4, 5].map((d) => candidate(d))];
  const out = chooseDrivers(many, 'medium');
  assert.equal(out[0], 'L0');
  assert.equal(out.filter(Boolean).length, DRIVER_CAPS.medium);
  assert.deepEqual(out.slice(1), ['L1', 'L1', 'L1', null, null]);
  // ruční řízení (směna): ani blízko, ani při jízdě
  assert.deepEqual(chooseDrivers([candidate(1, { manual: true }), candidate(2, { manual: true, riding: true })]), [
    null,
    null,
  ]);
});

// Vozy ve hře: jméno v modelu a výroba skupiny. Řidič sedí jen v prvním článku (DRIVER_VEHICLES).
const MAKERS = {
  'tram-predni': () => makeTramSection(TRAM_SECTIONS[0], false),
  'tram-stredni': () => makeTramSection(TRAM_SECTIONS[1], false),
  'tram-zadni': () => makeTramSection(TRAM_SECTIONS[2], false),
  tatra: () => makeTatraCar(false),
  bus: () => makeSorBus(false),
  trolejbus: () => makeTrolleybus(false),
};

/** Vůz pro falešného správce MHD: jméno článku, poloha od kamery (v počátku) a číslo spoje. */
function vehicle(name, x, z = 0, trip = '685462') {
  const group = MAKERS[name]();
  group.position.set(x, 0, z);
  return { meshes: [group], visible: true, doorsOpen: false, event: { trip: { id: trip } } };
}

/** Modely postav a MHD nainstalované jako ve hře (realistické postavy s profesemi a model MHD). */
function withModels(fn, { professions = true, drivers = true } = {}) {
  const before = transitDriversOn();
  installCharacterModel(e137, mh, 'realisticka');
  assert.equal(installProfessionModel(professions ? rb : null), professions);
  setTransitDrivers(drivers);
  assert.equal(installTransitModel(transit), true);
  try {
    return fn();
  } finally {
    installTransitModel(null);
    setTransitDrivers(before);
    installProfessionModel(null);
    installCharacterModel(null);
    applyQualityProfile('high');
  }
}

const CAMERA = { x: 0, z: 0 };
// Posazení se počítá nejvýš jedno za snímek; tolik snímků stačí na všechna.
function settle(drivers, frames = 12, dt = 1 / 60) {
  for (let i = 0; i < frames; i++) drivers.update(dt, CAMERA);
}

test('řidič sedí jen v prvním článku vozu, čelem vpřed, na stanovišti vozu', () => {
  withModels(() => {
    for (const name of DRIVER_VEHICLES)
      assert.ok(
        transitCabs(transit, name).some((cab) => cab.ridic),
        name,
      );
    const names = Object.keys(MAKERS);
    const vehicles = names.map((name, i) => vehicle(name, 4 * i - 10));
    const m = { game: null, vehicles };
    const drivers = new TransitDrivers(m);
    settle(drivers);
    assert.equal(drivers.stats.count, DRIVER_VEHICLES.length);
    for (const [i, name] of names.entries()) {
      const v = vehicles[i];
      const driver = drivers.driverOf(v);
      assert.equal(!!driver, DRIVER_VEHICLES.includes(name), name);
      if (!driver) continue;
      const { mesh, fit, id } = driver;
      assert.equal(id, driverProfession('685462'));
      assert.equal(mesh.parent, v.meshes[0], 'jede s vozem');
      assert.equal(mesh.castShadow, false);
      // čelem vpřed: osa +z postavy míří po ose +z vozu
      v.meshes[0].updateMatrixWorld(true);
      const forward = new Vector3(0, 0, 1).transformDirection(mesh.matrixWorld);
      assert.ok(forward.z > 0.99, `${name}: ${forward.toArray()}`);
      // sedí v přední části vozu, u autobusu a trolejbusu na straně řidiče (+x, dveře jsou na −x)
      const [x, y, z] = fit.offset;
      const cab = transitCabs(transit, name).find((c) => c.ridic);
      assert.ok(z > 0 && Math.abs(z - cab.sedak[2]) < 0.5, `${name}: z ${z}`);
      assert.ok(y > 0 && y < cab.sedak[1] + 0.2, `${name}: y ${y}`);
      if (name === 'bus' || name === 'trolejbus') assert.ok(x > DRIVER_PARTITION.x, `${name}: x ${x}`);
      assert.deepEqual(mesh.position.toArray(), fit.offset);
      assert.equal(mesh.rotation.y, fit.yaw);
      assert.equal(driverFit(id, name), fit, 'posazení se pamatuje');
    }
  });
});

test('počet řidičů podle předvolby, úroveň podle vzdálenosti, lehký článek bez řidiče', () => {
  withModels(() => {
    // dvanáct autobusů 6–72 m od kamery, každý jiný spoj
    const vehicles = Array.from({ length: 12 }, (_, i) => vehicle('bus', 6 * (i + 1), 0, String(688000 + i)));
    const drivers = new TransitDrivers({ game: null, vehicles });
    for (const [quality, cap] of Object.entries(DRIVER_CAPS)) {
      applyQualityProfile(quality);
      settle(drivers, 6);
      assert.equal(drivers.stats.count, cap, quality);
      for (const [i, v] of vehicles.entries()) {
        const driver = drivers.driverOf(v);
        assert.equal(!!driver, i < cap, `${quality} ${i}`);
        // zvolená úroveň; síť bez textur profesí (Node) kreslí L2, viz setCharacterLevel
        const wanted = i < cap ? (6 * (i + 1) < DRIVER_DISTANCE.l1 ? 'L1' : 'L2') : null;
        assert.equal(drivers.levels[i], wanted, `${quality} ${i}`);
        if (driver) assert.equal(driver.level, driver.mesh.userData.level, `${quality} ${i}`);
      }
      assert.equal(drivers.stats.L0 + drivers.stats.L1 + drivers.stats.L2, cap);
    }
    applyQualityProfile('high');
    // lehká úroveň článku (daleko, nízká předvolba): řidič vystoupí
    setTransitLevel(vehicles[0].meshes[0], 'lehka');
    settle(drivers, 1);
    assert.equal(drivers.driverOf(vehicles[0]), null);
    assert.ok(drivers.driverOf(vehicles[8]), 'místo dostane další nejbližší');
    // neviditelný vůz řidiče nemá
    vehicles[1].visible = false;
    settle(drivers, 1);
    assert.equal(drivers.driverOf(vehicles[1]), null);
  });
});

test('při svezení má vůz řidiče i v nízké předvolbě; vůz na směně hráče řidiče nemá', () => {
  withModels(() => {
    applyQualityProfile('low');
    const ride = vehicle('tatra', 200);
    setTransitLevel(ride.meshes[0], 'lehka');
    const near = vehicle('bus', 5);
    const game = { ride, shifts: { active: null } };
    const drivers = new TransitDrivers({ game, vehicles: [ride, near] });
    settle(drivers);
    assert.ok(drivers.driverOf(ride), 'řidič vozu, kterým hráč jede');
    assert.equal(drivers.levels[0], 'L0');
    assert.equal(drivers.driverOf(near), null, 'nízká předvolba: jiní řidiči ne');
    // ve vysoké předvolbě má blízký vůz plnou úroveň (ve hře ji nastaví updateTransitLevel)
    applyQualityProfile('high');
    setTransitLevel(near.meshes[0], 'plna');
    settle(drivers, 1);
    assert.ok(drivers.driverOf(near));
    // hráč řídí autobus na směně: řidič vystoupí
    game.shifts.active = { vehicle: near };
    settle(drivers, 1);
    assert.equal(drivers.driverOf(near), null);
    assert.equal(
      near.meshes[0].children.some((c) => c.name === 'ridic'),
      false,
    );
  });
});

test('řidič se při otevřených dveřích plynule ohlédne ke dveřím a zpět', () => {
  withModels(() => {
    const v = vehicle('bus', 5);
    const drivers = new TransitDrivers({ game: null, vehicles: [v] });
    settle(drivers);
    const driver = drivers.driverOf(v);
    const head = () => driver.mesh.skeleton.bones.map((b) => b.rotation.y).reduce((a, b) => a + Math.abs(b), 0);
    assert.equal(driver.glance, 0);
    const still = head();
    v.doorsOpen = true;
    drivers.update(0.3, CAMERA);
    assert.ok(Math.abs(driver.glance - 0.5) < 1e-9);
    drivers.update(0.5, CAMERA);
    assert.equal(driver.glance, 1);
    assert.notEqual(head(), still, 'póza se změnila');
    v.doorsOpen = false;
    drivers.update(1, CAMERA);
    assert.equal(driver.glance, 0);
    assert.ok(Math.abs(head() - still) < 1e-9, 'zpět do pózy se zavřenými dveřmi');
  });
});

test('bez modelu profesí nebo s ?ridici=0 nejsou řidiči žádní; zmizelý vůz vrátí postavu do zásoby', () => {
  withModels(
    () => {
      const v = vehicle('bus', 5);
      const drivers = new TransitDrivers({ game: null, vehicles: [v] });
      settle(drivers);
      assert.equal(drivers.stats.count, 0);
      assert.equal(driverFit('ridic', 'bus'), null);
      assert.equal(
        warmDriverFits(() => assert.fail('nic se nepočítá')),
        0,
      );
    },
    { professions: false },
  );
  withModels(
    () => {
      const v = vehicle('bus', 5);
      const drivers = new TransitDrivers({ game: null, vehicles: [v] });
      settle(drivers);
      assert.equal(drivers.stats.count, 0);
      assert.equal(
        warmDriverFits(() => assert.fail('nic se nepočítá')),
        0,
      );
    },
    { drivers: false },
  );
  withModels(() => {
    const v = vehicle('bus', 5);
    const m = { game: null, vehicles: [v] };
    const drivers = new TransitDrivers(m);
    settle(drivers);
    const { mesh, id } = drivers.driverOf(v);
    // přepínač za běhu: všichni vystoupí
    setTransitDrivers(false);
    drivers.update(1 / 60, CAMERA);
    assert.equal(drivers.stats.count, 0);
    assert.equal(mesh.parent, null);
    setTransitDrivers(true);
    // vůz zmizí (TransitManager._dispose volá release): síť se vrátí do zásoby a znovu použije
    settle(drivers);
    assert.equal(drivers.driverOf(v).mesh, mesh, 'ze zásoby');
    drivers.release(v);
    assert.equal(mesh.parent, null);
    assert.ok(drivers.pool.get(id).includes(mesh));
    const other = vehicle('bus', 7);
    m.vehicles = [other];
    settle(drivers);
    assert.equal(drivers.driverOf(other).mesh, mesh);
    // předehřátí spočítá všechna posazení po jednom
    const jobs = [];
    assert.equal(
      warmDriverFits((next) => jobs.push(next)),
      DRIVER_IDS.length * DRIVER_VEHICLES.length,
    );
    while (jobs.length) jobs.shift()();
    for (const id of DRIVER_IDS) for (const name of DRIVER_VEHICLES) assert.ok(driverFit(id, name), `${id} ${name}`);
  });
});

test('v autobusu a trolejbusu hráč na místo řidiče nedojde, ulička ke dveřím zůstává volná', () => {
  for (const layout of [BUS_CABIN, TROLLEY_CABIN]) {
    const [section] = layout;
    assert.equal(section.driver, DRIVER_PARTITION);
    // místo řidiče a prostor před přepážkou
    assert.equal(canStand(section, 0.6, 4.6), false);
    assert.equal(canStand(section, DRIVER_PARTITION.x, DRIVER_PARTITION.z), false);
    // ulička u předních dveří a místo za přepážkou
    assert.equal(canStand(section, -0.5, 4.6), true);
    assert.equal(canStand(section, 0, 4.6), true);
    assert.equal(canStand(section, 0.6, 3.6), true);
    // chůze od předních dveří ke straně řidiče se zastaví u přepážky
    const cabin = new TramCabin(section.doors[0], {}, layout);
    for (let i = 0; i < 180; i++) cabin.walk(1 / 60, 1, 0);
    assert.ok(cabin.x <= DRIVER_PARTITION.x - STAND_GAP.x + 1e-9 && cabin.x > -0.2, `x ${cabin.x}`);
    // chůze zezadu dopředu na straně řidiče se zastaví za přepážkou
    cabin.x = 0.6;
    cabin.z = 3.6;
    cabin.yaw = 0;
    for (let i = 0; i < 180; i++) cabin.walk(1 / 60, 0, 1);
    assert.ok(cabin.z <= DRIVER_PARTITION.z - STAND_GAP.z + 1e-9 && cabin.z > 3.8, `z ${cabin.z}`);
  }
});
