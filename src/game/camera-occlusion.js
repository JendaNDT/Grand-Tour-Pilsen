import { COLL_CELL } from '../config.js';
import { BRIDGE_THICKNESS } from '../world/road-profile.js';

export const buildingOccluder = (id) => `b:${id}`;
export const roadOccluder = (id) => `r:${id}`;
export const railOccluder = (id) => `l:${id}`;

// Průnik dosavadního intervalu s poloprostorem, kde lineární výraz nepřesáhne nulu.
function clip(range, from, to) {
  if (from > 0 && to > 0) return false;
  if (from > 0) range[0] = Math.max(range[0], from / (from - to));
  if (to > 0) range[1] = Math.min(range[1], from / (from - to));
  return range[0] <= range[1];
}

function buildingHit(w, i, start, end, range) {
  range[0] = 0;
  range[1] = 1;
  if (
    !clip(range, w.bBase[i] - start.y, w.bBase[i] - end.y) ||
    !clip(range, start.y - w.bTop[i], end.y - w.bTop[i]) ||
    !clip(range, w.bMinX[i] - start.x, w.bMinX[i] - end.x) ||
    !clip(range, start.x - w.bMaxX[i], end.x - w.bMaxX[i]) ||
    !clip(range, w.bMinZ[i] - start.z, w.bMinZ[i] - end.z) ||
    !clip(range, start.z - w.bMaxZ[i], end.z - w.bMaxZ[i])
  )
    return false;

  const dx = end.x - start.x;
  const dz = end.z - start.z;
  if (w._pointInBuilding(i, start.x + range[0] * dx, start.z + range[0] * dz)) return true;

  // První bod může ležet v nádvoří. Potom hledáme skutečný průsečík se zdí.
  const { bRing, ringStart } = w.b;
  for (let ring = bRing[i]; ring < bRing[i + 1]; ring++) {
    const first = ringStart[ring],
      last = ringStart[ring + 1];
    let j = last - 1;
    for (let k = first; k < last; j = k++) {
      const ex = w.bvx[k] - w.bvx[j];
      const ez = w.bvz[k] - w.bvz[j];
      const det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-8) continue;
      const rx = w.bvx[j] - start.x;
      const rz = w.bvz[j] - start.z;
      const t = (rx * ez - rz * ex) / det;
      const u = (rx * dz - rz * dx) / det;
      if (t >= range[0] && t <= range[1] && u >= 0 && u <= 1) return true;
    }
  }
  return false;
}

function deckHit(w, s, start, end, span, hit) {
  const sg = w.bridgeSeg;
  const x = sg[s],
    z = sg[s + 1],
    y = sg[s + 2];
  const dx = sg[s + 3] - x,
    dz = sg[s + 4] - z;
  const length = Math.hypot(dx, dz);
  if (length < 0.001) return false;
  const nx = dx / length,
    nz = dz / length;
  const width = sg[s + 6];
  const widthChange = (w.bridgeEndWidths.get(s) ?? width) - width;
  const rise = sg[s + 5] - y;
  const a = ((start.x - x) * nx + (start.z - z) * nz) / length,
    b = ((end.x - x) * nx + (end.z - z) * nz) / length;
  const aw = width + a * widthChange,
    bw = width + b * widthChange;
  const ap = (start.x - x) * nz - (start.z - z) * nx,
    bp = (end.x - x) * nz - (end.z - z) * nx;
  const ah = start.y - (y + rise * a),
    bh = end.y - (y + rise * b);
  span[0] = 0;
  span[1] = 1;
  if (
    !clip(span, -a - 0.02, -b - 0.02) ||
    !clip(span, a - 1.02, b - 1.02) ||
    !clip(span, ap - aw, bp - bw) ||
    !clip(span, -ap - aw, -bp - bw) ||
    !clip(span, ah - 0.08, bh - 0.08) ||
    !clip(span, -ah - BRIDGE_THICKNESS, -bh - BRIDGE_THICKNESS)
  )
    return false;
  const t = (span[0] + span[1]) / 2;
  hit.x = start.x + (end.x - start.x) * t;
  hit.y = y + rise * (a + (b - a) * t);
  hit.z = start.z + (end.z - start.z) * t;
  hit.t = t;
  return true;
}

