// Nahraje typické situace jednu po druhé a změří jejich hlasitost: vlastní auto při 50 km/h,
// projíždějící auto 6 m od postavy, tramvaj 8 m od postavy, náraz, klakson, hlášení zastávky,
// město ve dne a odměnu. Výsledek porovná s cílovou tabulkou MIX_TARGETS.
// Použití: node tools/zvuky/zaznam_mixu.mjs [adresa] --output=data-raw/zvuky/mix-po
import { MIX_TARGETS } from '../../src/game/sound-mix.js';
import { balanceReport, situationLevel } from './hlasitost.mjs';
import { wavFile } from './wav.mjs';
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const output = args.find((arg) => arg.startsWith('--output='))?.slice(9) ?? 'data-raw/zvuky/mix';
const url = new URL(args.find((arg) => !arg.startsWith('--')) || 'http://127.0.0.1:4173/');
for (const [key, value] of Object.entries({ debug: '', seed: '1729', shadows: '0', quality: 'low' }))
  url.searchParams.set(key, value);

// [název, délka v s, druh měření]
export const SCENES = [
  ['vlastni-auto', 5, 'plynule'],
  ['projizdejici-auto', 6, 'udalost'],
  ['tramvaj', 6, 'udalost'],
  ['naraz', 3, 'udalost'],
  ['klakson', 2.5, 'udalost'],
  ['hlaseni', 4, 'udalost'],
  ['mesto', 5, 'plynule'],
  ['odmena', 2.5, 'udalost'],
];

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url.href);
  await page.waitForFunction(() => window.__ready, null, { timeout: 180_000 });
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.waitForFunction(() => window.__game.audio.ctx?.state === 'running');
  await page.waitForFunction(() => {
    const audio = window.__game.audio;
    return (
      (audio.samplesReady && audio.effectsReady && audio.transitReady && audio.ambienceReady) || audio.carSamples.failed
    );
  });
  const result = await page.evaluate(async (scenes) => {
    const game = window.__game,
      audio = game.audio,
      ctx = audio.ctx,
      world = game.world;
    window.__freeze(true);
    game.vehicles.spawnTimer = 100_000;
    game.peds.timer = 100_000;
    for (const car of [...game.vehicles.cars]) game.vehicles.remove(car);
    for (const v of [...game.transit.vehicles]) game.transit._dispose(v);
    game.transit.vehicles = [];
    game.helis = [];
    window.__setClock(null, 12);
    const p = game.player;
    const makeCar = () => ({
      x: p.x,
      y: p.y,
      z: p.z,
      speed: 14,
      mode: 'ai',
      health: 100,
      dead: false,
      rpm: 2600,
      gear: 3,
      engineLoad: 0.5,
      skid: 0,
      type: { id: 'hatch' },
    });
    const tram = {
      x: 0,
      y: p.y,
      z: p.z + 8,
      v: 11,
      visible: true,
      isTram: true,
      isTatra: true,
      route: { type: 'tram' },
    };
    const speech = await audio.announcements.clip('Adelova');
    const mode = game.mode,
      focus = game.focus;
    const setup = {
      'vlastni-auto': () => {
        const car = makeCar();
        game.vehicles.cars = [car];
        game.car = car;
        game.mode = 'car';
        game.focus = car;
        // Bez zvuku startování: měří se jen jízda.
        audio.lastCar = car;
      },
      'projizdejici-auto': () => {
        game.mode = mode;
        game.focus = focus;
        game.car = null;
        // Bez zvuku vypnutí motoru po vystoupení.
        audio.lastCar = null;
        game.vehicles.cars = [makeCar()];
      },
      tramvaj: () => (game.transit.vehicles = [tram]),
      naraz: () => audio.crash(10, { x: p.x + 5, y: p.y, z: p.z }),
      klakson: () => audio.horn({ x: p.x + 6, y: p.y, z: p.z }),
      hlaseni: () => {
        const v = { x: p.x + 5, y: p.y, z: p.z, visible: true, doorsOpen: true, route: { type: 'tram' } };
        if (speech) audio.effect('speech', v, 1, speech, 'Adelova');
      },
      mesto: () => {},
      odmena: () => audio.coin(),
    };
    const tick = {
      'projizdejici-auto': (t) => {
        const car = game.vehicles.cars[0];
        car.x = p.x - 42 + 14 * t;
        car.z = p.z + 6;
        car.y = world.heightAt(car.x, car.z);
      },
      tramvaj: (t) => (tram.x = p.x - 33 + 11 * t),
    };
    const tap = ctx.createScriptProcessor(4096, 2, 1);
    const chunks = [];
    tap.onaudioprocess = (event) => {
      const left = event.inputBuffer.getChannelData(0),
        right = event.inputBuffer.getChannelData(1);
      const mono = new Float32Array(left.length);
      for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;
      chunks.push(mono);
    };
    const sink = ctx.createGain();
    sink.gain.value = 0;
    // Na hlavní hlasitosti před kompresorem. Podklad města hraje i v ostatních situacích jako ve hře.
    audio.master.connect(tap).connect(sink).connect(ctx.destination);
    const bounds = [];
    let startSample = 0;
    const times = [];
    for (const [name, seconds] of scenes) {
      audio.resetWorld();
      game.vehicles.cars = [];
      game.transit.vehicles = [];
      await new Promise((resolve) => setTimeout(resolve, 400));
      const from = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      setup[name]();
      const start = performance.now();
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        const t = (performance.now() - start) / 1000;
        if (t >= seconds) break;
        tick[name]?.(t);
        const before = performance.now();
        audio.timer = 0;
        audio.update(1 / 60);
        times.push(performance.now() - before);
      }
      const to = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      bounds.push([name, from, to]);
      startSample = to;
    }
    game.mode = mode;
    game.focus = focus;
    game.car = null;
    game.vehicles.cars = [];
    game.transit.vehicles = [];
    audio.resetWorld();
    tap.disconnect();
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const pcm = new Int16Array(length);
    let offset = 0;
    for (const chunk of chunks)
      for (let i = 0; i < chunk.length; i++) pcm[offset++] = Math.max(-1, Math.min(1, chunk[i])) * 32767;
    let binary = '';
    const bytes = new Uint8Array(pcm.buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    times.sort((a, b) => a - b);
    return {
      sampleRate: ctx.sampleRate,
      pcm: btoa(binary),
      bounds,
      recorded: audio.samplesReady && audio.effectsReady && audio.transitReady && audio.ambienceReady,
      speech: Boolean(speech),
      startSample,
      updateMs: { mean: times.reduce((a, b) => a + b, 0) / times.length, p95: times[Math.floor(times.length * 0.95)] },
    };
  }, SCENES);
  await mkdir(dirname(output), { recursive: true });
  const pcm = new Int16Array(new Uint8Array(Buffer.from(result.pcm, 'base64')).buffer);
  await writeFile(output + '.wav', wavFile(pcm, result.sampleRate));
  const float = Float32Array.from(pcm, (v) => v / 32767);
  const levels = {};
  for (const [name, from, to] of result.bounds) {
    const kind = SCENES.find(([scene]) => scene === name)[2];
    levels[name] =
      Math.round(
        situationLevel(float, result.sampleRate, from / result.sampleRate, to / result.sampleRate, kind) * 10,
      ) / 10;
  }
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    output + '.wav',
    '-lavfi',
    'showspectrumpic=s=1200x400:legend=1:scale=log:stop=8000',
    '-q:v',
    '4',
    output + '.jpg',
  ]);
  const report = {
    url: url.href,
    recorded: result.recorded,
    speech: result.speech,
    levels,
    balance: balanceReport(levels, MIX_TARGETS),
    bounds: result.bounds.map(([name, from, to]) => [
      name,
      Math.round((from / result.sampleRate) * 100) / 100,
      Math.round((to / result.sampleRate) * 100) / 100,
    ]),
    updateMs: result.updateMs,
    errors,
  };
  await writeFile(output + '.json', JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report, null, 1));
} finally {
  await browser.close();
}
