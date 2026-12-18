// Přepínače a náhrady řidičů MHD a pošťáka (E147, krok 7): ?ridici=0 dává vozy jako v E146, ?postak=0
// chodce jako v E146, ?postak=vzdy pošťáka kdykoli, ?profese=0 a chyba načtení profesí vypnou řidiče,
// průhledné sklo kabiny i pošťáka bez chyby v konzoli a uložená hra se nemění.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { applyQualityProfile } from '../src/config.js';
import { loadProfessionModel } from '../src/data.js';
import { carModelParts } from '../src/entities/car-model.js';
import { MH_MODEL_URL, mhModelParts } from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import { PROFESSION_MODEL_URL, PROFESSION_ROLES } from '../src/entities/character-profession.js';
import {
  installCharacterModel,
  installProfessionModel,
  professionTuning,
  professionsActive,
} from '../src/entities/models.js';
import { PedManager } from '../src/entities/player.js';
import { TRANSIT_MODEL_URL } from '../src/entities/transit-model.js';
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
  transitDriversWanted,
} from '../src/entities/transit-models.js';
import { TransitDrivers } from '../src/entities/transit-drivers.js';
import { postMode } from '../src/game/post-round.js';
import { startProfessions } from '../src/game/professions.js';
import { randomDebug } from '../src/game/random.js';
import { ROADWORKS_SITES, roadworksLayout } from '../src/game/roadworks-sites.js';
import { buildSave } from '../src/game/save-snapshot.js';
import { parseSave } from '../src/game/save-data.js';
import { worldFixture } from './helpers/world-fixture.js';

const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const transit = carModelParts(readFileSync('public/' + TRANSIT_MODEL_URL));
const MONDAY = 4; // 5. 1. 1970
const params = (query) => (name) => new URLSearchParams(query).get(name);

const MAKERS = {
  'tram-predni': (inside) => makeTramSection(TRAM_SECTIONS[0], inside),
  'tram-stredni': (inside) => makeTramSection(TRAM_SECTIONS[1], inside),
  'tram-zadni': (inside) => makeTramSection(TRAM_SECTIONS[2], inside),
  tatra: (inside) => makeTatraCar(inside),
  bus: (inside) => makeSorBus(inside),
  trolejbus: (inside) => makeTrolleybus(inside),
};

// Sítě vozů v E146 (5a67946, změřeno stejnou funkcí describe): každé volání kreslení jako
// druh:materiál:trojúhelníky. Pořadí podle abecedy.
const S = 'MeshStandardNodeMaterial',
  B = 'MeshBasicMaterial';
const E146_GROUPS = {
  'tram-predni': {
    venku: [`dvere:${S}:232`, `jine:${B}:112`, `jine:${S}:2204`],
    lehka: [`dvere:${S}:64`, `jine:${B}:46`, `jine:${S}:708`],
    uvnitr: [`dvere:${S}:232`, `jine:${B}:132`, `jine:${S}:3128`, `okna:${B}:52`],
  },
  'tram-stredni': {
    venku: [`dvere:${S}:116`, `jine:${S}:1586`],
    lehka: [`dvere:${S}:32`, `jine:${S}:556`],
    uvnitr: [`dvere:${S}:116`, `jine:${B}:20`, `jine:${S}:2790`, `okna:${B}:72`],
  },
  'tram-zadni': {
    venku: [`dvere:${S}:232`, `jine:${B}:124`, `jine:${S}:2154`],
    lehka: [`dvere:${S}:64`, `jine:${B}:46`, `jine:${S}:708`],
    uvnitr: [`dvere:${S}:232`, `jine:${B}:144`, `jine:${S}:3078`, `okna:${B}:52`],
  },
  tatra: {
    venku: [`dvere:${S}:768`, `jine:${B}:110`, `jine:${S}:3924`],
    lehka: [`dvere:${S}:144`, `jine:${B}:42`, `jine:${S}:1506`],
    uvnitr: [`dvere:${S}:768`, `jine:${B}:130`, `jine:${S}:5536`, `okna:${B}:86`],
  },
  bus: {
    venku: [`dvere:${S}:636`, `jine:${B}:244`, `jine:${S}:3647`],
    lehka: [`dvere:${S}:144`, `jine:${B}:80`, `jine:${S}:1084`],
    uvnitr: [`dvere:${S}:636`, `jine:${B}:264`, `jine:${S}:4782`, `okna:${B}:80`],
  },
  trolejbus: {
    venku: [`dvere:${S}:468`, `jine:${B}:206`, `jine:${S}:4043`],
    lehka: [`dvere:${S}:108`, `jine:${B}:93`, `jine:${S}:1303`],
    uvnitr: [`dvere:${S}:468`, `jine:${B}:226`, `jine:${S}:5173`, `okna:${B}:74`],
  },
};
// Zapsané odchylky karoserie bez řidičů proti E146 (stav etapy, tests/transit-model.test.js): výřez čela
// Tatry (+26) a při svezení celé vnější sklo kabiny v karoserii (+20 tramvaj, +10 autobus a trolejbus).
const E147_SHELL = {
  'tatra/venku': 26,
  'tatra/uvnitr': 26,
  'tram-predni/uvnitr': 20,
  'tram-zadni/uvnitr': 20,
  'bus/uvnitr': 10,
  'trolejbus/uvnitr': 10,
};

