import { railOccluder, roadOccluder } from '../game/camera-occlusion.js';
import { coveredHeight, coveredFaces, coveredFloor } from './covered-roads.js';
import { SolidBuf } from './solid-buffer.js';
import { prazdrojThickness } from './prazdroj-bridge.js';
import { pathNormal, BRIDGE_THICKNESS, densePath, offsetDeck } from './road-profile.js';
import { railingFaces } from '../physics/railings.js';
import { approachHeight } from './underpasses.js';
import { RC, QUALITY, RF, DRIVABLE_MAX, CROSSING_HALF_WIDTH } from '../config.js';
import { SURF } from './world.js';
import { gradeBlend, gradeCross } from './road-grade.js';
import { cornerSidewalkSections, sidewalkQuads, sidewalkSections, TRAM_BED_HALF_WIDTH } from './sidewalks.js';
import { TUNNEL_HEIGHT } from './tunnels.js';
import { PAVING_LAYER } from './paving-layers.js';
import { ORIGINAL_IMAGE } from './image-quality.js';
import { lin, DecalBuf, RoadBuf } from './tile-buildings.js';

// -------------------------------------------------------------- silnice ----
const COL = {
  asphalt: lin(0x555453),
  asphaltMinor: lin(0x5e5d5b),
  service: lin(0x656462),
  sidewalk: lin(0x9a9da1),
  pedestrian: lin(0xb3ab9c),
  footway: lin(0xa39f95),
  path: lin(0x8a7a5e),
  track: lin(0x7f7257),
  cycleway: lin(0x8c5b52),
  steps: lin(0x8a8a8a),
  mark: lin(0xdcdcd4),
  markYellow: lin(0xd8b740),
  ballast: lin(0x6a6259),
  rail: lin(0xa6acb2),
  tramBed: lin(0x4b4a49),
  bridge: lin(0x62656a),
  concrete: lin(0x9b9a94),
  railing: lin(0x8d949b),
  bridgeStone: lin(0xa69b87),
};

// tytéž barvy pro kreslení do textury země
export const HEX = {
  asphalt: '#555453',
  asphaltMinor: '#5e5d5b',
  service: '#656462',
  sidewalk: '#9a9da1',
  pedestrian: '#b3ab9c',
  footway: '#a39f95',
  path: '#8a7a5e',
  track: '#7f7257',
  cycleway: '#8c5b52',
  steps: '#8a8a8a',
  ballast: '#6a6259',
  stream: '#577982',
};

// Barvy povrchů pěšin a cest (E109) jsou v path-field.js, aby je shader terénu načetl bez sítě silnic.
export { PATH_SURFACE } from './path-field.js';

function roadColor(cls) {
  if (cls <= RC.TERTIARY_LINK) return COL.asphalt;
  if (cls <= RC.LIVING) return COL.asphaltMinor;
  if (cls === RC.SERVICE) return COL.service;
  if (cls === RC.PEDESTRIAN) return COL.pedestrian;
  if (cls === RC.TRACK) return COL.track;
  if (cls === RC.FOOTWAY) return COL.footway;
  if (cls === RC.PATH) return COL.path;
  if (cls === RC.CYCLEWAY) return COL.cycleway;
  return COL.steps;
}

export function roadHex(cls) {
  if (cls <= RC.TERTIARY_LINK) return HEX.asphalt;
  if (cls <= RC.LIVING) return HEX.asphaltMinor;
  if (cls === RC.SERVICE) return HEX.service;
  if (cls === RC.PEDESTRIAN) return HEX.pedestrian;
  if (cls === RC.TRACK) return HEX.track;
  if (cls === RC.FOOTWAY) return HEX.footway;
  if (cls === RC.PATH) return HEX.path;
  if (cls === RC.CYCLEWAY) return HEX.cycleway;
  return HEX.steps;
}

const LIFT_MARK = 0.02,
  LIFT_RAIL = 0.035;

/** Vozovku u portálu tvoří samostatný pás s přesným podélným profilem. */
function trimApproach(D, start, end) {
  const outside = (p, x, z) => (x - p.outside.x) * p.dx + (z - p.outside.z) * p.dz <= 0;
  if (start) {
    const i = D.x.findIndex((x, k) => outside(start, x, D.z[k]));
    if (i < 0) return false;
    D.x.splice(0, i, start.outside.x);
    D.z.splice(0, i, start.outside.z);
    D.px = start.x;
    D.pz = start.z;
  }
  if (end) {
    const i = D.x.findLastIndex((x, k) => outside(end, x, D.z[k]));
    if (i < 0) return false;
    D.x.splice(i + 1, D.x.length, end.outside.x);
    D.z.splice(i + 1, D.z.length, end.outside.z);
    D.nx = end.x;
    D.nz = end.z;
  }
  D.n = D.x.length;
  return D.n >= 2;
}

/** Výšky hladkého profilu silnice pro zahuštěnou čáru (vozovka i značení leží na profilu). */
// V ručně doladěných místech zůstane NaN a pás tam kopíruje terén jako dřív.
function gradeDense(world, D, road, s) {
  const entry = world.upperApproaches?.get(road);
  if (entry) {
    let along = entry.stations[s - world.rOff[road]];
    D.apron = D.x.map((x, k) => {
      if (k) along += Math.hypot(x - D.x[k - 1], D.z[k] - D.z[k - 1]);
      return approachHeight(entry, along);
    });
  }
  const grade = world.roadGrade;
  if (!(grade?.start[road] >= 0)) return;
  let station = grade.station[s] + Math.hypot(D.x[0] - world.rpx[s], D.z[0] - world.rpz[s]);
  D.y = new Array(D.n);
  D.blend = new Array(D.n);
  D.cross = new Array(D.n);
  D.hw = world.r.w[road] / 2;
  for (let k = 0; k < D.n; k++) {
    if (k) station += Math.hypot(D.x[k] - D.x[k - 1], D.z[k] - D.z[k - 1]);
    D.y[k] = world.roadGradeAt(road, station) + SURF;
    D.blend[k] = gradeBlend(grade, road, station);
    D.cross[k] = gradeCross(grade, road, station);
  }
}

