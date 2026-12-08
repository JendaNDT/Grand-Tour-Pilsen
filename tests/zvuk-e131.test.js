// Zvukové opravy etapy E131: sdílené stažení index.json, opakování po výpadku, povrch pod vozem
// podle OpenStreetMap, skupiny sirény a startu motoru a smyčky, které se při tichu zastaví.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AmbienceVoice, ambienceMix } from '../src/game/ambience.js';
import { GameAudio } from '../src/game/audio.js';
import { CarSamples, clearManifestCache, SampleCarVoice, wheelSurface } from '../src/game/car-sound.js';
import { IDLE_STOP, QuietLoop } from '../src/game/loops.js';
import {
  effectGroup,
  effectTrim,
  ENGINE_CLIP_GAIN,
  GROUP_BASE,
  regroupGain,
  SIREN_GAIN,
  VOICE_TRIM,
} from '../src/game/sound-mix.js';
import { ROAD_SURFACE } from '../src/world/road-surfaces.js';
import { SQUARE_PAVING } from '../src/world/start-area.js';

// Falešný zvukový kontext: pamatuje si, co se kam připojilo a které zdroje běží.
function param(value = 0) {
  return {
    value,
    target: undefined,
    setTargetAtTime(next) {
      this.target = next;
    },
    setValueAtTime() {},
  };
}

function fakeContext() {
  const sources = [];
  const node = (extra = {}) => {
    const self = {
      out: [],
      connect(target) {
        self.out.push(target);
        return target;
      },
      disconnect() {
        self.out.length = 0;
      },
      start() {
        self.running = true;
      },
      stop() {
        self.running = false;
        self.stopped = true;
      },
      gain: param(1),
      pan: param(0),
      frequency: param(0),
      playbackRate: param(1),
      Q: param(1),
      ...extra,
    };
    return self;
  };
  return {
    sources,
    currentTime: 0,
    createGain: () => node(),
    createBiquadFilter: () => node(),
    createStereoPanner: () => node(),
    createBufferSource() {
      const source = node();
      sources.push(source);
      return source;
    },
  };
}

const running = (ctx) => ctx.sources.filter((source) => source.running).length;

// Balík s jednou vrstvou od 1. do 2. sekundy.
const LAYER = { zacatek: 1, konec: 2 };
const DATA = { buffer: {}, offset: 0 };

function withFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  clearManifestCache();
  return () => {
    globalThis.fetch = original;
    clearManifestCache();
  };
}

const MANIFEST = Object.fromEntries(
  ['auta', 'efekty', 'mhd', 'prostredi', 'rozhrani'].map((pack) => [
    pack,
    { soubor: `${pack}.mp3`, znacka: 0.1, vrstvy: {}, jednorazove: {} },
  ]),
);

function audioContext() {
  return {
    async decodeAudioData() {
      return { getChannelData: () => new Float32Array(10), sampleRate: 44100 };
    },
  };
}

function packs(ctx) {
  return ['auta', 'efekty', 'mhd', 'prostredi', 'rozhrani'].map((pack) => new CarSamples(ctx, '/audio/auta/', pack));
}

