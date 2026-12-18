// Dělníci na pracovních místech (E146, krok 6): čistá pravidla (pracovní doba, počty, celé skupiny,
// střídání činností) a simulace chodců s dělníky na skutečné mapě.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { QUALITY, applyQualityProfile } from '../src/config.js';
import { MH_MODEL_URL, mhModelParts } from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import { PROFESSION_MODEL_URL, PROFESSION_ROLES } from '../src/entities/character-profession.js';
import { installCharacterModel, installProfessionModel, professionTuning } from '../src/entities/models.js';
import { warmShovelPoses } from '../src/game/professions.js';
import { PedManager } from '../src/entities/player.js';
import { droppedShovel, shovelWorldMatrix } from '../src/entities/roadworks-crew.js';
import { SHOVEL } from '../src/entities/character-skeleton.js';
import { weekday } from '../src/game/clock.js';
import { ROADWORKS_SITES, roadworksLayout } from '../src/game/roadworks-sites.js';
import {
  ACTIVITIES,
  CREW_CAP,
  CREW_NEAR,
  CREW_RADIUS,
  RETURN_TIME,
  activityTime,
  crewCap,
  crewProfession,
  crewQuota,
  crewSites,
  crewStart,
  crewValid,
  returnTime,
  rotateCrew,
  workHours,
  workerStand,
} from '../src/game/roadworks.js';
import { worldFixture } from './helpers/world-fixture.js';

const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const MONDAY = 4; // 5. 1. 1970
const SATURDAY = MONDAY + 5;

// opakovatelná řada čísel 0–1 pro testy pravidel
function sequence(seed) {
  let x = seed;
  return () => {
    x = (x * 16807) % 2147483647;
    return (x - 1) / 2147483646;
  };
}

test('pracovní doba: pondělí až pátek 7:00–15:30, ?prace=vzdy vždy, ?prace=0 nikdy', () => {
  assert.equal(weekday(MONDAY), 0);
  for (let d = 0; d < 7; d++) {
    const day = MONDAY + d;
    assert.equal(workHours(day, 10), d < 5, `den ${d}`);
    assert.equal(workHours(day, 10, 'vzdy'), true);
    assert.equal(workHours(day, 10, 'vypnuto'), false);
  }
  assert.deepEqual(
    [6.99, 7, 12, 15.49, 15.5, 22].map((hour) => workHours(MONDAY, hour)),
    [false, true, true, true, false, false],
  );
  assert.equal(workHours(SATURDAY, 23, 'vzdy'), true);
});

test('počty: 6 dělníků v ultra a vysoké, 4 ve střední, 2 v nízké; s policisty nejvýš polovina chodců', () => {
  assert.deepEqual(['ultra', 'high', 'medium', 'low', 'jina'].map(crewCap), [6, 6, 4, 2, 2]);
  for (const quality of Object.keys(CREW_CAP))
    for (let target = 0; target <= 60; target++)
      for (let police = 0; police <= 8; police++) {
        const n = crewQuota(target, police, quality);
        assert.ok(n >= 0 && n <= crewCap(quality));
        assert.ok(n + police <= Math.max(police, Math.floor(target / 2)), `${quality} ${target} ${police}`);
      }
  assert.equal(crewQuota(40, 6, 'high'), 6);
  assert.equal(crewQuota(10, 4, 'high'), 1);
  assert.equal(crewQuota(10, 6, 'high'), 0);
});

test('místa: nejbližší do 170 m, vždy celá skupina, nebo nikdo', async () => {
  const world = await worldFixture();
  const layouts = ROADWORKS_SITES.map((site) => roadworksLayout(site, world));
  const big = layouts.findIndex((l) => l.crew.length === 3);
  const { x, z } = layouts[big].site;
  assert.deepEqual(crewSites(x, z, layouts, 6), [big]);
  assert.deepEqual(crewSites(x, z, layouts, 2), [], 'skupina tří se do dvou nevejde');
  assert.deepEqual(crewSites(x + CREW_RADIUS + 1, z, layouts, 6), []);
  // umělý případ: bližší velké místo se nevejde, vzdálenější malá ano; zbytek se nedělí
  const fake = (x, n) => ({ site: { x, z: 0 }, crew: Array(n).fill({}) });
  const four = [fake(10, 3), fake(50, 2), fake(90, 2), fake(120, 3)];
  assert.deepEqual(crewSites(0, 0, four, 2), [1]);
  assert.deepEqual(crewSites(0, 0, four, 4), [0]);
  assert.deepEqual(crewSites(0, 0, four, 5), [0, 1]);
  assert.deepEqual(crewSites(0, 0, four, 6), [0, 1]);
  assert.deepEqual(crewSites(0, 0, four, 7), [0, 1, 2]);
  // profese: pět modelů dělníků, na místě se neopakují
  for (let i = 0; i < layouts.length; i++) {
    const ids = layouts[i].crew.map((_, slot) => crewProfession(i, slot));
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every((id) => PROFESSION_ROLES.delnik.includes(id)));
  }
});

