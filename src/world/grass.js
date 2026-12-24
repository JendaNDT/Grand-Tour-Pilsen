import { inParkFountain, onSadyWalk, sadyObstacles } from './sady-layout.js';
import { segmentBoxDistance2 } from '../util/math.js';
import { TRODDEN_EDGE } from './path-field.js';
import { GREEN_COVER_LAND, grassGreenness } from './ground-cover.js';
import * as THREE from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  float,
  mix,
  positionGeometry,
  smoothstep,
  step,
  transformNormalToView,
  varying,
  vec3,
} from 'three/tsl';
import { CHUNK, COLL_CELL, LC } from '../config.js';
import { GrassBatch } from './grass-batch.js';
import { hash } from './hash.js';
import { snowDepth } from './weather-surfaces.js';
import { env, makeSurfaceMaterial } from './materials.js';
import { SURFACE } from './material-table.js';
import { LAND_HEX, LAWN_HEX } from './ground-texture.js';

const CELL = 16,
  SIDE = 7;
const density = new Map([
  [LC.MEADOW, 1],
  [LC.GRASS, 0.74],
  [LC.PARK, 0.48],
]);
const pixels = new WeakMap();
/** Hustota trávy v zástavbě na plné zeleni (E112), násobí se maskou zeleně. */
export const URBAN_DENSITY = 0.35;

/**
 * Prstence trávy (E111). Vzdálený (dnešní) má 7 × 7 míst na buňku 16 m, blízký 24 × 24 míst
 * s hustotou podle plochy (louka 1, tráva 0,8, park 0,6). salt odliší náhodná čísla prstenců.
 */
export const GRASS_RINGS = Object.freeze({
  far: Object.freeze({ side: SIDE, salt: 0, density, urban: URBAN_DENSITY, index: 0, shapes: [0.15, 0.6, 0.25] }),
  near: Object.freeze({
    side: 24,
    salt: 10,
    density: new Map([
      [LC.MEADOW, 1],
      [LC.GRASS, 0.8],
      [LC.PARK, 0.6],
    ]),
    urban: 0.5,
    index: 1,
    // Podíl tvarů trsu: nízký hustý, dnešní, vyšší řídký (GRASS_SHAPES).
    shapes: [0.5, 0.35, 0.15],
  }),
});

/**
 * Tvary trsu (E111): nízký hustý trs (6 stébel), dnešní trs (4 stébla)
 * a vyšší řídký trs (3 stébla). height je nejvyšší stéblo před měřítkem trsu (0,68–1,26),
 * nízký trs tak měří nejvýš 0,18 m a vyšší nejvýš 0,45 m.
 */
export const GRASS_SHAPES = Object.freeze([
  Object.freeze({ blades: 6, height: 0.14 }),
  Object.freeze({ blades: 4, height: 0.38 }),
  Object.freeze({ blades: 3, height: 0.355 }),
]);
/** Nejvyšší měřítko trsu. */
export const MAX_SCALE = 1.26;

// Dnešní trs: čtyři stébla se sklánějí různými směry, pata zůstává v zemi.
const TODAY_BLADES = [
  -0.15, 0, -0.05, -0.09, 0, -0.08, -0.23, 0.32, -0.13, 0.08, 0, 0.02, 0.14, 0, -0.01, 0.18, 0.26, 0.07, 0, 0, 0.13,
  0.05, 0, 0.14, 0.01, 0.38, 0.22, -0.02, 0, -0.14, 0.03, 0, -0.15, 0.05, 0.25, -0.23,
];

/** Stébla tvaru: po třech vrcholech (dvě paty a špička), stébla rovnoměrně dokola s odchylkou. */
export function bladePositions(shape) {
  if (shape === 1) return TODAY_BLADES.slice();
  const { blades, height } = GRASS_SHAPES[shape],
    out = [];
  for (let k = 0; k < blades; k++) {
    const angle = ((k + 0.35 * hash(k + 17 * shape, 31)) / blades) * Math.PI * 2,
      c = Math.cos(angle),
      s = Math.sin(angle);
    const foot = 0.03 + 0.05 * hash(k + 17 * shape, 32),
      half = shape === 0 ? 0.03 : 0.034,
      lean = (shape === 0 ? 0.07 : 0.16) * (0.6 + 0.4 * hash(k + 17 * shape, 33)),
      top = height * (k === 0 ? 1 : 0.72 + 0.26 * hash(k + 17 * shape, 34));
    // Pata napříč směrem stébla, špička vykloněná ven.
    out.push(c * foot - s * half, 0, s * foot + c * half);
    out.push(c * foot + s * half, 0, s * foot - c * half);
    out.push(c * (foot + lean), top, s * (foot + lean));
  }
  return out;
}

