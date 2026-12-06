import { registerFountains } from './fountains.js';
import { canopyIndex } from './canopy-trees.js';
import { registerColumn } from './plague-column.js';
import { registerPavilion } from './pavilion.js';
import { SiteRegistry } from './sites.js';
import { coveredRoads } from './covered-roads.js';
import { createSady, registerSady } from './sady-model.js';
import { createBorySite, registerBory } from './bory.js';
import { createFountainSites } from './fountain-site.js';
import { createPavilionSite } from './pavilion-site.js';
import { createColumnSite } from './plague-column-site.js';
import { stationForecourtOffsets, stationRetainingWalls } from './station-forecourt.js';
import { bridgeApproach, bridgeBankOffsets, stationRampOffsets } from './road-profile.js';
import { indexLampSurvey, streetLamps } from './lamps.js';
import { packRoadSurfaces, sidewalkTagOf } from './road-surfaces.js';
import { Districts } from './districts.js';
import { breakableId, Breakables } from '../physics/breakables.js';
import { PARAMS, CHUNK, COLL_CELL, RF, RC } from '../config.js';
import { measuredRailDeck } from './rail-deck.js';
import { Structures } from './structures.js';
import { Tunnel } from './tunnels.js';
import { TurnRules } from './turns.js';
import { Traffic } from '../game/traffic.js';
import { indexBridgeEdges } from '../physics/railings.js';
import { surveyedApproaches } from './underpasses.js';
import { prepareRondel } from './rondel.js';
import { terrainMethods } from './world-terrain.js';
import { buildingMethods } from './world-buildings.js';
import { roadMethods } from './world-roads.js';
import { graphMethods } from './world-road-graph.js';
import { waterMethods } from './world-water.js';
import { landMethods } from './world-land.js';

