// Mapa vzdáleností k okraji pěšin a cest (E109). Pro blízkou dlaždici vznikne obrázek se dvěma
// kanály: R = vzdálenost k okraji nejbližší cesty se znaménkem (uvnitř záporně), G = kód povrchu
// té cesty (road-surfaces.js). Shader terénu z něj v každém bodě obrazovky dopočítá ostrý okraj.
// Čisté funkce bez vykreslovače, používá je hra i Node.
import { RC, RF } from '../config.js';
import { defaultSurface } from './road-surfaces.js';

/** Druhy cest, které mapa vzdáleností kreslí (silnice a pěší zóny mají vlastní síť). */
export const PATH_CLASSES = new Set([RC.TRACK, RC.FOOTWAY, RC.PATH, RC.CYCLEWAY, RC.STEPS]);
/** Rozsah uložené vzdálenosti (±m); krok jednoho stupně je 8 m / 255 = 3,1 cm. */
export const FIELD_RANGE = 4;
/**
 * Šířka pásu za okrajem cesty, ve kterém se vzdálenost počítá (m); dál zůstane +FIELD_RANGE.
 * Shader čte vzdálenost do 1 m a bilineární čtení sahá o 0,71 m dál, 1,75 m proto stačí.
 */
export const FIELD_BAND = 1.75;
/** Strana obrázku v bodech pro dlaždici s texturou 512. */
export const FIELD_PIXELS = 512;
/** Kódy mimo cesty: nejvyšší vzdálenost a povrch „neznámo“. */
export const FIELD_EMPTY = 255;

const SCALE = 255 / (2 * FIELD_RANGE);
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * Barvy povrchů pěšin a cest podle kódů ROAD_SURFACE (E108): textura země i shader terénu
 * (E109) používají stejné odstíny, aby se blízký a vzdálený vzhled nelišil.
 */
export const PATH_SURFACE = Object.freeze([
  '#8a7a5e', // 0 neznámo
  '#66645f', // 1 asfalt
  '#a19e97', // 2 beton
  '#a39f95', // 3 dlažba
  '#8f8a80', // 4 kostky
  '#ab9f84', // 5 štěrk a mlat
  '#86745a', // 6 hlína
  '#7d924e', // 7 tráva
  '#cdbb8e', // 8 písek
  '#7d6248', // 9 dřevo
  '#9a978f', // 10 jiný zpevněný
  '#8e8064', // 11 jiný nezpevněný
]);

/**
 * Vrstva atlasu dlažby (PAVING_LAYER) pro kód povrchu; −1 = bez kresby (tráva). Kresbu kamenů,
 * zrna a štěrku přidá shader, barvu určuje PATH_SURFACE.
 */
export const PATH_LAYER = Object.freeze([4, 3, 1, 1, 2, 4, 5, -1, 4, 3, 1, 5]);
/** Zpevněné povrchy: za deště se lesknou jako dlažba. */
export const PATH_HARD = Object.freeze([0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 0]);
/** Šířka sešlapaného okraje trávy za hranou cesty (m). */
export const TRODDEN_EDGE = 0.3;
/** Posun okraje šumem (±m). */
export const EDGE_JITTER = 0.12;

/**
 * Zda se staví mapy vzdáleností: s detailem terénu od E106 (střední a vyšší předvolba), ne
 * s ?pesiny=0, ?teren=puvodni ani ?obraz=puvodni (ty dávají detailMode 'puvodni').
 */
export function pathFieldsEnabled(detailMode, param = null) {
  return (detailMode === 'zakladni' || detailMode === 'plny') && param !== '0';
}

/** Vzdálenost v metrech na bajt kanálu R. */
export function encodeDistance(d) {
  return Math.round((Math.max(-FIELD_RANGE, Math.min(FIELD_RANGE, d)) + FIELD_RANGE) * SCALE);
}

/** Bajt kanálu R zpět na metry. */
export function decodeDistance(value) {
  return value / SCALE - FIELD_RANGE;
}

/**
 * Body obrázku leží v rozestupu size / (pixels − 1) a první a poslední sloupec přesně na hranách
 * dlaždice. Sousední dlaždice tak mají na společné hraně stejné hodnoty.
 */
export function fieldSpacing(size, pixels) {
  return size / (pixels - 1);
}

/** Šířka cesty: podle mapy (E108), jinak šířka silnice ve hře. */
export function pathWidth(world, road) {
  return world.roadTaggedWidth?.(road) || world.r.w[road];
}

/**
 * Šířky všech silnic, u pěšin a cest mapy vzdáleností podle mapy (pathWidth). Pro vynechání
 * trávy na nové šíři cest; maxHalf je největší polovina šířky.
 */