/**
 * Trs z mnoha stébel (E148): zblízka se každý trojúhelník rozšíří a shader z něj vykrojí
 * BLADES_PER_TUFT tenkých stébel, takže porost zhoustne bez jediného trojúhelníku navíc.
 * Dál od kamery (TUFT_FADE, metry) se trojúhelník zúží zpátky na jedno stéblo, aby výkroj nezrnil.
 */
export const BLADES_PER_TUFT = 5;
export const TUFT_WIDTH = 3.6;
export const TUFT_SCATTER = 0.3;
export const TUFT_FADE = Object.freeze([11, 24]);

/**
 * Pro každý vrchol trojice: strana trsu (paty −1 a 1, špička 0), posun při rozšíření a výška ve
 * stéble (paty 0, špička 1). Paty se rozestoupí do stran a celý trojúhelník se navíc posune až
 * o TUFT_SCATTER metrů od středu, takže trs pokryje kus země a netvoří prstýnek.
 */
export function tuftSpread(positions) {
  const out = [];
  for (let i = 0; i < positions.length; i += 9) {
    const dx = ((positions[i + 3] - positions[i]) / 2) * (TUFT_WIDTH - 1),
      dz = ((positions[i + 5] - positions[i + 2]) / 2) * (TUFT_WIDTH - 1),
      angle = Math.PI * 2 * hash(i + positions.length, 35),
      radius = TUFT_SCATTER * Math.sqrt(hash(i + positions.length, 36)),
      sx = Math.cos(angle) * radius,
      sz = Math.sin(angle) * radius;
    out.push(-1, sx - dx, sz - dz, 0, 1, sx + dx, sz + dz, 0, 0, sx, sz, 1);
  }
  return out;
}

/**
 * Zda bod rozšířeného trojúhelníku patří některému stéblu. side −1 až 1 napříč, rise 0–1 k špičce,
 * seed 0–1 podle trsu, detail 1 zblízka a 0 v dálce, kde výkroj zmizí. Stéblo se ke špičce zužuje
 * a každé je jinak vysoké. Stejný výpočet dělá shader.
 */
export function tuftBlade(side, rise, seed, detail = 1) {
  const cell = (side * 0.5 + 0.5) * BLADES_PER_TUFT,
    index = Math.min(BLADES_PER_TUFT - 1, Math.floor(cell)),
    centre = Math.abs(((index + 0.5) / BLADES_PER_TUFT) * 2 - 1),
    chance = Math.abs(Math.sin((index + 1) * 12.9898 + seed * 78.233) * 43758.5453) % 1,
    height = (1 - centre) * (0.62 + 0.38 * chance) + 0.12;
  return Math.abs(cell - index - 0.5) * 2 <= 1.06 - rise / height + (1 - detail) * 10;
}

/**
 * Viditelnost trsu u okraje prstence (E111): každý trs zmizí ve vlastní vzdálenosti
 * edge − band · rank (rank 0–1 podle trsu) a před ní se 1 m zmenšuje. Počet trsů tak v pásu
 * band klesá plynule a hranice není vidět jako kruh. Stejný výpočet dělá shader.
 */
export function ringFade(distance, edge, band, rank) {
  const end = edge - band * rank,
    t = Math.min(1, Math.max(0, distance - (end - 1)));
  return 1 - t * t * (3 - 2 * t);
}

/** Šířka pásu, ve kterém se prstenec ředí: blízký 4 m, vzdálený 12 m. */
export const RING_BAND = Object.freeze([12, 4]);

/** Zda platí původní tráva: ?trava=puvodni nebo ?obraz=puvodni. */
export function grassOriginal(param = null, original = false) {
  return param === 'puvodni' || original;
}

const srgb = (hex, k) => parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16);
const linear = (value) => Math.pow(Math.min(255, Math.max(0, value)) / 255, 2.2);