/** Příčný sklon husté cesty: výška bodu nad osou (vzdálenost od úseku k se znaménkem, nejvýš hw). */
function denseCross(D, k, t, x, z) {
  if (!D.cross) return 0;
  const a = Math.min(k, D.n - 2),
    k1 = Math.min(D.n - 1, k + 1);
  const ex = D.x[a + 1] - D.x[a],
    ez = D.z[a + 1] - D.z[a],
    len = Math.hypot(ex, ez);
  if (!len) return 0;
  const u = Math.max(-D.hw, Math.min(D.hw, ((z - D.z[a]) * ex - (x - D.x[a]) * ez) / len));
  return (D.cross[k] + (D.cross[k1] - D.cross[k]) * t) * u;
}

/**
 * Výška pásu v bodě (x, z) mezi body k a k+1 husté cesty (t = poloha mezi nimi): z profilu,
 * v přechodu k chráněným místům, u volných konců a bez profilu z terénu.
 */
function denseY(world, D, k, t, x, z) {
  if (D.apron && Number.isFinite(D.apron[k])) {
    const next = D.apron[Math.min(k + 1, D.n - 1)];
    if (!t || Number.isFinite(next)) return t ? D.apron[k] + t * (next - D.apron[k]) : D.apron[k];
  }
  if (!D.y) return world.heightAt(x, z) + SURF;
  const k1 = Math.min(D.n - 1, k + 1);
  const y = D.y[k] + (D.y[k1] - D.y[k]) * t;
  if (y !== y) return world.heightAt(x, z) + SURF;
  let surface = y + denseCross(D, k, t, x, z);
  if (D.covered) return coveredHeight(D.covered, x, z, surface);
  if (!D.blend) return surface;
  if (world.inJunction(x, z)) {
    const shared = world.junctionSurfaceAt(x, z);
    if (Number.isFinite(shared)) surface = shared + SURF;
  }
  const blend = D.blend[k] + t * (D.blend[k1] - D.blend[k]);
  return blend < 1 ? (1 - blend) * (world.heightAt(x, z) + SURF) + blend * surface : surface;
}

// Barvy chodníku: žulový obrubník, líc ve stínu, dlažba v měřených čtvrtích a asfaltový chodník.
const SIDEWALK_COLORS = {
  curb: lin(0x8f8e89),
  face: lin(0x6f6e6a),
  skirt: lin(0x76746f),
  cap: lin(0x7f7e79),
  paving: lin(0x928c82),
  asphalt: lin(0x76797e),
};

// Okraj asfaltu zaobleného rohu leží pod pásem vozovky o tolik (m).
const CORNER_UNDER = 0.02;

// Chodníky se kreslí jen poblíž; dál stačí chodník v textuře země.
export const SIDEWALK_VIEW = 380,
  SIDEWALK_BUILD = 500;

/** Chodník s obrubníkem podél části silnice nebo kolem zaobleného rohu (viz sidewalks.js). */
export function drawSidewalks(world, solid, road, s, e, corner = null) {
  const sides = corner ? [cornerSidewalkSections(world, corner)].filter(Boolean) : sidewalkSections(world, road, s, e);
  if (!sides?.length) return;
  const paved = Boolean(world.sidewalkPaving?.[road]);
  const walk = paved ? SIDEWALK_COLORS.paving : SIDEWALK_COLORS.asphalt;
  // Dlažba chodníku (E107): v měřených čtvrtích drobná mozaika, jinde asfaltový chodník.
  const layer = paved ? PAVING_LAYER.mozaika : PAVING_LAYER.asfalt;
  for (const sections of sides) {
    sidewalkQuads(sections, (a, b, c, d, part, section, next) => {
      const color = part === 'walk' ? walk : SIDEWALK_COLORS[part];
      const shade = part === 'face' || part === 'skirt' ? 0.85 : 1;
      if (!solid.walkQuad) return solid.quad(a, b, c, d, color, shade);
      const after = next ?? section;
      solid.walkQuad(
        [a, b, c, d],
        [section, after, after, section],
        color,
        shade,
        part === 'walk' ? layer : -1,
        WALK_PART[part],
      );
    });
  }
}

/** Díly chodníku v atributu walkInfo (viz WalkBuf). */
const WALK_PART = { face: 0, cap: 0, skirt: 0, curb: 1, walk: 2 };

