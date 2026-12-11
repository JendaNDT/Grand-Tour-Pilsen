// Přehraje v pevném pořadí jednorázové zvuky (nárazy, rozbíjení, klakson, dveře, šplouchnutí)
// tři metry vpravo od postavy a nahraje je.
// Použití: node tools/zvuky/zaznam_efektu.mjs [adresa] --output=data-raw/zvuky/efekty-po
// S volbou --niceni přehraje zvuky ničení z E142 (okno, světlo, praskání, dopad dílu, vzplanutí, oheň),
// s volbou --plech skřípění a drhnutí plechu a promáčknutí MHD z E143.
// Výstup: <output>.wav (mono, 16 bit), <output>.json (pořadí a časy) a <output>.jpg (spektrogram).
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { wavFile } from './wav.mjs';
import { webgpuFlags } from '../../tests/e2e/browser-flags.js';

const args = process.argv.slice(2);
const output = args.find((arg) => arg.startsWith('--output='))?.slice(9) ?? 'data-raw/zvuky/efekty';
const scraping = args.includes('--plech');
const destruction = scraping || args.includes('--niceni');
const url = new URL(args.find((arg) => !arg.startsWith('--')) || 'http://127.0.0.1:4173/');
for (const [key, value] of Object.entries({ debug: '', seed: '1729', shadows: '0', quality: 'low' }))
  url.searchParams.set(key, value);

// [čas v s, metoda GameAudio, síla nebo materiál]
export const EFFECT_PLAN = [
  [0.5, 'crash', 3],
  [2.0, 'crash', 10],
  [3.5, 'crash', 20],
  [5.5, 'crash', 10],
  [7.0, 'metal', 8],
  [8.5, 'metal', 18],
  [10.0, 'glass', 10],
  [11.5, 'stone', 12],
  [13.0, 'ped', 5],
  [14.5, 'fall', 8],
  [16.0, 'splash', 1],
  [17.5, 'horn', 1],
  [19.0, 'horn', 1],
  [20.5, 'door', 1],
  [22.0, 'door', 1],
];
// Zvuky ničení (E142): [čas v s, druh, síla]. „ohen“ je hořící vrak, síla 1 plný oheň, 0,4 doutnání.
export const DESTRUCTION_PLAN = [
  [0.5, 'okno', 6],
  [2.5, 'okno', 24],
  [4.5, 'svetlo', 5],
  [6.0, 'praskani', 0.6],
  [7.5, 'dil', 0.2],
  [9.0, 'dil', 0.9],
  [11.0, 'vzplanuti', 1],
  [11.5, 'ohen', 1],
  [18.0, 'ohen', 0.4],
  [22.0, 'ohen', 0],
];
// Skřípění plechu (E143): [čas v s, druh, hlasitost dření 0–1 nebo síla promáčknutí]. Hlasitost 0
// ukončí dotyk, smyčka pak dozní. Hlasitost 0,27 odpovídá dření 2 m/s, 0,64 dření 7 m/s, 1 od 12 m/s.
export const SCRAPE_PLAN = [
  [0.5, 'skripani', 0.27],
  [2.0, 'skripani', 0.64],
  [3.5, 'skripani', 1],
  [5.0, 'skripani', 0],
  [6.0, 'drhnuti', 0.27],
  [7.5, 'drhnuti', 0.64],
  [9.0, 'drhnuti', 1],
  [10.5, 'drhnuti', 0],
  [11.5, 'plech', 0.12],
  [13.0, 'plech', 0.48],
  [14.5, 'plech', 0.8],
  [16.0, 'plech', 1],
];
const SECONDS = scraping ? 18 : 24;

