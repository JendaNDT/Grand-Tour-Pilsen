import { CameraFades } from './camera-fades.js';
import { START_RADIUS, inStartArea } from './start-area.js';
import { SolidBuf, WalkBuf } from './solid-buffer.js';
import { makeSidewalkMaterial } from './paving.js';
import { pavingEnabled } from './paving-layers.js';
import { buildStopBoards } from './stop-boards.js';
import { attachRoadFurniture } from './road-furniture.js';
import { roadStations } from './road-surface.js';
import * as THREE from 'three/webgpu';
import { Grass, grassOriginal } from './grass.js';
import { waterTile } from './water.js';
import { waterPilotTile } from './water-profile.js';
import { PLAZA_CODES, stampPaths, terrainClassMask, terrainDetailMode } from './terrain-classes.js';
import { pathFieldTexture, terrainMaskTexture } from './terrain-detail.js';
import { createPathField, FIELD_PIXELS, pathFieldsEnabled, pathWidths } from './path-field.js';
import { sadyPathLayout } from './sady-layout.js';
import { coverAt, greenCoverEligible, greenCoverEnabled, stampGreenCover } from './ground-cover.js';
import { buildSidewalkSides, sidewalkSidesEnabled } from './sidewalk-sides.js';
import { trimSurfaceToCamera } from './surface-visibility.js';
import { CHUNK, QUALITY, PARAMS, LC } from '../config.js';
import {
  makeBuildingMaterial,
  makeDecalMaterial,
  makeAsphaltMaterial,
  makeSolidMaterial,
  makeTerrainMaterial,
  env,
} from './materials.js';
import { SURFACE } from './material-table.js';
import { sidewalkWidth } from './sidewalks.js';
import { terrainCuts } from './tunnels.js';
import { buildTrafficMeshes } from './traffic-meshes.js';
import { detailRequestLimit, Heritage, pavingChunk } from './heritage.js';
import { Districts } from './districts.js';
import { roadVerge, surfaceContext } from './road-verge.js';
import { Orthophoto, orthophotoTile } from './orthophoto.js';
import { setAtlasAnisotropy } from './layer-atlas.js';
import { decalOrder, groundAnisotropy, ORIGINAL_IMAGE } from './image-quality.js';
import { buildBuildings } from './tile-buildings.js';
import { LAND_GROUP, ORTHOPHOTO_LAND, buildDensity, buildLandIndex, drawGround } from './ground-texture.js';
import { SIDEWALK_VIEW, SIDEWALK_BUILD, drawSidewalks, buildTunnel, buildRoads } from './tile-roads.js';
import { buildTerrain } from './tile-terrain.js';
import { buildTrees } from './tile-trees.js';
import { buildLamps } from './tile-lamps.js';

// ------------------------------------------------------------- správce ----
const STAGES = 4; // 0 terén, 1 budovy, 2 silnice a mosty, 3 stromy a lampy