/** Pás položený na terén (nebo na mostovku). center = přidat středovou řadu bodů (lépe kopíruje terén). */
/** Pás podél osy D. covered[k] = bod osy leží pod jiným povrchem; úsek mezi dvěma takovými body se vynechá. */
function ribbon(world, buf, D, hw, col, lateral, lift, capStart, capEnd, center, road, covered = null) {
  const n = D.n;
  let pL = -1,
    pC = -1,
    pR = -1;
  let along = road?.start ?? 0;
  for (let k = 0; k < n; k++) {
    const yFn = (x, z) => denseY(world, D, k, 0, x, z) + lift;
    const nr = pathNormal(D, k);
    const nx = nr.x,
      nz = nr.z,
      sc = nr.scale;
    if (road && k) along += Math.hypot(D.x[k] - D.x[k - 1], D.z[k] - D.z[k - 1]);
    if (nr.dot < 0.93 && !covered?.[k])
      buf.disc(D.x[k] + nx * lateral, D.z[k] + nz * lateral, hw, col, yFn, 8, road, along, nx, nz);
    const cx = D.x[k] + nx * lateral * sc,
      cz = D.z[k] + nz * lateral * sc;
    const lx = cx - nx * hw * sc,
      lz = cz - nz * hw * sc,
      rx = cx + nx * hw * sc,
      rz = cz + nz * hw * sc;
    const L = buf.v(lx, yFn(lx, lz), lz, col, along, -hw, road),
      R = buf.v(rx, yFn(rx, rz), rz, col, along, hw, road);
    let C = -1;
    if (center) C = buf.v(cx, yFn(cx, cz), cz, col, along, 0, road);
    if (pL >= 0 && !(covered?.[k] && covered[k - 1])) {
      if (center) {
        buf.quad(pL, pC, C, L);
        buf.quad(pC, pR, R, C);
      } else buf.quad(pL, pR, R, L);
    }
    pL = L;
    pC = C;
    pR = R;
    if ((k === 0 && capStart) || (k === n - 1 && capEnd)) buf.disc(cx, cz, hw, col, yFn, 8, road, along, nx, nz);
  }
}

/** Přerušovaná čára. */
function dashes(world, buf, D, hw, col, dash, gap, lateral, lift) {
  let acc = 0;
  const period = dash + gap;
  for (let k = 0; k < D.n - 1; k++) {
    const x1 = D.x[k],
      z1 = D.z[k];
    let dx = D.x[k + 1] - x1,
      dz = D.z[k + 1] - z1;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    dx /= len;
    dz /= len;
    const nx = -dz,
      nz = dx;
    const yAt = (x, z, t) => denseY(world, D, k, t, x, z) + lift;
    let s = -acc;
    while (s < len) {
      const s0 = Math.max(0, s),
        s1 = Math.min(len, s + dash);
      if (s1 - s0 > 0.3) {
        const ax = x1 + dx * s0 + nx * lateral,
          az = z1 + dz * s0 + nz * lateral;
        const bx = x1 + dx * s1 + nx * lateral,
          bz = z1 + dz * s1 + nz * lateral;
        const ya = yAt(ax, az, s0 / len),
          yb = yAt(bx, bz, s1 / len);
        const a = buf.v(ax - nx * hw, ya, az - nz * hw, col),
          b = buf.v(ax + nx * hw, ya, az + nz * hw, col);
        const c = buf.v(bx + nx * hw, yb, bz + nz * hw, col),
          d = buf.v(bx - nx * hw, yb, bz - nz * hw, col);
        buf.quad(a, b, c, d);
      }
      s += period;
    }
    acc = (acc + len) % period;
  }
}

/** Těleso mostu: deska pod vozovkou, zábradlí a pilíře až na terén. */
function bridgeSlab(world, solid, D, hw, topCol, supports = true, depth = BRIDGE_THICKNESS) {
  const n = D.n;
  if (n < 2 || !D.y) return;
  const T = depth - 0.04;
  const L = [],
    R = [];
  for (let k = 0; k < n; k++) {
    const nr = pathNormal(D, k);
    const sc = Math.min(nr.scale, 1.5);
    const width = D.widths?.[k] ?? hw;
    L.push([D.x[k] - nr.x * width * sc, D.z[k] - nr.z * width * sc]);
    R.push([D.x[k] + nr.x * width * sc, D.z[k] + nr.z * width * sc]);
  }
  let acc = 13;
  for (let k = 0; k < n - 1; k++) {
    const y0 = D.y[k] - 0.04,
      y1 = D.y[k + 1] - 0.04;
    const l0 = L[k],
      l1 = L[k + 1],
      r0 = R[k],
      r1 = R[k + 1];
    solid.quad([l0[0], y0, l0[1]], [l1[0], y1, l1[1]], [r1[0], y1, r1[1]], [r0[0], y0, r0[1]], topCol); // vršek
    solid.quad(
      [l0[0], y0 - T, l0[1]],
      [r0[0], y0 - T, r0[1]],
      [r1[0], y1 - T, r1[1]],
      [l1[0], y1 - T, l1[1]],
      COL.concrete,
      0.55,
    ); // spodek
    solid.quad(
      [l0[0], y0 - T, l0[1]],
      [l1[0], y1 - T, l1[1]],
      [l1[0], y1, l1[1]],
      [l0[0], y0, l0[1]],
      COL.concrete,
      0.85,
    );
    solid.quad(
      [r0[0], y0, r0[1]],
      [r1[0], y1, r1[1]],
      [r1[0], y1 - T, r1[1]],
      [r0[0], y0 - T, r0[1]],
      COL.concrete,
      0.85,
    );
    // pilíře po ~26 m, kde je pod mostem dost místa
    if (!supports) continue;
    const len = Math.hypot(D.x[k + 1] - D.x[k], D.z[k + 1] - D.z[k]);
    acc += len;
    while (acc >= 26 && len > 0) {
      acc -= 26;
      const t = Math.min(1, Math.max(0, 1 - acc / len));
      const x = D.x[k] + (D.x[k + 1] - D.x[k]) * t,
        z = D.z[k] + (D.z[k + 1] - D.z[k]) * t;
      const yb = y0 + (y1 - y0) * t - T,
        g = world.heightAt(x, z);
      const halfWidth = Math.min(0.9, hw * 0.35);
      if (yb - g > 2.5 && world.bridgeSupportAllowed(x, z, g, yb, halfWidth)) {
        solid.box(x, g - 0.6, yb, z, halfWidth, COL.concrete);
      }
    }
  }
}

