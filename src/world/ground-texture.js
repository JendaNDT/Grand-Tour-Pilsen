import { paintStadium } from './dominanty/grounds.js';
import { paintSady } from './sady-layout.js';
import { paintStreetPaving } from './street-furniture.js';
import { hash } from './hash.js';
import { LC, BK, CHUNK, RC, RF } from '../config.js';
import { FORGE, forgeXZ } from './mill.js';
import { surfaceContext } from './road-verge.js';
import { pick } from './tile-buildings.js';
import { HEX, roadHex } from './tile-roads.js';
import { FIELD_PIXELS, PATH_SURFACE, pathSurfaceCode, pathWidth } from './path-field.js';
import { GREEN_COVER_LAND } from './ground-cover.js';

export const LAND_HEX = {
  [LC.FARMLAND]: '#b5b47a',
  [LC.MEADOW]: '#9bb36a',
  [LC.GRASS]: '#8fb25e',
  [LC.RESIDENTIAL]: '#a9a89d',
  [LC.COMMERCIAL]: '#a9a6a3',
  [LC.INDUSTRIAL]: '#9b9995',
  [LC.RAILWAY]: '#857f76',
  [LC.ALLOTMENTS]: '#8faa6a',
  [LC.CEMETERY]: '#7f9f6a',
  [LC.FOREST]: '#4e7a46',
  [LC.SCRUB]: '#6f9353',
  [LC.PARK]: '#86b560',
  [LC.PITCH]: '#6fae62',
  [LC.PARKING]: '#62656a',
  [LC.PLAZA]: '#b7b0a2',
  [LC.SAND]: '#d9c998',
  [LC.CONSTRUCTION]: '#a59a84',
  [LC.GARDEN]: '#83ad62',
  [LC.PLAYGROUND]: '#c9b98a',
};

export const LAND_GROUP = {
  [LC.FARMLAND]: 0,
  [LC.MEADOW]: 0,
  [LC.RESIDENTIAL]: 0,
  [LC.COMMERCIAL]: 0,
  [LC.INDUSTRIAL]: 0,
  [LC.RAILWAY]: 0,
  [LC.CONSTRUCTION]: 0,
  [LC.FOREST]: 1,
  [LC.SCRUB]: 1,
  [LC.GRASS]: 1,
  [LC.PARK]: 1,
  [LC.ALLOTMENTS]: 1,
  [LC.CEMETERY]: 1,
  [LC.GARDEN]: 1,
  [LC.PITCH]: 2,
  [LC.PLAYGROUND]: 2,
  [LC.PARKING]: 2,
  [LC.PLAZA]: 2,
  [LC.SAND]: 2,
};

export const ORTHOPHOTO_LAND = new Set([LC.FARMLAND, LC.MEADOW, LC.GRASS, LC.SCRUB]);

const FIELD_COLORS = ['#b7ae78', '#aba774', '#b8aa81', '#9fa975', '#bdb47e', '#a69d79', '#adb383', '#aeb078'];

const MEADOW_COLORS = ['#9bad74', '#8da16c', '#9dab77', '#9ca465', '#a5b581'];

const FOREST_COLORS = ['#56744e', '#507050', '#5a784d', '#4a684b', '#55764e'];

/** Podklad: hustá zástavba = „dlážděná“ šedá, jinde zelená (hrubá mapa celého města). */
export function buildDensity(world) {
  const S = 1024;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#9aa873';
  g.fillRect(0, 0, S, S);
  const kx = S / (world.maxX - world.minX),
    kz = S / (world.maxZ - world.minZ);
  for (let i = 0; i < world.bCount; i++) {
    const w = world.bMaxX[i] - world.bMinX[i],
      d = world.bMaxZ[i] - world.bMinZ[i];
    const area = w * d;
    if (area < 40) continue;
    const work = world.b.kind[i] === BK.INDUSTRIAL || world.b.kind[i] === BK.COMMERCIAL;
    g.fillStyle = work ? '#a5a096' : '#aca78d';
    g.globalAlpha = Math.min(work ? 0.46 : 0.23, 0.08 + area / 3200);
    g.beginPath();
    g.arc(
      ((world.bMinX[i] + world.bMaxX[i]) / 2 - world.minX) * kx,
      ((world.bMinZ[i] + world.bMaxZ[i]) / 2 - world.minZ) * kz,
      (26 + Math.sqrt(area) * 0.6) * kx,
      0,
      Math.PI * 2,
    );
    g.fill();
  }
  return cv;
}