/**
 * Barva paty trsu 0–1 (lineární) podle barvy plochy na zemi, bodu ortofota (rgb nebo null)
 * a odstínu trsu shade 0–1 (jas ±10 %, posun ke žluté nebo modré zeleni).
 */
export function clumpColor(cls, rgb, shade) {
  const hex = LAND_HEX[cls] && density.has(cls) ? LAND_HEX[cls] : LAWN_HEX[0];
  const out = [0, 0, 0],
    light = 0.9 + 0.2 * shade,
    tint = [1 + 0.05 * (shade - 0.5), 1, 1 - 0.12 * (shade - 0.5)];
  for (let k = 0; k < 3; k++) {
    const ground = srgb(hex, k),
      photo = rgb ? rgb[k] : ground;
    out[k] = linear((ground * 0.65 + photo * 0.35) * light * tint[k]);
  }
  return out;
}

function thumbnail(bitmap) {
  if (pixels.has(bitmap)) return pixels.get(bitmap);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, 128, 128);
  const image = ctx.getImageData(0, 0, 128, 128).data;
  pixels.set(bitmap, image);
  return image;
}
// Zelenost bodu ortofota sdílí tráva s maskou zeleně ve městě (E112).
export { grassGreenness };

/** Odstup, ve kterém část buňky nesmí mít budovu, vodu, cestu ani silnici, aby šla rychlou cestou (E111). */
export const OPEN_MARGIN = 1;
/** Strana čtverce, po kterých se buňka posuzuje (4 × 4 čtverce po 4 m). */
export const OPEN_BLOCK = 4;

/**
 * Překážky trávy v buňce [x0, x0 + size]² rozšířené o margin (E111): okraje travnatých ploch,
 * obdélníky budov, rohů křižovatek, nádrží a bodů vodní masky a úseky silnic a cest s dosahem.
 * Vrátí null, když buňka přesahuje okraj světa. Metoda area(ax, az, bx, bz) posoudí obdélník
 * uvnitř buňky: když v něm není žádná překážka a leží celý v jedné travnaté ploše (stejná plocha
 * by vyšla v každém bodě), vrátí číslo plochy, jinak undefined a body se kontrolují jednotlivě.
 * Úsudek je opatrný: obdélník, ve kterém by mohl být kterýkoli bod vyloučen, rychlý není.
 */