function railAbutments(world, solid, path, halfWidth) {
  for (const [end, next] of [
    [0, 1],
    [path.n - 1, path.n - 2],
  ]) {
    const x = path.x[end],
      z = path.z[end],
      y = path.y[end] - 0.09;
    const dx = x - path.x[next],
      dz = z - path.z[next],
      length = Math.hypot(dx, dz);
    if (length < 0.01) continue;
    // Ve směru ven z mostu sahá opěra pod navazující násep.
    const corner = (along, across) => [
      x + (dx * along - dz * across) / length,
      y,
      z + (dz * along + dx * across) / length,
    ];
    const a = corner(-0.28, -halfWidth),
      b = corner(-0.28, halfWidth);
    const c = corner(2.8, halfWidth + 0.65),
      d = corner(2.8, -halfWidth - 0.65);
    const foot = ([u, , v]) => [u, Math.min(y - 0.2, world.heightAt(u, v) - 0.35), v];
    solid.quad(a, d, c, b, COL.concrete);
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, d],
      [d, a],
    ]) {
      solid.quad(q, p, foot(p), foot(q), COL.concrete, 0.86);
    }
  }
}

function buildTrackUnderpass(world, solid, [x, z, endX, endZ, halfWidth, clearance]) {
  const length = Math.hypot(endX - x, endZ - z);
  if (length < 0.01) return;
  const dx = (endX - x) / length,
    dz = (endZ - z) / length;
  const floor = [world.heightAt(x, z), world.heightAt(endX, endZ)];
  const outer = halfWidth + 0.42,
    roof = clearance + 0.52;
  const point = (end, side, h) => [
    x + end * dx * length - dz * side,
    floor[end] + h,
    z + end * dz * length + dx * side,
  ];
  solid.quad(
    point(0, -outer, roof),
    point(1, -outer, roof),
    point(1, outer, roof),
    point(0, outer, roof),
    COL.concrete,
  );
  solid.quad(
    point(0, -halfWidth, clearance),
    point(0, halfWidth, clearance),
    point(1, halfWidth, clearance),
    point(1, -halfWidth, clearance),
    COL.concrete,
    0.62,
  );
  for (const direction of [-1, 1]) {
    const side = direction * halfWidth;
    solid.quad(
      point(0, side, -0.6),
      point(1, side, -0.6),
      point(1, side, clearance),
      point(0, side, clearance),
      COL.concrete,
      0.86,
    );
    solid.quad(
      point(0, direction * outer, -0.6),
      point(0, direction * outer, roof),
      point(1, direction * outer, roof),
      point(1, direction * outer, -0.6),
      COL.concrete,
    );
    for (const end of [0, 1]) {
      solid.quad(
        point(end, side, -0.6),
        point(end, direction * outer, -0.6),
        point(end, direction * outer, roof),
        point(end, side, roof),
        COL.concrete,
      );
    }
  }
  for (const end of [0, 1]) {
    solid.quad(
      point(end, -outer, clearance),
      point(end, outer, clearance),
      point(end, outer, roof),
      point(end, -outer, roof),
      COL.concrete,
    );
  }
}

function rondelMarkings(world, marks, path, laneWidth, surfaceWidth, lanes) {
  if (lanes === 2) {
    dashes(world, marks, path, 0.06, COL.mark, 2.6, 3.4, 0, LIFT_MARK);
    return;
  }
  const outerLine = laneWidth - 0.12;
  const innerLine = -surfaceWidth + 0.24;
  ribbon(world, marks, path, 0.064, COL.mark, outerLine, LIFT_MARK);
  ribbon(world, marks, path, 0.064, COL.mark, -outerLine, LIFT_MARK);
  ribbon(world, marks, path, 0.064, COL.mark, innerLine, LIFT_MARK);
  let spacing = 1.5;
  for (let k = 1; k < path.n; k++) {
    const x = path.x[k - 1],
      z = path.z[k - 1];
    const dx = path.x[k] - x,
      dz = path.z[k] - z,
      length = Math.hypot(dx, dz);
    if (length < 0.001) continue;
    const tx = dx / length,
      tz = dz / length;
    const y0 = denseY(world, path, k - 1, 0, x, z),
      y1 = denseY(world, path, k, 0, path.x[k], path.z[k]);
    const y = y0 + LIFT_MARK,
      slope = (y1 - y0) / length;
    const vertex = (along, across) =>
      marks.v(x + tx * along - tz * across, y + slope * along, z + tz * along + tx * across, COL.mark);
    while (spacing + 0.85 < length) {
      marks.quad(
        vertex(spacing, innerLine),
        vertex(spacing + 0.63, -outerLine),
        vertex(spacing + 0.85, -outerLine),
        vertex(spacing + 0.22, innerLine),
      );
      spacing += 2.1;
    }
    spacing = Math.max(0.35, spacing - length);
  }
}

function rondelAbutments(world, solid, ci) {
  for (const [a, b, top] of world.rondel?.walls.get(ci) ?? []) {
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3);
    const vertex = (t) => {
      const x = a[0] + (b[0] - a[0]) * t,
        z = a[1] + (b[1] - a[1]) * t;
      return { x, z, floor: world.heightAt(x, z) - 0.22 };
    };
    for (let i = 1; i <= steps; i++) {
      const p = vertex((i - 1) / steps),
        q = vertex(i / steps);
      if (Math.min(p.floor, q.floor) > top - 0.2) continue;
      solid.quad(
        [p.x, Math.min(p.floor, top), p.z],
        [q.x, Math.min(q.floor, top), q.z],
        [q.x, top, q.z],
        [p.x, top, p.z],
        COL.concrete,
      );
    }
  }
}

