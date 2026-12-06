import { defineConfig } from 'vite';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Soubory ze složky public/, které patří jen k vývoji, do nasazené hry nepatří.
// Zůstávají v gitu a při `npm run dev` se dál nabízejí; sestavení do dist/ je vynechá.
export function bezVyvojovychPodkladu() {
  let out = '';
  return {
    name: 'bez-vyvojovych-podkladu',
    apply: 'build',
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    generateBundle(options, bundle) {
      for (const message of prilisVelkeBalicky(bundle)) this.warn(message);
    },
    closeBundle() {
      // Otisky souborů jsou zabudované v JavaScriptu (src/world/graphic-asset.js), za běhu se nestahují.
      rmSync(join(out, 'graphics-manifest.json'), { force: true });
      // Balík kandidátů (3,8 MB) potřebuje jen zvuková zkušebna při vývoji. Bez záznamu v seznamu
      // ho zkušebna přeskočí a ukáže nápovědu místo chyby při stahování.
      rmSync(join(out, 'audio/auta/kandidati.mp3'), { force: true });
      const index = join(out, 'audio/auta/index.json');
      if (!existsSync(index)) return;
      const manifest = JSON.parse(readFileSync(index, 'utf8'));
      if (delete manifest.kandidati) writeFileSync(index, JSON.stringify(manifest, null, 1) + '\n');
    },
  };
}

// Knihovny three.js a Jolt jsou samy o sobě velké a dál se nedělí. Vlastní kód hry hlídáme zvlášť,
// aby se nevrátil do jediného obřího balíku. Dnes má balík hry 1,34 MB.
export const VLASTNI_BALIK_MAX = 1_600_000;
const KNIHOVNI_BALIKY = /^(three|jolt-physics)/;

export function prilisVelkeBalicky(bundle, limit = VLASTNI_BALIK_MAX) {
  const zpravy = [];
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk' || KNIHOVNI_BALIKY.test(chunk.name)) continue;
    const bytes = Buffer.byteLength(chunk.code);
    if (bytes > limit) zpravy.push(`Balík ${chunk.fileName} má ${bytes} bajtů, nejvíc smí mít ${limit}.`);
  }
  return zpravy;
}

// base './' = hra funguje na jakékoli adrese (Vercel, GitHub Pages, podsložka)
// zvuky.html je zvuková zkušebna pro porovnání zvuků aut (E96).
export default defineConfig({
  base: './',
  plugins: [bezVyvojovychPodkladu()],
  build: {
    manifest: true,
    // Největší je knihovna Jolt (3,6 MB v jednom souboru). Vlastní balíky hlídá prilisVelkeBalicky.
    chunkSizeWarningLimit: 3700,
    rolldownOptions: {
      input: { main: 'index.html', zvuky: 'zvuky.html' },
      output: {
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }],
        },
      },
    },
  },
});