export function cellObstacles(manager, x0, z0, size = CELL, margin = OPEN_MARGIN) {
  const w = manager.world,
    ax = x0 - margin,
    az = z0 - margin,
    bx = x0 + size + margin,
    bz = z0 + size + margin;
  // Zkušební svět bez prostorových indexů jde plnou kontrolou.
  if (!w.segCellStart || !w.mask) return null;
  const hits = (x0, z0, x1, z1) => x1 >= ax && x0 <= bx && z1 >= az && z0 <= bz;
  // Dlaždice, do kterých buňka zasahuje (nejvýš čtyři).
  const tiles = new Set();
  for (const x of [ax, bx])
    for (const z of [az, bz]) {
      const ci = w.chunkIndex(x, z);
      if (ci < 0) return null;
      tiles.add(ci);
    }
  const boxes = [],
    segments = [];
  // Travnaté plochy seřazené podle čísla. Body berou poslední plochu, která je obsahuje (findLast).
  const L = w.l,
    ids = new Set();
  for (const ci of tiles) for (const id of manager.landIndex.polys[ci] ?? []) if (density.has(L.cls[id])) ids.add(id);
  const areas = [];
  for (const id of [...ids].sort((p, q) => p - q)) {
    const edges = [];
    for (let rg = L.pRing[id], r1 = L.pRing[id + 1]; rg < r1; rg++) {
      const v0 = L.ringStart[rg],
        v1 = L.ringStart[rg + 1];
      for (let v = v0, j = v1 - 1; v < v1; j = v++) {
        const px = L.vx[j] * 0.1,
          pz = L.vz[j] * 0.1,
          qx = L.vx[v] * 0.1,
          qz = L.vz[v] * 0.1;
        if (!segmentBoxDistance2(px, pz, qx, qz, ax, az, bx, bz)) edges.push(px, pz, qx, qz);
      }
    }
    // Plocha bez okraje v buňce ji obsahuje celou, nebo vůbec.
    areas.push({ id, edges, inside: edges.length ? null : w.landContains(id, (ax + bx) / 2, (az + bz) / 2) });
  }
  // Budovy podle obdélníků v mřížce kolizí.
  const first = w.cellIndex(ax, az),
    last = w.cellIndex(bx, bz);
  for (let row = Math.floor(first / w.gcols); row <= Math.floor(last / w.gcols); row++)
    for (let col = first % w.gcols; col <= last % w.gcols; col++) {
      const c = row * w.gcols + col;
      for (let k = w.bCellStart[c]; k < w.bCellStart[c + 1]; k++) {
        const i = w.bCellItems[k];
        if (hits(w.bMinX[i], w.bMinZ[i], w.bMaxX[i], w.bMaxZ[i]))
          boxes.push(w.bMinX[i], w.bMinZ[i], w.bMaxX[i], w.bMaxZ[i]);
      }
    }
  // Voda: isWater() vylučuje body přes hrubou masku včetně sousedních bodů masky.
  const sx = 1 / w.maskSX,
    sz = 1 / w.maskSZ;
  for (
    let mz = Math.max(0, Math.floor((az - w.minZ) * w.maskSZ) - 1);
    mz <= Math.min(w.maskS - 1, Math.floor((bz - w.minZ) * w.maskSZ) + 1);
    mz++
  )
    for (
      let mx = Math.max(0, Math.floor((ax - w.minX) * w.maskSX) - 1);
      mx <= Math.min(w.maskS - 1, Math.floor((bx - w.minX) * w.maskSX) + 1);
      mx++
    )
      if (w.mask[mz * w.maskS + mx] & 4) {
        const px = w.minX + mx * sx,
          pz = w.minZ + mz * sz;
        boxes.push(px - sx, pz - sz, px + 2 * sx, pz + 2 * sz);
      }
  // Zaoblené rohy křižovatek podle jejich obdélníků.
  for (let gz = Math.floor((az - 1) / 32); gz <= Math.floor((bz + 1) / 32); gz++)
    for (let gx = Math.floor((ax - 1) / 32); gx <= Math.floor((bx + 1) / 32); gx++)
      for (const corner of w._cornerCells?.get(gx * 131072 + gz) ?? []) {
        const [cx0, cz0, cx1, cz1] = corner.box;
        if (hits(cx0 - 1, cz0 - 1, cx1 + 1, cz1 + 1)) boxes.push(cx0 - 1, cz0 - 1, cx1 + 1, cz1 + 1);
      }
  // Silnice a cesty všech tříd v libovolné výšce (i mosty) se šířkou jako v onCarriageway().
  const widths = manager.pathWidths ?? w.r.w;
  const range = Math.max(w.maxRoadHalfWidth, manager.pathWidths?.maxHalf ?? 0) + TRODDEN_EDGE;
  const minCol = Math.max(0, Math.floor((ax - range - w.minX) / COLL_CELL)),
    maxCol = Math.min(w.gcols - 1, Math.floor((bx + range - w.minX) / COLL_CELL)),
    minRow = Math.max(0, Math.floor((az - range - w.minZ) / COLL_CELL)),
    maxRow = Math.min(w.grows - 1, Math.floor((bz + range - w.minZ) / COLL_CELL));
  for (let row = minRow; row <= maxRow; row++)
    for (let col = minCol; col <= maxCol; col++) {
      const cell = row * w.gcols + col;
      for (let j = w.segCellStart[cell]; j < w.segCellStart[cell + 1]; j++) {
        const k = w.segCellItems[j],
          road = w.roadOfPt[k];
        if (w.r.cls[road] > 99) continue;
        segments.push(w.rpx[k], w.rpz[k], w.rpx[k + 1], w.rpz[k + 1], widths[road] / 2 + TRODDEN_EDGE);
      }
    }
  // Výkopy a hromady hlíny pracovních míst (E146).
  for (const hole of w.grassHoles ?? []) if (hits(...hole.box)) boxes.push(...hole.box);
  // Nádrže a vycházkové cesty Smetanových sadů.
  if (w.sady) {
    const park = (sadyCache ??= sadyObstacles(TRODDEN_EDGE));
    for (const box of park.boxes) if (hits(...box)) boxes.push(...box);
    for (const segment of park.segments) segments.push(...segment);
  }
  // Jen úseky v dosahu buňky.
  const near = [];
  for (let k = 0; k < segments.length; k += 5) {
    const reach = segments[k + 4];
    if (
      segmentBoxDistance2(segments[k], segments[k + 1], segments[k + 2], segments[k + 3], ax, az, bx, bz) <=
      reach * reach
    )
      near.push(segments[k], segments[k + 1], segments[k + 2], segments[k + 3], reach * reach);
  }
  return {
    area(x0, z0, x1, z1) {
      x0 -= margin;
      z0 -= margin;
      x1 += margin;
      z1 += margin;
      for (let k = 0; k < boxes.length; k += 4)
        if (boxes[k + 2] >= x0 && boxes[k] <= x1 && boxes[k + 3] >= z0 && boxes[k + 1] <= z1) return undefined;
      for (let k = 0; k < near.length; k += 5)
        if (segmentBoxDistance2(near[k], near[k + 1], near[k + 2], near[k + 3], x0, z0, x1, z1) <= near[k + 4])
          return undefined;
      let found;
      for (const { id, edges, inside } of areas) {
        for (let k = 0; k < edges.length; k += 4)
          if (!segmentBoxDistance2(edges[k], edges[k + 1], edges[k + 2], edges[k + 3], x0, z0, x1, z1))
            return undefined;
        if (inside ?? w.landContains(id, (x0 + x1) / 2, (z0 + z1) / 2)) found = id;
      }
      return found;
    },
  };
}
let sadyCache;