function stoneBridge(world, solid, D, hw, arches, supports) {
  const a = [D.x[0], D.z[0]],
    b = [D.x.at(-1), D.z.at(-1)];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = (a[1] - b[1]) / length,
    nz = (b[0] - a[0]) / length;
  const stone = lin(0xa69b87);
  const deck = (t) => D.y[0] * (1 - t) + D.y.at(-1) * t;
  const point = (t, side, y) => [a[0] + (b[0] - a[0]) * t + nx * side, y, a[1] + (b[1] - a[1]) * t + nz * side];
  const bed =
    Math.min(world.heightAt(...a), world.heightAt(...b), world.heightAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) - 1.1;
  const stops = supports ?? Array.from({ length: arches + 1 }, (_, i) => i / arches);
  const samples = [0];
  if (stops[0] > 0) samples.push(stops[0]);
  for (let j = 1; j < stops.length; j++) {
    for (let i = 1; i <= 24; i++) samples.push(stops[j - 1] + ((stops[j] - stops[j - 1]) * i) / 24);
  }
  if (stops.at(-1) < 1) samples.push(1);
  const soffit = (t) => {
    const j = stops.findIndex((end) => end >= t);
    if (j <= 0) return bed;
    const local = (t - stops[j - 1]) / (stops[j] - stops[j - 1]);
    const span = Math.max(0, 1 - ((local - 0.5) / 0.44) ** 2);
    return bed + Math.sqrt(span) * Math.max(0.2, deck(t) - bed - 0.85);
  };
  for (let i = 1; i < samples.length; i++) {
    const t0 = samples[i - 1],
      t1 = samples[i];
    const y0 = deck(t0) - 0.04,
      y1 = deck(t1) - 0.04;
    const u0 = soffit(t0),
      u1 = soffit(t1);
    solid.quad(point(t0, -hw, y0), point(t1, -hw, y1), point(t1, hw, y1), point(t0, hw, y0), COL.sidewalk);
    solid.quad(point(t0, -hw, u0), point(t0, hw, u0), point(t1, hw, u1), point(t1, -hw, u1), stone, 0.66);
    for (const side of [-hw, hw]) {
      solid.quad(point(t0, side, u0), point(t1, side, u1), point(t1, side, deck(t1)), point(t0, side, deck(t0)), stone);
    }
  }
}

function drawClosure(world, solid, [x, z, dx, dz, width]) {
  const white = lin(0xf5ede0),
    red = lin(0xc92320),
    base = lin(0x545357);
  const count = Math.ceil((width + 0.5) / 0.65);
  const point = (side, ahead, lift) => {
    const px = x - dz * side + dx * ahead,
      pz = z + dx * side + dz * ahead;
    return [px, world.heightAt(px, pz) + lift, pz];
  };
  for (let i = 0; i < count; i++) {
    const a = (width + 0.5) * (i / count - 0.5),
      b = (width + 0.5) * ((i + 1) / count - 0.5);
    for (const end of [-0.24, 0.24]) {
      solid.quad(
        point(a, end, 0.28),
        point(b, end, 0.28),
        point(b, end, 0.88),
        point(a, end, 0.88),
        i % 2 ? white : red,
      );
    }
    solid.quad(point(a, -0.24, 0.88), point(b, -0.24, 0.88), point(b, 0.24, 0.88), point(a, 0.24, 0.88), white);
  }
  for (const side of [-width / 2, width / 2, 0]) {
    const [px, y, pz] = point(side, 0, 0);
    solid.box(px, y - 0.15, y + 0.67, pz, 0.18, base);
  }
}

export function buildTunnel(world, tunnel) {
  const solid = new SolidBuf(),
    lights = new SolidBuf();
  const concrete = lin(0x696963),
    ceiling = lin(0x33343a),
    road = lin(0x41454d);
  const white = lin(0xcfd3d7),
    amber = lin(0xffe4b3);
  const { points, halfWidth: hw } = tunnel;
  const D = densePath(
    points.map((p) => p.x),
    points.map((p) => p.z),
    points.map((p) => p.y),
    0,
    points.length - 1,
    0,
    points.length - 1,
    4,
  );
  const sections = Array.from({ length: D.n }, (_, k) => {
    const { x, z, scale } = pathNormal(D, k);
    return (side, h) => [D.x[k] + x * side * scale, D.y[k] + h, D.z[k] + z * side * scale];
  });
  const [start, end] = tunnel.portals;
  const beyond = (p, k) => (D.x[k] - p.x) * p.dx + (D.z[k] - p.z) * p.dz;
  const wallTop = (at, side) => {
    const [x, y, z] = at(side, 0);
    return Math.max(0.03, world.heightAt(x, z) - y + 0.12);
  };
  const H = TUNNEL_HEIGHT;
  for (let k = 0; k < D.n - 1; k++) {
    const a = sections[k],
      b = sections[k + 1];
    const inside = beyond(start, k) >= -0.01 && beyond(end, k + 1) >= -0.01;
    // Nad stropem Valíku leží terén, který do mapy stínů nekreslíme.
    const daylight = inside ? 0.11 + 0.89 * Math.exp(-Math.min(beyond(start, k + 1), beyond(end, k)) / 2.8) : 1;
    solid.quad(a(-hw, 0), b(-hw, 0), b(hw, 0), a(hw, 0), road, daylight);
    for (const side of [-hw, hw]) {
      const h0 = inside ? H : wallTop(a, side),
        h1 = inside ? H : wallTop(b, side);
      solid.quad(a(side, -0.2), b(side, -0.2), b(side, h1), a(side, h0), concrete, daylight);
      const line = side - Math.sign(side) * 0.85;
      lights.quad(a(line - 0.06, 0.014), b(line - 0.06, 0.014), b(line + 0.06, 0.014), a(line + 0.06, 0.014), white);
    }
    if (k % 3 !== 0) lights.quad(a(-0.07, 0.014), b(-0.07, 0.014), b(0.07, 0.014), a(0.07, 0.014), white);
    if (!inside) continue;
    solid.quad(a(-hw, H), a(hw, H), b(hw, H), b(-hw, H), ceiling, daylight);
    if (k % 5 === 0) {
      for (const side of [-hw + 0.32, hw - 0.32]) {
        lights.quad(
          a(side - 0.12, H - 0.05),
          a(side + 0.12, H - 0.05),
          b(side + 0.12, H - 0.05),
          b(side - 0.12, H - 0.05),
          amber,
        );
      }
    }
  }
  for (const p of tunnel.portals) {
    const point = (side, height) => [p.x - p.dz * side, p.y + height, p.z + p.dx * side];
    const outer = hw + 0.65;
    solid.quad(point(-outer, H), point(outer, H), point(outer, H + 0.9), point(-outer, H + 0.9), concrete);
    for (const side of [-1, 1]) {
      solid.quad(point(side * hw, 0), point(side * outer, 0), point(side * outer, H), point(side * hw, H), concrete);
    }
  }
  return { solid: solid.geometry(), lights: lights.geometry() };
}