export class ChunkManager {
  constructor(scene, world, renderer, heritage, orthophotoSources, weirs = []) {
    this.weirs = weirs;
    this.scene = scene;
    this.world = world;
    this.renderer = renderer;
    this.chunks = new Map();
    this.cameraFades = new CameraFades();
    if (orthophotoSources && PARAMS.get('orthophoto') !== '0') {
      this.orthophoto = new Orthophoto(
        {
          origin: [world.minX, world.minZ],
          cols: world.cols,
          rows: world.rows,
          chunk: CHUNK,
          fingerprints: orthophotoSources,
        },
        QUALITY.groundTex === 256 ? 12 : 24,
        {
          availableRequests: () => detailRequestLimit() - this.heritage.fetching - (world.structures?.loading ?? 0),
        },
      );
    }
    this.buildingMat = makeBuildingMaterial();
    this.paintedBuildings = QUALITY.heritageDetail ? makeBuildingMaterial({ textures: true }) : this.buildingMat;
    this.districts = new Districts(heritage.districts);
    this.heritage = new Heritage(world, heritage);
    world.refreshStreetGround = (ci) => {
      const ch = this.chunks.get(ci);
      if (ch?.tex) this._redrawGround(ch);
    };
    // Dlažba chodníků, náměstí a pěších zón z atlasu fotografií (E107), ?dlazba=0 ji vypne.
    this.paving = pavingEnabled(QUALITY, PARAMS.get('dlazba'), ORIGINAL_IMAGE);
    this.asphaltMat = makeAsphaltMaterial(QUALITY.roadDetail, this.paving);
    this.roadStations = QUALITY.roadDetail ? roadStations(world) : null;
    this.marksMat = makeDecalMaterial(
      { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -14 },
      SURFACE.roadPaint,
    );
    this.solidMat = makeSolidMaterial();
    this.sidewalkMat = this.paving ? makeSidewalkMaterial(env) : null;
    this.siteContext = {
      world,
      quality: QUALITY,
      solidMat: this.solidMat,
      clock: env.time,
      flow: PARAMS.get('kasny') !== 'bez-proudu',
    };
    if (world.tunnels.length) {
      const lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      for (const tunnel of world.tunnels) {
        const geo = buildTunnel(world, tunnel);
        const structure = new THREE.Mesh(geo.solid, this.solidMat);
        structure.castShadow = true;
        structure.receiveShadow = true;
        scene.add(structure, new THREE.Mesh(geo.lights, lightMat));
      }
    }
    this.density = buildDensity(world);
    this.landIndex = buildLandIndex(world, this.districts);
    this.grass = QUALITY.grassRadius ? this._makeGrass() : null;
    this.roadVerge = roadVerge(world, this.districts);
    // Chodníky s obrubníkem: od střední předvolby, vypne je ?chodniky=0. Platí pro celou hru
    // (vykreslení, fyziku i chodce), změna předvolby se projeví po novém načtení.
    world.walkingWidths = Float32Array.from(this.roadVerge, (context, i) =>
      sidewalkWidth(world.r.cls[i], world.r.flags[i], context),
    );
    // Chodníky po stranách podle mapy (E110): pohlcené pěšiny, odsazené chodníky, strany bez
    // chodníku. ?chodnikyMapa=0 vrací dosavadní chodníky. Platí pro vykreslení, fyziku i chodce.
    if (sidewalkSidesEnabled(world, PARAMS.get('chodnikyMapa')) && !world.sidewalkSides) {
      const sides = buildSidewalkSides(world, world.walkingWidths);
      world.sidewalkSides = sides.sides;
      world.sidewalkKinds = sides.kinds;
      world.absorbedPaths = sides.absorbed;
      world.walkingWidths = world.sidewalkWidthsByMap = sides.widths;
    } else if (world.sidewalkSides) world.walkingWidths = world.sidewalkWidthsByMap;
    if (QUALITY.roadDetail && PARAMS.get('chodniky') !== '0' && world.sidewalks === undefined) {
      world.sidewalks = world.walkingWidths;
      world.sidewalkPaving = Uint8Array.from(this.roadVerge, (context) => (context === 2 ? 1 : 0));
    } else if (world.sidewalks === undefined) world.sidewalks = null;
    this.scratch = new Map();
    this.orthoScratch = new Map();
    this.aniso = groundAnisotropy(QUALITY.name, renderer.getMaxAnisotropy());
    this.detailMode = terrainDetailMode(QUALITY, PARAMS.get('teren'), ORIGINAL_IMAGE);
    this.pathFields = pathFieldsEnabled(this.detailMode, PARAMS.get('pesiny'));
    this.pathWidths = this.pathFields ? pathWidths(world) : null;
    // Zeleň ve městě podle ortofota (E112); ?zelen=0 a ?obraz=puvodni ji vypnou.
    this.greenery = greenCoverEnabled(this.orthophoto, PARAMS.get('zelen'), ORIGINAL_IMAGE);
    // Okolí cesty pro výchozí povrch (2 měřené čtvrti, 1 hustá zástavba, 0 krajina); počítá se při první potřebě.
    const pathContext = new Int8Array(world.rCount).fill(-1);
    this.pathContext = (road) => {
      if (pathContext[road] < 0) {
        const mid = (world.rOff[road] + world.rOff[road + 1]) >> 1;
        pathContext[road] = surfaceContext(world, this.districts, world.rpx[mid], world.rpz[mid]);
      }
      return pathContext[road];
    };
    setAtlasAnisotropy(ORIGINAL_IMAGE ? 1 : this.aniso);
    this.texNear = QUALITY.groundTex;
    this.texFar = QUALITY.groundTexFar;
    this.lastCenter = -1;
    this.pending = 0;
    this.orthophotoPrepared = false;
    this.orthophotoDrawnRevision = 0;
  }

  setOrthophotoEnabled(enabled) {
    if (!this.orthophoto) return;
    this.orthophotoEnabled = enabled;
    this.orthophotoPrepared = false;
    if (enabled) void this.orthophoto.load();
    else this.orthophoto.prefetch([]);
  }