/** Leží bod v obdélníku bez trávy (výkop, hromada hlíny)? Díra má střed, osu tx, tz a poloviny ha, ho. */
export function inGrassHole(holes, x, z) {
  for (const { x: hx, z: hz, tx, tz, ha, ho } of holes) {
    const dx = x - hx,
      dz = z - hz;
    if (Math.abs(dx * tx + dz * tz) <= ha && Math.abs(dz * tx - dx * tz) <= ho) return true;
  }
  return false;
}

/** Zda celá buňka 16 m jde rychlou cestou: číslo travnaté plochy, nebo undefined. */
export function openCellArea(manager, x0, z0, size = CELL) {
  return cellObstacles(manager, x0, z0, size)?.area(x0, z0, x0 + size, z0 + size);
}

/**
 * Trsy jedné buňky 16 m: pole x, y, z, měřítko po čtveřicích. Vlastnost looks má ke každému
 * trsu barvu paty r, g, b, kód (4 · prstenec + tvar + 0,98 · pořadí ředění) a sklon terénu
 * nx, nz (E111). options.ring vybírá prstenec (GRASS_RINGS), options.fast = false vynutí
 * kontrolu každého bodu (zkouška shody s rychlou cestou).
 */
export function grassPatch(manager, cx, cz, bitmap, { fast = true, ring = GRASS_RINGS.far } = {}) {
  const { side, salt } = ring;
  const w = manager.world,
    x0 = cx * CELL,
    z0 = cz * CELL,
    result = [],
    looks = [];
  result.looks = looks;
  // Sklon terénu z výšek v mřížce 4 m (25 bodů na buňku), spočte se při prvním trsu.
  let heights = null;
  const slope = (x, z) => {
    if (!heights) {
      heights = new Float64Array(25);
      for (let b = 0; b < 5; b++) for (let a = 0; a < 5; a++) heights[b * 5 + a] = w.heightAt(x0 + 4 * a, z0 + 4 * b);
    }
    const u = Math.min(3.999, Math.max(0, (x - x0) / 4)),
      v = Math.min(3.999, Math.max(0, (z - z0) / 4));
    const a = u | 0,
      b = v | 0,
      fu = u - a,
      fv = v - b,
      h = (i, j) => heights[(b + j) * 5 + a + i];
    const gx = ((h(1, 0) - h(0, 0)) * (1 - fv) + (h(1, 1) - h(0, 1)) * fv) / 4,
      gz = ((h(0, 1) - h(0, 0)) * (1 - fu) + (h(1, 1) - h(1, 0)) * fu) / 4;
    const length = Math.hypot(gx, 1, gz);
    return [-gx / length, -gz / length];
  };
  // Rychlá cesta po čtvercích OPEN_BLOCK: číslo plochy nebo undefined (plná kontrola bodů).
  const obstacles = fast ? cellObstacles(manager, x0, z0) : null,
    blocks = CELL / OPEN_BLOCK,
    open = new Array(blocks * blocks);
  if (obstacles)
    for (let b = 0; b < blocks; b++)
      for (let a = 0; a < blocks; a++) {
        const bx = x0 + a * OPEN_BLOCK,
          bz = z0 + b * OPEN_BLOCK;
        open[b * blocks + a] = obstacles.area(bx, bz, bx + OPEN_BLOCK, bz + OPEN_BLOCK);
      }
  // Dlaždice mají počátek nezávislý na mřížce porostu. Buňka může přesahovat na sousední.
  const vegetation = new Map(),
    urban = new Map();
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const key = (cx * side + i) * 8191 + cz * side + j;
      const x = x0 + ((i + 0.15 + 0.7 * hash(key, salt + 1)) * CELL) / side,
        z = z0 + ((j + 0.15 + 0.7 * hash(key, salt + 2)) * CELL) / side;
      const ci = w.chunkIndex(x, z);
      const fastArea = open[Math.floor((z - z0) / OPEN_BLOCK) * blocks + Math.floor((x - x0) / OPEN_BLOCK)];
      let area = fastArea,
        cover = 1;
      if (fastArea === undefined) {
        if (ci < 0 || (w.sady && inParkFountain(x, z))) continue;
        if (!vegetation.has(ci))
          vegetation.set(
            ci,
            (manager.landIndex.polys[ci] ?? []).filter((id) => density.has(w.l.cls[id])),
          );
        area = vegetation.get(ci).findLast((id) => w.landContains(id, x, z));
        // E112: v zástavbě se trsy sázejí jen na zeleni podle ortofota (park nebo louka v ní mají přednost).
        if (area === undefined && manager.greenery && manager.orthophotoEnabled) {
          if (!urban.has(ci))
            urban.set(
              ci,
              (manager.landIndex.polys[ci] ?? []).filter((id) => GREEN_COVER_LAND.has(w.l.cls[id])),
            );
          area = urban.get(ci).findLast((id) => w.landContains(id, x, z));
          cover = area === undefined ? 0 : manager.groundCover(x, z) / 255;
          if (!cover) continue;
        }
        if (area === undefined || w.isWater(x, z) || w.buildingAt(x, z) >= 0) continue;
        if (w.grassHoles && inGrassHole(w.grassHoles, x, z)) continue;
      }
      let green = 1,
        photo = null;
      // V zástavbě už zeleň určila maska; náhled ortofota ji nenásobí podruhé.
      const block = density.has(w.l.cls[area]) ? bitmap(x, z, ci) : null;
      if (block) {
        const bx = Math.floor((x - w.minX) / (4 * CHUNK)),
          bz = Math.floor((z - w.minZ) / (4 * CHUNK));
        const px = Math.floor((x - w.minX - bx * 4 * CHUNK) / 8),
          pz = Math.floor((z - w.minZ - bz * 4 * CHUNK) / 8);
        const offset = (pz * 128 + px) * 4,
          rgb = thumbnail(block);
        green = grassGreenness(rgb[offset], rgb[offset + 1], rgb[offset + 2]);
        photo = [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
      }
      if (hash(key, salt + 3) > (ring.density.get(w.l.cls[area]) ?? ring.urban * cover) * green) continue;
      const y = w.heightAt(x, z);
      if (fastArea === undefined) {
        // S ostrými pěšinami (E109) platí jejich šířka podle mapy a trs stojí aspoň za sešlapaným okrajem.
        if (w.onCarriageway(x, z, y, TRODDEN_EDGE, 99, undefined, manager.pathWidths)) continue;
        if (manager.pathWidths && w.sady && onSadyWalk(x, z, TRODDEN_EDGE)) continue;
      }
      result.push(x, y, z, 0.68 + 0.58 * hash(key, salt + 4));
      const pick = hash(key, salt + 6),
        shape = pick < ring.shapes[0] ? 0 : pick < ring.shapes[0] + ring.shapes[1] ? 1 : 2;
      const [r, g, b] = clumpColor(w.l.cls[area], photo, hash(key, salt + 7));
      looks.push(r, g, b, 4 * ring.index + shape + 0.98 * hash(key, salt + 5), ...slope(x, z));
    }
  return result;
}