const triangles = (g) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
const describe = (group) =>
  group.children
    .map(
      (c) =>
        (c.isInstancedMesh ? 'dvere' : c.material.transparent ? 'okna' : 'jine') +
        `:${c.material.type}:${triangles(c.geometry) * (c.isInstancedMesh ? c.count : 1)}`,
    )
    .sort();

/** Skupiny vozů (zvenku, v lehké úrovni a při svezení) s řidiči nebo bez nich. */
function groups(drivers) {
  const before = transitDriversOn();
  setTransitDrivers(drivers);
  assert.equal(installTransitModel(transit), true);
  try {
    const out = {};
    for (const [name, make] of Object.entries(MAKERS)) {
      const outside = make(false),
        light = make(false);
      setTransitLevel(light, 'lehka');
      out[name] = { venku: outside, lehka: light, uvnitr: make(true) };
    }
    return out;
  } finally {
    installTransitModel(null);
    setTransitDrivers(before);
  }
}

test('?ridici=0: vozy mají stejná volání kreslení, materiály a sítě jako v E146', () => {
  applyQualityProfile('high');
  assert.equal(transitDriversWanted(params('ridici=0')), false);
  const off = groups(false);
  for (const [name, levels] of Object.entries(E146_GROUPS))
    for (const [level, e146] of Object.entries(levels)) {
      const extra = E147_SHELL[`${name}/${level}`] ?? 0;
      const expected = e146
        .map((entry) => {
          const [kind, material, count] = entry.split(':');
          // karoserie je jediné neprůhledné volání s materiálem vozu
          return kind === 'jine' && material === S ? `${kind}:${material}:${Number(count) + extra}` : entry;
        })
        .sort();
      assert.deepEqual(describe(off[name][level]), expected, `${name} ${level}`);
      assert.equal(off[name][level].userData.transitModel.cabGlass ?? null, null, `${name} ${level}: sklo kabiny`);
    }
  // s řidiči přibude jen průhledné sklo kabiny zvenku u vozů s kabinou, lehká úroveň a svezení beze změny
  const on = groups(true);
  for (const name of Object.keys(MAKERS)) {
    const cab = name !== 'tram-stredni';
    assert.equal(on[name].venku.children.length, off[name].venku.children.length + (cab ? 1 : 0), name);
    // v lehké úrovni je sklo kabiny skryté: kreslí se stejně jako bez řidičů
    const visible = (group) => describe({ children: group.children.filter((c) => c.visible) });
    assert.deepEqual(visible(on[name].lehka), visible(off[name].lehka), name);
    assert.equal(on[name].uvnitr.children.length, off[name].uvnitr.children.length, name);
  }
});