  applyQuality() {
    this.cameraFades.clear();
    this.grass?.dispose();
    this.grass = QUALITY.grassRadius ? this._makeGrass() : null;
    for (const chunk of this.chunks.values()) this._dispose(chunk);
    this.chunks.clear();
    this.asphaltMat.dispose();
    this.paving = pavingEnabled(QUALITY, PARAMS.get('dlazba'), ORIGINAL_IMAGE);
    this.asphaltMat = makeAsphaltMaterial(QUALITY.roadDetail, this.paving);
    this.sidewalkMat?.dispose();
    this.sidewalkMat = this.paving ? makeSidewalkMaterial(env) : null;
    this.roadStations = QUALITY.roadDetail ? (this.roadStations ?? roadStations(this.world)) : null;
    this.lastCenter = -1;
    this.texNear = QUALITY.groundTex;
    this.texFar = QUALITY.groundTexFar;
    this.aniso = groundAnisotropy(QUALITY.name, this.renderer.getMaxAnisotropy());
    this.detailMode = terrainDetailMode(QUALITY, PARAMS.get('teren'), ORIGINAL_IMAGE);
    this.pathFields = pathFieldsEnabled(this.detailMode, PARAMS.get('pesiny'));
    this.pathWidths = this.pathFields ? (this.pathWidths ?? pathWidths(this.world)) : null;
    setAtlasAnisotropy(ORIGINAL_IMAGE ? 1 : this.aniso);
    this.orthophotoPrepared = false;
    if (this.orthophoto) this.orthophoto.capacity = QUALITY.groundTex === 256 ? 12 : 24;
    if (this.paintedBuildings !== this.buildingMat) this.paintedBuildings.dispose();
    this.paintedBuildings = QUALITY.heritageDetail ? makeBuildingMaterial({ textures: true }) : this.buildingMat;
    this.heritage.applyQuality();
  }

  get orthophotoPending() {
    const orthophoto = this.orthophoto;
    return Boolean(
      orthophoto &&
      ((this.orthophotoEnabled && orthophoto.working) || orthophoto.revision !== this.orthophotoDrawnRevision),
    );
  }

  updateOrthophoto(redraw = true, newCenter = false) {
    const orthophoto = this.orthophoto;
    if (!orthophoto) return false;
    if (this.orthophotoEnabled) {
      if (orthophoto.blocks === undefined) void orthophoto.load();
      else if (orthophoto.blocks && (newCenter || !this.orthophotoPrepared)) {
        const priorities = new Map();
        for (const ch of this.chunks.values()) {
          if (!ch.orthoTile) continue;
          const { key } = ch.orthoTile;
          if (ch.dist < (priorities.get(key) ?? Infinity)) priorities.set(key, ch.dist);
        }
        orthophoto.prefetch([...priorities].sort((a, b) => a[1] - b[1]).map(([key]) => key));
        this.orthophotoPrepared = true;
      } else orthophoto.pump();
    }
    if (!redraw || orthophoto.revision === this.orthophotoDrawnRevision) return false;
    let tile;
    for (const ch of this.chunks.values()) {
      if (!ch.tex || !ch.orthoTile || (tile && ch.dist >= tile.dist)) continue;
      const bitmap = orthophoto.cache.get(ch.orthoTile.key) ?? null;
      if (bitmap !== ch.orthoBitmap) tile = ch;
    }
    if (!tile) {
      this.orthophotoDrawnRevision = orthophoto.revision;
      return false;
    }
    this._redrawGround(tile);
    return true;
  }

  _redrawGround(ch) {
    // Mezi dodáním detailu ulice a překreslením mohla mezipaměť starou bitmapu uzavřít.
    const bitmap = this.orthophoto?.get(ch.orthoTile?.key) ?? null;
    drawGround(this, ch.ci, ch.texSize, ch.orthoTile, bitmap);
    ch.tex.needsUpdate = true;
    this.renderer.initTexture(ch.tex);
    const changed = bitmap !== ch.orthoBitmap;
    ch.orthoBitmap = bitmap;
    if (changed && this.greenery) this._refreshGreenMask(ch);
  }

  _texture(ci, ch, S) {
    ch.orthoBitmap = this.orthophoto?.get(ch.orthoTile?.key) ?? null;
    const cv = drawGround(this, ci, S, ch.orthoTile, ch.orthoBitmap);
    const tex = new THREE.CanvasTexture(cv);
    tex.flipY = false;
    tex.premultiplyAlpha = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.aniso;
    this.renderer.initTexture(tex); // nahraje se hned, sdílené plátno pak slouží další dlaždici
    return tex;
  }

  /**
   * Maska druhu povrchu pro detail terénu. Od E106 má rozlišení textury země dlaždice (0,5 m
   * blízko, 1 m dál) a jsou v ní vyražené cesty; ?teren=puvodni vrací 64 bodů bez cest.
   */
  _terrainMask(ci, ch) {
    if (this.detailMode === 'vypnuto') return null;
    const w = this.world;
    const x0 = w.minX + (ci % w.cols) * CHUNK,
      z0 = w.minZ + Math.floor(ci / w.cols) * CHUNK;
    const original = this.detailMode === 'puvodni';
    const pixels = original ? 64 : ch.texSize;
    // Kde dlaždice má mapu vzdáleností (E109), detail pod cestou určuje ona a razítko se nepoužije.
    const stamp = original || ch.pathField ? null : (mask) => stampPaths(mask, w, x0, z0, CHUNK, pixels);
    // Dlážděné plochy (E107): v měřených čtvrtích žulové kostky, jinde betonová dlažba.
    const plaza =
      original || !this.paving
        ? null
        : (id) => (this.landIndex.polyContext[id] === 2 ? PLAZA_CODES.kostky : PLAZA_CODES.beton);
    const cover = original ? null : this._greenCover(ci, ch, x0, z0, pixels);
    const classes = terrainClassMask(
      w.l,
      this.landIndex.polys[ci],
      LAND_GROUP,
      x0,
      z0,
      CHUNK,
      pixels,
      stamp,
      plaza,
      cover,
    );
    return classes ? terrainMaskTexture(classes) : null;
  }

