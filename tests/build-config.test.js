import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bezVyvojovychPodkladu, prilisVelkeBalicky, VLASTNI_BALIK_MAX } from '../vite.config.js';

function falesnaSlozka() {
  const root = mkdtempSync(join(tmpdir(), 'plzen-dist-'));
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'audio/auta'), { recursive: true });
  writeFileSync(join(dist, 'graphics-manifest.json'), '{}');
  writeFileSync(join(dist, 'audio/auta/kandidati.mp3'), 'zvuk');
  writeFileSync(join(dist, 'audio/auta/auta.mp3'), 'zvuk');
  writeFileSync(
    join(dist, 'audio/auta/index.json'),
    JSON.stringify({ zdroje: { a: 1 }, auta: { soubor: 'auta.mp3' }, kandidati: { soubor: 'kandidati.mp3' } }),
  );
  return { root, dist };
}

function pripravPlugin(root) {
  const plugin = bezVyvojovychPodkladu();
  plugin.configResolved({ root, build: { outDir: 'dist' } });
  return plugin;
}

test('sestavení vynechá otisky grafiky i balík kandidátů, ostatní zvuky nechá', () => {
  const { root, dist } = falesnaSlozka();
  try {
    pripravPlugin(root).closeBundle();
    assert.equal(existsSync(join(dist, 'graphics-manifest.json')), false);
    assert.equal(existsSync(join(dist, 'audio/auta/kandidati.mp3')), false);
    assert.equal(existsSync(join(dist, 'audio/auta/auta.mp3')), true);
    const index = JSON.parse(readFileSync(join(dist, 'audio/auta/index.json'), 'utf8'));
    assert.deepEqual(Object.keys(index), ['zdroje', 'auta']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('vynechání podkladů jde zopakovat a nespadne bez seznamu zvuků', () => {
  const { root, dist } = falesnaSlozka();
  try {
    const plugin = pripravPlugin(root);
    plugin.closeBundle();
    assert.doesNotThrow(() => plugin.closeBundle());
    rmSync(join(dist, 'audio/auta/index.json'));
    assert.doesNotThrow(() => plugin.closeBundle());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('zdrojové soubory zůstávají v repozitáři, aby je vývojová verze dál nabízela', () => {
  assert.equal(existsSync(new URL('../public/graphics-manifest.json', import.meta.url)), true);
  assert.equal(existsSync(new URL('../public/audio/auta/kandidati.mp3', import.meta.url)), true);
  const index = JSON.parse(readFileSync(new URL('../public/audio/auta/index.json', import.meta.url), 'utf8'));
  assert.ok(index.kandidati);
});

test('hlídání velikosti: velký balík hry se ohlásí, knihovny a podklady ne', () => {
  const chunk = (name, bytes) => ({ type: 'chunk', name, fileName: `assets/${name}.js`, code: 'x'.repeat(bytes) });
  const bundle = {
    a: chunk('main', VLASTNI_BALIK_MAX + 1),
    b: chunk('three', VLASTNI_BALIK_MAX * 3),
    c: chunk('jolt-physics.wasm-compat', VLASTNI_BALIK_MAX * 4),
    d: { type: 'asset', fileName: 'assets/velky.svg', source: 'x'.repeat(VLASTNI_BALIK_MAX * 2) },
    e: chunk('zvuky', 1000),
  };
  const zpravy = prilisVelkeBalicky(bundle);
  assert.equal(zpravy.length, 1);
  assert.match(zpravy[0], /assets\/main\.js/);
  assert.deepEqual(prilisVelkeBalicky({ e: bundle.e }), []);
});