/** Chodci 60 s u místa na Lochotíně v pondělí; vrací polohy chodců, pošťáka a správce. */
async function walk({ hour = 10, mode, stubPost = false, models = true } = {}) {
  const world = await worldFixture();
  installCharacterModel(e137, mh, 'realisticka');
  assert.equal(installProfessionModel(models ? rb : null), models);
  applyQualityProfile('high');
  // pózy s lopatou se počítají jen poprvé (pak se pamatují): všechny simulace začnou s hotovými
  if (models) for (const id of PROFESSION_ROLES.delnik) while (!professionTuning(id).prepareShovel());
  randomDebug.seed(147);
  const site = ROADWORKS_SITES.find((s) => s.id === 'lochotin');
  const player = { x: site.x + 40, z: site.z + 40 };
  const cam = { x: player.x + 5, z: player.z + 5, fx: 0.7, fz: 0.7 };
  const game = {
    clock: { hour, now: 0, day: MONDAY },
    roadworksMode: 'zapnuto',
    roadworksLayouts: ROADWORKS_SITES.map((s) => roadworksLayout(s, world)),
    postMode: mode,
    trafficRhythm: { pedestrianWeight: () => 1 },
    transit: { vehicles: [], timetable: { stops: [] }, obstacles: [] },
    falls: { active: new Map(), enabled: false, start() {}, finish() {} },
  };
  const manager = new PedManager({ add() {}, remove() {} }, world, game);
  // hra bez pošťáka (jako E146): správa chodců nemá komu přidělit místo
  if (stubPost) manager.post = { walker: null, wanted: 0, tick: () => 0, forget() {} };
  let posts = 0;
  for (let k = 0; k < 60 * 20; k++) {
    game.clock.now += 1 / 20;
    manager.update(1 / 20, player, cam, []);
    posts = Math.max(posts, manager.peds.filter((p) => p.postman).length);
  }
  const places = manager.peds.map((p) => [Math.round(p.x * 1000), Math.round(p.z * 1000), p.id]);
  // sdílený svět: chodci odejdou z přechodů, aby další simulace začínala stejně
  const left = { post: manager.post, workers: manager.peds.some((p) => p.worker) };
  while (manager.peds.length) manager.remove(manager.peds.length - 1);
  return { posts, places, ...left };
}

test('?postak=0: chodci, policisté a dělníci chodí stejně jako ve hře bez pošťáka (E146)', async () => {
  assert.equal(postMode(params('postak=0')), 'vypnuto');
  const e146 = await walk({ stubPost: true });
  const off = await walk({ mode: 'vypnuto' });
  const on = await walk({ mode: 'zapnuto' });
  assert.equal(off.posts, 0);
  assert.equal(on.posts, 1, 've výchozí hře pošťák přišel');
  assert.ok(e146.places.length >= 10, `chodců ${e146.places.length}`);
  assert.ok(e146.workers, 'dělníci u místa');
  assert.deepEqual(off.places, e146.places);
  assert.notDeepEqual(on.places, e146.places);
  // mimo dobu pošťáka (7:30) je výchozí hra stejná jako s ?postak=0
  const early = await walk({ hour: 7.5, mode: 'zapnuto' });
  const earlyOff = await walk({ hour: 7.5, mode: 'vypnuto' });
  assert.equal(early.posts, 0);
  assert.deepEqual(early.places, earlyOff.places);
  installCharacterModel(null);
});

test('?postak=vzdy ukáže pošťáka i mimo jeho dobu, s ostatními chodci jako jindy', async () => {
  assert.equal(postMode(params('postak=vzdy')), 'vzdy');
  assert.equal(postMode(params('')), 'zapnuto');
  const always = await walk({ hour: 7.5, mode: 'vzdy' });
  assert.equal(always.posts, 1);
  installCharacterModel(null);
});

