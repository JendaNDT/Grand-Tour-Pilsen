import { coveredHeight } from './covered-roads.js';
import { forecourtBounds } from './station-forecourt.js';
import { COLL_CELL, DRIVABLE_MAX, RF, RC, CHUNK, PARAMS } from '../config.js';
import { prazdrojDeck, identifyPrazdrojBridge } from './prazdroj-bridge.js';
import { approachHeight } from './underpasses.js';
import {
  buildRoadGrades,
  gradeBlend,
  gradeHeight,
  gradeSurface,
  gradeCross,
  corridorWeight,
  gradeShore,
  CORRIDOR_FALLOFF,
  CORRIDOR_MARGIN,
  SHORE_FILL,
} from './road-grade.js';
import {
  sidewalkPriority,
  MAX_TRAM_SIDEWALK_SHIFT,
  MIN_SIDEWALK,
  sidewalkHeight,
  sidewalkProfile,
  sidewalkTramRange,
  wallDistance,
  sectionSide,
} from './sidewalks.js';
import { armCut, cornerOverlap, cornerPolygon, findCorners, shrinkPolygon, insidePolygon } from './corners.js';
import { SURF, triangleHeight, ROAD_TERRAIN_STEP, ROAD_TERRAIN_STRIDE } from './world-terrain.js';

const STRUCTURE_KEEP = 8; // okolí konců mostů a tunelů beze změny terénu (m)

const ROAD_TILE_CACHE = 512; // kolik dlaždic s úpravou terénu držet v paměti

const CLAMP_PAD = 1.5; // terén do této vzdálenosti za okrajem vozovky leží pod ní (m)

const NEAR_PAD = 3; // pás kolem vozovky, kde má fyzika jemnou síť terénu (m)

const JUNCTION_CELL = 32; // mřížka pro hledání křižovatek (m)

// Zářez svahu u vozovky hlubší než tolik (m): dlaždice má jemnější síť terénu (4 m), aby do pásu nezasahovala.
const STEEP_CUT = 0.3;

const JUNCTION_BLEND = 6;

const CORNER_OVERLAP = 0.3; // vykreslený asfalt oblouku zasahuje pod pás vozovky (m)                         // vedlejší silnice se napojí na okraj hlavní během (m)

const junctionKey = (x, z) => (Math.floor(x / JUNCTION_CELL) + 65536) * 131072 + Math.floor(z / JUNCTION_CELL) + 65536;

const cellKey = (x, z) => (Math.floor(x / STRUCTURE_KEEP) + 65536) * 131072 + Math.floor(z / STRUCTURE_KEEP) + 65536;