test('činnosti: aspoň jeden kope, nejvýš jeden se opírá, střídání po 25–45 s', () => {
  const next = sequence(7);
  for (const n of [1, 2, 3]) {
    let acts = crewStart(n, next());
    assert.ok(crewValid(acts), acts.join());
    assert.equal(acts[0], 'kopani');
    const dug = new Set([0]),
      seen = new Set(acts);
    for (let k = 0; k < 400; k++) {
      const i = Math.floor(next() * n);
      const before = acts;
      const { acts: after, swap } = rotateCrew(acts, i, next());
      assert.ok(crewValid(after), `${n}: ${after.join()}`);
      if (n > 1) assert.notEqual(after[i], before[i], 'dělník změnil činnost');
      if (swap) {
        assert.equal(before[swap[0]], 'kopani');
        assert.equal(after[swap[1]], 'kopani');
      }
      acts = after;
      acts.forEach((act, w) => act === 'kopani' && dug.add(w));
      acts.forEach((act) => seen.add(act));
    }
    assert.equal(dug.size, n, 'kopou všichni postupně');
    assert.deepEqual([...seen].sort(), [...ACTIVITIES].sort());
  }
  for (let k = 0; k <= 10; k++) {
    const t = activityTime(k / 10);
    assert.ok(t >= 25 && t <= 45);
  }
  // útěk 1,6 s rychlostí 4,6 m/s (PedManager) a cesta zpět se vejdou do 10 s
  assert.ok(1.6 + returnTime(1.6 * 4.6) <= RETURN_TIME);
  assert.ok(returnTime(12) <= RETURN_TIME);
});

test('dělníci stojí za výkopem, kopáč čelem přes výkop k vozovce, ostatní k vozovce nebo k výkopu', async () => {
  const world = await worldFixture();
  for (const site of ROADWORKS_SITES) {
    const layout = roadworksLayout(site, world);
    const pit = layout.pieces.find((piece) => piece.druh === 'vykop');
    layout.crew.forEach((spot, slot) => {
      const dig = workerStand(layout, spot, 'kopani', false);
      const facing = [Math.sin(dig.yaw), Math.cos(dig.yaw)];
      // k vozovce = proti ose o (o míří od vozovky)
      const road = [-layout.frame.ox, -layout.frame.oz];
      assert.ok(facing[0] * road[0] + facing[1] * road[1] > 0.99, `${site.id} ${slot}`);
      const look = workerStand(layout, spot, 'rozhled', false);
      const toPit = Math.atan2(pit.x - look.x, pit.z - look.z);
      assert.ok(Math.abs(Math.atan2(Math.sin(look.yaw - toPit), Math.cos(look.yaw - toPit))) < 1e-9 || slot === 0);
      assert.equal(world.buildingAt(dig.x, dig.z), -1);
    });
    // hromada leží vpravo od kopáče (k ní se otáčí při odhozu, viz DIG_KEYS)
    const kopac = workerStand(layout, layout.crew[0], 'kopani', true);
    const pile = layout.pieces.find((piece) => piece.druh === 'hlina');
    const right = [-Math.cos(kopac.yaw), Math.sin(kopac.yaw)];
    assert.ok((pile.x - kopac.x) * right[0] + (pile.z - kopac.z) * right[1] > 1, site.id);
  }
});