test('?profese=0 vypne řidiče i pošťáka a sklo kabiny je neprůhledné jako v E146', async () => {
  const before = transitDriversOn();
  assert.equal(transitDriversWanted(params('profese=0')), false);
  installCharacterModel(e137, mh, 'realisticka');
  setTransitDrivers(true);
  const game = {};
  let loads = 0;
  try {
    const started = await startProfessions(game, { mode: 'vypnuto', load: async () => (loads++, rb) });
    assert.equal(started, false);
    assert.equal(loads, 0, 'model profesí se nestahuje');
    assert.equal(transitDriversOn(), false);
    assert.equal(professionsActive(), false);
    // vozy bez skla kabiny navíc: sklo zůstává v neprůhledné karoserii
    assert.equal(installTransitModel(transit), true);
    for (const make of Object.values(MAKERS)) {
      const group = make(false);
      assert.equal(group.userData.transitModel.cabGlass ?? null, null);
      assert.ok(!group.children.some((c) => c.material.transparent));
    }
    const v = { meshes: [makeSorBus(false)], visible: true, doorsOpen: false, event: { trip: { id: 'linka-30-1' } } };
    const drivers = new TransitDrivers({ game: null, vehicles: [v] });
    for (let i = 0; i < 12; i++) drivers.update(1 / 60, { x: 0, z: 0 });
    assert.equal(drivers.stats.count, 0, 'žádný řidič');
  } finally {
    installTransitModel(null);
    setTransitDrivers(before);
  }
  const none = await walk({ mode: 'zapnuto', models: false });
  assert.equal(none.posts, 0);
  assert.equal(none.post, undefined, 'pošťák se ani nezaloží');
  installCharacterModel(null);
});

test('chyba načtení profesí: bez chyby v konzoli, bez řidičů, průhledného skla a pošťáka', async () => {
  const before = transitDriversOn();
  installCharacterModel(e137, mh, 'realisticka');
  installProfessionModel(null);
  setTransitDrivers(true);
  const errors = [];
  const { error, warn } = console;
  console.error = (...args) => errors.push(args.join(' '));
  console.warn = () => {};
  const game = { roadworksLayouts: [] };
  try {
    const failing = () => loadProfessionModel(() => Promise.reject(new Error('výpadek sítě')), '/');
    assert.equal(await startProfessions(game, { mode: 'zapnuto', load: failing }), false);
    assert.equal(game.professions.state, 'chyba');
    assert.equal(professionsActive(), false);
    assert.equal(transitDriversOn(), false, 'sklo kabiny zůstane neprůhledné');
    assert.equal(installTransitModel(transit), true);
    assert.equal(makeTatraCar(false).userData.transitModel.cabGlass ?? null, null);
  } finally {
    console.error = error;
    console.warn = warn;
    installTransitModel(null);
    setTransitDrivers(before);
  }
  assert.deepEqual(errors, []);
  const none = await walk({ mode: 'zapnuto', models: false });
  assert.equal(none.posts, 0);
  installCharacterModel(null);
});

test('uložená hra z E146 se načte a řidiči ani pošťák nepřidají žádný klíč', () => {
  for (const file of [
    'src/game/post-round.js',
    'src/entities/post-walker.js',
    'src/game/transit-drivers.js',
    'src/entities/transit-drivers.js',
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
    assert.ok(text.length > 200 && !/postak|posta\b|ridic|driver|dorucov/i.test(text), file);
  // uložení ve tvaru E146 (v2): načte se a znovu uloží bez nových klíčů
  const e146 = {
    v: 2,
    money: 2400,
    day: '2026-12-17',
    hour: 10.5,
    mode: 'foot',
    x: -180.25,
    z: 410.5,
    wanted: 0,
    landmarks: ['katedrala', 'velka-synagoga'],
    changes: {},
  };
  const loaded = parseSave(JSON.stringify(e146));
  assert.equal(loaded.money, 2400);
  assert.equal(loaded.hour, 10.5);
  const again = buildSave({
    day: 20804,
    hour: 10.5,
    mode: 'foot',
    focus: { x: -180.25, z: 410.5, y: 0 },
    safe: { x: -180.25, z: 410.5 },
    landmarks: ['katedrala', 'velka-synagoga'],
    changes: {},
  });
  assert.ok(!Object.keys(again).some((key) => /postak|posta|ridic|driver|dorucov|kabina/i.test(key)));
});