  /** Zeleň z ortofota v bodě (x, z): 0–255, 0 bez ortofota nebo s vypnutou zelení (E112). */
  groundCover(x, z) {
    if (!this.greenery || !this.orthophotoEnabled) return 0;
    const w = this.world,
      ci = w.chunkIndex(x, z);
    if (ci < 0) return 0;
    const tile = orthophotoTile(ci, w.cols, CHUNK);
    const mask = this.orthophoto.coverMask(tile.key);
    if (!mask) return 0;
    const x0 = w.minX + (ci % w.cols) * CHUNK,
      z0 = w.minZ + Math.floor(ci / w.cols) * CHUNK;
    return coverAt(mask, this.orthophoto.dimension, tile, x - x0, z - z0);
  }

  /**
   * Doplnění trávy do masky detailu podle zeleně z ortofota (E112): v zástavbě a mimo mapové
   * plochy, kde zeleň přesahuje 50 %. null bez ortofota dlaždice.
   */
  _greenCover(ci, ch, x0, z0, pixels) {
    if (!this.greenery || !this.orthophotoEnabled || !ch.orthoTile) return null;
    const mask = this.orthophoto.coverMask(ch.orthoTile.key);
    if (!mask) return null;
    const w = this.world,
      L = w.l,
      step = CHUNK / pixels,
      tile = ch.orthoTile,
      dimension = this.orthophoto.dimension;
    return (classes) => {
      const eligible = greenCoverEligible(L, this.landIndex.polys[ci], LAND_GROUP, x0, z0, CHUNK, pixels);
      stampGreenCover(classes, eligible, pixels, (i, j) =>
        coverAt(mask, dimension, tile, (i + 0.5) * step, (j + 0.5) * step),
      );
    };
  }

  /**
   * Připraví mapu vzdáleností k okrajům cest (E109) pro texturu země o straně size: postaví ji
   * po krocích do termínu, nebo ji uvolní, když dlaždice jemnou texturu nemá. Vrací true, když
   * je hotovo; ch.pathField je pak textura, nebo null.
   */
  // Tráva s blízkým hustým prstencem (E111); ?trava=puvodni vrátí jeden prstenec a dnešní trs.
  _makeGrass() {
    const original = grassOriginal(PARAMS.get('trava'), ORIGINAL_IMAGE);
    return new Grass(this, QUALITY.grassRadius, QUALITY.grassNear ?? 0, original);
  }
  _preparePathField(ci, ch, size, deadline) {
    if (!this.pathFields || size !== FIELD_PIXELS || this.texNear === this.texFar) {
      ch.pathJob = null;
      ch.pathField?.dispose();
      ch.pathField = null;
      return true;
    }
    if (ch.pathField) return true;
    const w = this.world;
    ch.pathJob ??= createPathField(
      w,
      w.minX + (ci % w.cols) * CHUNK,
      w.minZ + Math.floor(ci / w.cols) * CHUNK,
      CHUNK,
      FIELD_PIXELS,
      this.pathContext,
      w.sady ? sadyPathLayout : null,
    );
    if (!ch.pathJob.step(deadline)) return false;
    const job = ch.pathJob;
    ch.pathJob = null;
    ch.pathField = job.empty ? null : pathFieldTexture(job.data, FIELD_PIXELS);
    return true;
  }

  /** Po příchodu ortofota přepočítá masku detailu s trávou podle zeleně (E112). */
  _refreshGreenMask(ch) {
    if (!ch.terrainMat || !ch.terrainArgs || this.detailMode === 'vypnuto' || this.detailMode === 'puvodni') return;
    const previous = ch.mask;
    ch.mask = this._terrainMask(ch.ci, ch);
    // Materiál bez detailu a s ním mají jiný shader; mapa cest (E109) detail zapíná vždy.
    if (!ch.pathField && Boolean(previous) !== Boolean(ch.mask)) this._refreshTerrainMaterial(ch);
    else if (ch.mask) ch.terrainMat.terrainClasses = ch.mask;
    previous?.dispose();
  }

  /** Nový materiál terénu podle současné textury, masky a mapy cest dlaždice. */
  _refreshTerrainMaterial(ch) {
    const old = ch.terrainMat,
      args = ch.terrainArgs;
    ch.terrainMat = makeTerrainMaterial(
      ch.tex,
      args.portals,
      args.paving,
      QUALITY.heritageDetail,
      ch.mask,
      args.water,
      this.detailMode,
      this.paving,
      ch.pathField,
    );
    ch.terrainMesh.material = ch.terrainMat;
    old.dispose();
  }