test('lopata ve světě: rukojeť v dlani, list dolů; puštěná leží naplocho na zemi', () => {
  const placement = {
    origin: [0.1, 1.2, 0.3],
    osa: [0, -Math.cos(0.5), Math.sin(0.5)],
    list: [0, Math.sin(0.5), Math.cos(0.5)],
  };
  const m = shovelWorldMatrix(placement, 10, 2, -5, Math.PI / 2);
  const grip = new THREE.Vector3(0, 0, 0).applyMatrix4(m),
    tip = new THREE.Vector3(0, -SHOVEL.spicka, 0).applyMatrix4(m);
  // natočení o 90°: místní +z míří na +x světa
  assert.ok(grip.distanceTo(new THREE.Vector3(10 + 0.3, 3.2, -5 - 0.1)) < 1e-9);
  assert.ok(Math.abs(tip.y - (3.2 - SHOVEL.spicka * Math.cos(0.5))) < 1e-9);
  assert.ok(m.determinant() > 0.999 && m.determinant() < 1.001, 'otočení bez zrcadlení');
  const lying = droppedShovel(m, () => 1.5);
  const a = new THREE.Vector3(0, 0, 0).applyMatrix4(lying),
    b = new THREE.Vector3(0, -SHOVEL.spicka, 0).applyMatrix4(lying),
    up = new THREE.Vector3(0, 0, 1).transformDirection(lying);
  assert.ok(Math.abs(a.y - 1.525) < 1e-9 && Math.abs(b.y - 1.525) < 1e-9, 'naplocho');
  assert.ok(Math.abs(a.x - grip.x) < 1e-9 && Math.abs(a.z - grip.z) < 1e-9, 'kde ji držel');
  assert.ok(b.x > a.x + 1, 'násada míří, kam mířila v ruce');
  assert.ok(up.y > 0.999, 'vydutou stranou nahoru');
  assert.ok(lying.determinant() > 0.999 && lying.determinant() < 1.001);
});

// Lopaty, které simulace naposledy předala vykreslení (klíč místo/dělník); čte je i krok testu.
const r0 = { shovels: new Map() };

/** Simulace chodců s dělníky: den, hodina, předvolba, hráč a kamera; vrací měření. */
async function simulate({
  quality = 'high',
  day = MONDAY,
  hour = 10,
  mode = 'zapnuto',
  site = 'lochotin',
  distance = 60,
  look = -1,
  seconds = 120,
  models = true,
  cars,
  step,
}) {
  const world = await worldFixture();
  installCharacterModel(e137, mh, 'realisticka');
  assert.equal(installProfessionModel(models ? rb : null), models);
  applyQualityProfile(quality);
  const layouts = ROADWORKS_SITES.map((s) => roadworksLayout(s, world));
  const layout = layouts.find((l) => l.site.id === site);
  // hráč stojí distance metrů od místa směrem od vozovky a dívá se od místa (look = -1) nebo k němu
  const { ox, oz } = layout.frame;
  const player = { x: layout.site.x + ox * distance, z: layout.site.z + oz * distance };
  const fx = -ox * look,
    fz = -oz * look;
  const shovels = r0.shovels;
  shovels.clear();
  const view = { setShovel: (index, slot, matrix) => shovels.set(index + '/' + slot, matrix?.clone() ?? null) };
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);
  camera.position.set(player.x - fx * 4, world.heightAt(player.x, player.z) + 2, player.z - fz * 4);
  camera.lookAt(layout.site.x, world.heightAt(layout.site.x, layout.site.z) + 1, layout.site.z);
  camera.updateMatrixWorld();
  const game = {
    clock: { hour, now: 0, day },
    roadworksLayouts: layouts,
    roadworksMode: mode,
    trafficRhythm: { pedestrianWeight: () => 1 },
    transit: { vehicles: [], timetable: { stops: [] }, obstacles: [] },
    falls: { active: new Map(), enabled: false, start() {}, finish() {} },
  };
  const manager = new PedManager({ add() {}, remove() {} }, world, game);
  const cam = { x: player.x - fx * 5, z: player.z - fz * 5, fx, fz };
  const dt = 1 / 20;
  const r = { maxPeds: 0, maxWorkers: 0, maxShare: 0, invalid: [], crews: new Set(), partial: 0, firstSeen: null };
  for (let k = 0; k < seconds / dt; k++) {
    const t = k * dt;
    game.clock.now += dt;
    step?.(t, game, manager, player);
    manager.update(dt, player, cam, cars?.(t, manager) ?? []);
    manager.crew?.placeShovels(view, camera);
    const workers = manager.peds.filter((p) => p.worker);
    const police = manager.peds.filter((p) => p.police);
    r.maxPeds = Math.max(r.maxPeds, manager.peds.length);
    r.maxWorkers = Math.max(r.maxWorkers, workers.length);
    r.maxShare = Math.max(r.maxShare, workers.length + police.length);
    if (workers.length && r.firstSeen === null) r.firstSeen = t;
    for (const crew of manager.crew?.crews.values() ?? []) {
      r.crews.add(crew.layout.site.id);
      if (!crewValid(crew.acts)) r.invalid.push(crew.acts.join());
      if (crew.members.length !== crew.layout.crew.length) r.partial++;
    }
  }
  Object.assign(r, { manager, world, layout, player, shovels, view, camera });
  return r;
}

