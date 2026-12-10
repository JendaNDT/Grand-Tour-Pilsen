// Hlavní věž katedrály z Blenderu (E134, tools/blender/vez_katedraly.py). Model leží v místních souřadnicích
// katedrály z cathedral.js: glTF (s, h, t), kde s vede podél osy lodi od západního portálu, t napříč k jižní
// kapli a h je výška hry. Souřadnice textury míří do atlasu katedrály (cathedral.svg).
import { cathedralModelsWanted, readCathedralModel } from './cathedral-model.js';

export const CATHEDRAL_TOWER_URL = 'models/landmarks/vez-katedraly.glb';

/** Věž z modelu patří do střední a vyšší předvolby. Nízká předvolba a ?modely=0 kreslí věž z měření. */
export const cathedralTowerWanted = cathedralModelsWanted;

// Měřená věž s pilíři a ochozem v místních souřadnicích. Model z ní smí vystoupit nejvýš o 0,5 m.
export const TOWER_BOUNDS = { s0: -32.35, s1: -18.8, t0: -12.65, t1: 1.75, h0: -2.5, h1: 102 };
const MAX_TRIANGLES = 12_000;

// Oblasti měřené věže [s0, s1, t0, t1]: dřík s pilíři a ochozem, jižní pilíř nad lodí a spodní stupně
// severozápadního, severního a západního pilíře.
const towerParts = [
  [-31, -18.9, -11, 0.6],
  [-21.7, -19.3, 0, 1.3],
  [-31.6, -28.9, -11.8, -9.1],
  [-21.8, -19.2, -12.3, -10.6],
  [-32, -30.2, -2.1, 0.35],
];

/**
 * Patří trojúhelník měřené katedrály (tři body [s, t, h]) k hlavní věži? Celý musí ležet v jedné z oblastí
 * věže; takových je 330 z 1 117. Šikmý kus střechy lodi u jižní stěny věže sahá do dvou oblastí, a proto
 * zůstane.
 */
export function isTowerTriangle(points) {
  return towerParts.some(([s0, s1, t0, t1]) => points.every(([s, t]) => s > s0 && s < s1 && t > t0 && t < t1));
}

/**
 * GLB věže → { p, uv }: samostatné trojúhelníky v místních souřadnicích [s, t, h] a souřadnice atlasu
 * [u, v] ve stejném zápisu jako uv() v cathedral.js. Vyhodí chybu u souboru, který nejde bezpečně použít.
 */
export function cathedralTowerModel(buffer) {
  return readCathedralModel(buffer, {
    bounds: TOWER_BOUNDS,
    area: 'půdorys věže',
    label: 'věž',
    maxTriangles: MAX_TRIANGLES,
  });
}