  _buildBuildings(ci, ch) {
    const list = this.heritage.buildings(ci);
    const geo = list
      ? buildBuildings(this.world, list, this.heritage.replaced, ch.district, ch.facadeBuildings, ch.exteriorBuildings)
      : null;
    if (ch.regularBuildings) {
      ch.group.remove(ch.regularBuildings);
      ch.regularBuildings.geometry.dispose();
    }
    ch.regularBuildings = geo ? new THREE.Mesh(geo, ch.dist < 420 ? this.paintedBuildings : this.buildingMat) : null;
    if (ch.regularBuildings) {
      ch.regularBuildings.castShadow = true;
      ch.regularBuildings.receiveShadow = true;
      ch.group.add(ch.regularBuildings);
      this.cameraFades.register(ch.regularBuildings);
    }
  }

  /** Provede další krok stavby dlaždice. */
  _step(ci, ch, focusX, focusZ, deadline) {
    const w = this.world;
    const cx = ci % w.cols,
      cz = Math.floor(ci / w.cols);
    const x0 = w.minX + cx * CHUNK,
      z0 = w.minZ + cz * CHUNK;
    const add = (mesh, geo) => {
      mesh.matrixAutoUpdate = false;
      ch.group.add(mesh);
      if (geo) ch.disposables.push(geo);
    };
    if (ch.stage === 0) {
      const pilot =
        w.improvedWater &&
        this.landIndex.polys[ci]?.some((id) => w.l.cls[id] === LC.WATER) &&
        waterPilotTile(x0, z0, CHUNK);
      ch.texSize = ch.dist < 420 ? this.texNear : this.texFar;
      // Mapa cest se staví po kouscích; terén vznikne, až bude hotová.
      if (!this._preparePathField(ci, ch, ch.texSize, deadline)) return;
      const geo = buildTerrain(w, ci, x0, z0, pilot);
      ch.tex = this._texture(ci, ch, ch.texSize);
      const portals = terrainCuts(w, x0, z0, CHUNK);
      const mask = this._terrainMask(ci, ch);
      ch.mask = mask;
      const field =
        QUALITY.waterDetail || w.improvedWater ? waterTile(this, ci, x0, z0, CHUNK, pilot, QUALITY.waterDetail) : null;
      const water = field && { field, detail: QUALITY.waterDetail, pilot, riverFlow: w.improvedWater };
      if (field) ch.disposables.push(field);
      ch.terrainArgs = { portals, paving: pavingChunk(x0, z0), water };
      ch.terrainMat = makeTerrainMaterial(
        ch.tex,
        portals,
        ch.terrainArgs.paving,
        QUALITY.heritageDetail,
        mask,
        water,
        this.detailMode,
        this.paving,
        ch.pathField,
      );
      const m = new THREE.Mesh(geo, ch.terrainMat);
      ch.terrainMesh = m;
      m.receiveShadow = true;
      m.renderOrder = 5;
      if (QUALITY.name === 'low') trimSurfaceToCamera(m);
      add(m, geo);
    } else if (ch.stage === 1) {
      ch.structure = w.structures?.build(ci, ch.group, this.solidMat);
      w.sites.build(ci, ch, this.siteContext);
      this.heritage.buildOuter(ci, ch);
      ch.heritage = this.heritage.build(ci, ch);
      this._buildBuildings(ci, ch);
    } else if (ch.stage === 2) {
      if (!ch.roadWork && w.sidewalks) {
        if (ch.startTile || ch.dist < SIDEWALK_BUILD) this._buildSidewalks(ci, ch);
        else ch.sidewalkPending = true;
      }
      // Buffer podrží rozpracovanou silnici do příštího snímku. Síť připojíme až celou.
      ch.roadWork ??= buildRoads(w, ci, this);
      let part;
      do {
        part = ch.roadWork.next();
        if (!part.done && performance.now() >= deadline) return;
      } while (!part.done);
      ch.roadWork = null;
      const roads = part.value;
      if (roads.solid) {
        const m = new THREE.Mesh(roads.solid, this.solidMat);
        m.castShadow = true;
        m.receiveShadow = true;
        add(m, roads.solid);
        this.cameraFades.register(m);
      }
      if (roads.furniture.length)
        ch.roadFurniture = attachRoadFurniture(w.breakables, ch.group, roads.solid, this.solidMat, roads.furniture);
      // Ploché povrchy se kreslí bez hloubky v pořadí renderOrder, při shodě podle vzdálenosti
      // od kamery. Překryv sousedních dlaždic (asfalt v křižovatce na hranici, tramvajový pás) by
      // se pak za jízdy prohazoval a blikal: sousedé proto mají pevné pořadí podle šachovnice.
      const order = (base) => (ORIGINAL_IMAGE ? base : decalOrder(base, ci, w.cols));
      if (roads.asphalt) {
        const m = new THREE.Mesh(roads.asphalt, this.asphaltMat);
        m.renderOrder = order(14);
        m.receiveShadow = true;
        add(m, roads.asphalt);
        this.cameraFades.register(m);
        ch.asphalt = m;
      }
      if (roads.marks) {
        const m = new THREE.Mesh(roads.marks, this.marksMat);
        m.renderOrder = order(16);
        m.receiveShadow = true;
        add(m, roads.marks);
        this.cameraFades.register(m);
        ch.marks = m;
      }
      if (QUALITY.name === 'low') {
        if (ch.asphalt) trimSurfaceToCamera(ch.asphalt);
        if (ch.marks) trimSurfaceToCamera(ch.marks);
      }
      const entries = w.traffic.chunks.get(ci);
      if (entries && (entries.signs.length || entries.heads.length || entries.posts?.length)) {
        ch.traffic = buildTrafficMeshes(w, entries);
        add(ch.traffic.group);
      }
    } else {
      const forest = this.landIndex.polys[ci]?.filter((i) => w.l.cls[i] === LC.FOREST) ?? [];
      const cover = QUALITY.treeDetail
        ? (this.landIndex.polys[ci]?.filter((i) =>
            [LC.SCRUB, LC.GARDEN, LC.ALLOTMENTS, LC.FOREST].includes(w.l.cls[i]),
          ) ?? [])
        : [];
      const trees = buildTrees(w, ci, x0, z0, forest, cover);
      ch.vegetation = trees.batch;
      ch.vegetation?.update(focusX, focusZ, ch.dist, this.viewY);
      for (const m of trees.meshes) {
        m.matrixAutoUpdate = false;
        ch.group.add(m);
      }
      ch.trees = trees.meshes;
      ch.obstacles = trees.obstacles;
      const lamps = buildLamps(w, ci);
      if (lamps) {
        ch.group.add(lamps.poles, lamps.pools);
        for (const visual of lamps.visuals) w.breakables.attach(visual);
        ch.lamps = lamps;
      }
      w.addObstacles(ch.obstacles);
    }
    ch.stage++;
  }

