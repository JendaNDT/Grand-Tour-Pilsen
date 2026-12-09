// Uloží měřenou katedrálu z městského listu bez hlavní věže jako OBJ v souřadnicích Blenderu
// (X = s, Y = −t, Z = h). Slouží jako předloha pro náhledy a scénu tools/blender/vez_katedraly.py.
// Použití: node tools/blender/katedrala_predloha.mjs cesta/katedrala-bez-veze.obj
import { readFile, writeFile } from 'node:fs/promises';
import { parsePack } from '../../src/data.js';
import { cathedralLocal, cathedralTile } from '../../src/world/cathedral.js';
import { isTowerTriangle } from '../../src/world/cathedral-tower.js';

const cil = process.argv[2];
if (!cil) {
  console.error('Použití: node tools/blender/katedrala_predloha.mjs výstup.obj');
  process.exit(1);
}
const data = await readFile(new URL('../../public/detail/city/' + cathedralTile, import.meta.url));
const pack = parsePack(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
const { cx, cz } = pack.header;
const bod = (i) => cathedralLocal([cx + pack.p[3 * i] * 0.02, pack.p[3 * i + 1] * 0.02, cz + pack.p[3 * i + 2] * 0.02]);
const radky = ['o katedrala-bez-veze'];
let vrcholy = 0,
  vynechano = 0;
for (let j = 0; j < 3351; j += 3) {
  const body = [0, 1, 2].map((k) => bod(pack.i[j + k]));
  if (isTowerTriangle(body)) {
    vynechano++;
    continue;
  }
  for (const [s, t, h] of body) radky.push(`v ${s.toFixed(3)} ${(-t).toFixed(3)} ${h.toFixed(3)}`);
  radky.push(`f ${vrcholy + 1} ${vrcholy + 2} ${vrcholy + 3}`);
  vrcholy += 3;
}
await writeFile(cil, radky.join('\n') + '\n');
console.log(`Uloženo ${vrcholy / 3} trojúhelníků katedrály, vynecháno ${vynechano} trojúhelníků věže: ${cil}`);
