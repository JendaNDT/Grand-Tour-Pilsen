import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

const places = [
  ['namesti', 0, 0],
  ['wilson', 202, 458],
  ['valik', 1886, 7423],
  ['rondel', -150, -846],
  ['klatovska', -540, 965],
  ['lochotin', -800, -1533],
  ['bory', -1215, 2771],
  ['sady', 36, 388],
  ['radbuza', 292, 633],
  ['rokycany', 15701, 461],
  ['dobriv', 22660, 3104],
  ['les', 11645, -690],
];
const directory = new URL('./otisk/', import.meta.url);

for (const quality of ['low', 'high']) {
  test('E93 – otisky dvanácti místních sad dlaždic · ' + quality, async ({ page }, info) => {
    await page.goto(gameUrl('/?debug&seed=1729&adapt=0&date=2026-11-09&hour=10&weather=clear&quality=' + quality));
    await waitForGame(page);
    await page.getByRole('button', { name: 'Hrát', exact: true }).click();
    await page.evaluate(() => window.__freeze(true));
    const golden = new URL('dlazdice.json', directory);
    const record = process.env.DLAZDICE_ZAPSAT === '1';
    const expected = record ? null : JSON.parse(await readFile(golden, 'utf8'))[quality];
    const actual = {};
    for (const [name, x, z] of places) {
      await test.step(name, async () => {
        await page.waitForFunction(
          ([x, z]) => {
            const { chunks, world } = window.__game;
            chunks.update(x, z, 620, 100, world.groundY(x, z));
            const halfTile = (world.maxX - world.minX) / world.cols / 2;
            // Chodníky a přesné výšky louží lamp se dopočítávají po částech podle rychlosti stroje (E148).
            const finished = (ch) =>
              Math.hypot(Math.max(0, Math.abs(ch.cx - x) - halfTile), Math.max(0, Math.abs(ch.cz - z) - halfTile)) >
                300 ||
              (!ch.sidewalkPending && !ch.lamps?.poolsPending);
            return (
              !chunks.pending &&
              !chunks.heritage.fetching &&
              !world.structures?.loading &&
              !chunks.orthophoto?.requests &&
              [...chunks.chunks.values()].every((ch) => !ch.cityData && finished(ch))
            );
          },
          [x, z],
          { polling: 25 },
        );
        const result = await page.evaluate(
          async ([x, z]) => {
            const { chunks, world } = window.__game;
            const halfTile = (world.maxX - world.minX) / world.cols / 2;
            const inside = [...chunks.chunks.values()]
              .filter(
                (ch) =>
                  Math.hypot(
                    Math.max(0, Math.abs(ch.cx - x) - halfTile),
                    Math.max(0, Math.abs(ch.cz - z) - halfTile),
                  ) <= 300,
              )
              .sort((a, b) => a.ci - b.ci);
            const data = {};
            for (const ch of inside) {
              const meshes = [];
              ch.group.traverse((object) => {
                if (object.isMesh) meshes.push(object);
              });
              const rows = [];
              for (const mesh of meshes) {
                const g = mesh.geometry,
                  buffers = [g.attributes.position, g.attributes.normal, g.attributes.uv, g.index];
                const digests = [];
                for (const attr of buffers) {
                  if (!attr) {
                    digests.push('-');
                    continue;
                  }
                  const array = attr.isInterleavedBufferAttribute ? attr.data.array : attr.array;
                  const hash = await crypto.subtle.digest(
                    'SHA-256',
                    new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
                  );
                  digests.push(Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''));
                }
                const mat = Array.isArray(mesh.material)
                  ? mesh.material.map((m) => m.type).join('+')
                  : mesh.material.type;
                rows.push([mesh.name, mat, g.attributes.position?.count ?? 0, ...digests]);
              }
              // Podrobné vrstvy se mohou připojit v jiném pořadí podle dokončení stahování.
              const key = (row) => row.join('\t');
              data[ch.ci] = rows.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
            }
            return data;
          },
          [x, z],
        );
        expect(Object.keys(result).length, name).toBeGreaterThan(0);
        actual[name] = result;
        if (expected) {
          expect(Object.keys(result), name + ' · dlaždice').toEqual(Object.keys(expected[name]));
          for (const [id, rows] of Object.entries(result)) {
            expect(rows.length, name + ' · počet sítí ' + id).toBe(expected[name][id].length);
            for (const [i, row] of rows.entries())
              expect(row, name + ' · dlaždice ' + id + ' · síť ' + i).toEqual(expected[name][id][i]);
          }
        }
      });
    }
    if (record) {
      await writeFile(info.outputPath('dlazdice-' + quality + '.json'), JSON.stringify(actual) + '\n');
    }
  });
}
