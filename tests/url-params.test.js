import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

// Adresu stránky čte jen config.js (sdílené PARAMS). Výjimky mají zdůvodnění: daylight.js a data.js
// čtou adresu při každém volání, protože zkoušky ji mezi voláními mění (withBrowserSearch).
const ALLOWED = new Map([
  ['src/config.js', 'sdílené PARAMS'],
  ['src/world/daylight.js', 'pageLook() sleduje adresu při každém volání'],
  ['src/data.js', 'searchParam() a loadStructureCore(search) čtou adresu při volání'],
]);

async function sources(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await sources(path)));
    else if (entry.name.endsWith('.js')) files.push(path);
  }
  return files;
}

test('zdrojové soubory nevytvářejí vlastní URLSearchParams, když stačí sdílené PARAMS', async () => {
  const offenders = [];
  for (const file of await sources('src')) {
    if (ALLOWED.has(file)) continue;
    if ((await readFile(file, 'utf8')).includes('new URLSearchParams')) offenders.push(file);
  }
  assert.deepEqual(offenders, [], 'použij PARAMS z config.js');
});

test('výjimky ze sdíleného PARAMS pořád existují, jinak se mají ze seznamu odstranit', async () => {
  for (const file of ALLOWED.keys()) {
    assert.ok((await readFile(file, 'utf8')).includes('URLSearchParams'), file);
  }
});