  /** Chodníky s obrubníkem v dlaždici jako samostatná síť (viditelná jen poblíž). */
  _buildSidewalks(ci, ch) {
    ch.sidewalkPending = false;
    const w = this.world,
      pieces = w.rPieces[ci] ?? [];
    const solid = this.sidewalkMat ? new WalkBuf() : new SolidBuf();
    for (let q = 0; q < pieces.length; q += 3) {
      const i = pieces[q];
      if (!w.sidewalks[i] || w.tunnelRoads.has(i) || w.rondel?.trackAccess.has(i) || w.elevatedWidths?.has(i)) continue;
      drawSidewalks(w, solid, i, pieces[q + 1], pieces[q + 2]);
    }
    for (const corner of w.cornerTiles?.get(ci) ?? []) {
      if (w.sidewalks[corner.a.road] || w.sidewalks[corner.b.road])
        drawSidewalks(w, solid, corner.a.road, 0, 0, corner);
    }
    const geometry = solid.geometry();
    if (!geometry) return;
    const mesh = new THREE.Mesh(geometry, this.sidewalkMat ?? this.solidMat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.visible = ch.dist < SIDEWALK_VIEW;
    ch.group.add(mesh);
    ch.disposables.push(geometry);
    ch.sidewalks = mesh;
  }

  _dispose(ch) {
    if (ch.structure) this.world.structures.dispose(ch.structure);
    this.world.sites.dispose(ch, this.siteContext);
    this.scene.remove(ch.group);
    this.heritage.dispose(ch);
    ch.regularBuildings?.geometry.dispose();
    for (const g of ch.disposables) g.dispose();
    if (ch.vegetation) ch.vegetation.dispose();
    else for (const m of ch.trees) m.dispose();
    if (ch.tex) ch.tex.dispose();
    ch.mask?.dispose();
    ch.pathField?.dispose();
    if (ch.terrainMat) ch.terrainMat.dispose();
    ch.traffic?.dispose();
    for (const visual of ch.stopBoards ?? []) this.world.breakables.detach(visual);
    for (const visual of ch.roadFurniture ?? []) this.world.breakables.detach(visual);
    if (ch.lamps) {
      for (const visual of ch.lamps.visuals) this.world.breakables.detach(visual);
      ch.lamps.dispose();
    }
    this.world.removeObstacles(ch.obstacles);
  }

  async prepareStart({ x, y, z }, view, progress) {
    this.lastCenter = -1;
    this.update(x, z, view, 0, y, true);
    const total = Math.max(1, this.pendingStart);
    let detailDeadline;
    while (true) {
      this.update(x, z, view, 6, y, true);
      progress?.(Math.min(1, 1 - this.pendingStart / total));
      if (!this.pendingStart) {
        // Nepovinný síťový detail smí dorazit později i při nedostupném serveru.
        detailDeadline ??= performance.now() + 1500;
        if (
          !(this.heritage.fetching || this.orthophotoPending || this.world.structures?.loading) ||
          performance.now() >= detailDeadline
        )
          break;
      }
      await new Promise((resolve) => setTimeout(resolve, this.pendingStart ? 0 : 16));
    }
  }

  /** Udržuje načtené dlaždice kolem bodu; za jedno volání provede nejvýš `budget` kroků stavby. */
  update(x, z, view, budget = 1, y, preparing = false, treeViewY = y) {
    // Výška kamery pro výběr modelů stromů (E114).
    this.viewY = treeViewY;
    const deadline = !preparing && budget > 0 && budget <= 2 ? performance.now() + 3 : Infinity;
    const w = this.world;
    const ccx = Math.floor((x - w.minX) / CHUNK),
      ccz = Math.floor((z - w.minZ) / CHUNK);
    const center = ccz * 4096 + ccx;
    const newCenter = center !== this.lastCenter || this._view !== view;
    if (newCenter) {
      this.lastCenter = center;
      this._view = view;
      const rad = Math.ceil((preparing ? Math.max(view, START_RADIUS) : view) / CHUNK) + 1;
      const want = new Set();
      for (let dz = -rad; dz <= rad; dz++)
        for (let dx = -rad; dx <= rad; dx++) {
          const cx = ccx + dx,
            cz = ccz + dz;
          if (cx < 0 || cz < 0 || cx >= w.cols || cz >= w.rows) continue;
          const centerX = w.minX + (cx + 0.5) * CHUNK,
            centerZ = w.minZ + (cz + 0.5) * CHUNK;
          const visible = Math.hypot(dx, dz) * CHUNK <= view + CHUNK * 0.8;
          const startTile = preparing && inStartArea(x, z, centerX, centerZ, CHUNK);
          if (!visible && !startTile) continue;
          const ci = cz * w.cols + cx;
          want.add(ci);
          if (!this.chunks.has(ci)) {
            const group = new THREE.Group();
            group.matrixAutoUpdate = false;
            this.scene.add(group);
            // Se zelení ve městě (E112) potřebuje ortofoto každá dlaždice, jinak jen otevřená krajina.
            const orthoTile =
              this.orthophoto &&
              (this.greenery || this.landIndex.polys[ci]?.some((i) => ORTHOPHOTO_LAND.has(w.l.cls[i])))
                ? orthophotoTile(ci, w.cols, CHUNK)
                : null;
            this.chunks.set(ci, {
              ci,
              group,
              district: this.districts.at(centerX, centerZ),
              disposables: [],
              obstacles: [],
              trees: [],
              lamps: null,
              asphalt: null,
              marks: null,
              sidewalks: null,
              sidewalkPending: false,
              stage: 0,
              tex: null,
              terrainMat: null,
              texSize: 0,
              dist: 0,
              orthoTile,
              orthoBitmap: null,
              cx: centerX,
              cz: centerZ,
            });
          }
          const ch = this.chunks.get(ci);
          if (preparing) ch.startTile = startTile;
          ch.group.visible = visible;
        }
      for (const [ci, ch] of this.chunks) {
        if (want.has(ci)) continue;
        if (ch.startTile && inStartArea(x, z, ch.cx, ch.cz, CHUNK)) {
          ch.group.visible = false;
        } else {
          this._dispose(ch);
          this.chunks.delete(ci);
        }
      }
    }
    // vzdálenosti, viditelnost lamp a výběr práce: nejdřív terén všude, pak detaily od nejbližších
    const night = env.night.value > 0.03;
    let pending = 0,
      pendingStart = 0,
      rebake = null,
      sidewalkJob = null,
      poolJob = null;
    const todo = [],
      cityRequests = [];
    const orthophoto = this.orthophoto;
    for (const [ci, ch] of this.chunks) {
      const d = Math.hypot(ch.cx - x, ch.cz - z);
      ch.dist = d;
      ch.vegetation?.update(x, z, d, treeViewY);
      if (ch.structure)
        w.structures.setNear(
          ch.structure,
          d < 420,
          detailRequestLimit() - this.heritage.fetching - (orthophoto?.requests ?? 0),
        );
      if (!ch.cityRequest && d < 1080 && this.heritage.cells.has(ci)) cityRequests.push(ch);
      if (ch.regularBuildings) {
        this.cameraFades.setBaseMaterial(ch.regularBuildings, d < 420 ? this.paintedBuildings : this.buildingMat);
      }
      if (ch.stage >= 2 && ch.cityData) {
        todo.push([d + 1e6 - 0.01, ci, ch, true]);
        if (preparing && ch.startTile) pendingStart++;
      }
      if (ch.heritage) this.heritage.update(ch.heritage, x, z, y);
      if (ch.lamps) {
        ch.lamps.poles.visible = d < (QUALITY.name === 'low' ? 380 : 560);
        ch.lamps.pools.visible = night && d < 1100;
        if (ch.lamps.poolsPending && (!poolJob || d < poolJob.dist)) poolJob = ch;
      }
      // v dálce stačí silnice nakreslené v textuře země; přesná síť a čáry jen poblíž
      const stopItems = w.transitStops?.tiles.get(ci);
      if (stopItems && ch.stage >= 3) {
        // Výška letu neovlivňuje dohled, vrtulník vidí vybavení pod sebou.
        const near = d < 310 && stopItems.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < 125 ** 2);
        if (near && !ch.stopMesh) buildStopBoards(w, ch, w.transitStops.fixtures(ci), this.heritage.streetGlass);
        if (ch.stopMesh) ch.stopMesh.visible = near;
        if (ch.stopGlass) ch.stopGlass.visible = near;
      }
      if (ch.asphalt) ch.asphalt.visible = d < 800;
      if (ch.marks) ch.marks.visible = d < 480;
      if (ch.sidewalks) ch.sidewalks.visible = d < SIDEWALK_VIEW;
      else if (ch.sidewalkPending && d < SIDEWALK_BUILD && (!sidewalkJob || d < sidewalkJob.dist)) sidewalkJob = ch;
      if (ch.traffic) {
        ch.traffic.group.visible = d < 400;
        if (ch.traffic.group.visible) ch.traffic.update();
      }
      if (ch.stage < STAGES) {
        pending++;
        if (preparing) pendingStart += ch.startTile ? STAGES - ch.stage : Number(ch.stage === 0);
        todo.push([ch.stage === 0 ? d : d + 1e6, ci, ch]);
      } else if (this.texNear !== this.texFar && ch.tex) {
        // jemnější textura země poblíž, hrubší v dálce (šetří paměť grafické karty)
        if (ch.texSize === this.texFar && d < 380 && (!rebake || d < rebake[0])) rebake = [d, ci, ch, this.texNear];
        else if (ch.texSize === this.texNear && d > 640 && !rebake) rebake = [d, ci, ch, this.texFar];
      }
    }
    this.heritage.prefetch(cityRequests, (orthophoto?.requests ?? 0) + (w.structures?.loading ?? 0));
    const orthoRebake = this.updateOrthophoto(budget > 0, newCenter);
    let done = 0;
    if (todo.length) {
      todo.sort((a, b) => a[0] - b[0]);
      for (let k = 0; k < todo.length && done < budget; k++) {
        if (done && performance.now() >= deadline) break;
        const [, ci, ch, city] = todo[k];
        if (city) {
          ch.heritage = this.heritage.build(ci, ch);
          this._buildBuildings(ci, ch);
          this.heritage.update(ch.heritage, x, z, y);
          if (preparing && ch.startTile) pendingStart--;
          done++;
          continue;
        }
        this._step(ci, ch, x, z, deadline);
        done++;
        if (ch.stage === 2 && ch.heritage) this.heritage.update(ch.heritage, x, z, y);
        if (ch.stage >= STAGES) pending--;
        if (preparing && (ch.stage === 1 || ch.startTile)) pendingStart--;
      }
    } else if (
      rebake &&
      !orthoRebake &&
      budget > 0 &&
      this._preparePathField(rebake[1], rebake[2], rebake[3], deadline)
    ) {
      const ch = rebake[2];
      const tex = this._texture(rebake[1], ch, rebake[3]);
      ch.tex.dispose();
      ch.tex = tex;
      ch.texSize = rebake[3];
      ch.terrainMat.map = tex;
      if ((ch.pathField ?? null) !== (ch.terrainMat.pathField ?? null)) {
        // Mapa cest přibyla nebo zmizela: jiný shader, nová maska (s razítkem cest, nebo bez něj).
        const mask = this._terrainMask(rebake[1], ch);
        ch.mask?.dispose();
        ch.mask = mask;
        this._refreshTerrainMaterial(ch);
      } else if (ch.mask && this.detailMode !== 'puvodni') {
        // Maska detailu má rozlišení textury země. Materiál bez masky ji nezíská (jiný shader).
        const mask = this._terrainMask(rebake[1], ch);
        if (mask) {
          ch.mask.dispose();
          ch.mask = mask;
          ch.terrainMat.terrainClasses = mask;
        }
      }
    }
    if (sidewalkJob && done < budget && performance.now() < deadline) {
      this._buildSidewalks(sidewalkJob.ci, sidewalkJob);
      done++;
    }
    // Přesné výšky nočních louží se dopočítávají po částech, aby sestavení dlaždice nezdrželo snímek.
    if (poolJob && done < budget && performance.now() < deadline) {
      poolJob.lamps.refinePools(deadline);
      done++;
    }
    this.grass?.update(x, z, y, budget);
    this.pending = pending;
    this.pendingStart = Math.max(0, pendingStart); // kolik kroků zbývá, než jde hrát (terén všude + okolí hotové)
    return done;
  }
}