export function pathWidths(world) {
  const widths = Float32Array.from(world.r.w);
  let maxHalf = 0;
  for (let i = 0; i < widths.length; i++) {
    if (PATH_CLASSES.has(world.r.cls[i])) widths[i] = pathWidth(world, i);
    maxHalf = Math.max(maxHalf, widths[i] / 2);
  }
  widths.maxHalf = maxHalf;
  return widths;
}

/** Kód povrchu cesty: podle mapy (E108), jinak výchozí podle druhu cesty a okolí. */
export function pathSurfaceCode(world, road, context = 0) {
  return world.roadSurface?.(road) || defaultSurface(world.r.cls[road], context);
}

/** Zda cestu kreslí mapa vzdáleností: druh pěšiny nebo polní cesty, ne most ani tunel. */
export function isFieldPath(world, road) {
  return PATH_CLASSES.has(world.r.cls[road]) && !(world.r.flags[road] & RF.BRIDGE) && !world.tunnelRoads?.has(road);
}

/**
 * Úseky cest, které zasahují do dlaždice (roh x, z, strana size) včetně pásu FIELD_BAND, ze
 * stejné a sousedních dlaždic. Vrací ploché pole [ax, az, bx, bz, polovina šířky, kód, …]
 * v místních souřadnicích dlaždice. contextOf(road) dává okolí pro výchozí povrch.
 * layout = { skip(x, z), walks: [{ points, half, code }] } nahradí cesty mapy ručně navrženými
 * (Smetanovy sady): úsek mapy se středem, kde skip platí, se vynechá a přidají se walks.
 */
export function fieldSegments(world, x, z, size, contextOf = () => 0, layout = null) {
  const col = Math.floor((x - world.minX) / size),
    row = Math.floor((z - world.minZ) / size);
  const out = [];
  const seen = new Set();
  for (let b = row - 1; b <= row + 1; b++)
    for (let a = col - 1; a <= col + 1; a++) {
      if (a < 0 || b < 0 || a >= world.cols || b >= world.rows) continue;
      const pieces = world.rPieces[b * world.cols + a];
      if (!pieces) continue;
      for (let q = 0; q < pieces.length; q += 3) {
        const road = pieces[q];
        if (!isFieldPath(world, road)) continue;
        const half = pathWidth(world, road) / 2,
          code = pathSurfaceCode(world, road, contextOf(road)),
          reach = half + FIELD_BAND;
        for (let p = pieces[q + 1]; p < pieces[q + 2]; p++) {
          // Úsek na hranici dvou dlaždic je v obou seznamech; stačí jednou.
          // Pěšina pohlcená do chodníku u obrubníku (E110) se kreslí jen tehdy, když chodníky nejsou.
          if (seen.has(p) || (world.sidewalks && world.absorbedPaths?.has(p))) continue;
          seen.add(p);
          const ax = world.rpx[p] - x,
            az = world.rpz[p] - z,
            bx = world.rpx[p + 1] - x,
            bz = world.rpz[p + 1] - z;
          if (Math.max(ax, bx) < -reach || Math.min(ax, bx) > size + reach) continue;
          if (Math.max(az, bz) < -reach || Math.min(az, bz) > size + reach) continue;
          if (layout?.skip(x + (ax + bx) / 2, z + (az + bz) / 2)) continue;
          out.push(ax, az, bx, bz, half, code);
        }
      }
    }
  for (const walk of layout?.walks ?? []) {
    const reach = walk.half + FIELD_BAND;
    for (let k = 0; k + 1 < walk.points.length; k++) {
      const ax = walk.points[k][0] - x,
        az = walk.points[k][1] - z,
        bx = walk.points[k + 1][0] - x,
        bz = walk.points[k + 1][1] - z;
      if (Math.max(ax, bx) < -reach || Math.min(ax, bx) > size + reach) continue;
      if (Math.max(az, bz) < -reach || Math.min(az, bz) > size + reach) continue;
      out.push(ax, az, bx, bz, walk.half, walk.code);
    }
  }
  return out;
}

/**
 * Do pole data (pixels × pixels × 2) vyrazí jeden úsek: v pásu kolem něj zapíše menší
 * vzdálenost a kód povrchu. Při shodě vzdálenosti vyhraje nižší kód, aby výsledek nezávisel
 * na pořadí úseků.
 */