export class World {
  constructor(data) {
    this.sites = new SiteRegistry(data.buildings.header.count);
    this.meta = data.meta;
    const b = data.meta.bounds;
    // okraje zarovnané na celé dlaždice
    this.minX = Math.floor(b.minX / CHUNK) * CHUNK;
    this.maxX = Math.ceil(b.maxX / CHUNK) * CHUNK;
    this.minZ = Math.floor(b.minZ / CHUNK) * CHUNK;
    this.maxZ = Math.ceil(b.maxZ / CHUNK) * CHUNK;
    this.playMinX = b.minX;
    this.playMaxX = b.maxX;
    this.playMinZ = b.minZ;
    this.playMaxZ = b.maxZ;
    this.cols = Math.ceil((this.maxX - this.minX) / CHUNK);
    this.rows = Math.ceil((this.maxZ - this.minZ) / CHUNK);
    this.districts = new Districts(data.heritage?.districts ?? []);
    this.lampSurvey = indexLampSurvey(this, data.lampSurvey?.lamps ?? []);
    this.wallLampSurvey = indexLampSurvey(this, data.lampSurvey?.wallLamps ?? [], 'wall');
    this.wireLampSurvey = indexLampSurvey(this, data.lampSurvey?.wireLamps ?? [], 'wire');
    this.lampSurveyPlzen = data.lampSurvey?.coverage === 'plzen' && this.districts.areas.length > 0;
    this.streetDetails = data.streetDetails;
    this.streetFixtures = new Map();
    this.streetPaving = new Map();
    this.structures = data.structures ? new Structures(data.structures, this.cols, this.rows) : null;
    this.gcols = Math.ceil((this.maxX - this.minX) / COLL_CELL) + 1;
    this.grows = Math.ceil((this.maxZ - this.minZ) / COLL_CELL) + 1;
    this.roadNames = data.meta.roadNames;
    // Povrch cest a chodníky z OSM (E108); zabalí se při prvním dotazu, až jsou silnice načtené.
    this._roadSurfaceData = data.roadSurfaces ?? null;
    this.obstacles = new Map(); // kruhové překážky (stromy, sloupy) podle buněk 16 m
    const grades =
      data.gradeSeparations?.version === 1 && data.gradeSeparations.grid === 2 ? data.gradeSeparations : null;
    this._initTerrain(data.terrain);
    this._initTerrainDetail(data.landscape);
    this._initGradeTerrain(grades);
    this.originalGradeTiles = new Set(this.gradeTerrain.keys());
    this.underpassTiles = new Set();
    if (grades)
      for (const [i, j, cm] of data.underpasses?.terrain ?? []) {
        this._setGradeOffset(i * grades.grid, j * grades.grid, cm, true, this.underpassTiles);
      }
    for (const [x, z, delta] of stationForecourtOffsets(this)) this._setGradeOffset(x, z, delta, true);
    this.buildingMaterials = new Map(data.buildingMaterials?.surfaces.map(([i, wall, roof]) => [i, [wall, roof]]));
    this._initBuildings(data.buildings);
    this._initRoads(data.roads);
    this.gradeRoads = this._applyGradeProfiles(grades?.roads, (road) => {
      if (!(this.r.flags[road] & RF.BRIDGE)) return null;
      const begin = this.rOff[road],
        end = this.rOff[road + 1],
        last = end - 1;
      return [[this.rpx[begin], this.rpz[begin], this.rpx[last], this.rpz[last]], this.rpy.subarray(begin, end)];
    });
    this.deckCalibrations = new Map();
    for (const model of data.structures?.index.bridges ?? []) {
      const road = model.road;
      if (!(this.r.flags[road] & RF.BRIDGE) || this.gradeRoads.has(road)) continue;
      const start = this.rOff[road],
        end = this.rOff[road + 1];
      if (end - start !== 2) continue;
      this.deckCalibrations.set(road, model);
      for (let k = start; k < end; k++) this.rpy[k] += model.lift;
    }
    this.rondel = prepareRondel(this);
    this.elevatedWidths = new Map(this.rondel.elevated);
    const platforms = this._applyGradeProfiles(grades && data.underpasses?.decks, (road) => {
      if (road >= this.rCount) return null;
      const a = this.rOff[road],
        b = this.rOff[road + 1] - 1;
      return [[this.rpx[a], this.rpz[a], this.rpx[b], this.rpz[b]], this.rpy.subarray(a, b + 1)];
    });
    for (const road of platforms) this.elevatedWidths.set(road, this.r.w[road] / 2 + 0.12);
    this.archedBridges = new Map(data.roads.header.archedBridges ?? []);
    this.tunnelRoads = new Set(data.roads.header.tunnels ?? []);
    this.coveredApproaches = new Map();
    this.coveredRoads = coveredRoads(this);
    this.coveredTiles = new Map();
    for (const tube of this.coveredRoads.values()) {
      const left = Math.floor((tube.minX - this.minX) / CHUNK),
        top = Math.floor((tube.minZ - this.minZ) / CHUNK);
      const right = Math.floor((tube.maxX - this.minX) / CHUNK),
        bottom = Math.floor((tube.maxZ - this.minZ) / CHUNK);
      for (let row = top; row <= bottom; row++)
        for (let col = left; col <= right; col++) {
          const ci = row * this.cols + col;
          if (!this.coveredTiles.has(ci)) this.coveredTiles.set(ci, []);
          this.coveredTiles.get(ci).push(tube);
        }
    }
    this.tunnels = [...this.tunnelRoads].map((road) => new Tunnel(this, road));
    this.driveTunnels = [...this.tunnels, ...this.coveredRoads.values()];
    this.tunnelApproaches = new Map();
    if (this.tunnels.length) {
      const portals = new Map(this.tunnels.flatMap((t) => t.portals.map((p) => [`${p.x},${p.z}`, p])));
      for (let i = 0; i < this.rCount; i++) {
        if (this.tunnelRoads.has(i) || this.r.cls[i] !== RC.MOTORWAY) continue;
        const a = this.rOff[i],
          b = this.rOff[i + 1] - 1;
        const start = portals.get(`${this.rpx[a]},${this.rpz[a]}`);
        const end = portals.get(`${this.rpx[b]},${this.rpz[b]}`);
        if (start || end) this.tunnelApproaches.set(i, { start, end });
      }
    }
    for (const [x, z, delta] of stationRampOffsets(this)) this._setGradeOffset(x, z, delta, true);
    this._initGraph();
    this.busContraflow = new Set(data.meta.traffic?.busContraflow);
    this.turns = new TurnRules(this, data.meta.traffic?.restrictions);
    this.breakables = new Breakables();
    this.traffic = new Traffic(this, data.meta.traffic);
    this.improvedWater = PARAMS.get('voda') !== 'puvodni';
    this.gardenWaterLand = PARAMS.get('sady') === 'puvodni' ? null : new Set();
    this.fountainLand = PARAMS.get('kasny') === 'puvodni' ? null : new Set();
    this._initLand(data.land);
    this._initRails(data.rails);
    this.gradeRails = this._applyGradeProfiles(grades?.rails, (index) => {
      const rail = this.rails[index];
      if (!rail?.y) return null;
      const p = rail.pts;
      return [[p[0], p[1], p[p.length - 2], p[p.length - 1]], rail.y];
    });
    this.gradeRailAbutments = new Set((grades?.railAbutments ?? []).filter((i) => this.gradeRails.has(i)));
    for (const model of data.structures?.index.railDecks ?? []) {
      const rail = this.rails[model.rail];
      if (rail?.y && !this.gradeRails.has(model.rail)) rail.deck = measuredRailDeck(rail, model.sections);
    }
    // Pravý pruh mostu 2706 přechází na šikmý břeh silnice 33139.
    if (this.gradeStep && this.r.flags[2706] & RF.BRIDGE) {
      const offsets = bridgeBankOffsets(this, 2706, 33139);
      if (offsets.length) this.bankTerrainTile = this.chunkIndex(offsets[0][0], offsets[0][1]);
      for (const [x, z, delta] of offsets) this._setGradeOffset(x, z, delta, true);
    }
    // V tomto výřezu končí nájezd 2725 u měřeného horního pásu 64.
    this.roadApproach = bridgeApproach(this, 64, 2725);
    this.upperApproaches = surveyedApproaches(this, grades && data.underpasses?.approaches);
    this._initBridges();
    this.bridgeEdges = indexBridgeEdges(this);
    this._initRoadGrades();
    this._initCorners();
    this.forecourtWalls = stationRetainingWalls(this);
    this.fountainTiles = this.fountainLand ? createFountainSites(this) : new Map();
    this.bory = PARAMS.get('bory') === 'puvodni' ? null : createBorySite(this);
    this.pavilion = PARAMS.get('pavilonek') === 'puvodni' ? null : createPavilionSite(this);
    for (const rail of this.pavilion?.rails ?? []) {
      if (!this.streetFixtures.has(rail.tile)) this.streetFixtures.set(rail.tile, []);
      this.streetFixtures.get(rail.tile).push(rail);
    }
    this.plagueColumn = createColumnSite(this);
    if (this.plagueColumn) this.streetFixtures.set(this.plagueColumn.tile, this.plagueColumn.fixtures.slice());
    this.sady = PARAMS.get('sady') === 'puvodni' ? null : createSady(this);
    for (const tile of this.sady?.tiles.values() ?? []) {
      for (const bench of [...tile.benches, ...tile.rails]) {
        if (!this.streetFixtures.has(bench.tile)) this.streetFixtures.set(bench.tile, []);
        this.streetFixtures.get(bench.tile).push(bench);
      }
    }
    registerFountains(this, this.fountainTiles);
    registerSady(this.sites, this.sady);
    registerBory(this.sites, this.bory);
    registerPavilion(this.sites, this.pavilion);
    registerColumn(this, this.plagueColumn);
    this.treeTypes = new Map(data.treeTypes?.trees);
    this.forestTypes = new Map(data.treeTypes?.land);
    this.trees = data.trees;
    this._initTrees(data.trees);
    // E113: stromy podle výšky nad zemí a ortofota, výšky stromů z OSM.
    this.canopy = data.canopyTrees ? this._canopyIndex(data.canopyTrees) : null;
    // Nízká předvolba vrstvu nestahuje (E130); při přepnutí na vyšší ji dotáhne ensureCanopy().
    this.canopyLoader = data.canopyLoader ?? null;
    this.canopyLoading = null;
    this.roadClosures = data.meta.roadClosures ?? [];
    this.closureChunks = new Map();
    for (const closure of this.roadClosures) {
      const [x, z, dx, dz, width] = closure;
      const ci = this.chunkIndex(x, z);
      if (!this.closureChunks.has(ci)) this.closureChunks.set(ci, []);
      const entries = this.closureChunks.get(ci);
      const obstacles = [];
      const sections = Math.ceil(width / 1.15);
      for (let i = 0; i < sections; i++) {
        const side = width * ((i + 0.5) / sections - 0.5);
        obstacles.push(x - dz * side, z + dx * side, 0.66);
      }
      entries.push({
        id: breakableId('closure', ci, entries.length),
        tile: ci,
        closure,
        obstacles,
        x,
        y: this.heightAt(x, z) + 0.44,
        z,
      });
      this.addObstacles(obstacles);
      // Dva herní vymezovací sloupky po stranách dočasné uzavírky.
      for (const side of [-1, 1]) {
        const distance = side * (width / 2 + 1);
        const px = x - dz * distance,
          pz = z + dx * distance;
        this.traffic.addVisual(px, pz, 'posts', { x: px, z: pz, tx: dx, tz: dz });
      }
    }
  }