export function* buildRoads(world, ci, manager) {
  const pieces = world.rPieces[ci];
  const R = world.r,
    px = world.rpx,
    pz = world.rpz,
    py = world.rpy,
    off = world.rOff;
  const asphalt = QUALITY.roadDetail ? new RoadBuf() : new DecalBuf(),
    marks = new DecalBuf(),
    solid = new SolidBuf();

  const solidRanges = [],
    asphaltRanges = [],
    markRanges = [];
  const record = (ranges, id, start, end) => {
    if (end > start) ranges.push({ id, start, count: end - start });
  };
  const geometryFor = (buffer, ranges) => {
    const geometry = buffer.geometry();
    if (geometry && ranges.length) geometry.userData.cameraOcclusion = ranges;
    return geometry;
  };

  for (const face of world.forecourtWalls.get(ci) ?? []) solid.quad(...face.corners, face.color);
  const surfaceStep = world.gradeTerrain.has(ci) ? world.gradeStep : 4;
  // Koleje. Tramvajový pás se nekreslí tam, kde kolej vede po vozovce: tam je povrchem asfalt ulice
  // a koleje leží v něm. Pás často leží v sousední dlaždici než ulice a jeho překryv s asfaltem se
  // kreslil jednou tak, jednou onak (vedle pásu zůstával pruh jiného asfaltu). Zbytek pásu se kreslí
  // před silnicemi. ?obraz=puvodni vrací původní pás.
  const rails = world.railChunks[ci];
  const railPaths = new Map();
  const railPath = (ri) => {
    if (!railPaths.has(ri)) {
      const rail = world.rails[ri];
      const n = rail.pts.length / 2;
      const rx = new Float32Array(n),
        rz = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        rx[k] = rail.pts[k * 2];
        rz[k] = rail.pts[k * 2 + 1];
      }
      railPaths.set(ri, densePath(rx, rz, rail.y, 0, n - 1, 0, n - 1, rail.y ? 1e9 : surfaceStep));
    }
    return railPaths.get(ri);
  };
  const tramBed = (ri) => {
    const D = railPath(ri);
    const covered = ORIGINAL_IMAGE
      ? null
      : Uint8Array.from({ length: D.n }, (_, k) => (world.insideOtherCarriageway(-1, D.x[k], D.z[k]) ? 1 : 0));
    ribbon(world, asphalt, D, TRAM_BED_HALF_WIDTH, COL.tramBed, 0, 0.004, false, false, false, null, covered);
  };
  if (rails && !ORIGINAL_IMAGE)
    for (const ri of rails) {
      const rail = world.rails[ri];
      if (rail.cls === 0) {
        const start = asphalt.i.length;
        tramBed(ri);
        if (rail.y) record(asphaltRanges, railOccluder(ri), start, asphalt.i.length);
      }
      yield;
    }
  if (pieces) {
    for (let q = 0; q < pieces.length; q += 3) {
      if (q % 12 === 0) yield;
      const i = pieces[q],
        s = pieces[q + 1],
        e = pieces[q + 2];
      const a = off[i],
        b = off[i + 1] - 1;
      const cls = R.cls[i],
        w = R.w[i],
        flags = R.flags[i];
      if (world.tunnelRoads.has(i) || flags & RF.SHARED_DECK || world.rondel?.trackAccess.has(i)) continue;
      const bridge = (flags & RF.BRIDGE) !== 0;
      const paved = cls <= DRIVABLE_MAX || cls === RC.PEDESTRIAN;
      const measured = world.elevatedWidths?.get(i);
      const ring = world.rondel?.ring.has(i);
      if (!paved && !bridge && measured === undefined && !world.upperApproaches?.has(i)) continue; // běžné chodníky jsou v textuře země
      const hw = w / 2;
      const covered = world.coveredRoads?.get(i);
      const raised = bridge || measured !== undefined || Boolean(covered);
      const D = densePath(px, pz, raised ? py : null, s, e, a, b, bridge ? 1e9 : covered ? 1 : surfaceStep);
      D.covered = covered;
      const approach = world.tunnelApproaches.get(i);
      const start = s === a && approach?.start,
        end = e === b && approach?.end;
      if ((start || end) && !trimApproach(D, start, end)) continue;
      const fadeable = (bridge || measured !== undefined) && !world.archedBridges.has(i) && !covered;
      const solidStart = solid.p.length / 3;
      const asphaltStart = asphalt.i.length;
      const marksStart = marks.i.length;
      if (!raised) gradeDense(world, D, i, s);
      const col = ring ? COL.asphalt : bridge && cls <= DRIVABLE_MAX ? COL.bridge : roadColor(cls);
      const surfaceWidth = covered?.halfWidth ?? (measured === undefined ? hw : measured - (ring ? 0.16 : 0.12));
      const curb = manager.roadVerge[i] && !raised && cls !== RC.PRIMARY_LINK && cls !== RC.SECONDARY_LINK;
      // Pěší zóna s dlažbou potřebuje staničení podél ulice pro řady kostek (roadMeters).
      const pavedZone = manager.paving && cls === RC.PEDESTRIAN && !bridge && measured === undefined;
      const road =
        QUALITY.roadDetail && (cls <= DRIVABLE_MAX || pavedZone)
          ? {
              start: manager.roadStations[s] + Math.hypot(D.x[0] - px[s], D.z[0] - pz[s]),
              // Záporný jízdní pruh označí pěší zónu s kostkami (asphalt.js).
              lane: pavedZone ? -1 : (2 * surfaceWidth) / Math.max(1, R.lanes[i]),
              width: curb && !pavedZone ? surfaceWidth : -surfaceWidth,
              wear: pavedZone ? 0 : manager.roadWear[i],
            }
          : null;
      if (covered) {
        const vertex = ([x, y, z, along, across]) => asphalt.v(x, y, z, col, (road?.start ?? 0) + along, across, road);
        // Asfalt a čáry se vrství přes pevný povrch. Pod otvorem v terénu
        // musí i podlaha zapsat svou vzdálenost do hloubkové mapy.
        const base = ([x, y, z]) => [x, y - 0.03, z];
        coveredFloor(covered, D, (a, b, c, d) => {
          solid.quad(base(a), base(b), base(c), base(d), col);
          asphalt.quad(vertex(a), vertex(b), vertex(c), vertex(d));
        });
      } else
        ribbon(
          world,
          asphalt,
          D,
          surfaceWidth,
          col,
          0,
          0,
          s === a && !start,
          e === b && !end,
          hw > 2.2 && !raised,
          road,
        );
      if (covered) coveredFaces(world, covered, D, (a, b, c, d) => solid.quad(a, b, c, d, COL.concrete));
      if (bridge) {
        const arches = world.archedBridges.get(i);
        const calibration = world.deckCalibrations.get(i);
        const deck = offsetDeck(D, calibration);
        if (arches) stoneBridge(world, solid, deck, world.deckHalfWidth(i), arches, calibration?.archStops);
        else
          bridgeSlab(
            world,
            solid,
            deck,
            world.deckHalfWidth(i),
            cls <= RC.LIVING ? COL.sidewalk : COL.concrete,
            measured === undefined && i !== world.prazdrojRoad,
            i === world.prazdrojRoad ? prazdrojThickness : undefined,
          );
      } else if (measured !== undefined && D.y.some((y, k) => y - world.heightAt(D.x[k], D.z[k]) > 0.75)) {
        bridgeSlab(world, solid, D, measured, COL.concrete, false);
      }
      // vodorovné značení
      if (ring) rondelMarkings(world, marks, D, hw, surfaceWidth, R.lanes[i]);
      else if (cls <= RC.UNCLASSIFIED && !(flags & RF.ROUNDABOUT)) {
        const lanes = R.lanes[i];
        if (!(flags & RF.ONEWAY)) {
          if (lanes >= 4) {
            ribbon(world, marks, D, 0.09, COL.mark, 0.16, LIFT_MARK);
            ribbon(world, marks, D, 0.09, COL.mark, -0.16, LIFT_MARK);
            dashes(world, marks, D, 0.07, COL.mark, 3, 6, w / 4, LIFT_MARK);
            dashes(world, marks, D, 0.07, COL.mark, 3, 6, -w / 4, LIFT_MARK);
          } else if (w >= 5.6) {
            dashes(world, marks, D, 0.07, COL.mark, 3, 6, 0, LIFT_MARK);
          }
        } else if (lanes >= 2) {
          for (let l = 1; l < lanes; l++)
            dashes(world, marks, D, 0.07, COL.mark, 3, 6, -hw + (w / lanes) * l, LIFT_MARK);
        }
        if (cls <= RC.TRUNK_LINK) {
          ribbon(world, marks, D, 0.08, COL.mark, hw - 0.3, LIFT_MARK);
          ribbon(world, marks, D, 0.08, COL.mark, -hw + 0.3, LIFT_MARK);
        }
      }
      if (fadeable) {
        const id = roadOccluder(i);
        record(solidRanges, id, solidStart, solid.p.length / 3);
        record(asphaltRanges, id, asphaltStart, asphalt.i.length);
        record(markRanges, id, marksStart, marks.i.length);
      }
    }
  }
  // zaoblené rohy křižovatek a ohybů: asfaltový vějíř z rohu přes oblouk
  for (const corner of world.cornerTiles?.get(ci) ?? []) {
    const col = roadColor(Math.min(R.cls[corner.a.road], R.cls[corner.b.road]));
    // Okraje zasahují pod pás vozovek (o 2 cm níž), aby mezi asfaltem nezůstala spára.
    const points = corner.draw ?? corner.polygon;
    const ids = points.map(([x, z, under]) =>
      asphalt.v(x, world.cornerY(corner, x, z) - (under ? CORNER_UNDER : 0), z, col, 0, 0, null),
    );
    // líc nahoru (vějíř může vzniknout v obou směrech oběhu)
    let area = 0;
    for (let k = 0; k < points.length; k++) {
      const p = points[k],
        q = points[(k + 1) % points.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    const up = area < 0;
    for (let k = 1; k + 1 < ids.length; k++) {
      if (up) asphalt.i.push(ids[0], ids[k], ids[k + 1]);
      else asphalt.i.push(ids[0], ids[k + 1], ids[k]);
    }
  }
  yield;
  const apron = world.roadApproach;
  if (apron?.tile === ci) {
    ribbon(world, asphalt, apron.path, apron.halfWidth, roadColor(R.cls[apron.road]), 0, 0, false, false, false);
  }
  const furniture = [];
  for (const edge of world.bridgeEdges.get(ci) ?? []) {
    const start = solid.p.length;
    if (edge.style === 'stone') {
      railingFaces(edge, (a, b, c, d) => solid.quad(a, b, c, d, COL.bridgeStone));
    } else {
      const [a, b] = edge.corners;
      const band = (lo, hi, color) =>
        solid.quad(
          [a[0], a[1] + lo, a[2]],
          [b[0], b[1] + lo, b[2]],
          [b[0], b[1] + hi, b[2]],
          [a[0], a[1] + hi, a[2]],
          color,
        );
      if (edge.style === 'open') {
        band(0, 0.16, COL.concrete);
        band(0.48, 0.54, COL.railing);
        band(0.92, edge.height, COL.railing);
        solid.box(a[0], a[1], a[1] + edge.height, a[2], 0.045, COL.railing);
      } else band(0, edge.height, COL.railing);
    }
    if (edge.road !== undefined && edge.style !== 'stone') {
      record(solidRanges, roadOccluder(edge.road), start / 3, solid.p.length / 3);
    } else if (edge.rail !== undefined) {
      record(solidRanges, railOccluder(edge.rail), start / 3, solid.p.length / 3);
    }
    furniture.push({ fixture: edge, start, end: solid.p.length });
  }
  rondelAbutments(world, solid, ci);
  for (const underpass of world.trackUnderpasses.get(ci) ?? []) buildTrackUnderpass(world, solid, underpass);
  // koleje
  if (rails) {
    for (const ri of rails) {
      yield;
      const rail = world.rails[ri];
      const D = railPath(ri);
      const solidStart = solid.p.length / 3;
      const asphaltStart = asphalt.i.length;
      const marksStart = marks.i.length;
      if (rail.cls === 0) {
        if (ORIGINAL_IMAGE) tramBed(ri);
      } else if (rail.y) ribbon(world, asphalt, D, 1.7, COL.ballast, 0, 0.004);
      ribbon(world, marks, D, 0.07, COL.rail, 0.7175, LIFT_RAIL);
      ribbon(world, marks, D, 0.07, COL.rail, -0.7175, LIFT_RAIL);
      if (rail.y) {
        const halfWidth = rail.cls === 1 ? 2.4 : 1.7;
        bridgeSlab(world, solid, rail.deck ?? D, halfWidth, COL.concrete);
        if (world.gradeRailAbutments.has(ri)) railAbutments(world, solid, D, halfWidth);
        const id = railOccluder(ri);
        record(solidRanges, id, solidStart, solid.p.length / 3);
        record(asphaltRanges, id, asphaltStart, asphalt.i.length);
        record(markRanges, id, marksStart, marks.i.length);
      }
    }
  }
  for (const fixture of world.closureChunks.get(ci) ?? []) {
    const start = solid.p.length;
    drawClosure(world, solid, fixture.closure);
    furniture.push({ fixture, start, end: solid.p.length });
  }
  yield;
  const traffic = world.traffic.chunks.get(ci);
  if (traffic) drawTrafficMarkings(world, marks, traffic);
  return {
    asphalt: geometryFor(asphalt, asphaltRanges),
    marks: geometryFor(marks, markRanges),
    solid: geometryFor(solid, solidRanges),
    furniture,
  };
}

function drawTrafficMarkings(world, buf, traffic) {
  const color = lin(0xf4f2dc);
  const strip = (a, b, halfWidth) => {
    const dx = b[0] - a[0],
      dz = b[1] - a[1],
      length = Math.hypot(dx, dz);
    if (length < 0.05) return;
    const nx = (-dz / length) * halfWidth,
      nz = (dx / length) * halfWidth;
    const v = (x, z) => buf.v(x, world.groundY(x, z) + 0.075, z, color);
    buf.quad(v(a[0] - nx, a[1] - nz), v(a[0] + nx, a[1] + nz), v(b[0] + nx, b[1] + nz), v(b[0] - nx, b[1] - nz));
  };
  for (const { a, b } of traffic.lines) strip(a, b, 0.21);
  for (const crossing of traffic.crossings) {
    const { a, dx, dz, length } = crossing;
    const count = Math.max(2, Math.round((length - 0.8) / 0.95));
    for (let i = 0; i < count; i++) {
      const d = 0.4 + ((i + 0.5) * (length - 0.8)) / count;
      const x = a[0] + dx * d,
        z = a[1] + dz * d;
      strip(
        [x - dz * CROSSING_HALF_WIDTH, z + dx * CROSSING_HALF_WIDTH],
        [x + dz * CROSSING_HALF_WIDTH, z - dx * CROSSING_HALF_WIDTH],
        0.23,
      );
    }
  }
}