/** Seznam ploch a vodních toků zasahujících do každé dlaždice. */
export function buildLandIndex(world, districts) {
  const L = world.l;
  const polys = new Array(world.cols * world.rows),
    lines = new Array(world.cols * world.rows),
    fields = new Map();
  const polyContext = new Uint8Array(world.lCount),
    lineContext = new Uint8Array(L.header.lineCount);
  const put = (arr, x0, x1, z0, z1, id) => {
    const a0 = Math.max(0, Math.floor((x0 - world.minX) / CHUNK)),
      a1 = Math.min(world.cols - 1, Math.floor((x1 - world.minX) / CHUNK));
    const b0 = Math.max(0, Math.floor((z0 - world.minZ) / CHUNK)),
      b1 = Math.min(world.rows - 1, Math.floor((z1 - world.minZ) / CHUNK));
    for (let b = b0; b <= b1; b++)
      for (let a = a0; a <= a1; a++) (arr[b * world.cols + a] || (arr[b * world.cols + a] = [])).push(id);
  };
  for (let i = 0; i < world.lCount; i++) {
    if (world.fountainLand?.has(i) || world.gardenWaterLand?.has(i)) continue;
    let x0 = 1e9,
      x1 = -1e9,
      z0 = 1e9,
      z1 = -1e9;
    for (let v = L.ringStart[L.pRing[i]], ve = L.ringStart[L.pRing[i + 1]]; v < ve; v++) {
      const x = L.vx[v] * 0.1,
        z = L.vz[v] * 0.1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    const shore = L.cls[i] === LC.WATER ? 6 : 0;
    put(polys, x0 - shore, x1 + shore, z0 - shore, z1 + shore, i);
    polyContext[i] = surfaceContext(world, districts, (x0 + x1) * 0.5, (z0 + z1) * 0.5);
    if (L.cls[i] === LC.FARMLAND) {
      const first = L.ringStart[L.pRing[i]],
        last = L.ringStart[L.pRing[i] + 1];
      let longest = 0,
        angle = 0;
      for (let v = first, prev = last - 1; v < last; prev = v++) {
        const dx = L.vx[v] - L.vx[prev],
          dz = L.vz[v] - L.vz[prev];
        const length = dx * dx + dz * dz;
        if (length > longest) {
          longest = length;
          angle = Math.atan2(dz, dx);
        }
      }
      fields.set(i, { angle, pitch: 5.5 + hash(i, 25) * 4, color: pick(FIELD_COLORS, hash(i, 22)) });
    }
  }
  for (let i = 0; i < L.header.lineCount; i++) {
    if (L.lCls[i] > 3) continue;
    let x0 = 1e9,
      x1 = -1e9,
      z0 = 1e9,
      z1 = -1e9;
    for (let v = L.lStart[i], ve = L.lStart[i + 1]; v < ve; v++) {
      const x = L.lx[v] * 0.1,
        z = L.lz[v] * 0.1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    put(lines, x0 - 8, x1 + 8, z0 - 8, z1 + 8, i);
    const mid = (L.lStart[i] + L.lStart[i + 1]) >> 1;
    lineContext[i] = surfaceContext(world, districts, L.lx[mid] * 0.1, L.lz[mid] * 0.1);
  }
  return { polys, lines, fields, polyContext, lineContext };
}

function drawFieldRows(g, field, x0, z0) {
  const { angle, pitch } = field;
  const x = x0 + CHUNK / 2,
    z = z0 + CHUNK / 2;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const u = x * cos + z * sin,
    v = z * cos - x * sin;
  const reach = CHUNK * Math.SQRT1_2 + 2;
  g.save();
  g.clip('evenodd');
  g.rotate(angle);
  for (let row = Math.floor((v - reach) / pitch); row * pitch < v + reach; row++) {
    g.fillStyle = row % 4 === 0 ? '#72694e24' : '#6d654619';
    g.fillRect(u - reach, row * pitch, reach * 2, row % 4 === 0 ? 1.2 : 0.72);
  }
  g.restore();
}

/** Nakreslí povrch země jedné dlaždice (plochy, chodníky, pěšiny, podklad silnic, vodu jako průhlednost). */
export function drawGround(mgr, ci, S, tile, bitmap) {
  const world = mgr.world,
    L = world.l;
  const cxi = ci % world.cols,
    czi = Math.floor(ci / world.cols);
  const cx0 = world.minX + cxi * CHUNK,
    cz0 = world.minZ + czi * CHUNK;
  let sc = mgr.scratch.get(S);
  if (!sc) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    sc = { cv, g: cv.getContext('2d') };
    mgr.scratch.set(S, sc);
  }
  const g = sc.g;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, S, S);
  const dk = mgr.density.width / (world.maxX - world.minX),
    dkz = mgr.density.height / (world.maxZ - world.minZ);
  g.imageSmoothingEnabled = true;
  g.drawImage(mgr.density, (cx0 - world.minX) * dk, (cz0 - world.minZ) * dkz, CHUNK * dk, CHUNK * dkz, 0, 0, S, S);
  const k = S / CHUNK;
  g.setTransform(k, 0, 0, k, -cx0 * k, -cz0 * k);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const polyPath = (i, ctx = g) => {
    ctx.beginPath();
    for (let rg = L.pRing[i], r1 = L.pRing[i + 1]; rg < r1; rg++) {
      const v0 = L.ringStart[rg],
        v1 = L.ringStart[rg + 1];
      for (let v = v0; v < v1; v++) {
        if (v === v0) ctx.moveTo(L.vx[v] * 0.1, L.vz[v] * 0.1);
        else ctx.lineTo(L.vx[v] * 0.1, L.vz[v] * 0.1);
      }
      ctx.closePath();
    }
  };
  const polys = mgr.landIndex.polys[ci];
  let overlay;
  if (bitmap && polys) {
    overlay = mgr.orthoScratch.get(S);
    if (!overlay) {
      overlay = document.createElement('canvas').getContext('2d');
      overlay.canvas.width = overlay.canvas.height = S;
      mgr.orthoScratch.set(S, overlay);
    }
    overlay.setTransform(k, 0, 0, k, -cx0 * k, -cz0 * k);
    overlay.clearRect(cx0, cz0, CHUNK, CHUNK);
  }
  if (polys) {
    for (let group = 0; group < 3; group++) {
      for (const i of polys) {
        const cls = L.cls[i];
        if (LAND_GROUP[cls] !== group) continue;
        polyPath(i);
        const context = mgr.landIndex.polyContext[i];
        const field = mgr.landIndex.fields.get(i);
        let color = LAND_HEX[cls];
        if (field) color = field.color;
        else if (cls === LC.MEADOW) color = pick(MEADOW_COLORS, hash(i, 20));
        else if (cls === LC.FOREST) color = pick(FOREST_COLORS, hash(i, 20));
        else if (cls === LC.PLAZA && context === 2) color = '#b9ae9c';
        else if (cls === LC.RESIDENTIAL && context < 2) color = context ? '#a6aa92' : '#a2ae85';
        g.fillStyle = color;
        g.fill('evenodd');
        if (field && !overlay && hash(i, 24) > 0.15) drawFieldRows(g, field, cx0, cz0);
        if (overlay) {
          overlay.globalCompositeOperation = ORTHOPHOTO_LAND.has(cls) ? 'source-over' : 'destination-out';
          polyPath(i, overlay);
          overlay.fill('evenodd');
        }
      }
    }
  }
  if (overlay) {
    overlay.globalCompositeOperation = 'source-in';
    overlay.drawImage(bitmap, tile.left, tile.top, tile.pixels, tile.pixels, cx0, cz0, CHUNK, CHUNK);
    g.save();
    g.beginPath();
    g.rect(world.playMinX, world.playMinZ, world.playMaxX - world.playMinX, world.playMaxZ - world.playMinZ);
    g.clip();
    g.globalAlpha = 0.8;
    g.globalCompositeOperation = 'soft-light';
    g.drawImage(overlay.canvas, cx0, cz0, CHUNK, CHUNK);
    g.restore();
  }
  // Zeleň ve městě podle ortofota (E112): trávníky a zahrady v zástavbě a mimo mapové plochy.
  if (mgr.greenery && bitmap && tile) paintGreenCover(mgr, g, ci, S, tile, cx0, cz0, polys, polyPath);
  const forgeBasin =
    cx0 < FORGE.x + 126 && cx0 + CHUNK > FORGE.x - 126 && cz0 < FORGE.z + 126 && cz0 + CHUNK > FORGE.z - 126;
  if (forgeBasin) {
    // Trávníky v areálu hamru. Cesty a vodní plochy se kreslí v dalších průchodech.
    const lawn = g.createRadialGradient(FORGE.x, FORGE.z + 7, 17, FORGE.x, FORGE.z + 7, 125);
    lawn.addColorStop(0, 'rgba(137,147,105,0.91)');
    lawn.addColorStop(0.47, 'rgba(147,159,111,0.70)');
    lawn.addColorStop(1, 'rgba(147,159,111,0)');
    g.fillStyle = lawn;
    g.fillRect(cx0, cz0, CHUNK, CHUNK);
  }
  if (polys) {
    for (const i of polys) {
      if (L.cls[i] !== LC.WATER) continue;
      polyPath(i);
      const urban = mgr.landIndex.polyContext[i] === 2;
      g.strokeStyle = urban ? '#8e877650' : '#657c4350';
      g.lineWidth = 10;
      g.stroke();
      g.strokeStyle = urban ? '#766d6260' : '#69725065';
      g.lineWidth = 3;
      g.stroke();
    }
  }
  // potoky
  const lines = mgr.landIndex.lines[ci];
  if (lines) {
    for (const i of lines) {
      const cls = L.lCls[i];
      const width = cls === 0 ? 8 : cls === 1 ? 5 : cls === 2 ? 2.2 : 1.2;
      if (forgeBasin) {
        g.save();
        g.beginPath();
        g.rect(cx0 - 1, cz0 - 1, CHUNK + 2, CHUNK + 2);
        const bounds = [
          [4.2, -20],
          [13.5, -20],
          [12.5, 20],
          [4.2, 20],
        ];
        bounds.forEach(([x, z], index) => (index ? g.lineTo(...forgeXZ(x, z)) : g.moveTo(...forgeXZ(x, z))));
        g.closePath();
        g.clip('evenodd');
      }
      g.beginPath();
      for (let v = L.lStart[i], ve = L.lStart[i + 1]; v < ve; v++) {
        if (v === L.lStart[i]) g.moveTo(L.lx[v] * 0.1, L.lz[v] * 0.1);
        else g.lineTo(L.lx[v] * 0.1, L.lz[v] * 0.1);
      }
      g.strokeStyle = mgr.landIndex.lineContext[i] === 2 ? '#81807158' : '#60734472';
      g.lineWidth = width + 4;
      g.stroke();
      g.strokeStyle = HEX.stream;
      g.lineWidth = width;
      g.stroke();
      if (forgeBasin) g.restore();
    }
  }
  // sousední dlaždice (pásy přesahují přes hranu)
  const near = [];
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      const a = cxi + dx,
        b = czi + dz;
      if (a >= 0 && b >= 0 && a < world.cols && b < world.rows) near.push(b * world.cols + a);
    }
  // štěrkové lože železnice
  g.strokeStyle = HEX.ballast;
  g.lineWidth = 3.4;
  for (const c of near) {
    const rails = world.railChunks[c];
    if (!rails) continue;
    for (const ri of rails) {
      const r = world.rails[ri];
      if (r.cls !== 1 || r.y) continue;
      g.beginPath();
      g.moveTo(r.pts[0], r.pts[1]);
      for (let q = 2; q < r.pts.length; q += 2) g.lineTo(r.pts[q], r.pts[q + 1]);
      g.stroke();
    }
  }
  const R = world.r,
    px = world.rpx,
    pz = world.rpz;
  // E109: pěšiny mají barvu podle povrchu; kde dlaždice má mapu vzdáleností, kreslí se užší,
  // aby rozmazaný okraj zůstal uvnitř ostré hrany ze shaderu.
  const surfaces = Boolean(mgr.pathFields),
    sharp = surfaces && S === FIELD_PIXELS && mgr.texNear !== mgr.texFar;
  // E110 jen se 3D chodníky (od střední předvolby): nízká předvolba vypadá jako dřív.
  const mapSides = Boolean(world.sidewalks && world.sidewalkSides);
  // Pás chodníku podél jedné strany silnice i (body s až e): odsazená čára šířky strany.
  const strokeSides = (i, s, e, standard, style) => {
    const hw = R.w[i] / 2;
    for (const q of [0, 1]) {
      const value = world.sidewalkSides[i * 2 + q];
      // Šířka „default“ je dosavadní šířka chodníku; v textuře zůstává dosavadní pruh.
      const band = value <= 0 ? 0 : world.sidewalkKinds?.[i * 2 + q] === 2 ? value : standard;
      if (!band) continue;
      const sign = q ? -1 : 1;
      g.strokeStyle = style;
      g.lineWidth = band;
      g.beginPath();
      for (let p = s; p <= e; p++) {
        const a = Math.max(s, p - 1),
          b = Math.min(e, p + 1);
        const dx = px[b] - px[a],
          dz = pz[b] - pz[a],
          l = Math.hypot(dx, dz) || 1;
        // Levá strana (OSM) leží ve směru (dz, −dx) od osy.
        const ox = ((sign * dz) / l) * (hw + band / 2),
          oz = ((-sign * dx) / l) * (hw + band / 2);
        if (p === s) g.moveTo(px[p] + ox, pz[p] + oz);
        else g.lineTo(px[p] + ox, pz[p] + oz);
      }
      g.stroke();
    }
  };
  const stroke = (pass) => {
    for (const c of near) {
      const pieces = world.rPieces[c];
      if (!pieces) continue;
      for (let q = 0; q < pieces.length; q += 3) {
        const i = pieces[q],
          cls = R.cls[i],
          flags = R.flags[i];
        if (flags & RF.BRIDGE || world.tunnelRoads.has(i)) continue;
        let width, style;
        if (pass === 0) {
          // chodníky podél ulic
          if (
            cls < RC.PRIMARY ||
            cls > RC.LIVING ||
            cls === RC.PRIMARY_LINK ||
            cls === RC.SECONDARY_LINK ||
            flags & RF.TUNNEL
          )
            continue;
          const verge = mgr.roadVerge[i];
          width = R.w[i] + (verge ? 4 : 3);
          style = verge === 2 ? '#a8a399' : verge ? HEX.sidewalk : '#92947b';
          // E110: každá strana podle mapy (chodník u obrubníku, bez chodníku, jen obrubník).
          if (
            mapSides &&
            (world.walkingWidths?.[i] || world.sidewalkKinds?.[i * 2] || world.sidewalkKinds?.[i * 2 + 1])
          ) {
            strokeSides(i, pieces[q + 1], pieces[q + 2], (verge ? 4 : 3) / 2, style);
            continue;
          }
        } else if (pass === 1) {
          // pěšiny, cyklostezky, polní cesty
          if (cls <= RC.PEDESTRIAN) continue;
          width = R.w[i];
          style = roadHex(cls);
          if (surfaces) {
            style = PATH_SURFACE[pathSurfaceCode(world, i, mgr.pathContext(i))];
            if (sharp) width = Math.max(0.5 * pathWidth(world, i), pathWidth(world, i) - 1);
          }
        } else {
          // podklad vozovek (přesnou geometrii kreslí síť silnic)
          if (cls > RC.PEDESTRIAN) continue;
          // S hladkým profilem silnic v plné šíři: kde terén vystoupí nad pás, vypadá jako vozovka.
          width = world.roadGrade ? R.w[i] : Math.max(1.5, R.w[i] - 1.2);
          style = roadHex(cls);
        }
        g.strokeStyle = style;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(px[pieces[q + 1]], pz[pieces[q + 1]]);
        for (let p = pieces[q + 1] + 1; p <= pieces[q + 2]; p++) {
          // Úsek pěšiny pohlcený do chodníku u obrubníku (E110) se nekreslí.
          if (pass === 1 && mapSides && world.absorbedPaths?.has(p - 1)) g.moveTo(px[p], pz[p]);
          else g.lineTo(px[p], pz[p]);
        }
        g.stroke();
      }
    }
  };
  if (cx0 < 595 && cx0 + CHUNK > 495 && cz0 < -215 && cz0 + CHUNK > -341) paintStadium(g);
  stroke(0);
  paintStreetPaving(g, world.streetPaving?.get(ci));
  stroke(1);
  if (world.sady) paintSady(g, cx0, cz0, CHUNK, sharp);
  stroke(2);
  // zaoblené rohy v textuře země (v dálce, kde se asfaltová síť nekreslí)
  for (const c of near) {
    for (const corner of world.cornerTiles?.get(c) ?? []) {
      g.fillStyle = roadHex(Math.min(R.cls[corner.a.road], R.cls[corner.b.road]));
      g.beginPath();
      corner.polygon.forEach(([x, z], k) => (k ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.closePath();
      g.fill();
    }
  }
  // voda = průhledná místa (hladinu dokreslí shader terénu)
  if (polys) {
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    for (const i of polys) {
      if (L.cls[i] !== LC.WATER) continue;
      polyPath(i);
      g.fill('evenodd');
    }
    g.globalCompositeOperation = 'source-over';
  }
  return sc.cv;
}

/** Barva trávníku v zástavbě podle okolí (2 měřené čtvrti, 1 hustá zástavba, 0 krajina). */
export const LAWN_HEX = Object.freeze(['#80a95a', '#7ca558', '#77a055']);
/** Zesílení krytí z masky zeleně: okraj trávníku v ortofotu bývá smíšený s dlažbou nebo stínem. */
export const LAWN_GAIN = 1.6;

/** Barva trávníku plochy i: podle okolí a mírně proměnlivá podle plochy (±6 % jasu). */
export function lawnColor(context, variation) {
  const hex = LAWN_HEX[context] ?? LAWN_HEX[0];
  const scale = 0.94 + 0.12 * variation;
  const channel = (k) => Math.round(Math.min(255, parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16) * scale));
  return `rgb(${channel(0)},${channel(1)},${channel(2)})`;
}