  /** WGS 84 ve stupních na herní metry. */
  gpsToWorld(lat, lon) {
    const origin = this.meta.origin;
    return { x: (lon - origin.lon) * origin.kx, z: (origin.lat - lat) * origin.ky };
  }

  /** Herní metry na WGS 84 ve stupních. */
  worldToGps(x, z) {
    const origin = this.meta.origin;
    return { lat: origin.lat - z / origin.ky, lon: origin.lon + x / origin.kx };
  }

  lampsInTile(ci) {
    return streetLamps(this, ci);
  }

  /** Údaje E108 (povrch, chodníky po stranách, druh pěšiny, šířka) nebo null bez vrstvy. */
  get roadSurfaceTable() {
    if (this._roadSurfaceTable === undefined)
      this._roadSurfaceTable = packRoadSurfaces(this._roadSurfaceData, this.rCount);
    return this._roadSurfaceTable;
  }

  /** Kód povrchu silnice i (ROAD_SURFACE), 0 když ho mapa neuvádí nebo vrstva chybí. */
  roadSurface(i) {
    return this.roadSurfaceTable?.surface[i] ?? 0;
  }

  /** Chodník na straně side (−1 vlevo, 1 vpravo podle pořadí bodů silnice; SIDEWALK_TAG). */
  sidewalkTag(i, side) {
    const table = this.roadSurfaceTable;
    return table ? sidewalkTagOf(table.sidewalk[i], side) : 0;
  }