// Jeden pracovní prostor pro kameru. Výsledek platí do jejího dalšího dotazu.
export class CameraOcclusionQuery {
  constructor() {
    this.hits = new Map();
    this.range = [0, 1];
    this.candidate = {};
    this.points = [];
    this.buildings = new Uint16Array(0);
    this.decks = new Uint16Array(0);
    this.visit = 0;
  }

  find(w, start, end) {
    const { hits, candidate, range } = this;
    if (hits.size) hits.clear();
    // Značky podle indexů nahradí sestavování množiny v každém snímku.
    if (this.buildings.length < w.bBase.length) this.buildings = new Uint16Array(w.bBase.length);
    if (this.decks.length < w.bridgeSeg.length / 8) this.decks = new Uint16Array(w.bridgeSeg.length / 8);
    if (this.visit === 65535) {
      this.buildings.fill(0);
      this.decks.fill(0);
      this.visit = 0;
    }
    const visit = ++this.visit;
    let usedPoints = 0;
    const xmin = Math.min(start.x, end.x),
      xmax = Math.max(start.x, end.x);
    const zmin = Math.min(start.z, end.z),
      zmax = Math.max(start.z, end.z);
    for (
      let cz = Math.max(0, Math.floor((zmin - w.minZ) / COLL_CELL));
      cz <= Math.min(w.grows - 1, Math.floor((zmax - w.minZ) / COLL_CELL));
      cz++
    ) {
      for (
        let cx = Math.max(0, Math.floor((xmin - w.minX) / COLL_CELL));
        cx <= Math.min(w.gcols - 1, Math.floor((xmax - w.minX) / COLL_CELL));
        cx++
      ) {
        const c = cz * w.gcols + cx;
        for (let k = w.bCellStart[c]; k < w.bCellStart[c + 1]; k++) {
          const i = w.bCellItems[k];
          if (this.buildings[i] === visit) continue;
          this.buildings[i] = visit;
          if (buildingHit(w, i, start, end, range)) hits.set(buildingOccluder(i), null);
        }
      }
    }
    for (let cx = Math.floor(xmin / COLL_CELL); cx <= Math.floor(xmax / COLL_CELL); cx++) {
      for (let cz = Math.floor(zmin / COLL_CELL); cz <= Math.floor(zmax / COLL_CELL); cz++) {
        const segments = w.bridgeGrid.get(cx * 8192 + cz);
        if (!segments) continue;
        for (const s of segments) {
          const index = s / 8;
          if (this.decks[index] === visit) continue;
          this.decks[index] = visit;
          if (!deckHit(w, s, start, end, range, candidate)) continue;
          const road = w.bridgeRoads[index];
          const rail = w.bridgeRails?.[index];
          const id = road !== undefined ? roadOccluder(road) : rail !== undefined ? railOccluder(rail) : null;
          const previous = hits.get(id);
          if (previous && previous.t <= candidate.t) continue;
          const point = previous ?? (this.points[usedPoints++] ??= {});
          Object.assign(point, candidate);
          hits.set(id, point);
        }
      }
    }
    return hits;
  }
}

// Samostatný dotaz vrací vlastní výsledek, který si volající může ponechat.
export function findCameraOccluders(w, start, end) {
  return new CameraOcclusionQuery().find(w, start, end);
}

export function advanceOccluder(state, isHit, dt) {
  state.hold = isHit ? 0.15 : Math.max(0, state.hold - dt);
  if (isHit) state.amount = Math.min(1, state.amount + 6 * dt);
  else if (!state.hold) state.amount = Math.max(0, state.amount - 3 * dt);
}