/**
 * Zeleň ve městě (E112). Maska zeleně bloku ortofota (2 m na bod) dá průhlednost barvě trávníku,
 * po zvětšení na polovinu rozlišení textury s vyhlazením má měkké okraje. Plochy zástavby dostanou
 * vlastní odstín, ostatní mapové plochy a půdorysy budov se z vrstvy vyjmou.
 */
function paintGreenCover(mgr, g, ci, S, tile, cx0, cz0, polys, polyPath) {
  const ortho = mgr.orthophoto,
    mask = ortho?.coverMask(tile.key);
  if (!mask) return;
  const world = mgr.world,
    L = world.l,
    n = tile.pixels,
    R = S / 2;
  let scratch = mgr.greenScratch?.get(S);
  if (!scratch) {
    const small = document.createElement('canvas').getContext('2d');
    small.canvas.width = small.canvas.height = n;
    const large = document.createElement('canvas').getContext('2d');
    large.canvas.width = large.canvas.height = R;
    scratch = { small, large, image: small.createImageData(n, n) };
    (mgr.greenScratch ??= new Map()).set(S, scratch);
  }
  const { small, large, image } = scratch;
  const data = image.data,
    dimension = ortho.dimension;
  const [r, gr, b] = [1, 3, 5].map((k) => parseInt(LAWN_HEX[0].slice(k, k + 2), 16));
  let any = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = 4 * (y * n + x),
        alpha = Math.min(255, Math.round(mask[(tile.top + y) * dimension + tile.left + x] * LAWN_GAIN));
      data[k] = r;
      data[k + 1] = gr;
      data[k + 2] = b;
      data[k + 3] = alpha;
      any |= alpha;
    }
  if (!any) return;
  small.putImageData(image, 0, 0);
  large.setTransform(1, 0, 0, 1, 0, 0);
  large.globalCompositeOperation = 'source-over';
  large.clearRect(0, 0, R, R);
  large.imageSmoothingEnabled = true;
  large.drawImage(small.canvas, 0, 0, R, R);
  const k = R / CHUNK;
  large.setTransform(k, 0, 0, k, -cx0 * k, -cz0 * k);
  for (const i of polys ?? []) {
    polyPath(i, large);
    if (GREEN_COVER_LAND.has(L.cls[i])) {
      // Odstín trávníku plochy; průhlednost zůstává z masky.
      large.globalCompositeOperation = 'source-atop';
      large.fillStyle = lawnColor(mgr.landIndex.polyContext[i], hash(i, 31));
    } else {
      large.globalCompositeOperation = 'destination-out';
      large.fillStyle = '#000';
    }
    large.fill('evenodd');
  }
  // Pod domy zeleň nepatří (ortofoto tam může mít zelenou střechu nebo stín stromu).
  large.globalCompositeOperation = 'destination-out';
  large.fillStyle = '#000';
  const B = world.b;
  const cols = world.cols,
    cx = ci % cols,
    cz = Math.floor(ci / cols);
  const seen = new Set();
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      if (cx + dx < 0 || cz + dz < 0 || cx + dx >= cols || cz + dz >= world.rows) continue;
      for (const i of world.bChunks[(cz + dz) * cols + cx + dx] ?? []) {
        if (seen.has(i)) continue;
        seen.add(i);
        if (
          world.bMaxX[i] < cx0 ||
          world.bMinX[i] > cx0 + CHUNK ||
          world.bMaxZ[i] < cz0 ||
          world.bMinZ[i] > cz0 + CHUNK
        )
          continue;
        large.beginPath();
        for (let rg = B.bRing[i], r1 = B.bRing[i + 1]; rg < r1; rg++) {
          for (let v = B.ringStart[rg], v1 = B.ringStart[rg + 1]; v < v1; v++) {
            if (v === B.ringStart[rg]) large.moveTo(world.bvx[v], world.bvz[v]);
            else large.lineTo(world.bvx[v], world.bvz[v]);
          }
          large.closePath();
        }
        large.fill('evenodd');
      }
    }
  large.globalCompositeOperation = 'source-over';
  g.save();
  g.beginPath();
  g.rect(world.playMinX, world.playMinZ, world.playMaxX - world.playMinX, world.playMaxZ - world.playMinZ);
  g.clip();
  g.drawImage(large.canvas, cx0, cz0, CHUNK, CHUNK);
  g.restore();
}
