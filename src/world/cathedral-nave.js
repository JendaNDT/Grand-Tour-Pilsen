// Loď, presbytář, kaple, přístavky a střechy katedrály z Blenderu (E135, tools/blender/lod_katedraly.py).
// Model pokrývá celý vnějšek katedrály kromě hlavní věže. Leží ve stejných místních souřadnicích jako věž
// a míří do stejného atlasu (cathedral.svg).
import { cathedralModelsWanted, readCathedralModel } from './cathedral-model.js';

export const CATHEDRAL_NAVE_URL = 'models/landmarks/lod-katedraly.glb';

/** Loď z modelu patří do střední a vyšší předvolby. Nízká předvolba a ?modely=0 kreslí loď z měření. */
export const cathedralNaveWanted = cathedralModelsWanted;

// Měřená loď s presbytářem, kaplí, sakristií, předsíní a přístavkem v místních souřadnicích: od pilíře před
// západním průčelím (s = −31,84) po pilíř závěru (s = 31,1), od přístavku (t = −13,67) po předsíň
// (t = 23,67) a od základů po vrchol sanktusníku. Model z ní smí vystoupit nejvýš o 0,5 m.
export const NAVE_BOUNDS = { s0: -32.35, s1: 31.6, t0: -14.2, t1: 24.2, h0: -3.2, h1: 51.5 };
const MAX_TRIANGLES = 12_000;

/**
 * GLB lodi → { p, uv } ve stejném zápisu jako cathedralTowerModel(). Vyhodí chybu u souboru, který nejde
 * bezpečně použít; hra pak kreslí loď z měření.
 */
export function cathedralNaveModel(buffer) {
  return readCathedralModel(buffer, {
    bounds: NAVE_BOUNDS,
    area: 'půdorys lodi',
    label: 'loď',
    maxTriangles: MAX_TRIANGLES,
  });
}