  /** Druh pěšiny (FOOTWAY_KIND). */
  footwayKind(i) {
    return this.roadSurfaceTable?.footway[i] ?? 0;
  }

  /** Šířka zapsaná v mapě v metrech, 0 když chybí. */
  roadTaggedWidth(i) {
    return (this.roadSurfaceTable?.width[i] ?? 0) / 10;
  }

  _canopyIndex(pack) {
    return canopyIndex(pack, (x, z) => this.chunkIndex(x, z), this.cols * this.rows);
  }

  /**
   * Dotáhne vrstvu stromů podle výšky, kterou nízká předvolba nestahovala. Nikdy nevyhodí chybu:
   * při výpadku sítě hra zůstane bez ní a příští přepnutí to zkusí znovu. Vrací, zda vrstva je.
   */
  async ensureCanopy() {
    if (this.canopy || !this.canopyLoader) return Boolean(this.canopy);
    if (this.canopyLoading) return this.canopyLoading;
    this.canopyLoading = (async () => {
      try {
        const pack = await this.canopyLoader();
        if (!pack) return false;
        this.canopy = this._canopyIndex(pack);
        this.canopyLoader = null;
        return true;
      } catch (error) {
        console.warn('Vrstvu stromů podle výšky se nepodařilo dotáhnout.', error);
        return false;
      }
    })();
    try {
      return await this.canopyLoading;
    } finally {
      this.canopyLoading = null;
    }
  }

  chunkIndex(x, z) {
    const cx = Math.floor((x - this.minX) / CHUNK);
    const cz = Math.floor((z - this.minZ) / CHUNK);
    if (cx < 0 || cz < 0 || cx >= this.cols || cz >= this.rows) return -1;
    return cz * this.cols + cx;
  }

  cellIndex(x, z) {
    let cx = Math.floor((x - this.minX) / COLL_CELL);
    let cz = Math.floor((z - this.minZ) / COLL_CELL);
    if (cx < 0) cx = 0;
    else if (cx >= this.gcols) cx = this.gcols - 1;
    if (cz < 0) cz = 0;
    else if (cz >= this.grows) cz = this.grows - 1;
    return cz * this.gcols + cx;
  }

  inBounds(x, z, margin = 0) {
    return x > this.minX + margin && x < this.maxX - margin && z > this.minZ + margin && z < this.maxZ - margin;
  }
}

export { SURF } from './world-terrain.js';

Object.assign(World.prototype, terrainMethods, buildingMethods, roadMethods, graphMethods, waterMethods, landMethods);
