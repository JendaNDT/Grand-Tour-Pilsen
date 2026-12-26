// Malovaný vzor listí korun (E148): vlastní kresba z kódu, žádná fotografie ani stažený podklad.
// Čisté funkce bez vykreslovače; stejný vzor používá hra (vegetation.js) i převodník vzdálených
// pohledů (tools/build_impostors.mjs).
import { clamp01 } from '../util/math.js';
import { hash } from './hash.js';

/** Strana čtvercového vzoru v bodech. Vzor na sebe na okrajích navazuje. */
export const LEAF_SIZE = 256;
/** Kolik metrů koruny jeden vzor pokryje. */
export const LEAF_TILE = 2.6;
const LEAVES = 520;

let pattern;

/**
 * Vzor RGBA: R jas listu (spodní listy tmavší, špička světlejší), G výška listu nad ostatními
 * (0 = mezera, z ní vzniká roztřepený okraj koruny), B odstín listu, A vždy 255.
 */
export function leafPattern() {
  if (pattern) return pattern;
  const size = LEAF_SIZE,
    data = new Uint8Array(size * size * 4);
  for (let k = 3; k < data.length; k += 4) data[k] = 255;
  for (let leaf = 0; leaf < LEAVES; leaf++) {
    const order = leaf / (LEAVES - 1);
    const cx = hash(leaf, 501) * size,
      cy = hash(leaf, 502) * size,
      angle = hash(leaf, 503) * Math.PI * 2,
      half = size * (0.05 + 0.026 * hash(leaf, 504)),
      width = half * (0.42 + 0.16 * hash(leaf, 505)),
      hue = hash(leaf, 506),
      tone = 0.24 + 0.5 * order + 0.18 * (hash(leaf, 507) - 0.5);
    const cos = Math.cos(angle),
      sin = Math.sin(angle),
      reach = Math.ceil(half);
    for (let j = -reach; j <= reach; j++)
      for (let i = -reach; i <= reach; i++) {
        // u běží od řapíku ke špičce (−1 až 1), v napříč listem
        const u = (i * cos + j * sin) / half,
          v = (j * cos - i * sin) / width;
        if (u < -1 || u > 1) continue;
        // List je nejširší za třetinou délky a zužuje se do špičky.
        const outline = Math.sqrt(1 - u * u) * (1 - 0.32 * u);
        const across = Math.abs(v) / Math.max(0.001, outline);
        if (across > 1) continue;
        const x = (Math.floor(cx) + i + size * 2) % size,
          y = (Math.floor(cy) + j + size * 2) % size,
          k = (y * size + x) * 4;
        const rib = 1 - 0.16 * Math.max(0, 1 - Math.abs(v) * 7);
        const shade = tone * (0.82 + 0.2 * u) * rib * (v > 0 ? 1.07 : 0.95);
        data[k] = Math.round(255 * clamp01(shade));
        data[k + 1] = Math.round(255 * clamp01(0.2 + 0.72 * order + 0.08 * (1 - across)));
        data[k + 2] = Math.round(255 * hue);
      }
  }
  pattern = data;
  return data;
}

/** Hodnota vzoru v jednotkách opakování u, v: [jas, výška, odstín] 0–1, bez vyhlazení. */
export function sampleLeaf(u, v, out = [0, 0, 0]) {
  const data = leafPattern();
  const x = Math.floor((u - Math.floor(u)) * LEAF_SIZE) % LEAF_SIZE,
    y = Math.floor((v - Math.floor(v)) * LEAF_SIZE) % LEAF_SIZE,
    k = (y * LEAF_SIZE + x) * 4;
  for (let c = 0; c < 3; c++) out[c] = data[k + c] / 255;
  return out;
}

/** Vzdálenost bodu plošky od jejího středu k okraji 0–1; a, b jsou podíly prvních dvou rohů. */
export function leafEdge(a, b) {
  return 1 - 3 * Math.min(a, b, 1 - a - b);
}

/** Od jaké vzdálenosti k okraji (0 střed větvičky, 1 okraj) se koruna začne třepit. */
export const LEAF_EDGE = Object.freeze([0.42, 0.98]);

/** Zda bod koruny zůstane: u okraje větvičky přežijí jen listy, které leží nahoře. */
export function leafKept(height, edge) {
  const t = clamp01((edge - LEAF_EDGE[0]) / (LEAF_EDGE[1] - LEAF_EDGE[0]));
  return height > t * t * (3 - 2 * t);
}

/** Násobek barvy listu podle vzoru: mezery jsou tmavé, vrchní listy světlejší a teplejší. */
export function leafTone(shade, height, hue) {
  const light = (0.5 + 1.02 * shade) * (0.62 + 0.42 * height);
  return [light * (0.92 + 0.2 * hue), light * (0.98 + 0.05 * hue), light * (1.08 - 0.24 * hue)];
}