// Hra běží jen přes WebGPU (od 1. 12. 2026), prohlížeč dostane stejné příznaky jako testy.
// Jako testy běží s oknem (na serveru přes xvfb-run), bez okna adaptér WebGPU zaniká.
const browser = await chromium.launch({
  channel: 'chromium',
  headless: !process.env.DISPLAY,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args: webgpuFlags,
});
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url.href);
  const start = await page.waitForFunction(
    () => {
      const message = document.getElementById('loadtext')?.textContent ?? '';
      return window.__ready || (message.startsWith('Hru se nepodařilo spustit') && message);
    },
    null,
    { timeout: 180_000 },
  );
  const status = await start.jsonValue();
  if (status !== true) throw new Error(status);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  await page.waitForFunction(() => window.__game.audio.ctx?.state === 'running');
  await page.waitForFunction((needDestruction) => {
    const audio = window.__game.audio;
    return (audio.effectsReady || audio.effectSamples.failed) && (!needDestruction || audio.destructionReady);
  }, destruction);
  const result = await page.evaluate(
    async ({ plan, seconds, destruction, scraping }) => {
      const game = window.__game,
        audio = game.audio,
        ctx = audio.ctx;
      window.__freeze(true);
      game.vehicles.spawnTimer = 100_000;
      game.peds.timer = 100_000;
      for (const car of [...game.vehicles.cars]) game.vehicles.remove(car);
      audio.resetWorld();
      // Ukázka zvuků ničení: ruch města ztlumit, aby bylo slyšet jen ničení a oheň.
      if (destruction) audio.setVolume('prostredi', 0);
      const p = game.player;
      // Zdroj tři metry vpravo od pohledu kamery, aby zvuk nebyl tlumený jako vlastní auto.
      const source = () => ({ x: p.x + Math.cos(game.camYaw) * -3, y: p.y, z: p.z + Math.sin(game.camYaw) * 3 });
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
      audio.master.connect(tap).connect(sink).connect(ctx.destination);
      // Vrak pro smyčku ohně: zvuk čte jen polohu, zdraví a dobu hoření.
      const wreck = { x: 0, y: 0, z: 0, health: 0, burn: 0, speed: 0, mode: 'parked', type: { h: 1.4 } };
      // Auto, které se otírá (E143): hlášení dření se opakuje každou aktualizaci jako z fyziky.
      const scraper = { x: 0, y: 0, z: 0, health: 100, speed: 0, mode: 'parked', type: { h: 1.4 } };
      const rubbing = { scrape: 0, grind: 0 };
      const start = performance.now();
      const times = [];
      let next = 0;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        const t = (performance.now() - start) / 1000;
        if (t >= seconds) break;
        while (next < plan.length && plan[next][0] <= t) {
          const [, kind, value] = plan[next++];
          const before = performance.now();
          if (kind === 'okno' || kind === 'svetlo') audio.glassBreak(source(), value, kind === 'svetlo');
          else if (kind === 'praskani' || kind === 'dil' || kind === 'vzplanuti' || kind === 'plech')
            audio.effect(kind, source(), value);
          else if (kind === 'skripani' || kind === 'drhnuti') {
            rubbing[kind === 'skripani' ? 'scrape' : 'grind'] = value;
            Object.assign(scraper, source());
            if (!game.vehicles.cars.includes(scraper)) game.vehicles.cars.push(scraper);
          } else if (kind === 'ohen') {
            // Hořící vrak vedle posluchače: doba od zničení podle požadované hlasitosti ohně.
            wreck.burn = value >= 1 ? 13 : value > 0 ? 53 + 60 * (1 - value / 0.4) : 1000;
            Object.assign(wreck, source());
            if (!game.vehicles.cars.includes(wreck)) game.vehicles.cars.push(wreck);
          } else if (kind === 'crash') audio.crash(value, source());
          else if (kind === 'metal' || kind === 'glass' || kind === 'stone') audio.crash(value, source(), kind);
          else if (kind === 'ped') audio.crash(value, source(), 'body');
          else if (kind === 'fall') audio.crash(value, source(), 'fall');
          else audio[kind](source());
          times.push(performance.now() - before);
        }
        for (const [kind, level] of Object.entries(rubbing)) {
          if (!(level > 0)) continue;
          const sounds = (scraper.scrapeSound ??= {});
          const rub = (sounds[kind] ??= { ...source(), level: 0, env: 0 });
          rub.level = Math.max(rub.level, level);
        }
        // Dření dozní v reálném čase: zvuk se aktualizuje jako ve hře po 75 ms.
        if (scraping) audio.update(0.01);
        else {
          audio.timer = 0;
          audio.update(1 / 60);
        }
      }
      tap.disconnect();
      for (const helper of [wreck, scraper]) {
        const index = game.vehicles.cars.indexOf(helper);
        if (index >= 0) game.vehicles.cars.splice(index, 1);
      }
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
        recorded: audio.effectsReady,
        effectMs: { mean: times.reduce((a, b) => a + b, 0) / times.length, max: times.at(-1) },
      };
    },
    {
      plan: scraping ? SCRAPE_PLAN : destruction ? DESTRUCTION_PLAN : EFFECT_PLAN,
      seconds: SECONDS,
      destruction,
      scraping,
    },
  );
  await mkdir(dirname(output), { recursive: true });
  const pcm = new Int16Array(new Uint8Array(Buffer.from(result.pcm, 'base64')).buffer);
  await writeFile(output + '.wav', wavFile(pcm, result.sampleRate));
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    output + '.wav',
    '-lavfi',
    'showspectrumpic=s=1200x400:legend=1:scale=log:stop=12000',
    '-q:v',
    '4',
    output + '.jpg',
  ]);
  const plan = scraping ? SCRAPE_PLAN : destruction ? DESTRUCTION_PLAN : EFFECT_PLAN;
  const report = { url: url.href, recorded: result.recorded, effectMs: result.effectMs, plan, errors };
  await writeFile(output + '.json', JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ ...report, plan: undefined }, null, 1));
} finally {
  await browser.close();
}