export function stampFieldSegment(data, pixels, spacing, ax, az, bx, bz, half, code) {
  const dx = bx - ax,
    dz = bz - az,
    length2 = dx * dx + dz * dz,
    length = Math.sqrt(length2);
  const reach = half + FIELD_BAND,
    reach2 = reach * reach;
  const ux = length ? dx / length : 0,
    uz = length ? dz / length : 0;
  const j0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach) / spacing)),
    j1 = Math.min(pixels - 1, Math.floor((Math.max(az, bz) + reach) / spacing));
  for (let j = j0; j <= j1; j++) {
    const z = j * spacing;
    // Řádek protíná pás kolem úseku (kapsli) v jediném intervalu: sjednocení dvou kruhů
    // na koncích a obdélníku podél úseku. Body mimo interval se nezkoumají.
    let lo = Infinity,
      hi = -Infinity;
    const ra = reach2 - (z - az) * (z - az);
    if (ra >= 0) {
      const r = Math.sqrt(ra);
      lo = ax - r;
      hi = ax + r;
    }
    const rb = reach2 - (z - bz) * (z - bz);
    if (rb >= 0) {
      const r = Math.sqrt(rb);
      lo = Math.min(lo, bx - r);
      hi = Math.max(hi, bx + r);
    }
    if (length) {
      // |n · (p − a)| ≤ reach a 0 ≤ u · (p − a) ≤ length, kde n = (−uz, ux).
      let xl = -Infinity,
        xh = Infinity;
      // Napříč: −reach ≤ −uz · x + ux · (z − az) ≤ reach.
      const across = ux * (z - az);
      if (Math.abs(uz) < 1e-9) {
        if (Math.abs(across) > reach) xl = Infinity;
      } else {
        const p = (across + reach) / uz,
          q = (across - reach) / uz;
        xl = Math.min(p, q);
        xh = Math.max(p, q);
      }
      // Podél: 0 ≤ ux · x + uz · (z − az) ≤ length.
      const along = uz * (z - az);
      if (Math.abs(ux) < 1e-9) {
        if (along < 0 || along > length) xl = Infinity;
      } else {
        const p = -along / ux,
          q = (length - along) / ux;
        xl = Math.max(xl, Math.min(p, q));
        xh = Math.min(xh, Math.max(p, q));
      }
      if (xl <= xh) {
        lo = Math.min(lo, ax + xl);
        hi = Math.max(hi, ax + xh);
      }
    }
    if (lo > hi) continue;
    const i0 = Math.max(0, Math.ceil(lo / spacing)),
      i1 = Math.min(pixels - 1, Math.floor(hi / spacing));
    const pz = z - az;
    for (let i = i0; i <= i1; i++) {
      const px = i * spacing - ax;
      const t = length2 ? Math.max(0, Math.min(1, (px * dx + pz * dz) / length2)) : 0;
      const ox = px - dx * t,
        oz = pz - dz * t,
        d2 = ox * ox + oz * oz;
      if (d2 > reach2) continue;
      const value = Math.round((Math.max(-FIELD_RANGE, Math.sqrt(d2) - half) + FIELD_RANGE) * SCALE);
      const index = (j * pixels + i) * 2;
      if (value < data[index] || (value === data[index] && code < data[index + 1])) {
        data[index] = value;
        data[index + 1] = code;
      }
    }
  }
}

/**
 * Rozpracovaná mapa vzdáleností dlaždice. step(deadline) zpracuje další úseky a vrátí true,
 * když je mapa hotová; mezitím kontroluje čas, aby stavba nepřekročila rozpočet snímku.
 * Pole data má kanály R, G a je hotové po posledním kroku; empty říká, že v dlaždici cesta není.
 */
export function createPathField(world, x, z, size, pixels = FIELD_PIXELS, contextOf, layout = null) {
  const segments = fieldSegments(world, x, z, size, contextOf, layout);
  const data = new Uint8Array(pixels * pixels * 2);
  // Dvojice bajtů R, G naráz: R = FIELD_EMPTY, G = 0 (pořadí bajtů little-endian).
  new Uint16Array(data.buffer).fill(LITTLE_ENDIAN ? FIELD_EMPTY : FIELD_EMPTY << 8);
  const spacing = fieldSpacing(size, pixels);
  let cursor = 0;
  return {
    data,
    pixels,
    empty: segments.length === 0,
    get done() {
      return cursor >= segments.length;
    },
    step(deadline = Infinity, now = () => performance.now()) {
      while (cursor < segments.length) {
        const s = segments,
          c = cursor;
        stampFieldSegment(data, pixels, spacing, s[c], s[c + 1], s[c + 2], s[c + 3], s[c + 4], s[c + 5]);
        cursor += 6;
        if ((cursor / 6) % 16 === 0 && now() >= deadline) break;
      }
      return cursor >= segments.length;
    },
  };
}

/** Celá mapa najednou (testy a měření). */
export function buildPathField(world, x, z, size, pixels = FIELD_PIXELS, contextOf, layout = null) {
  const job = createPathField(world, x, z, size, pixels, contextOf, layout);
  job.step();
  return job;
}

/** Vzdálenost a kód povrchu v bodě (i, j) mapy. */
export function fieldAt(field, i, j) {
  const index = (j * field.pixels + i) * 2;
  return { distance: decodeDistance(field.data[index]), surface: field.data[index + 1] };
}