test('ve všední den dopoledne pracuje u místa celá skupina a jeden z ní kope', async () => {
  const checks = { digging: 0, swaps: 0, withShovel: 0, restWithout: 0, bad: [] };
  let lastDigger = null;
  const r = await simulate({
    seconds: 240,
    // stav po předchozím snímku: kopáč, který už kope naplno, stojí na místě kopáče a drží lopatu
    step: (t, game, manager) => {
      const crew = manager.crew?.crews.values().next().value;
      if (!crew) return;
      const digger = crew.members.find((p) => crew.acts[p.slot] === 'kopani');
      if (digger !== lastDigger && lastDigger) checks.swaps++;
      lastDigger = digger;
      if (digger?.digW === 1 && digger.state === 'walk') {
        checks.digging++;
        const stand = workerStand(crew.layout, crew.layout.crew[0], 'kopani', true);
        const away = Math.hypot(digger.x - stand.x, digger.z - stand.z);
        const matrix = r0.shovels.get(crew.index + '/' + digger.slot);
        const grip = matrix && new THREE.Vector3().setFromMatrixPosition(matrix);
        if (digger.spot !== 0 || away > 0.05 || digger.pose.kopani !== 1 || !digger.lastPose.lopata)
          checks.bad.push(`${t.toFixed(1)}: kopáč ${away.toFixed(2)} m od místa`);
        else if (!grip || Math.hypot(grip.x - digger.x, grip.z - digger.z) > 1.2)
          checks.bad.push(`${t.toFixed(1)}: lopata není u kopáče`);
        else checks.withShovel++;
      }
      for (const p of crew.members) {
        const act = crew.acts[p.slot];
        if ((act === 'rozhled' || act === 'bok') && p.restW === 1) {
          if (r0.shovels.get(crew.index + '/' + p.slot)) checks.bad.push(`${t.toFixed(1)}: ${act} s lopatou`);
          else checks.restWithout++;
        }
      }
    },
  });
  assert.deepEqual([...r.crews], ['lochotin']);
  assert.equal(r.partial, 0, 'vždy celá skupina');
  assert.deepEqual(r.invalid, []);
  assert.equal(r.maxWorkers, 3);
  assert.ok(r.maxPeds <= QUALITY.peds);
  assert.ok(r.maxShare <= Math.floor(QUALITY.peds / 2));
  assert.deepEqual(checks.bad.slice(0, 5), []);
  assert.ok(checks.digging > 1000, `kope ${checks.digging} snímků`);
  assert.ok(checks.withShovel === checks.digging && checks.restWithout > 100);
  assert.ok(checks.swaps >= 1, 'kopáči se vystřídali');
  for (const p of r.manager.peds.filter((p) => p.worker)) assert.equal(p.mesh.userData.geo.role, 'delnik');
});

test('mimo pracovní dobu a o víkendu dělníci nejsou, ?prace=vzdy je ukáže kdykoli', async () => {
  for (const when of [{ hour: 6 }, { hour: 16 }, { day: SATURDAY }, { day: SATURDAY + 1, hour: 10 }]) {
    const r = await simulate({ ...when, seconds: 40 });
    assert.equal(r.maxWorkers, 0, JSON.stringify(when));
  }
  const always = await simulate({ day: SATURDAY, hour: 23, mode: 'vzdy', seconds: 60 });
  assert.equal(always.maxWorkers, 3);
  // konec směny: dělníci mimo záběr odejdou
  const shift = await simulate({
    seconds: 160,
    distance: 100,
    step: (t, game) => (game.clock.hour = t < 80 ? 15.4 : 15.6),
  });
  assert.equal(shift.maxWorkers, 3);
  assert.equal(shift.manager.peds.filter((p) => p.worker).length, 0);
});

test('v nízké předvolbě nejvýš 2 dělníci: místo se třemi zůstane bez nich, bez profesí také', async () => {
  const low = await simulate({ quality: 'low', seconds: 60 });
  assert.ok(low.maxWorkers <= 2);
  assert.equal(low.crews.has('lochotin'), false);
  const none = await simulate({ seconds: 40, models: false });
  assert.equal(none.maxWorkers, 0);
  assert.equal(none.manager.crew, undefined);
  installCharacterModel(null);
});

