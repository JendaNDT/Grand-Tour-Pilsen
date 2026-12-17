// Přepínače a náhrady pracovních míst (E146, krok 7): ?prace=0 je hra z E145, ?profese=0 a chyba
// načtení profesí nechají místa bez dělníků, uložená hra se nemění.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { applyQualityProfile } from '../src/config.js';
import { loadProfessionModel } from '../src/data.js';
import { MH_MODEL_URL, mhModelParts } from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import { PROFESSION_MODEL_URL } from '../src/entities/character-profession.js';
import { installCharacterModel, installProfessionModel, professionsActive } from '../src/entities/models.js';
import { PedManager } from '../src/entities/player.js';
import { startProfessions } from '../src/game/professions.js';
import { randomDebug } from '../src/game/random.js';
import { initRoadworks } from '../src/game/roadworks-setup.js';
import { ROADWORKS_SITES } from '../src/game/roadworks-sites.js';
import { buildSave } from '../src/game/save-snapshot.js';
import { parseSave } from '../src/game/save-data.js';
import { loadJolt } from '../src/physics/jolt.js';
import { PhysicsWorld } from '../src/physics/world.js';
import { worldFixture } from './helpers/world-fixture.js';

const Jolt = await loadJolt();
const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const MONDAY = 4; // 5. 1. 1970

const params = (query) => new URLSearchParams(query);

/** Stav, který start hry ovlivní: scéna, díry v trávě a tělesa Jolt. */
function footprint(game, physics) {
  return {
    scene: game.scene.children.length,
    grassHoles: game.world.grassHoles?.length ?? 0,
    bodies: physics.system.GetNumBodies(),
  };
}

test('?prace=0 nepřidá nic: žádné místo, vybavení, díra v trávě, překážka ani těleso', async () => {
  const world = await worldFixture();
  const physics = new PhysicsWorld(Jolt);
  const game = { world, scene: new THREE.Scene() };
  const before = footprint(game, physics);
  const obstacleCalls = [];
  const addObstacles = world.addObstacles;
  world.addObstacles = (list) => (obstacleCalls.push(list.length), addObstacles.call(world, list));
  try {
    assert.equal(initRoadworks(game, physics, params('prace=0'), 'ultra'), null);
  } finally {
    world.addObstacles = addObstacles;
  }
  assert.equal(game.roadworksMode, 'vypnuto');
  assert.deepEqual(game.roadworksLayouts, []);
  assert.equal(game.roadworksView, null);
  assert.equal(game.roadworksBodies, null);
  assert.deepEqual(footprint(game, physics), before);
  assert.equal(world.grassHoles, undefined, 'tráva jako v E145');
  assert.deepEqual(obstacleCalls, [], 'chodci mají stejné překážky jako v E145');
});

test('výchozí hra a ?profese=0 mají vybavení všech míst; ?prace=vzdy jen přepne pracovní dobu', async () => {
  const world = await worldFixture();
  for (const [query, mode] of [
    ['', 'zapnuto'],
    ['profese=0', 'zapnuto'],
    ['prace=vzdy', 'vzdy'],
  ]) {
    const physics = new PhysicsWorld(Jolt);
    const game = { world, scene: new THREE.Scene() };
    const bodies = initRoadworks(game, physics, params(query), 'high');
    assert.equal(game.roadworksMode, mode, query);
    assert.equal(game.roadworksLayouts.length, ROADWORKS_SITES.length, query);
    assert.ok(game.roadworksView && game.scene.children.length > 0, query);
    assert.equal(bodies, game.roadworksBodies);
    assert.ok(world.grassHoles.length >= ROADWORKS_SITES.length, query);
    // tělesa vznikají až s dlaždicí (TileColliders), při startu žádné
    assert.equal(physics.system.GetNumBodies(), 0, query);
  }
});