export class Grass {
  /**
   * radius = vzdálený prstenec (grassRadius), near = blízký hustý prstenec (grassNear, 0 = bez
   * něj). original = původní tráva (?trava=puvodni): jeden prstenec a dnešní trs.
   */
  constructor(manager, radius, near = 0, original = false) {
    this.manager = manager;
    this.radius = radius;
    this.original = original;
    this.near = original ? 0 : near;
    this.rings = [{ ring: GRASS_RINGS.far, radius, cells: new Map() }];
    if (this.near) this.rings.push({ ring: GRASS_RINGS.near, radius: this.near, cells: new Map() });
    this.queue = [];
    this.center = '';
    const root = attribute('grassRoot', 'vec4'),
      local = positionGeometry,
      tip = local.y;
    const angle = root.w.mul(9),
      cs = angle.cos(),
      sn = angle.sin();
    const pos = vec3(local.x.mul(cs).add(local.z.mul(sn)), tip, local.z.mul(cs).sub(local.x.mul(sn)));
    const wave = root.x.mul(0.45).add(root.z.mul(0.31), env.time.mul(1.8)).sin().mul(tip.pow2());
    const distance = cameraPosition.sub(root.xyz).length();
    const snow = vec3(0.76, 0.82, 0.87);
    let material;
    if (original) {
      const fade = smoothstep(radius - 6, radius, distance).oneMinus();
      material = makeSurfaceMaterial(SURFACE.grass, {
        side: THREE.DoubleSide,
        positionNode: root.xyz.add(pos.add(vec3(wave, 0, wave.mul(0.27))).mul(root.w, fade)),
        colorNode: mix(
          mix(vec3(0.055, 0.103, 0.023), vec3(0.25, 0.38, 0.095), tip.mul(2.3).min(1)),
          snow,
          snowDepth.mul(tip),
        ),
      });
    } else {
      const look = attribute('grassLook', 'vec4'),
        slope = attribute('grassSlope', 'vec2'),
        blade = attribute('grassBlade', 'float'),
        spread = attribute('grassSpread', 'vec4');
      // Kód trsu: 4 · prstenec + tvar + 0,98 · pořadí ředění.
      const inner = step(3.5, look.w),
        rank = look.w.fract();
      // Ředění u okraje prstence jako ringFade(): blízký v pásu 4 m, vzdálený ve 12 m.
      const end = mix(float(radius - RING_BAND[0]), float(this.near - RING_BAND[1]), inner).add(
        mix(float(RING_BAND[0]), float(RING_BAND[1]), inner).mul(rank.oneMinus()),
      );
      const fade = smoothstep(end.sub(1), end, distance).oneMinus();
      // Pata má barvu země pod trsem, ve stínu stébel tmavší; špička je světlejší a žlutější.
      const base = look.xyz;
      const detail = varying(smoothstep(TUFT_FADE[0], TUFT_FADE[1], distance).oneMinus());
      // Vykrojení stébel jako tuftBlade(); každé má navíc trochu jiný odstín.
      const cell = spread.x.mul(0.5).add(0.5).mul(BLADES_PER_TUFT),
        index = cell.floor().clamp(0, BLADES_PER_TUFT - 1),
        centre = index.add(0.5).div(BLADES_PER_TUFT).mul(2).sub(1).abs(),
        chance = index.add(1).mul(12.9898).add(varying(rank).mul(78.233)).sin().mul(43758.5453).abs().fract(),
        height = centre.oneMinus().mul(chance.mul(0.38).add(0.62)).add(0.12);
      const cut = cell
        .sub(index)
        .sub(0.5)
        .abs()
        .mul(2)
        .lessThanEqual(float(1.06).sub(spread.w.div(height)).add(detail.oneMinus().mul(10)));
      const shade = mix(float(1), chance.mul(0.34).add(0.83), detail);
      const color = mix(base.mul(0.72), base.mul(vec3(1.32, 1.42, 0.98)), blade.min(1)).mul(shade);
      const swell = vec3(spread.y.mul(cs).add(spread.z.mul(sn)), 0, spread.z.mul(cs).sub(spread.y.mul(sn))).mul(detail);
      // Normála trsu je normála terénu: trs nesvítí jinak než zem kolem.
      const normal = vec3(slope.x, slope.x.pow2().add(slope.y.pow2()).oneMinus().max(0).sqrt(), slope.y);
      material = makeSurfaceMaterial(SURFACE.grass, {
        side: THREE.DoubleSide,
        positionNode: root.xyz.add(pos.add(swell, vec3(wave, 0, wave.mul(0.27))).mul(root.w, fade)),
        maskNode: cut,
        colorNode: mix(color, snow, snowDepth.mul(tip)),
        normalNode: transformNormalToView(normal),
      });
    }
    this.mesh = new THREE.Group();
    this.material = material;
    this.batches = (original ? [1] : [0, 1, 2]).map(
      (shape) =>
        new GrassBatch(
          material,
          bladePositions(shape),
          GRASS_SHAPES[shape].height,
          original,
          tuftSpread(bladePositions(shape)),
        ),
    );
    for (const batch of this.batches) this.mesh.add(batch.mesh);
    manager.scene.add(this.mesh);
  }