test('dělníci se neobjeví před očima hráče ani blíž než 30 m', async () => {
  const watching = await simulate({ distance: 80, look: 1, seconds: 30 });
  assert.equal(watching.maxWorkers, 0, 'hráč se dívá na místo');
  const near = await simulate({ distance: CREW_NEAR - 6, seconds: 30 });
  assert.equal(near.maxWorkers, 0, 'hráč je blíž než 30 m');
  const ok = await simulate({ distance: 45, seconds: 30 });
  assert.equal(ok.maxWorkers, 3);
});

test('dělník uskočí před autem, pustí lopatu a do 10 s je zpět na místě s lopatou v ruce', async () => {
  let digger, fledAt, carGone, backAt, dropped;
  const r = await simulate({
    seconds: 60,
    step: (t, game, manager) => {
      const crew = manager.crew?.crews.values().next().value;
      if (!digger && crew && t > 12) digger = crew.members.find((p) => crew.acts[p.slot] === 'kopani' && p.digW === 1);
      if (digger?.state === 'flee' && fledAt === undefined) fledAt = t;
      if (fledAt !== undefined && digger.shovel.state === 'zem') dropped ??= digger.shovel.matrix.clone();
      const stand = digger && workerStand(crew.layout, crew.layout.crew[digger.spot], 'kopani', true);
      if (carGone !== undefined && backAt === undefined && Math.hypot(digger.x - stand.x, digger.z - stand.z) < 0.05)
        backAt = t;
    },
    // auto jede 12 m/s přímo na kopáče: 0,6 s, pak zmizí
    cars: (t) => {
      if (!digger || t < 20) return [];
      if (t > 20.6) {
        carGone ??= t;
        return [];
      }
      const d = 7 - (t - 20) * 12;
      return [{ x: digger.x - d, y: digger.y, z: digger.z + 0.3, vx: 12, vz: 0, yaw: Math.PI / 2 }];
    },
  });
  assert.ok(digger, 'kopáč vznikl');
  assert.ok(fledAt !== undefined && fledAt < 21, 'uskočil');
  assert.ok(dropped, 'pustil lopatu');
  const lying = new THREE.Vector3().setFromMatrixPosition(dropped);
  assert.ok(Math.abs(lying.y - r.world.heightAt(lying.x, lying.z) - 0.025) < 1e-6, 'lopata leží na zemi');
  assert.ok(r.manager.peds.includes(digger), 'nezmizel');
  assert.ok(backAt !== undefined && backAt - carGone <= RETURN_TIME, `zpět za ${(backAt - carGone).toFixed(1)} s`);
  assert.equal(digger.shovel.state === 'zem', false, 'lopatu zvedl');
});

test('dělník se lekne klaksonu a na zamávání odloží lopatu a zamává', async () => {
  let digger, startled, waved;
  await simulate({
    seconds: 40,
    step: (t, game, manager, player) => {
      const crew = manager.crew?.crews.values().next().value;
      if (!digger && crew && t > 12) digger = crew.members.find((p) => crew.acts[p.slot] === 'kopani' && p.digW === 1);
      if (!digger) return;
      if (Math.abs(t - 20) < 1e-6) manager.hearHorn({ x: digger.x + 5, z: digger.z });
      if (t > 20 && t < 21 && digger.startleTime !== undefined) startled = true;
      if (Math.abs(t - 25) < 1e-6) {
        // hráč přijde 5 m před kopáče a zamává
        Object.assign(player, { x: digger.x + Math.sin(digger.yaw) * 5, z: digger.z + Math.cos(digger.yaw) * 5 });
        manager.answerWave(player);
      }
      if (t > 25.5 && t < 27 && digger.waveTime !== undefined && digger.digW < 0.05) waved = true;
    },
  });
  assert.ok(startled, 'lekl se');
  assert.ok(waved, 'odložil lopatu a mává');
});

test('pózy s lopatou se po načtení profesí spočítají po kouscích v dalších úlohách', () => {
  assert.ok(installProfessionModel(rb));
  const queue = [];
  const defer = (next) => queue.push(next);
  assert.equal(warmShovelPoses({ roadworksLayouts: [] }, defer), 0, 'bez míst nic');
  assert.equal(queue.length, 0);
  assert.equal(warmShovelPoses({ roadworksLayouts: [{}] }, defer), PROFESSION_ROLES.delnik.length);
  let tasks = 0;
  while (queue.length) {
    queue.shift()();
    tasks++;
  }
  assert.ok(tasks > PROFESSION_ROLES.delnik.length, `${tasks} úloh`);
  for (const id of PROFESSION_ROLES.delnik) assert.equal(professionTuning(id).prepareShovel(), true, id);
  installProfessionModel(null);
  assert.equal(professionTuning('delnik1'), null);
});