/** Chodci 60 s u místa na Lochotíně ve všední den v 10:00; vrací polohy a počet dělníků. */
async function walk(game, { models = true } = {}) {
  const world = await worldFixture();
  installCharacterModel(e137, mh, 'realisticka');
  assert.equal(installProfessionModel(models ? rb : null), models);
  applyQualityProfile('high');
  randomDebug.seed(146);
  const site = ROADWORKS_SITES.find((s) => s.id === 'lochotin');
  const player = { x: site.x + 40, z: site.z + 40 };
  const cam = { x: player.x + 5, z: player.z + 5, fx: 0.7, fz: 0.7 };
  Object.assign(game, {
    clock: { hour: 10, now: 0, day: MONDAY },
    trafficRhythm: { pedestrianWeight: () => 1 },
    transit: { vehicles: [], timetable: { stops: [] }, obstacles: [] },
    falls: { active: new Map(), enabled: false, start() {}, finish() {} },
  });
  const manager = new PedManager({ add() {}, remove() {} }, world, game);
  let workers = 0;
  for (let k = 0; k < 60 * 20; k++) {
    game.clock.now += 1 / 20;
    manager.update(1 / 20, player, cam, []);
    workers = Math.max(workers, manager.peds.filter((p) => p.worker).length);
  }
  const places = manager.peds.map((p) => [Math.round(p.x * 1000), Math.round(p.z * 1000)]);
  return { manager, workers, places };
}

test('?prace=0: chodci a policisté chodí stejně jako ve hře E145 bez pracovních míst', async () => {
  const e145 = await walk({});
  const off = await walk({ roadworksMode: 'vypnuto', roadworksLayouts: [] });
  assert.equal(off.workers, 0);
  assert.equal(off.manager.crew, undefined, 'dělníci se ani nezaloží');
  assert.ok(e145.places.length >= 10, `chodců ${e145.places.length}`);
  assert.deepEqual(off.places, e145.places);
  installCharacterModel(null);
});

test('chyba načtení profesí: bez chyby v konzoli, místa zůstanou bez dělníků', async () => {
  installCharacterModel(e137, mh, 'realisticka');
  installProfessionModel(null);
  const errors = [];
  const { error, warn } = console;
  console.error = (...args) => errors.push(args.join(' '));
  console.warn = () => {};
  const world = await worldFixture();
  const game = { world, roadworksLayouts: [{}] };
  try {
    const failing = () => loadProfessionModel(() => Promise.reject(new Error('výpadek sítě')), '/');
    assert.equal(await startProfessions(game, { mode: 'zapnuto', load: failing }), false);
  } finally {
    console.error = error;
    console.warn = warn;
  }
  assert.equal(game.professions.state, 'chyba');
  assert.equal(professionsActive(), false);
  assert.deepEqual(errors, []);
  // bez modelu profesí (stejně jako s ?profese=0) se dělníci nezaloží
  const none = await walk({ roadworksMode: 'zapnuto', roadworksLayouts: null }, { models: false });
  assert.equal(none.workers, 0);
  assert.equal(none.manager.crew, undefined);
  installCharacterModel(null);
});

test('uložená hra z E145 se načte a pracovní místa nepřidají žádný klíč', () => {
  for (const file of [
    'src/game/roadworks.js',
    'src/game/roadworks-sites.js',
    'src/game/roadworks-setup.js',
    'src/entities/roadworks-crew.js',
    'src/world/roadworks-view.js',
    'src/world/roadworks-props.js',
    'src/physics/roadworks-bodies.js',
  ])
    assert.ok(!/localStorage|SAVE_KEY|buildSave/.test(readFileSync(file, 'utf8')), file);
  const game = readFileSync('src/game/game.js', 'utf8');
  const writeSave = game.slice(
    game.indexOf('  _writeSave('),
    game.indexOf('localStorage', game.indexOf('  _writeSave(')),
  );
  for (const [file, text] of [
    ['src/game/save-snapshot.js', readFileSync('src/game/save-snapshot.js', 'utf8')],
    ['src/game/save-data.js', readFileSync('src/game/save-data.js', 'utf8')],
    ['Game._writeSave', writeSave],
  ])
    assert.ok(text.length > 200 && !/roadworks|prace|delnik|lopat/i.test(text), file);
  // uložení ve tvaru E145 (v2): načte se a znovu uloží se stejnými klíči
  const e145 = {
    v: 2,
    money: 1500,
    day: '2026-12-14',
    hour: 9.25,
    mode: 'foot',
    x: 120.5,
    z: -340.25,
    wanted: 1,
    landmarks: ['katedrala'],
    changes: {},
  };
  const loaded = parseSave(JSON.stringify(e145));
  assert.equal(loaded.money, 1500);
  assert.equal(loaded.wanted, 1);
  const again = buildSave({
    day: 20801,
    hour: 9.25,
    mode: 'foot',
    focus: { x: 120.5, z: -340.25, y: 0 },
    safe: { x: 120.5, z: -340.25 },
    landmarks: ['katedrala'],
    changes: {},
  });
  assert.ok(!Object.keys(again).some((key) => /prace|roadworks|delnik|lopat|kuzel/i.test(key)));
});