  removeCell(cell) {
    for (const [i, slots] of cell.slots.entries()) this.batches[i].remove(slots);
  }

  update(x, z, y, budget) {
    const manager = this.manager,
      w = manager.world;
    if (y !== undefined && y - w.heightAt(x, z) > this.radius) {
      this.mesh.visible = false;
      return;
    }
    const cx = Math.floor(x / CELL),
      cz = Math.floor(z / CELL);
    const marker = [cx, cz, manager.orthophotoEnabled, manager.orthophoto?.revision].join('/');
    let changed = false;
    if (marker !== this.center) {
      this.center = marker;
      const queue = [];
      for (const [index, { radius, cells }] of this.rings.entries()) {
        const wanted = new Set(),
          range = Math.ceil(radius / CELL);
        for (let b = cz - range; b <= cz + range; b++)
          for (let a = cx - range; a <= cx + range; a++) {
            const dx = a - cx,
              dz = b - cz;
            if (Math.hypot(Math.max(0, Math.abs(dx) - 1) * CELL, Math.max(0, Math.abs(dz) - 1) * CELL) > radius)
              continue;
            const key = a + ',' + b;
            wanted.add(key);
            const photos = [];
            for (const px of [a * CELL, (a + 1) * CELL - 0.001])
              for (const pz of [b * CELL, (b + 1) * CELL - 0.001]) photos.push(this.photo(px, pz));
            const old = cells.get(key);
            if (!old || photos.some((p, i) => p !== old.photos[i]))
              queue.push({ index, a, b, key, photos, priority: dx * dx + dz * dz });
          }
        for (const key of cells.keys())
          if (!wanted.has(key)) {
            this.removeCell(cells.get(key));
            cells.delete(key);
            changed = true;
          }
      }
      // Blízké buňky před vzdálenými, v obou prstencích od nejbližší.
      this.queue = queue.sort((a, b) => a.priority - b.priority || b.index - a.index);
    }
    // Nejvýš 4 buňky za snímek a po první buňce nejvýš 2 ms.
    const start = performance.now();
    for (let n = 0; n < Math.min(4, budget) && this.queue.length; n++) {
      if (n && performance.now() - start > 2) break;
      const cell = this.queue.shift(),
        ring = this.rings[cell.index];
      const old = ring.cells.get(cell.key);
      if (old) this.removeCell(old);
      const data = grassPatch(manager, cell.a, cell.b, (px, pz) => this.photo(px, pz), { ring: ring.ring });
      const slots = this.batches.map(() => []);
      for (let i = 0; i < data.length / 4; i++) {
        const shape = this.original ? 0 : Math.floor(data.looks[i * 6 + 3]) % 4;
        this.batches[shape].append(slots[shape], data, i);
      }
      ring.cells.set(cell.key, { photos: cell.photos, slots });
      changed = true;
    }
    if (changed) for (const batch of this.batches) batch.flush();
    this.mesh.visible = this.batches.some((batch) => batch.mesh.visible);
  }
  photo(x, z) {
    const m = this.manager,
      w = m.world;
    if (!m.orthophotoEnabled) return null;
    return (
      m.orthophoto?.cache.get(Math.floor((x - w.minX) / (4 * CHUNK)) + '_' + Math.floor((z - w.minZ) / (4 * CHUNK))) ??
      null
    );
  }
  dispose() {
    this.mesh.removeFromParent();
    this.material.dispose();
    for (const batch of this.batches) batch.mesh.geometry.dispose();
    for (const { cells } of this.rings) cells.clear();
  }
}