export const roadMethods = {
  // ----------------------------------------------------------- silnice ----
  _initRoads(R) {
    const n = R.header.count;
    this.r = R;
    this.rCount = n;
    this.prazdrojRoad = identifyPrazdrojBridge(R);
    const originalLength = this.prazdrojRoad < 0 ? 0 : R.start[this.prazdrojRoad + 1] - R.start[this.prazdrojRoad] + 1;
    const nPts = R.dx.length + n + (originalLength ? prazdrojDeck.length - originalLength : 0);
    const px = new Float32Array(nPts),
      pz = new Float32Array(nPts);
    const pOff = new Uint32Array(n + 1);
    const roadOfPt = new Uint32Array(nPts);
    let o = 0;
    for (let i = 0; i < n; i++) {
      pOff[i] = o;
      if (i === this.prazdrojRoad) {
        for (const [x, z] of prazdrojDeck) {
          px[o] = x;
          pz[o] = z;
          roadOfPt[o++] = i;
        }
        continue;
      }
      let x = R.x0[i],
        z = R.z0[i];
      px[o] = x * 0.1;
      pz[o] = z * 0.1;
      roadOfPt[o] = i;
      o++;
      for (let k = R.start[i], ke = R.start[i + 1]; k < ke; k++) {
        x += R.dx[k];
        z += R.dz[k];
        px[o] = x * 0.1;
        pz[o] = z * 0.1;
        roadOfPt[o] = i;
        o++;
      }
    }
    pOff[n] = o;
    this.rpx = px;
    this.rpz = pz;
    this.rOff = pOff;
    this.roadOfPt = roadOfPt;
    // výška bodů: mostovka u mostů, jinak terén
    const py = new Float32Array(nPts);
    for (let i = 0; i < n; i++) {
      if (i === this.prazdrojRoad) {
        for (let k = 0; k < prazdrojDeck.length; k++) py[pOff[i] + k] = prazdrojDeck[k][2] - this.baseElevation;
        continue;
      }
      const bo = R.bridgeOff ? R.bridgeOff[i] : 0xffffffff;
      for (let k = pOff[i], ke = pOff[i + 1]; k < ke; k++) {
        py[k] = bo !== 0xffffffff ? R.bridgeY[bo + k - pOff[i]] * 0.02 : this.heightAt(px[k], pz[k]) + SURF;
      }
      if (bo === 0xffffffff && R.flags[i] & RF.BRIDGE) R.flags[i] &= ~RF.BRIDGE;
    }
    this.rpy = py;

    // kousky silnic po dlaždicích (pro vykreslování)
    const pieces = new Array(this.cols * this.rows);
    for (let i = 0; i < n; i++) {
      const a = pOff[i],
        b = pOff[i + 1] - 1;
      let s = a,
        acc = 0;
      for (let k = a; k < b; k++) {
        acc += Math.hypot(px[k + 1] - px[k], pz[k + 1] - pz[k]);
        if (acc > 160 || k === b - 1) {
          const e = k + 1;
          const mid = (s + e) >> 1;
          const ci = this.chunkIndex(px[mid], pz[mid]);
          if (ci >= 0) (pieces[ci] || (pieces[ci] = [])).push(i, s, e);
          s = e;
          acc = 0;
        }
      }
    }
    this.rPieces = pieces;
    this.maxRoadHalfWidth = R.w.reduce(
      (maximum, width, i) => (R.cls[i] <= DRIVABLE_MAX ? Math.max(maximum, width / 2) : maximum),
      0,
    );

    // mřížka úseků pro hledání nejbližší silnice
    const cnt = new Uint32Array(this.gcols * this.grows + 1);
    const each = (fn) => {
      for (let i = 0; i < n; i++) {
        for (let k = pOff[i], ke = pOff[i + 1] - 1; k < ke; k++) {
          const x0 = Math.min(px[k], px[k + 1]),
            x1 = Math.max(px[k], px[k + 1]);
          const z0 = Math.min(pz[k], pz[k + 1]),
            z1 = Math.max(pz[k], pz[k + 1]);
          const cx0 = Math.max(0, Math.floor((x0 - this.minX) / COLL_CELL)),
            cx1 = Math.min(this.gcols - 1, Math.floor((x1 - this.minX) / COLL_CELL));
          const cz0 = Math.max(0, Math.floor((z0 - this.minZ) / COLL_CELL)),
            cz1 = Math.min(this.grows - 1, Math.floor((z1 - this.minZ) / COLL_CELL));
          for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) fn(cz * this.gcols + cx, k);
        }
      }
    };
    each((c) => {
      cnt[c + 1]++;
    });
    for (let i = 1; i < cnt.length; i++) cnt[i] += cnt[i - 1];
    const items = new Uint32Array(cnt[cnt.length - 1]);
    const fill = new Uint32Array(this.gcols * this.grows);
    each((c, k) => {
      items[cnt[c] + fill[c]++] = k;
    });
    this.segCellStart = cnt;
    this.segCellItems = items;
  },

  /**
   * Nejbližší úsek silnice. maxClass omezuje třídu, heading vyžaduje slučitelný směr.
   * Vrací objekt {road, seg, t, dist, x, z, dx, dz} nebo null.
   */
  nearestRoad(x, z, maxDist = 60, maxClass = 99, minClass = 0, out, y, publicOnly = false, heading) {
    const res = out || {};
    const maxSquared = maxDist * maxDist;
    let best = Infinity,
      found = false;
    const R = this.r,
      px = this.rpx,
      pz = this.rpz;
    const tube = y === undefined ? null : this.tunnelAt(x, z, y);
    const tunnelRoad = tube?.inside ? tube.tunnel.road : -1;
    const layered = Number.isFinite(y) && this.deckAt(x, z, Infinity) > this.heightAt(x, z) + 2.5;
    const cx0 = Math.max(0, Math.floor((x - maxDist - this.minX) / COLL_CELL)),
      cx1 = Math.min(this.gcols - 1, Math.floor((x + maxDist - this.minX) / COLL_CELL));
    const cz0 = Math.max(0, Math.floor((z - maxDist - this.minZ) / COLL_CELL)),
      cz1 = Math.min(this.grows - 1, Math.floor((z + maxDist - this.minZ) / COLL_CELL));
    for (let cz = cz0; cz <= cz1; cz++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const c = cz * this.gcols + cx;
        for (let q = this.segCellStart[c], qe = this.segCellStart[c + 1]; q < qe; q++) {
          const k = this.segCellItems[q];
          const road = this.roadOfPt[k];
          if (publicOnly && R.flags[road] & RF.PRIVATE) continue;
          if (tunnelRoad >= 0 && tunnelRoad !== road) continue;
          if (y !== undefined && tunnelRoad < 0 && (this.tunnelRoads.has(road) || this.coveredRoads?.has(road)))
            continue;
          const cls = R.cls[road];
          if (cls > maxClass || cls < minClass) continue;
          const x1 = px[k],
            z1 = pz[k],
            dx = px[k + 1] - x1,
            dz = pz[k + 1] - z1;
          const l2 = dx * dx + dz * dz;
          let t = l2 > 0 ? ((x - x1) * dx + (z - z1) * dz) / l2 : 0;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const qx = x1 + dx * t,
            qz = z1 + dz * t;
          const d = (x - qx) * (x - qx) + (z - qz) * (z - qz);
          if (d >= maxSquared || d >= best) continue;
          let score = d;
          if (Number.isFinite(y) && (layered || R.flags[road] & RF.BRIDGE || this.elevatedWidths?.has(road))) {
            const level = this.roadSurfaceY(road, k, t, qx, qz);
            score += 4 * Math.max(0, Math.abs(level - y) - 1.2) ** 2;
          }
          if (score < best) {
            const l = Math.sqrt(l2) || 1;
            if (heading) {
              const alignment = (dx * heading.tx + dz * heading.tz) / l;
              if (Math.abs(alignment) < 0.8 || (alignment < 0 && R.flags[road] & RF.ONEWAY)) continue;
            }
            best = score;
            found = true;
            res.road = road;
            res.seg = k;
            res.t = t;
            res.x = qx;
            res.z = qz;
            res.dx = dx / l;
            res.dz = dz / l;
            res.dist = Math.sqrt(d);
          }
        }
      }
    if (!found) return null;
    return res;
  },

  // ------------------------------------------------- profil silnic ----
  _initRoadGrades() {
    this.roadGrade = null;
    this.roadTerrain = null;
    if (PARAMS.get('silnice') === 'puvodni') return;
    const R = this.r;
    const raised = (road) =>
      (R.flags[road] & (RF.BRIDGE | RF.SHARED_DECK)) !== 0 ||
      this.coveredRoads.has(road) ||
      this.tunnelRoads.has(road) ||
      this.elevatedWidths?.has(road) ||
      this.gradeRoads.has(road);
    const include = (road) => R.cls[road] <= DRIVABLE_MAX && !raised(road) && !this.rondel?.trackAccess?.has(road);
    // Ručně doladěná místa (nájezd na horní pás, břeh u mostu, rampa u nádraží, podjezdy) zůstávají.
    const special = new Set([this.roadApproach?.road, 155, 33139, 33140, ...this.tunnelApproaches.keys()]);
    const includeRoad = (road) => include(road) && !special.has(road);
    // Konce měřených a kamenných mostů, tunelů, Rondelu a mimoúrovňových ramp mají kalibrované
    // napojení na terén. Na běžné mosty z mapy se profil napojí na výšku mostovky.
    // Každá buňka zná konce ze svého okolí, dotaz tak potřebuje jediné vyhledání.
    const calibrated = (road) =>
      (R.flags[road] & RF.SHARED_DECK) !== 0 ||
      this.deckCalibrations.has(road) ||
      this.archedBridges.has(road) ||
      this.tunnelRoads.has(road) ||
      this.elevatedWidths?.has(road) ||
      this.gradeRoads.has(road);
    const ends = new Map();
    for (let road = 0; road < this.rCount; road++) {
      if (R.cls[road] > DRIVABLE_MAX || !calibrated(road)) continue;
      for (const p of [this.rOff[road], this.rOff[road + 1] - 1]) {
        const x = this.rpx[p],
          z = this.rpz[p];
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            const key = cellKey(x + dx * STRUCTURE_KEEP, z + dz * STRUCTURE_KEEP);
            if (!ends.has(key)) ends.set(key, []);
            ends.get(key).push(x, z);
          }
      }
    }
    this._structureEnds = ends;
    // Souřadnice ploch v rovině kamenných opěr. Dlaždice mimo tyto konce je vůbec netestují.
    this._bridgeLandings = new Map();
    for (const road of this.archedBridges.keys()) {
      const a = this.rOff[road],
        b = this.rOff[road + 1] - 1;
      for (const p of [a, b]) {
        const q = p === a ? a + 1 : b - 1,
          dx = this.rpx[p] - this.rpx[q],
          dz = this.rpz[p] - this.rpz[q];
        const length = Math.hypot(dx, dz) || 1;
        const landing = { x: this.rpx[p], z: this.rpz[p], ux: dx / length, uz: dz / length, half: R.w[road] / 2 + 2 };
        const radius = STRUCTURE_KEEP + 4 + landing.half;
        const tiles = new Set();
        for (const u of [-radius, radius])
          for (const v of [-radius, radius]) tiles.add(this.chunkIndex(landing.x + u, landing.z + v));
        for (const tile of tiles) {
          if (!this._bridgeLandings.has(tile)) this._bridgeLandings.set(tile, []);
          this._bridgeLandings.get(tile).push(landing);
        }
      }
    }
    // Sjízdné silnice bez profilu (ručně doladěné nájezdy): navazující silnice k nim přejdou do terénu.
    const foreign = (road) => R.cls[road] <= DRIVABLE_MAX && !raised(road) && !includeRoad(road);
    // Příčný sklon podle svahu a klopení zatáček mimo obytné ulice a kruhové objezdy (?sklon=0 vypne).
    const cross = PARAMS.get('sklon') !== '0';
    const bank = (road) =>
      R.cls[road] <= RC.UNCLASSIFIED && !(R.flags[road] & RF.ROUNDABOUT) && !this.rondel?.ring.has(road);
    const built = (x, z, r) => this.nearBuilding(x, z, r);
    // Silnice podél břehu leží na terase nad nábřežní zdí, kterou výškový model rozmazal (?nabrezi=0 vypne).
    const shore =
      PARAMS.get('nabrezi') !== '0' && this.shoreCells?.size
        ? (road, x, z, nx, nz) => this.shoreLiftAt(road, x, z, nx, nz)
        : null;
    this.roadGrade = buildRoadGrades(
      this,
      includeRoad,
      raised,
      (x, z) => this.terrainHeightAt(x, z),
      undefined,
      (x, z, road) => (this._followsOwnProfile(road, x, z) ? 0 : this.keepsRoadLevel(x, z)),
      foreign,
      {
        cross,
        bank,
        built,
        shore,
        approach: (road, station, length, x, z) => {
          const entry = this.upperApproaches.get(road);
          const measured = entry && approachHeight(entry, station);
          if (Number.isFinite(measured)) return measured;
          for (const end of this.coveredApproaches.get(road) ?? []) {
            const distance = end.start ? station : length - station,
              reach = Math.min(32, length);
            if (distance >= reach || !reach) continue;
            const t = distance / reach,
              weight = t * t * (3 - 2 * t);
            return (1 - weight) * (end.y + distance * end.slope) + weight * (this.terrainHeightAt(x, z) + SURF);
          }
        },
        anchors: (road) =>
          this.upperApproaches.get(road)?.spans.flatMap(({ start, end, path }) => [
            [start, path.y[0] - SURF],
            [end, path.y.at(-1) - SURF],
          ]),
        width: (road) => (R.cls[road] <= RC.PRIMARY_LINK ? 19 : R.cls[road] <= RC.UNCLASSIFIED ? 13 : 9),
        halfWidth: (road) => R.w[road] / 2,
      },
    );
    this.roadTerrain = new Map();
    this.roadClamp = new Map();
    this.roadNear = new Map();
    this.roadSteepTiles = new Set();
    // Plocha křižovatky: kruh přes nejširší vozovku, každá buňka zná křižovatky ze svého okolí.
    const junctions = new Map();
    for (const { p, roads, dirs } of this.roadGrade.junctions) {
      const x = this.rpx[p],
        z = this.rpz[p];
      // Kruh musí pokrýt celé překrytí vozovek; pod ostrým úhlem sahá dál od společného bodu.
      let radius = 0;
      for (let a = 0; a < roads.length; a++)
        for (let b = a + 1; b < roads.length; b++) {
          const sin = Math.abs(dirs[a][0] * dirs[b][1] - dirs[a][1] * dirs[b][0]);
          radius = Math.max(radius, ((R.w[roads[a]] + R.w[roads[b]]) / 2 + JUNCTION_BLEND) / Math.max(sin, 0.25));
        }
      radius = Math.min(50, radius) + 1;
      const reach = Math.ceil(radius / JUNCTION_CELL);
      for (let dz = -reach; dz <= reach; dz++)
        for (let dx = -reach; dx <= reach; dx++) {
          const key = junctionKey(x + dx * JUNCTION_CELL, z + dz * JUNCTION_CELL);
          if (!junctions.has(key)) junctions.set(key, []);
          junctions.get(key).push(x, z, radius);
        }
    }
    this._junctions = junctions;
  },

  /** Leží bod v ploše křižovatky silnic s profilem? */
  inJunction(x, z) {
    const list = this._junctions?.get(junctionKey(x, z));
    if (!list) return false;
    for (let k = 0; k < list.length; k += 3) {
      if ((list[k] - x) ** 2 + (list[k + 1] - z) ** 2 < list[k + 2] * list[k + 2]) return true;
    }
    return false;
  },

  /**
   * Společná výška vozovek v křižovatce. Váha každého pásu plynule klesá se vzdáleností od jeho
   * osy. Širší silnice vyšší třídy má větší vliv. Kola, asfalt i provoz používají tutéž výšku. NaN mimo vozovku s plným profilem.
   */
  junctionSurfaceAt(x, z) {
    const grade = this.roadGrade;
    if (!grade) return NaN;
    const R = this.r;
    const cx = Math.floor((x - this.minX) / COLL_CELL),
      cz = Math.floor((z - this.minZ) / COLL_CELL);
    // Úsek dál než reach na ose x nebo z nemůže zasáhnout; rychlé vyřazení před výpočtem vzdálenosti.
    const reach = this.maxRoadHalfWidth + JUNCTION_BLEND;
    const found = (this._junctionRoads ??= []);
    found.length = 0;
    for (let row = Math.max(0, cz - 1); row <= Math.min(this.grows - 1, cz + 1); row++) {
      for (let col = Math.max(0, cx - 1); col <= Math.min(this.gcols - 1, cx + 1); col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j],
            road = this.roadOfPt[k];
          if (grade.start[road] < 0) continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            bx = this.rpx[k + 1],
            bz = this.rpz[k + 1];
          if (
            (ax < bx ? ax : bx) > x + reach ||
            (ax > bx ? ax : bx) < x - reach ||
            (az < bz ? az : bz) > z + reach ||
            (az > bz ? az : bz) < z - reach
          )
            continue;
          const ex = bx - ax,
            ez = bz - az,
            l2 = ex * ex + ez * ez;
          if (!l2) continue;
          const projection = ((x - ax) * ex + (z - az) * ez) / l2;
          const t = Math.max(0, Math.min(1, projection));
          const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
          if (d > R.w[road] / 2 + JUNCTION_BLEND) continue;
          let index = -1;
          for (let q = 0; q < found.length; q += 4)
            if (found[q] === road) {
              index = q;
              break;
            }
          if (index >= 0 && found[index + 1] <= d) continue;
          const station = grade.station[k] + t * (grade.station[k + 1] - grade.station[k]);
          const blend = gradeBlend(grade, road, station);
          let y = gradeHeight(grade, road, station);
          if (y !== y) continue;
          y += this.roadCrossAt(road, k, t, x, z);
          // Za koncem dílu pokračuje tečná rovina vozovky přes celou plochu spoje.
          if (t !== projection) {
            const sign = t === 0 ? 1 : -1;
            const reach = Math.min(6, sign > 0 ? grade.station[this.rOff[road + 1] - 1] - station : station);
            if (reach > 0.01) {
              const start = gradeHeight(grade, road, station),
                end = gradeHeight(grade, road, station + sign * reach);
              if (Number.isFinite(end)) y += ((end - start) * (projection - t) * Math.sqrt(l2)) / (sign * reach);
            }
          }
          if (index >= 0) {
            found[index + 1] = d;
            found[index + 2] = y;
            found[index + 3] = blend;
          } else found.push(road, d, y, blend);
        }
      }
    }
    let weighted = 0,
      sum = 0,
      inside = false;
    for (let q = 0; q < found.length; q += 4) {
      const road = found[q],
        d = found[q + 1],
        hw = R.w[road] / 2;
      if (d <= hw + 0.01) inside = true;
      const u = Math.max(0, 1 - d / (hw + JUNCTION_BLEND));
      const weight = (found[q + 3] * u * u * (3 - 2 * u) * hw) / (1 + R.cls[road]);
      weighted += weight * found[q + 2];
      sum += weight;
    }
    return inside && sum > 0 ? weighted / sum : NaN;
  },

  /**
   * Ručně doladěné místo, kde silnice dál kopíruje původní terén: 2 = terén upravený pro
   * mimoúrovňová křížení, 1 = okolí konce mostu, tunelu nebo rampy, 0 = jinde.
   */
  keepsTerrain(x, z) {
    if (Math.abs(this.gradeOffsetAt(x, z)) > 0.02) return 2;
    const list = this._structureEnds?.get(cellKey(x, z));
    if (!list) return 0;
    for (let k = 0; k < list.length; k += 2) {
      if ((list[k] - x) ** 2 + (list[k + 1] - z) ** 2 < STRUCTURE_KEEP * STRUCTURE_KEEP) return 1;
    }
    return 0;
  },

  /** Pevný bod jízdní úrovně. Okraj zářezu daleko před mostem už má nést hladký profil. */
  keepsRoadLevel(x, z) {
    if (this._onTunnelBank(x, z)) return 2;
    const keep = this.keepsTerrain(x, z);
    // U měřené pěší lávky se zachová i výška nezměněného výškopisu pod jejím středem.
    if (
      !keep &&
      this.prazdrojRoad >= 0 &&
      Math.abs(x - 657) < 10 &&
      Math.abs(z - 162) < 10 &&
      this.deckAt(x, z, Infinity, 3) > this.terrainHeightAt(x, z) + 3
    )
      return 1;
    if (keep < 2) return keep;
    const [left, top, right, bottom] = forecourtBounds;
    if (x >= left && x <= right && z >= top && z <= bottom) return keep;
    if (this.deckAt(x, z, Infinity) > this.terrainHeightAt(x, z) + 0.5) return keep;
    const ends = this._structureEnds?.get(cellKey(x, z));
    if (ends)
      for (let k = 0; k < ends.length; k += 2) {
        if ((ends[k] - x) ** 2 + (ends[k + 1] - z) ** 2 < STRUCTURE_KEEP ** 2) return keep;
      }
    return 0;
  },

  // Nad krátkým podjezdem musí zůstat původní násep i při úpravách okolních komunikací.
  _followsOwnProfile(road, x, z) {
    if (this.rondel?.through?.has(road)) return true;
    const entries = this.coveredApproaches?.get(road);
    return entries?.some((end) => (x - end.x) ** 2 + (z - end.z) ** 2 <= 32 ** 2) ?? false;
  },

  _onTunnelBank(x, z) {
    const tubes = this.coveredTiles?.get(this.chunkIndex(x, z));
    if (!tubes) return false;
    const sample = (this._coveredSample ??= {});
    for (const tube of tubes) {
      if (tube.position(x, z, tube.halfWidth + 4, sample) && this.terrainHeightAt(x, z) > sample.floor + 0.5)
        return true;
    }
    return false;
  },

  _onBridgeLanding(x, z) {
    const list = this._bridgeLandings?.get(this.chunkIndex(x, z));
    if (!list) return false;
    for (const p of list) {
      const ox = x - p.x,
        oz = z - p.z,
        along = ox * p.ux + oz * p.uz;
      if (along >= -2 && along < STRUCTURE_KEEP + 4 && Math.abs(ox * p.uz - oz * p.ux) <= p.half) return true;
    }
    return false;
  },

  /** Ruční úprava terénu z mimoúrovňových křížení v bodě (m), 0 mimo upravené dlaždice. */
  gradeOffsetAt(x, z) {
    if (!this.gradeTerrain?.size) return 0;
    const tileX = Math.floor((x - this.minX) / CHUNK),
      tileZ = Math.floor((z - this.minZ) / CHUNK);
    if (tileX < 0 || tileX >= this.cols || tileZ < 0 || tileZ >= this.rows) return 0;
    const grade = this.gradeTerrain.get(tileZ * this.cols + tileX);
    if (!grade) return 0;
    const dx = (x - this.minX - tileX * CHUNK) / this.gradeStep,
      dz = (z - this.minZ - tileZ * CHUNK) / this.gradeStep;
    const i = Math.min(this.gradeStride - 2, dx | 0),
      j = Math.min(this.gradeStride - 2, dz | 0);
    return 0.01 * triangleHeight(grade, j * this.gradeStride + i, this.gradeStride, dx - i, dz - j);
  },

  /**
   * Nejnižší povrch vozovky s profilem, na které bod leží (NaN mimo ni); ground je terén v bodě.
   * Fyzika a síť terénu pod ním terén snižují, aby pás silnice nikde nepřekrýval. Výška pro
   * chodce a domy (heightAt) se tím nemění.
   */
  carriagewayProfileAt(x, z, ground, pad = 1.5) {
    const grade = this.roadGrade;
    if (!grade) return NaN;
    const cx = Math.floor((x - this.minX) / COLL_CELL),
      cz = Math.floor((z - this.minZ) / COLL_CELL);
    let best = NaN,
      kept = -1;
    for (let row = Math.max(0, cz - 1); row <= Math.min(this.grows - 1, cz + 1); row++) {
      for (let col = Math.max(0, cx - 1); col <= Math.min(this.gcols - 1, cx + 1); col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j],
            road = this.roadOfPt[k];
          if (grade.start[road] < 0) continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            ex = this.rpx[k + 1] - ax,
            ez = this.rpz[k + 1] - az,
            l2 = ex * ex + ez * ez;
          if (!l2) continue;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
          const hw = this.r.w[road] / 2,
            reach = hw + pad,
            d2 = (ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2;
          if (d2 > reach * reach) continue;
          // za okrajem pásu ne u konců mostů, tunelů a ramp (viz _buildRoadTerrain)
          if (d2 > hw * hw && (kept < 0 ? (kept = this.keepsTerrain(x, z) === 1 ? 1 : 0) : kept)) continue;
          let y = gradeSurface(grade, road, grade.station[k] + t * (grade.station[k + 1] - grade.station[k]), NaN);
          y = y === y ? this.stripClampY(road, k, t, x, z, y + this.roadCrossAt(road, k, t, x, z, true)) : ground;
          if (y < best || best !== best) best = y;
        }
      }
    }
    return best;
  },

  /**
   * Vzdálenost bodu od okraje nejbližší vozovky s profilem (záporná na vozovce), NaN dál než reach.
   * Pro vykreslenou síť terénu u okraje silnice (road-edge-terrain.js).
   */
  roadEdgeDistance(x, z, reach) {
    const grade = this.roadGrade;
    if (!grade) return NaN;
    const cx = Math.floor((x - this.minX) / COLL_CELL),
      cz = Math.floor((z - this.minZ) / COLL_CELL);
    let best = Infinity;
    for (let row = Math.max(0, cz - 1); row <= Math.min(this.grows - 1, cz + 1); row++) {
      for (let col = Math.max(0, cx - 1); col <= Math.min(this.gcols - 1, cx + 1); col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j],
            road = this.roadOfPt[k];
          if (grade.start[road] < 0) continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            ex = this.rpx[k + 1] - ax,
            ez = this.rpz[k + 1] - az,
            l2 = ex * ex + ez * ez;
          if (!l2) continue;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
          const edge = Math.hypot(ax + ex * t - x, az + ez * t - z) - this.r.w[road] / 2;
          if (edge < best) best = edge;
        }
      }
    }
    return best <= reach ? best : NaN;
  },

  /**
   * Výška pásu vozovky, pod kterou se srovná terén v bodě (x, z) u úseku (seg, t). Mimo
   * křižovatky je to vlastní profil silnice s příčným sklonem, za okrajem na nižší straně
   * prodloužený dál dolů (own). V křižovatce ale pás leží ve společné výšce vozovek
   * (junctionSurfaceAt), která se od vlastního profilu vedlejší nebo strmé silnice liší i o
   * desítky centimetrů. Bod za okrajem se proto promítne na okraj pásu a vezme se tamní společná
   * výška; klesá-li pás k okraji, pokračuje za ním stejným sklonem. Jinak by okraj sousední silnice
   * stáhl terén pod vozovku, po které kola jedou přímo po terénu (napojení mostů a tunelů).
   */
  stripClampY(road, seg, t, x, z, own) {
    const ax = this.rpx[seg],
      az = this.rpz[seg];
    const px = ax + (this.rpx[seg + 1] - ax) * t,
      pz = az + (this.rpz[seg + 1] - az) * t;
    const d = Math.hypot(x - px, z - pz),
      hw = this.r.w[road] / 2;
    const f = d > hw ? hw / d : 1;
    const qx = px + (x - px) * f,
      qz = pz + (z - pz) * f;
    if (!this.inJunction(qx, qz)) return own;
    const shared = this.junctionSurfaceAt(qx, qz);
    if (shared !== shared) return own;
    if (d <= hw) return shared;
    // sklon pásu napříč u okraje: výška o krok (nejvýš 1 m) blíž k ose
    const step = Math.min(1, hw),
      back = (hw - step) / d;
    const inner = this.junctionSurfaceAt(px + (x - px) * back, pz + (z - pz) * back);
    const fall = inner === inner ? Math.min(0, (shared - inner) / step) : 0;
    return shared + fall * (d - hw);
  },

  /**
   * Výška hladkého profilu silnice v bodě úseku (seg, t); NaN, pokud silnice profil nemá
   * nebo bod leží v ručně doladěném místě.
   */
  roadGradeY(road, seg, t) {
    const grade = this.roadGrade;
    if (!grade || grade.start[road] < 0) return NaN;
    return gradeHeight(grade, road, grade.station[seg] + t * (grade.station[seg + 1] - grade.station[seg]));
  },

  /** Výška profilu podle staničení od začátku silnice (NaN jako u roadGradeY). */
  roadGradeAt(road, station) {
    const grade = this.roadGrade;
    if (!grade || grade.start[road] < 0) return NaN;
    return gradeHeight(grade, road, station);
  },

  /**
   * Příčný sklon: o kolik leží bod (x, z) nad osou silnice v úseku (seg, t). Odsazení od osy se
   * měří kolmo k ose se znaménkem strany a nejvýš do okraje vozovky. lower = za
   * okrajem na nižší straně pokračovat ve sklonu dál dolů (pro srovnání terénu pod pásem).
   */
  roadCrossAt(road, seg, t, x, z, lower = false) {
    const grade = this.roadGrade;
    if (!grade?.cross || grade.start[road] < 0) return 0;
    const ax = this.rpx[seg],
      az = this.rpz[seg],
      ex = this.rpx[seg + 1] - ax,
      ez = this.rpz[seg + 1] - az;
    const ox = x - ax - ex * t,
      oz = z - az - ez * t;
    const segmentLength = grade.station[seg + 1] - grade.station[seg];
    if (!segmentLength) return 0;
    const signed = (ex * oz - ez * ox) / segmentLength;
    const d = Math.abs(signed);
    const slope = gradeCross(grade, road, grade.station[seg] + t * (grade.station[seg + 1] - grade.station[seg]));
    const rate = signed < 0 ? -slope : slope,
      hw = this.r.w[road] / 2;
    return lower ? Math.min(rate * Math.min(hw, d), rate * d) : rate * Math.min(hw, d);
  },

  /**
   * Úprava terénu jedné dlaždice (v cm po 4 m): vozovka a krajnice leží na profilu,
   * dál se terén plynule vrací k původní výšce. Počítá se při prvním dotazu; v paměti
   * zůstává nejvýš ROAD_TILE_CACHE naposledy spočtených dlaždic.
   */
  roadTerrainTile(tile) {
    let grid = this.roadTerrain.get(tile);
    if (grid !== undefined) return grid;
    if (this.roadTerrain.size >= ROAD_TILE_CACHE) {
      const oldest = this.roadTerrain.keys().next().value;
      this.roadTerrain.delete(oldest);
      this.roadClamp.delete(oldest);
      this.roadNear.delete(oldest);
    }
    grid = this._buildRoadTerrain(tile);
    this.roadTerrain.set(tile, grid);
    return grid;
  },

  // -------------------------------------------------------- zaoblené rohy ----
  /** Najde zaoblené rohy křižovatek a ohybů (viz corners.js); vypne je ?rohy=0. */
  _initCorners() {
    this.corners = [];
    this.cornerTiles = new Map();
    this._cornerCells = new Map();
    this.sidewalkCuts = new Map();
    if (PARAMS.get('rohy') === '0') return;
    const R = this.r;
    const special = new Set([this.roadApproach?.road, 155, 33139, 33140, ...this.tunnelApproaches.keys()]);
    const usable = (road) =>
      R.cls[road] <= RC.LIVING &&
      !(R.flags[road] & (RF.BRIDGE | RF.TUNNEL | RF.SHARED_DECK | RF.AISLE)) &&
      !this.tunnelRoads.has(road) &&
      !this.gradeRoads.has(road) &&
      !special.has(road) &&
      !this.elevatedWidths?.has(road) &&
      !this.rondel?.ring.has(road) &&
      !this.rondel?.trackAccess?.has(road);
    const walls = (x0, z0, x1, z1, visit) => this.forWalls(x0, z0, x1, z1, visit);
    const skip = (x, z) => this.sidewalkExcluded(x, z) || this.keepsTerrain(x, z) > 0;
    const roads = (x, z, a, b) => this.insideOtherCarriageway(a, x, z, 0.2, b);
    this.corners = findCorners(this, usable, walls, skip, roads);
    for (let i = 0; i < this.corners.length; i++) {
      const corner = this.corners[i];
      corner.polygon = cornerPolygon(corner);
      corner.inner = shrinkPolygon(corner.polygon, 0.05);
      corner.draw = cornerOverlap(corner, CORNER_OVERLAP);
      let x0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        z1 = -Infinity;
      for (const [x, z] of [...corner.polygon, ...corner.draw]) {
        x0 = Math.min(x0, x);
        z0 = Math.min(z0, z);
        x1 = Math.max(x1, x);
        z1 = Math.max(z1, z);
      }
      corner.box = [x0, z0, x1, z1];
      const tile = this.chunkIndex(corner.node[0], corner.node[1]);
      if (tile >= 0) {
        if (!this.cornerTiles.has(tile)) this.cornerTiles.set(tile, []);
        this.cornerTiles.get(tile).push(corner);
      }
      for (let cz = Math.floor(z0 / 32); cz <= Math.floor(z1 / 32); cz++)
        for (let cx = Math.floor(x0 / 32); cx <= Math.floor(x1 / 32); cx++) {
          const key = cx * 131072 + cz;
          if (!this._cornerCells.has(key)) this._cornerCells.set(key, []);
          this._cornerCells.get(key).push(corner);
        }
      // chodníky obou silnic končí přesně v bodech dotyku oblouku
      for (const [arm, along, side] of [
        [corner.a, corner.sa, 1],
        [corner.b, corner.sb, -1],
      ]) {
        const cut = armCut(this, arm, along, side);
        if (!this.sidewalkCuts.has(arm.road)) this.sidewalkCuts.set(arm.road, []);
        this.sidewalkCuts.get(arm.road).push(cut);
      }
    }
  },

  /** Zaoblený roh, v jehož asfaltu bod leží (null mimo rohy). */
  cornerAt(x, z) {
    const list = this._cornerCells?.get(Math.floor(x / 32) * 131072 + Math.floor(z / 32));
    if (!list) return null;
    for (const corner of list) {
      const [x0, z0, x1, z1] = corner.box;
      if (x < x0 || x > x1 || z < z0 || z > z1) continue;
      if (insidePolygon(corner.inner, x, z)) return corner;
    }
    return null;
  },

  /** Zaoblený roh, jehož asfalt (i s překrytím přes okraje vozovek) leží v bodě, nebo null. */
  cornerAsphaltAt(x, z) {
    const list = this._cornerCells?.get(Math.floor(x / 32) * 131072 + Math.floor(z / 32));
    if (!list) return null;
    for (const corner of list) {
      const [x0, z0, x1, z1] = corner.box;
      if (x < x0 - 1 || x > x1 + 1 || z < z0 - 1 || z > z1 + 1) continue;
      if (insidePolygon(corner.draw ?? corner.polygon, x, z)) return corner;
    }
    return null;
  },

  /**
   * Zaoblený roh v uzlu (x, z) mezi rameny ve směrech (ax, az) a (bx, bz) od uzlu, nebo null.
   * Auta řízená hrou podle něj volí dráhu při odbočení.
   */
  cornerBetween(x, z, ax, az, bx, bz) {
    if (!this._cornerCells?.size) return null;
    const along = (arm, dx, dz) => arm.dx * dx + arm.dz * dz > 0.8;
    // roh je zapsaný v buňkách své plochy, uzel může ležet v sousední
    for (let cz = Math.floor((z - 12) / 32); cz <= Math.floor((z + 12) / 32); cz++) {
      for (let cx = Math.floor((x - 12) / 32); cx <= Math.floor((x + 12) / 32); cx++) {
        for (const corner of this._cornerCells.get(cx * 131072 + cz) ?? []) {
          if (Math.hypot(corner.node[0] - x, corner.node[1] - z) > 3) continue;
          if (
            (along(corner.a, ax, az) && along(corner.b, bx, bz)) ||
            (along(corner.a, bx, bz) && along(corner.b, ax, az))
          )
            return corner;
        }
      }
    }
    return null;
  },

  /**
   * Výška asfaltu v zaobleném rohu (včetně SURF jako roadSurfaceY): mezi okraji obou vozovek
   * podle vzdálenosti, u okraje vozovky přesně její výška. profileOnly = jen z profilů silnic
   * (bez dotazu na terén, pro výpočet úprav terénu; NaN, kde profil neplatí).
   */
  cornerY(corner, x, z, profileOnly = false) {
    const side = (arm, sign) => {
      // nejbližší úsek ramene
      let k = arm.segs[0],
        t = 0,
        best = Infinity;
      for (const seg of arm.segs) {
        const ax = this.rpx[seg],
          az = this.rpz[seg],
          ex = this.rpx[seg + 1] - ax,
          ez = this.rpz[seg + 1] - az,
          l2 = ex * ex + ez * ez;
        const f = l2 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
        const d = (ax + ex * f - x) ** 2 + (az + ez * f - z) ** 2;
        if (d < best) {
          best = d;
          k = seg;
          t = f;
        }
      }
      const ax = this.rpx[k],
        az = this.rpz[k],
        ex = this.rpx[k + 1] - ax,
        ez = this.rpz[k + 1] - az;
      // okraj vozovky na straně rohu; bod na vozovce ramene má výšku vozovky (i s příčným sklonem)
      const nx = -arm.dz * sign,
        nz = arm.dx * sign;
      let qx = ax + ex * t + nx * arm.hw,
        qz = az + ez * t + nz * arm.hw;
      const beyond = (x - qx) * nx + (z - qz) * nz;
      if (beyond < 0) {
        qx = x;
        qz = z;
      }
      const grade = this.roadGrade,
        station = grade?.start[arm.road] >= 0 ? grade.station[k] + t * (grade.station[k + 1] - grade.station[k]) : 0;
      const y = !profileOnly
        ? this.roadSurfaceY(arm.road, k, t, qx, qz)
        : grade && gradeBlend(grade, arm.road, station) >= 1
          ? this.roadGradeY(arm.road, k, t) + this.roadCrossAt(arm.road, k, t, qx, qz) + SURF
          : NaN;
      return [y, Math.max(0, beyond)];
    };
    const [ya, da] = side(corner.a, 1),
      [yb, db] = side(corner.b, -1);
    if (profileOnly && (ya !== ya || yb !== yb)) return NaN;
    if (ya !== ya) return yb;
    if (yb !== yb) return ya;
    return da + db > 1e-6 ? (ya * db + yb * da) / (da + db) : (ya + yb) / 2;
  },

  /**
   * Leží bod na vozovce jiné sjízdné silnice než road a also (mimo mosty a tunely), s okrajem pad,
   * nebo v asfaltu zaobleného rohu?
   */
  insideOtherCarriageway(road, x, z, pad = 0, also = -1) {
    if (this.cornerAt(x, z)) return true;
    const cx = Math.floor((x - this.minX) / COLL_CELL),
      cz = Math.floor((z - this.minZ) / COLL_CELL);
    for (let row = Math.max(0, cz - 1); row <= Math.min(this.grows - 1, cz + 1); row++) {
      for (let col = Math.max(0, cx - 1); col <= Math.min(this.gcols - 1, cx + 1); col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j],
            other = this.roadOfPt[k];
          if (
            other === road ||
            other === also ||
            this.r.cls[other] > DRIVABLE_MAX ||
            this.r.flags[other] & (RF.BRIDGE | RF.TUNNEL)
          )
            continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            ex = this.rpx[k + 1] - ax,
            ez = this.rpz[k + 1] - az,
            l2 = ex * ex + ez * ez;
          if (!l2) continue;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
          const reach = this.r.w[other] / 2 + pad;
          if ((ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2 <= reach * reach) return true;
        }
      }
    }
    return false;
  },

  /** Leží bod na chodníku důležitější silnice? Tam chodník silnice road v rohu křižovatky končí. */
  insideSidewalkOf(road, x, z, widths = this.sidewalks) {
    if (!widths) return false;
    const own = sidewalkPriority(this, road);
    const cx = Math.floor((x - this.minX) / COLL_CELL),
      cz = Math.floor((z - this.minZ) / COLL_CELL);
    for (let row = Math.max(0, cz - 1); row <= Math.min(this.grows - 1, cz + 1); row++) {
      for (let col = Math.max(0, cx - 1); col <= Math.min(this.gcols - 1, cx + 1); col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j],
            other = this.roadOfPt[k];
          if (other === road || !widths[other]) continue;
          const priority = sidewalkPriority(this, other);
          if (priority < own || (priority === own && other > road)) continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            ex = this.rpx[k + 1] - ax,
            ez = this.rpz[k + 1] - az,
            l2 = ex * ex + ez * ez;
          if (!l2) continue;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
          const reach = this.r.w[other] / 2 + this.sidewalkSideWidth(other, widths, ax, az, ex, ez, x, z);
          if ((ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2 <= reach * reach) return true;
        }
      }
    }
    return false;
  },

  /**
   * Šířka chodníku silnice road na straně bodu (x, z) vůči úseku (ax, az) + (ex, ez). S rozhodnutím
   * podle mapy (E110) a šířkami hry má každá strana svou; jinak platí společná šířka widths[road].
   */
  sidewalkSideWidth(road, widths, ax, az, ex, ez, x, z) {
    if (!this.sidewalkSides || (widths !== this.sidewalks && widths !== this.walkingWidths)) return widths[road];
    const q = (x - ax) * ez - (z - az) * ex > 0 ? 0 : 1;
    return sectionSide(this, road, q, widths[road]).width;
  },

  /** Ruční úseky ulic z E25 mají vlastní dlažbu a vybavení; chodník se tam negeneruje. */
  sidewalkExcluded(x, z) {
    for (const section of this.streetDetails?.sections ?? []) {
      const [x0, z0, x1, z1] = section.bounds;
      if (x >= x0 - 6 && x <= x1 + 6 && z >= z0 - 6 && z <= z1 + 6) return true;
    }
    return false;
  },

  /** Výška chodníku v bodě (NaN mimo chodník). Stejný průběh jako vykreslený chodník. */
  sidewalkY(x, z) {
    const widths = this.sidewalks;
    if (!widths || this.sidewalkExcluded(x, z)) return NaN;
    const cx = Math.floor((x - this.minX) / COLL_CELL),
      cz = Math.floor((z - this.minZ) / COLL_CELL);
    let best = Infinity,
      road = -1,
      seg = 0,
      along = 0;
    let curbX = 0,
      curbZ = 0,
      acrossX = 0,
      acrossZ = 0,
      outer = 0,
      shifted = false;
    const walls = (x0, z0, x1, z1, visit) => this.forWalls(x0, z0, x1, z1, visit);
    for (let row = Math.max(0, cz - 1); row <= Math.min(this.grows - 1, cz + 1); row++) {
      for (let col = Math.max(0, cx - 1); col <= Math.min(this.gcols - 1, cx + 1); col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j],
            r = this.roadOfPt[k];
          if (!widths[r]) continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            ex = this.rpx[k + 1] - ax,
            ez = this.rpz[k + 1] - az,
            l2 = ex * ex + ez * ez;
          if (!l2) continue;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
          const px = ax + ex * t,
            pz = az + ez * t,
            d = Math.hypot(px - x, pz - z),
            hw = this.r.w[r] / 2;
          const width = this.sidewalkSideWidth(r, widths, ax, az, ex, ez, x, z);
          if (!width || d < hw || d > hw + width + MAX_TRAM_SIDEWALK_SHIFT) continue;
          const ox = (x - px) / d,
            oz = (z - pz) / d;
          const x0 = px + ox * hw,
            z0 = pz + oz * hw;
          const tram = sidewalkTramRange(this.tramTracks, x0, z0, ox, oz, width);
          const offset = d - hw - tram.start;
          if (offset < 0 || offset > tram.width || offset >= best) continue;
          const clear = tram.start
            ? wallDistance(x0, z0, ox, oz, tram.start + tram.width, walls) - tram.start
            : tram.width;
          if (clear < MIN_SIDEWALK || offset > clear) continue;
          best = offset;
          road = r;
          seg = k;
          along = t;
          curbX = x0 + ox * tram.start;
          curbZ = z0 + oz * tram.start;
          acrossX = ox;
          acrossZ = oz;
          outer = clear;
          shifted = tram.start > 0;
        }
      }
    }
    if (road < 0 || this.insideOtherCarriageway(road, x, z, 0)) return NaN;
    const surface = shifted ? this.heightAt(curbX, curbZ) + SURF : this.roadSurfaceY(road, seg, along, curbX, curbZ);
    const terrain = this.heightAt(curbX + acrossX * outer, curbZ + acrossZ * outer) + SURF;
    return sidewalkHeight(sidewalkProfile(surface, terrain, outer), outer, best);
  },

  /** Výška pro chodce: terén, mostovka nebo chodník, co je výš. */
  walkY(x, z, yHint) {
    const ground = this.groundY(x, z, yHint);
    const walk = this.sidewalks ? this.sidewalkY(x, z) : NaN;
    return walk > ground ? walk : ground;
  },

  /** Má dlaždice úpravy terénu nebo vozovku s profilem? */
  hasRoadTerrain(tile) {
    if (!this.roadTerrain) return false;
    return this.roadTerrainTile(tile) !== null || !!this.roadClamp.get(tile);
  },

  /**
   * Uzly mřížky po 4 m (ROAD_TERRAIN_STRIDE × ROAD_TERRAIN_STRIDE) do NEAR_PAD od vozovky
   * s profilem, nebo null. Fyzika podle nich zjemní síť terénu jen podél silnic.
   */
  roadNearTile(tile) {
    if (!this.roadTerrain) return null;
    this.roadTerrainTile(tile);
    return this.roadNear.get(tile) ?? null;
  },

  /**
   * Povrch vozovky s profilem nad bodem sítě terénu (NaN mimo ni). V uzlech mřížky po 4 m se
   * čte z předpočtené tabulky dlaždice, jinde se počítá jako carriagewayProfileAt().
   */
  roadClampAt(x, z, ground) {
    if (!this.roadGrade) return NaN;
    // V bezprostředním okolí kalibrované opěry tvoří podklad přímo zaměřený terén.
    if (this._onBridgeLanding(x, z) || this._onTunnelBank(x, z)) return ground;
    const tileX = Math.floor((x - this.minX) / CHUNK),
      tileZ = Math.floor((z - this.minZ) / CHUNK);
    if (tileX < 0 || tileX >= this.cols || tileZ < 0 || tileZ >= this.rows) return NaN;
    const fi = (x - this.minX - tileX * CHUNK) / ROAD_TERRAIN_STEP,
      fz = (z - this.minZ - tileZ * CHUNK) / ROAD_TERRAIN_STEP;
    const i = Math.round(fi),
      j = Math.round(fz);
    if (Math.abs(fi - i) > 1e-6 || Math.abs(fz - j) > 1e-6) return this.carriagewayProfileAt(x, z, ground, CLAMP_PAD);
    const tile = tileZ * this.cols + tileX;
    this.roadTerrainTile(tile);
    const clamp = this.roadClamp.get(tile);
    return clamp ? clamp[j * ROAD_TERRAIN_STRIDE + i] : NaN;
  },

  _buildRoadTerrain(tile) {
    const grade = this.roadGrade;
    const S = ROAD_TERRAIN_STEP,
      W = ROAD_TERRAIN_STRIDE;
    const x0 = this.minX + (tile % this.cols) * CHUNK,
      z0 = this.minZ + Math.floor(tile / this.cols) * CHUNK;
    const reach = this.maxRoadHalfWidth + CORRIDOR_MARGIN + CORRIDOR_FALLOFF;
    const weight = new Float32Array(W * W),
      target = new Float32Array(W * W),
      carriageway = new Uint8Array(W * W);
    const fade = new Float32Array(W * W);
    const clamp = new Float32Array(W * W).fill(NaN),
      near = new Uint8Array(W * W);
    const through = new Uint8Array(W * W);
    const sharedY = new Float32Array(W * W),
      sharedDone = new Uint8Array(W * W),
      kept = new Int8Array(W * W).fill(-1);
    let clamped = false;
    const distance = new Float32Array(W * W),
      halfWidth = new Float32Array(W * W),
      shore = new Float32Array(W * W);
    const seen = new Set();
    const c0 = Math.max(0, Math.floor((x0 - reach - this.minX) / COLL_CELL)),
      c1 = Math.min(this.gcols - 1, Math.floor((x0 + CHUNK + reach - this.minX) / COLL_CELL));
    const r0 = Math.max(0, Math.floor((z0 - reach - this.minZ) / COLL_CELL)),
      r1 = Math.min(this.grows - 1, Math.floor((z0 + CHUNK + reach - this.minZ) / COLL_CELL));
    for (let row = r0; row <= r1; row++)
      for (let col = c0; col <= c1; col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j];
          if (seen.has(k)) continue;
          seen.add(k);
          const road = this.roadOfPt[k];
          if (grade.start[road] < 0) continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            ex = this.rpx[k + 1] - ax,
            ez = this.rpz[k + 1] - az;
          const l2 = ex * ex + ez * ez;
          if (!l2) continue;
          const hw = this.r.w[road] / 2,
            far = hw + CORRIDOR_MARGIN + CORRIDOR_FALLOFF;
          const i0 = Math.max(0, Math.ceil((Math.min(ax, ax + ex) - far - x0) / S)),
            i1 = Math.min(W - 1, Math.floor((Math.max(ax, ax + ex) + far - x0) / S));
          const j0 = Math.max(0, Math.ceil((Math.min(az, az + ez) - far - z0) / S)),
            j1 = Math.min(W - 1, Math.floor((Math.max(az, az + ez) + far - z0) / S));
          for (let jj = j0; jj <= j1; jj++)
            for (let ii = i0; ii <= i1; ii++) {
              const x = x0 + ii * S,
                z = z0 + jj * S;
              const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
              const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
              const w = corridorWeight(d, hw);
              const index = jj * W + ii;
              const station = grade.station[k] + t * (grade.station[k + 1] - grade.station[k]);
              // příčný sklon: na vozovce, za okrajem na nižší straně dál dolů (terén tam leží pod pásem)
              const slope = grade.cross ? gradeCross(grade, road, station) : 0;
              const u = (ex * (z - az) - ez * (x - ax)) / (grade.station[k + 1] - grade.station[k]);
              const cross = Math.min(slope * Math.max(-hw, Math.min(hw, u)), slope * u);
              // nejnižší pás vozovky nad uzlem (terén pod ním nesmí prorůstat)
              if (d <= hw + NEAR_PAD) {
                let surface = gradeSurface(grade, road, station, NaN) + cross;
                if (surface === surface) near[index] = 1;
                // Za okrajem pásu se terén nesnižuje u konců mostů, tunelů a ramp: silnice tam leží přímo
                // na terénu kalibrovaném podle měření a pás nemá. (Ručně upravený terén mimoúrovňových
                // křížení se snižuje dál, vedle silnic tam bývá násep, který by do pásu prorůstal.)
                if (d > hw && d <= hw + CLAMP_PAD && kept[index] < 0)
                  kept[index] = this.keepsTerrain(x, z) === 1 ? 1 : 0;
                if (d <= hw + CLAMP_PAD && surface === surface && !(d > hw && kept[index])) {
                  // v křižovatce podle společné výšky pásů (viz stripClampY)
                  if (d <= hw) {
                    // uzel na vozovce: společná výška křižovatky v uzlu je stejná pro všechny silnice
                    if (!sharedDone[index]) {
                      sharedDone[index] = 1;
                      sharedY[index] = this.inJunction(x, z) ? this.junctionSurfaceAt(x, z) : NaN;
                    }
                    if (sharedY[index] === sharedY[index]) surface = sharedY[index];
                  } else surface = this.stripClampY(road, k, t, x, z, surface);
                  if (surface < clamp[index] || clamp[index] !== clamp[index]) {
                    clamp[index] = surface;
                    clamped = true;
                  }
                }
              }
              if (w <= weight[index]) continue;
              const goal = gradeHeight(grade, road, station) + cross;
              if (goal !== goal) continue; // ručně doladěný úsek
              fade[index] = gradeBlend(grade, road, station);
              weight[index] = w;
              carriageway[index] = d <= hw ? 1 : 0;
              through[index] = d <= hw + CORRIDOR_MARGIN && this._followsOwnProfile(road, x, z) ? 1 : 0;
              distance[index] = d;
              halfWidth[index] = hw;
              target[index] = goal;
              shore[index] = gradeShore(grade, road, station);
            }
        }
      }
    // U domů zůstává terén beze změny (vchody a prahy leží na původní výšce chodníku).
    const BUILDING_CLEARANCE = 4;
    const tx = tile % this.cols,
      tz = Math.floor(tile / this.cols),
      B = this.b;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const cx = tx + dx,
          cz = tz + dz;
        if (cx < 0 || cz < 0 || cx >= this.cols || cz >= this.rows) continue;
        for (const building of this.bChunks[cz * this.cols + cx] ?? []) {
          if (
            this.bMaxX[building] < x0 - BUILDING_CLEARANCE ||
            this.bMinX[building] > x0 + CHUNK + BUILDING_CLEARANCE ||
            this.bMaxZ[building] < z0 - BUILDING_CLEARANCE ||
            this.bMinZ[building] > z0 + CHUNK + BUILDING_CLEARANCE
          )
            continue;
          for (let r = B.bRing[building]; r < B.bRing[building + 1]; r++) {
            const v0 = B.ringStart[r],
              v1 = B.ringStart[r + 1];
            for (let v = v0; v < v1; v++) {
              const u = v + 1 < v1 ? v + 1 : v0;
              const ax = this.bvx[v],
                az = this.bvz[v],
                ex = this.bvx[u] - ax,
                ez = this.bvz[u] - az,
                l2 = ex * ex + ez * ez;
              const i0 = Math.max(0, Math.ceil((Math.min(ax, ax + ex) - BUILDING_CLEARANCE - x0) / S));
              const i1 = Math.min(W - 1, Math.floor((Math.max(ax, ax + ex) + BUILDING_CLEARANCE - x0) / S));
              const j0 = Math.max(0, Math.ceil((Math.min(az, az + ez) - BUILDING_CLEARANCE - z0) / S));
              const j1 = Math.min(W - 1, Math.floor((Math.max(az, az + ez) + BUILDING_CLEARANCE - z0) / S));
              for (let jj = j0; jj <= j1; jj++)
                for (let ii = i0; ii <= i1; ii++) {
                  const index = jj * W + ii;
                  if (!weight[index]) continue;
                  // Na nábřeží s rozmazanou zdí leží i terén u domu pod vozovkou zvednutou na ulici.
                  if (shore[index] > SHORE_FILL) continue;
                  const x = x0 + ii * S,
                    z = z0 + jj * S;
                  const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
                  if (Math.hypot(ax + ex * t - x, az + ez * t - z) <= BUILDING_CLEARANCE) weight[index] = 0;
                }
            }
          }
        }
      }
    // terén pod asfaltem zaobleného rohu leží pod ním (a fyzika tam má jemnou síť)
    const col = tile % this.cols,
      row = Math.floor(tile / this.cols),
      nearby = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        if (col + dx < 0 || row + dz < 0 || col + dx >= this.cols || row + dz >= this.rows) continue;
        nearby.push(...(this.cornerTiles?.get((row + dz) * this.cols + col + dx) ?? []));
      }
    for (const corner of nearby) {
      const [cx0, cz0, cx1, cz1] = corner.box;
      if (cx1 < x0 || cx0 > x0 + CHUNK || cz1 < z0 || cz0 > z0 + CHUNK) continue;
      const i0 = Math.max(0, Math.floor((cx0 - x0) / S)),
        i1 = Math.min(W - 1, Math.ceil((cx1 - x0) / S));
      const j0 = Math.max(0, Math.floor((cz0 - z0) / S)),
        j1 = Math.min(W - 1, Math.ceil((cz1 - z0) / S));
      for (let jj = j0; jj <= j1; jj++)
        for (let ii = i0; ii <= i1; ii++) {
          const x = x0 + ii * S,
            z = z0 + jj * S;
          if (!insidePolygon(corner.polygon, x, z)) continue;
          const index = jj * W + ii,
            y = this.cornerY(corner, x, z, true) - SURF;
          if (y === y && !(clamp[index] <= y)) {
            clamp[index] = y;
            clamped = true;
          }
          near[index] = 1;
        }
    }
    this.roadClamp.set(tile, clamped ? clamp : null);
    this.roadNear.set(tile, clamped ? near : null);
    let any = false;
    const grid = new Int16Array(W * W);
    for (let jj = 0; jj < W; jj++)
      for (let ii = 0; ii < W; ii++) {
        const index = jj * W + ii,
          w = weight[index];
        if (!w) continue;
        if (!through[index] && this.keepsRoadLevel(x0 + ii * S, z0 + jj * S)) continue;
        const base = this.terrainHeightAt(x0 + ii * S, z0 + jj * S);
        let goal = target[index];
        // Svah těsně u vozovky výš než silnice: dlaždice potřebuje jemnější síť terénu.
        if (!carriageway[index] && distance[index] <= halfWidth[index] + 2 && base - goal > STEEP_CUT)
          this.roadSteepTiles.add(tile);
        // u chráněných míst a volných konců se úprava plynule ztrácí
        let strength = w * fade[index];
        if (!carriageway[index] && base > goal) {
          // Svah nad silnicí: pata se odřízne (krajnice nejvýš 5 cm nad vozovkou, dál mírný
          // sklon 15 %), aby trojúhelníky svahu nezasahovaly do vozovky. Jen snížení, bez náspu.
          // Na nižší straně silnice s příčným sklonem se měří od roviny vozovky prodloužené za
          // okraj (cíl už ji obsahuje), jinak by svah zasahoval do pásu.
          goal = Math.min(base, goal + 0.05 + 0.15 * Math.max(0, distance[index] - halfWidth[index] - 1.5));
          strength = fade[index];
        } else if (!carriageway[index] && goal - base > 0.3) {
          // Jiná úroveň (opěrná zeď, násep) zůstává. Na nábřeží se ale terén dosype i za okraj
          // vozovky směrem k vodě (ne do ní), ať asfalt nevisí nad rozmazanou nábřežní zdí.
          if (!(shore[index] > SHORE_FILL) || this.inWaterArea(x0 + ii * S, z0 + jj * S)) continue;
        }
        if (goal === base) continue;
        const offset = Math.round(100 * strength * (goal - base));
        if (offset) {
          grid[index] = Math.max(-32000, Math.min(32000, offset));
          any = true;
        }
      }
    return any ? grid : null;
  },

  /** Výška příslušné silnice, i když stejným bodem prochází jiná úroveň. */
  roadSurfaceY(road, seg, t, x, z) {
    const tube = this.coveredRoads?.get(road);
    if (tube) return coveredHeight(tube, x, z, this.rpy[seg] + (this.rpy[seg + 1] - this.rpy[seg]) * t);
    if (this.r.flags[road] & RF.BRIDGE || this.elevatedWidths?.has(road) || this.tunnelRoads?.has(road)) {
      return this.rpy[seg] + (this.rpy[seg + 1] - this.rpy[seg]) * t;
    }
    const entry = this.upperApproaches?.get(road);
    if (entry) {
      const k = seg - this.rOff[road],
        s = entry.stations[k] + t * (entry.stations[k + 1] - entry.stations[k]);
      const y = approachHeight(entry, s);
      if (Number.isFinite(y)) return y;
    }
    const graded = this.roadGradeY(road, seg, t);
    let terrain;
    if (graded !== graded) terrain = this.heightAt(x, z) + SURF;
    else {
      const grade = this.roadGrade,
        b = gradeBlend(grade, road, grade.station[seg] + t * (grade.station[seg + 1] - grade.station[seg]));
      let surface = graded + this.roadCrossAt(road, seg, t, x, z);
      if (this.inJunction(x, z)) {
        const shared = this.junctionSurfaceAt(x, z);
        if (shared === shared) surface = shared;
      }
      if (b < 1) surface = (1 - b) * this.heightAt(x, z) + b * surface;
      terrain = surface + SURF;
    }
    const apron = this.roadApproach;
    if (apron?.road === road && apron.seg === seg && t >= apron.startT) {
      const y = apron.path.y;
      return Math.max(terrain, y[0] + ((y.at(-1) - y[0]) * (1 - t)) / (1 - apron.startT));
    }
    return terrain;
  },

  /**
   * Zahrnuje celou šířku všech překrývajících se vozovek v téže výšce i asfalt zaoblených rohů.
   * widths nahradí šířky silnic (pěšiny podle mapy pro trávu, E109); widths.maxHalf je největší půlka.
   */
  onCarriageway(x, z, y, padding = 0, maxClass = DRIVABLE_MAX, upper = y + 2.5, widths = null) {
    const inHeight = (level) => level > y - 2.5 && level < upper;
    const corner = this.cornerAsphaltAt(x, z);
    if (corner && inHeight(this.cornerY(corner, x, z))) return true;
    const width = widths ?? this.r.w;
    const range = Math.max(this.maxRoadHalfWidth, widths?.maxHalf ?? 0) + padding;
    const minCol = Math.max(0, Math.floor((x - range - this.minX) / COLL_CELL));
    const maxCol = Math.min(this.gcols - 1, Math.floor((x + range - this.minX) / COLL_CELL));
    const minRow = Math.max(0, Math.floor((z - range - this.minZ) / COLL_CELL));
    const maxRow = Math.min(this.grows - 1, Math.floor((z + range - this.minZ) / COLL_CELL));
    for (let row = minRow; row <= maxRow; row++)
      for (let col = minCol; col <= maxCol; col++) {
        const cell = row * this.gcols + col;
        for (let j = this.segCellStart[cell]; j < this.segCellStart[cell + 1]; j++) {
          const k = this.segCellItems[j],
            road = this.roadOfPt[k];
          if (this.r.cls[road] > maxClass) continue;
          const ax = this.rpx[k],
            az = this.rpz[k],
            dx = this.rpx[k + 1] - ax,
            dz = this.rpz[k + 1] - az;
          const length2 = dx * dx + dz * dz;
          const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2)) : 0;
          const px = ax + t * dx,
            pz = az + t * dz;
          if (
            (px - x) ** 2 + (pz - z) ** 2 <= (width[road] / 2 + padding) ** 2 &&
            inHeight(this.roadSurfaceY(road, k, t, px, pz))
          )
            return true;
        }
      }
    return false;
  },

  /** Je bod na vozovce / cestě? (s tolerancí) */
  onRoad(x, z, extra = 0.5) {
    const r = this.nearestRoad(x, z, 14, 99, 0, this._tmpRoad || (this._tmpRoad = {}));
    return !!r && r.dist <= this.r.w[r.road] / 2 + extra;
  },
};