test('balíky aut, efektů, MHD, prostředí a rozhraní stáhnou index.json jen jednou', async () => {
  const urls = [];
  const restore = withFetch(async (url) => {
    urls.push(url);
    return url.endsWith('index.json')
      ? { ok: true, json: async () => MANIFEST }
      : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  try {
    const all = packs(audioContext());
    const loaded = await Promise.all(all.map((samples) => samples.load()));
    assert.ok(loaded.every(Boolean));
    assert.equal(urls.filter((url) => url.endsWith('index.json')).length, 1);
    assert.equal(urls.filter((url) => url.endsWith('.mp3')).length, 5);
  } finally {
    restore();
  }
});

test('výpadek sítě: balík se po obnovení spojení načte při dalším pokusu a index.json se stáhne znovu jen jednou', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let online = false;
  let indexCalls = 0;
  const restore = withFetch(async (url) => {
    if (url.endsWith('index.json')) {
      indexCalls++;
      if (!online) throw new Error('bez připojení');
      return { ok: true, json: async () => MANIFEST };
    }
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  try {
    const all = packs(audioContext());
    assert.deepEqual(await Promise.all(all.map((samples) => samples.load())), [null, null, null, null, null]);
    assert.ok(all.every((samples) => samples.failed && !samples.data));
    assert.equal(indexCalls, 1, 'společný neúspěch jsou jediné stažení');

    online = true;
    for (const samples of all) assert.equal(samples.retry(), true);
    await Promise.all(all.map((samples) => samples.loading));
    assert.ok(all.every((samples) => samples.data && !samples.failed));
    assert.equal(indexCalls, 2);
    // Načtený balík se znovu nestahuje.
    assert.equal(all[0].retry(), false);
    assert.equal(await all[0].load(), all[0].data);
    assert.equal(indexCalls, 2);
  } finally {
    restore();
  }
});

test('opakování stahování je omezené a balík chybějící v indexu se nezkouší znovu', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  const restore = withFetch(async () => {
    calls++;
    throw new Error('bez připojení');
  });
  try {
    const samples = new CarSamples(audioContext(), '/audio/auta/', 'auta');
    await samples.load();
    let retries = 0;
    while (samples.retry()) {
      retries++;
      await samples.loading;
    }
    assert.equal(retries, 4);
    assert.equal(calls, 5);
  } finally {
    restore();
  }
  const missing = withFetch(async () => ({ ok: true, json: async () => ({ auta: MANIFEST.auta }) }));
  try {
    const samples = new CarSamples(audioContext(), '/audio/auta/', 'efekty');
    assert.equal(await samples.load(), null);
    assert.equal(samples.failed, true);
    assert.equal(samples.retry(), false);
  } finally {
    missing();
  }
});

test('povrch pro nahrávky kol: dlažba a kostky zní jako dlažba, beton jako asfalt, ostatní jako štěrk', () => {
  assert.equal(wheelSurface(ROAD_SURFACE.asfalt), 'asfalt');
  assert.equal(wheelSurface(ROAD_SURFACE.beton), 'asfalt');
  assert.equal(wheelSurface(ROAD_SURFACE.dlazba), 'dlazba');
  assert.equal(wheelSurface(ROAD_SURFACE.kostky), 'dlazba');
  assert.equal(wheelSurface(ROAD_SURFACE.drevo), 'dlazba');
  for (const kind of ['sterk', 'hlina', 'pisek', 'zpevneny', 'nezpevneny'])
    assert.equal(wheelSurface(ROAD_SURFACE[kind]), 'sterk', kind);
  assert.equal(wheelSurface(ROAD_SURFACE.trava), 'trava');
  assert.equal(wheelSurface(ROAD_SURFACE.neznamo), 'asfalt');
});

function surfaceAudio({ road = { road: 0, dist: 1 }, code = 0, cls = 5, soft = false } = {}) {
  const audio = Object.create(GameAudio.prototype);
  audio.roadPosition = {};
  audio.surfaceKind = 'asfalt';
  audio.game = {
    world: { r: { w: [7], cls: [cls] }, nearestRoad: () => road, roadSurface: () => code, isSoft: () => soft },
  };
  return audio;
}

test('roadSurface: dlážděná ulice mimo náměstí zní jako dlažba, asfaltová jako asfalt', () => {
  const away = { x: SQUARE_PAVING.east + 400, z: SQUARE_PAVING.south + 400 };
  const paved = surfaceAudio({ code: ROAD_SURFACE.kostky });
  assert.equal(paved.roadSurface(away), 'dlazba');
  assert.equal(paved.surfaceKind, 'dlazba');
  assert.equal(surfaceAudio({ code: ROAD_SURFACE.dlazba }).roadSurface(away), 'dlazba');
  assert.equal(surfaceAudio({ code: ROAD_SURFACE.asfalt }).roadSurface(away), 'asfalt');
  assert.equal(surfaceAudio({ code: ROAD_SURFACE.sterk, cls: 13 }).roadSurface(away), 'sterk');
});

test('roadSurface: bez údaje z mapy rozhodne druh silnice, mimo silnici tráva nebo štěrk, náměstí je vždy dlažba', () => {
  const away = { x: SQUARE_PAVING.east + 400, z: SQUARE_PAVING.south + 400 };
  assert.equal(surfaceAudio({ code: ROAD_SURFACE.neznamo, cls: 5 }).roadSurface(away), 'asfalt');
  const far = { road: 0, dist: 30 };
  assert.equal(surfaceAudio({ road: far, soft: true }).roadSurface(away), 'trava');
  assert.equal(surfaceAudio({ road: far, soft: false }).roadSurface(away), 'sterk');
  assert.equal(surfaceAudio({ road: null, soft: false }).roadSurface(away), 'sterk');
  const square = {
    x: (SQUARE_PAVING.west + SQUARE_PAVING.east) / 2,
    z: (SQUARE_PAVING.north + SQUARE_PAVING.south) / 2,
  };
  assert.equal(surfaceAudio({ code: ROAD_SURFACE.asfalt }).roadSurface(square), 'dlazba');
});

test('skupiny: start a vypnutí motoru patří do Vozidel, siréna do Efektů, hlasitost zůstává stejná', () => {
  assert.equal(effectGroup('engine'), 'vozidla');
  assert.equal(effectGroup('horn'), 'efekty');
  assert.equal(effectGroup('speech'), 'hlaseni');
  assert.equal(regroupGain('vozidla', 'vozidla'), 1);
  // Po přesunu zní zvuk při výchozích posuvnících stejně hlasitě jako dřív.
  assert.ok(Math.abs(ENGINE_CLIP_GAIN * GROUP_BASE.vozidla - 0.9 * GROUP_BASE.efekty) < 1e-12);
  assert.ok(Math.abs(SIREN_GAIN * GROUP_BASE.efekty - 0.32 * GROUP_BASE.vozidla) < 1e-12);
  assert.equal(effectTrim('horn'), VOICE_TRIM.klakson);
  assert.equal(effectTrim('horn-mhd'), VOICE_TRIM.klakson);
  assert.equal(effectTrim('door'), 1);
});

function playbackAudio() {
  const ctx = fakeContext();
  const groups = Object.fromEntries(
    ['vozidla', 'efekty', 'prostredi', 'hlaseni', 'rozhrani'].map((g) => [g, ctx.createGain()]),
  );
  const audio = Object.create(GameAudio.prototype);
  const player = { x: 300, y: 0, z: 300, speed: 6, health: 1, mode: 'player', type: { id: 'hatch' } };
  Object.assign(audio, {
    ctx,
    groups,
    muted: false,
    paused: false,
    mapPaused: false,
    loops: new Map(),
    effects: new Set(),
    pendingSpeech: new Map(),
    timer: 0,
    retryTimer: 15,
    spatial: true,
    roadPosition: {},
    surfaceKind: 'asfalt',
    lastCar: player,
    effectCount: 0,
    echo: { update() {} },
    water: { nearby() {} },
    forge: { x: 0, y: 0, z: 0 },
    ambience: null,
    ambienceSamples: { data: null },
    transitSamples: { data: null },
    carSamples: {
      data: {
        buffer: {},
        offset: 0,
        index: {
          vrstvy: {
            'bezny-zvenku-volnobeh': {
              druh: 'motor',
              profil: 'bezny',
              pohled: 'zvenku',
              otacky: 840,
              plyn: 'both',
              ...LAYER,
            },
            'bezny-zvenku-stredni': {
              druh: 'motor',
              profil: 'bezny',
              pohled: 'zvenku',
              otacky: 2600,
              plyn: 'on',
              ...LAYER,
            },
            'kola-asfalt': { druh: 'kola', povrch: 'asfalt', ...LAYER },
            'kola-dlazba': { druh: 'kola', povrch: 'dlazba', ...LAYER },
            'kola-sterk': { druh: 'kola', povrch: 'sterk', ...LAYER },
            piskani: { druh: 'piskani', ...LAYER },
            vitr: { druh: 'vitr', ...LAYER },
          },
          jednorazove: { 'bezny-start': { zacatek: 3, konec: 3.5 } },
        },
      },
      clip: () => ({ buffer: {}, offset: 3, duration: 0.5 }),
    },
    effectSamples: {
      data: {
        buffer: {},
        offset: 0,
        index: { vrstvy: { sirena: { druh: 'sirena', ...LAYER } }, jednorazove: {} },
      },
    },
    uiSamples: { data: null },
  });
  const make = (extra) => ({ x: 305, y: 0, z: 300, speed: 8, health: 1, type: { id: 'hatch' }, ...extra });
  const world = {
    tunnelAt: () => null,
    raycast: () => 1,
    nearestRoad: (x, z) => ({ road: x < 302 ? 0 : 1, dist: 1 }),
    r: { w: [7, 7], cls: [5, 5] },
    roadSurface: (i) => (i === 0 ? ROAD_SURFACE.kostky : ROAD_SURFACE.asfalt),
    isSoft: () => false,
  };
  const game = {
    car: player,
    focus: player,
    mode: 'car',
    camYaw: 0,
    camera: { position: { x: 300, y: 1.7, z: 300 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } },
    vehicles: { cars: [player] },
    transit: { vehicles: [] },
    helis: [],
    chunks: { heritage: {} },
    weather: { rain: 0 },
    env: { night: 0 },
    wanted: 0,
    world,
  };
  audio.game = game;
  return { audio, game, ctx, groups, player, make };
}

test('update: povrch kol se počítá jen pro vůz hráče a cizí auta ho nepřepisují', () => {
  const { audio, game, player, make } = playbackAudio();
  game.vehicles.cars.push(make({ mode: 'ai', x: 310 }), make({ mode: 'ai', x: 320 }), make({ mode: 'ai', x: 330 }));
  let calls = 0;
  const original = audio.roadSurface;
  audio.roadSurface = function (car) {
    calls++;
    assert.equal(car, player);
    return original.call(this, car);
  };
  audio.update(0.1);
  assert.equal(audio.loops.size, 4);
  assert.equal(calls, 1);
  assert.equal(audio.surfaceKind, 'dlazba', 'poslední cizí auto na asfaltu nesmí přepsat povrch hráče');
  assert.equal(audio.loops.get(player).own, true);
});

test('update: siréna hraje přes skupinu Efekty, motor přes Vozidla', () => {
  const { audio, game, groups, make } = playbackAudio();
  const police = make({ mode: 'police', x: 312 });
  game.vehicles.cars.push(police);
  game.wanted = 1;
  audio.update(0.1);
  const voice = audio.loops.get(police);
  assert.ok(voice.siren, 'siréna běží');
  assert.equal(voice.sirenChannel.gain.out[0], groups.efekty);
  assert.equal(voice.channel.gain.out[0], groups.vozidla);
  assert.equal(voice.siren.voice.gain.gain.target, SIREN_GAIN);
});

test('start motoru hráčova auta zní přes skupinu Vozidla', () => {
  const { audio, groups, player } = playbackAudio();
  audio.engineClip(player, 'start');
  const [effect] = [...audio.effects];
  assert.equal(effect.kind, 'engine');
  assert.equal(effect.channel.gain.out[0], groups.vozidla);
});

test('zvuková skupina klaksonu je Efekty a klakson je ztlumený stejně ve hře i ve zkušebně', () => {
  assert.equal(effectGroup('horn'), 'efekty');
  assert.equal(effectGroup('horn-mhd'), 'efekty');
  assert.ok(effectTrim('horn') < 1);
});

test('smyčka se spustí až při slyšitelné hlasitosti a po delším tichu se zastaví', () => {
  const ctx = fakeContext();
  const output = ctx.createGain();
  const loop = new QuietLoop(ctx, DATA, LAYER, output);
  loop.set(0, 0);
  assert.equal(ctx.sources.length, 0, 'ticho nespouští smyčku');
  loop.set(0.3, 1, 0.1, 1.1);
  assert.equal(running(ctx), 1);
  assert.equal(loop.voice.gain.gain.target, 0.3);
  assert.equal(loop.voice.source.playbackRate.target, 1.1);
  loop.set(0, 2);
  loop.set(0, 2 + IDLE_STOP - 0.1);
  assert.equal(running(ctx), 1, 'krátké ticho smyčku nezastaví');
  loop.set(0.3, 2 + IDLE_STOP - 0.05);
  loop.set(0, 3 + IDLE_STOP);
  loop.set(0, 3 + 2 * IDLE_STOP - 0.2);
  assert.equal(running(ctx), 1, 'slyšitelný úsek odmlčení vynuluje');
  loop.set(0, 3 + 2 * IDLE_STOP);
  assert.equal(running(ctx), 0);
  assert.equal(loop.running, false);
  loop.set(0.3, 20);
  assert.equal(running(ctx), 1, 'smyčka se po zastavení znovu rozběhne');
  assert.equal(ctx.sources.length, 2);
  loop.dispose();
  assert.equal(running(ctx), 0);
  loop.dispose();
});

test('prostředí: déšť za sucha neběží, po dešti se smyčky zastaví', () => {
  const ctx = fakeContext();
  const index = {
    vrstvy: {
      'mesto-den': { druh: 'mesto-den', ...LAYER },
      'mesto-den-2': { druh: 'mesto-den', ...LAYER },
      'mesto-noc': { druh: 'mesto-noc', ...LAYER },
      'dest-slaby': { druh: 'dest-slaby', ...LAYER },
      'dest-silny': { druh: 'dest-silny', ...LAYER },
    },
  };
  const voice = new AmbienceVoice(ctx, ctx.createGain(), { data: { ...DATA, index } });
  assert.equal(ctx.sources.length, 0, 'bez update nic neběží');
  voice.update(ambienceMix({ night: 0, rain: 0 }), 0);
  assert.equal(running(ctx), 1, 've dne za sucha jen město ve dne');
  voice.update(ambienceMix({ night: 0, rain: 0.25 }), 1);
  assert.equal(running(ctx), 3, 'město a oba deště (slabý déšť při silném mizí)');
  voice.update(ambienceMix({ night: 0, rain: 0 }), 2);
  voice.update(ambienceMix({ night: 0, rain: 0 }), 2 + IDLE_STOP);
  assert.equal(running(ctx), 1, 'déšť ustal, běží jen město');
  voice.dispose();
  assert.equal(running(ctx), 0);
});

test('vlastní auto spouští smyčky pneumatik podle povrchu a rychlosti, nepoužité nechá spát', () => {
  const ctx = fakeContext();
  const { carSamples } = playbackAudio().audio;
  const field = { pan: 0, lowpass: 15_000, gain: 1, distance: 1 };
  const voice = new SampleCarVoice(ctx, ctx.createGain(), carSamples, { typeId: 'hatch', own: true });
  const engineLoops = voice.engine.length;
  assert.equal(running(ctx), engineLoops, 'pneumatiky bez pohybu nehrají');
  voice.update({ speed: 15, power: 0.5, engine: true, surface: 'dlazba', skid: 0, gear: 2, rpm: 3000 }, field, ctx);
  assert.equal(voice.tires.dlazba.running, true);
  assert.equal(voice.tires.asfalt.running, false);
  assert.equal(voice.tires.sterk.running, false);
  assert.equal(voice.tires.piskani.running, false);
  assert.equal(running(ctx), engineLoops + 2, 'dlažba a vítr');
  assert.deepEqual(Object.keys(voice.tires).sort(), ['asfalt', 'dlazba', 'piskani', 'sterk', 'vitr']);
  voice.dispose();
  assert.equal(running(ctx), 0);
});
