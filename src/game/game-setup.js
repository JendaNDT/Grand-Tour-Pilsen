import { onSquarePaving } from '../world/start-area.js';
import { BEHIND_PITCH, readCameraViews } from './camera-view.js';
import { readCameraLook } from './camera-look.js';
import { readMapLayers } from './map-layers.js';
import { MapExploration } from './map-exploration.js';
import { HELI_SITES } from './map-targets.js';
import { attachContactEvents, attachDamageEvents } from './contact-events.js';
import { wheelTrail } from '../fx/wheel-trails.js';
import { NightLights } from '../world/night-lights.js';
import { Particles } from '../fx/particles.js';
import { SkidMarks, skidMarksAllowed } from '../fx/skid-marks.js';
import { CarFragments } from '../physics/car-fragments.js';
import { LampBodies } from '../physics/lamp-bodies.js';
import { TrafficFurnitureBodies } from '../physics/traffic-furniture.js';
import { Water } from '../physics/water.js';
import { Falls } from './falls.js';
import { TransitBodies } from '../physics/transit-bodies.js';
import { TrafficBodies } from '../physics/traffic-bodies.js';
import { TileColliders } from '../physics/colliders.js';
import { RoadworksBodies, roadworksFixtures } from '../physics/roadworks-bodies.js';
import { CollisionView } from '../physics/debug.js';
import * as THREE from 'three/webgpu';
import { QUALITY, RC, DEBUG, PARAMS, QUALITY_OVERRIDE, SAVED_GRAPHICS, DRIVABLE_MAX } from '../config.js';
import { World } from '../world/world.js';
import { ChunkManager } from '../world/chunks.js';
import { Environment } from '../world/scene.js';
import { createPostFX } from '../world/postfx.js';
import { env } from '../world/materials.js';
import { latestWaterRipple, waterRipples } from '../world/water-optics.js';
import { VehicleManager, Car } from '../entities/vehicles.js';
import { Precipitation } from '../fx/precipitation.js';
import { Weather, resolveWeatherMode } from '../world/weather.js';
import { WeatherFeed } from '../world/real-weather.js';
import { Player, PedManager } from '../entities/player.js';
import { TransitManager } from '../entities/transit.js';
import { Heli } from '../entities/heli.js';
import { Hud } from './hud.js';
import { GameAudio } from './audio.js';
import { GameClock, parseDay } from './clock.js';
import { roadWear } from '../world/road-surface.js';
import { TrafficRhythm } from './traffic-rhythm.js';
import {
  CAR_TYPES,
  characterGeometryBytes,
  characterInstallStats,
  characterLodStats,
  installCarModel,
  installCharacterModel,
  professionTextured,
  updateCharacterAtlas,
  updateCharacterLevels,
} from '../entities/models.js';
import { installTransitModel } from '../entities/transit-models.js';
import { onGlassBreak, restorePanels } from '../entities/damage.js';
import { dentTransit, transitDentStrength } from '../entities/transit-damage.js';
import { landingStrength } from './destruction-sound.js';
import { dirtLevel } from '../entities/car-appearance.js';
import { readSave } from './save-data.js';
import { safeSavePosition } from './save-snapshot.js';
import { clamp } from '../util/math.js';
import { ArrestScene } from './arrest-scene.js';
import { ROADWORKS_SITES, roadworksLayout, roadworksMode } from './roadworks-sites.js';
import { RoadworksView, roadworksGrassHoles } from '../world/roadworks-view.js';

const _road = {};

export function initPhysics(game, physics) {
  game.physics = physics;
  game.steering = 'arcade';
  game.freeLook = false;
  game.heliAssist = true;
  game.driver = null;
  game.falls = new Falls(game);
  game.water = new Water(physics);
  game.waterRipple = 0;
  latestWaterRipple.value = -10;
  for (const ripple of waterRipples) ripple.set(0, 0, -10, 0);
  game.trafficBodies = new TrafficBodies(physics, QUALITY);
  game.transitBodies = new TransitBodies(physics);
  game.weather = new Weather(DEBUG ? PARAMS.get('weather') : null);
  // Zkoušky v režimu ?debug zůstávají na deterministické simulaci a nesahají na síť, dokud je neurčí ?realweather=1.
  game.weather.mode = DEBUG && PARAMS.get('realweather') !== '1' ? 'variable' : 'real';
  game.weatherFeed = new WeatherFeed(game.weather, { storage: globalThis.localStorage ?? null });
  game.tireSurface = (x, z) => {
    const grip = game.weather.surfaceGrip(x, z);
    if (onSquarePaving(x, z)) return 0.9 * grip;
    const w = game.world;
    if (w.onRoad(x, z)) return (w.r.cls[w._tmpRoad.road] >= RC.TRACK ? 0.6 : 1) * grip;
    return (w.isSoft(x, z) ? 0.5 : 0.6) * grip;
  };
  attachContactEvents(game, physics);
}

export function initScene(game, renderer, physics) {
  game.renderer = renderer;
  game.scene = new THREE.Scene();
  game.particles = new Particles(game.scene, renderer, () => QUALITY.particles);
  game.skidMarks = skidMarksAllowed(PARAMS) ? new SkidMarks(game.scene) : null;
  game.fragments = new CarFragments(physics, game.scene);
  physics.onCarFragment = game.fragments.queue.bind(game.fragments);
  // E142: odpadlý díl je slyšet, když dopadne na zem; malý díl slabě, velký silně.
  game.fragments.onLanding = (mesh, speed, size) =>
    game.audio?.effect('dil', mesh.position, landingStrength(speed, size));
  // E141: náraz auta promáčkne článek MHD, odpadlá zrcátka a kryty padají jako úlomky.
  const still = { vx: 0, vy: 0, vz: 0 };
  physics.onTransitHit = (body, point, push, speed) => {
    const section = game.transitBodies?.sectionForBody(body);
    if (!section) return;
    section.updateMatrixWorld();
    const local = section.worldToLocal(point.clone());
    const inverse = section.getWorldQuaternion(new THREE.Quaternion()).invert();
    const direction = push.clone().applyQuaternion(inverse);
    const pose = {
      position: section.getWorldPosition(new THREE.Vector3()),
      rotation: section.getWorldQuaternion(new THREE.Quaternion()),
    };
    const dented = dentTransit(section, speed, local, direction, (mesh, center) =>
      game.fragments.queue(still, mesh, center, pose, 0),
    );
    // E143: promáčknutý plech zazní podle hloubky promáčknutí.
    const at = { x: point.x, y: point.y, z: point.z };
    if (dented) game.audio?.effect('plech', at, transitDentStrength(speed));
    // E142: nově popraskané čelní sklo praskne (vrstvené sklo se nerozsype).
    const cracked = section.userData.transitDamage?.cracked ?? 0;
    if (cracked > 0.05) game.audio?.effect('praskani', at, Math.min(1, cracked * 1.5));
  };
  // E141: střepy rozbitého skla a světel jako částice skla v místě tabule, E142: zvuk skla.
  const shard = new THREE.Vector3();
  onGlassBreak((car, center, count, lamp) => {
    car.mesh.localToWorld(shard.copy(center));
    game.particles.emit('glass', shard.x, shard.y, shard.z, count);
    game.audio?.glassBreak(car, count, lamp);
  });
  game.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, QUALITY.view * 1.35);
  attachDamageEvents(game, physics);
}

export function initWorld(game, data, renderer, physics) {
  game.world = new World(data);
  const trailRoad = {};
  game.particles.wheelSurface = (x, z, y) => wheelTrail(game.world, x, z, y, env.wetPaving.value, trailRoad);
  if (game.world.tunnels.length) {
    game.tunnelLight = new THREE.PointLight(0xffe0b0, 35, 22);
    game.tunnelLight.visible = false;
    game.scene.add(game.tunnelLight);
  }
  game.nightLights = QUALITY.pointLights
    ? new NightLights(renderer, game.scene, QUALITY.pointLights, QUALITY.headLights)
    : null;
  game.precipitation = new Precipitation(game.scene);
  game.env = new Environment(game.scene, renderer);
  game.postfx = createPostFX(renderer, game.scene, game.camera, game.world, game.env);
  game.chunks = new ChunkManager(
    game.scene,
    game.world,
    renderer,
    data.heritage,
    data.orthophotoSources,
    data.soundPlaces,
  );
  // Pracovní místa (E146): rozložení všech míst, místa bez trávy a vykreslení vybavení. ?prace=0 je vypne.
  game.roadworksMode = roadworksMode((name) => PARAMS.get(name));
  game.roadworksLayouts =
    game.roadworksMode === 'vypnuto' ? [] : ROADWORKS_SITES.map((site) => roadworksLayout(site, game.world));
  if (game.roadworksLayouts.length) {
    game.world.grassHoles = roadworksGrassHoles(game.roadworksLayouts);
    game.roadworksView = new RoadworksView(game.scene, game.world, game.roadworksLayouts, {
      params: PARAMS,
      quality: QUALITY.name,
    });
  } else game.roadworksView = null;
  game.lampBodies = new LampBodies(physics, game.world.breakables, game.scene);
  game.trafficFurniture = new TrafficFurnitureBodies(physics, game.world, game.scene);
  // Kužely, zábrany a tabule pracovních míst jsou tělesa jako dočasné uzavírky (E146).
  if (game.roadworksView) {
    const { fixtures, obstacles } = roadworksFixtures(game.world, game.roadworksLayouts, game.roadworksView.placements);
    game.roadworksBodies = new RoadworksBodies(physics, game.world, fixtures, obstacles);
  } else game.roadworksBodies = null;
  game.colliders = new TileColliders(
    physics,
    game.world,
    data,
    DEBUG ? new CollisionView(game.scene) : null,
    game.lampBodies,
    game.trafficFurniture,
    game.roadworksBodies,
  );
  physics.onRailingHit = (rail, car, subshape, impulse) =>
    game.colliders.roadFurniture.contact(rail, car, subshape, impulse);
}

export function initPopulation(game, data, physics) {
  game.mapMarkers = [];
  game.nearbyStops = [];
  game.heavyObstacles = [];
  game.heliObstacles = new WeakMap();
  game.hud = new Hud(game.world);
  game.soundPlaces = data.soundPlaces;
  game.particles.weirs = data.soundPlaces.map(([x, z]) => [x, game.world.heightAt(x, z), z]);
  game.audio = new GameAudio(game);
  // Modely aut (E138) a MHD (E139) z Blenderu musí být nastavené dřív, než vznikne první vůz.
  installCarModel(data.carModel ?? null);
  installTransitModel(data.transitModel ?? null);
  game.vehicles = new VehicleManager(game.scene, game.world, game);
  game.peds = new PedManager(game.scene, game.world, game);
  game.transit = new TransitManager(game.scene, game.world, game, data.timetable, data.stopSurvey?.platforms);
  game.clock = new GameClock();
  game.trafficRhythm = new TrafficRhythm(game.world, data.trafficProfiles, game.transit.timetable);
  game.chunks.roadWear = roadWear(game.world, game.trafficRhythm.measured);
  game.clockVisible = true;
  game.orthophotoEnabled = true;
  game.flareEnabled = game.motionEnabled = false;
  game.foliageFxEnabled = true;
  game.sunBeamsEnabled = true;
  game.atmosphereFxEnabled = true;
  game.fullscreenEnabled = true;
  // Model postav z Blenderu (E136) musí být nastavený dřív, než vznikne hráč a chodci.
  installCharacterModel(data.characterModel ?? null, data.characterModelMh ?? null);
  // Atlas realistických postav (E144) se stahuje souběžně se zbytkem startu; do načtení barvy palety.
  updateCharacterAtlas();
  // Úrovně podrobnosti realistických postav (E144): statistiky pro ladění a prohlížečové testy.
  game.characterLod = {
    stats: characterLodStats,
    install: characterInstallStats,
    geometryBytes: characterGeometryBytes,
    // profese s atlasem (E145): měřicí dav s policisty čeká na atlas profesí
    professionTextured,
    update: () => updateCharacterLevels(game.peds.peds, game.player.mesh, game.camera.position),
  };
  game.player = new Player(game.scene, game.world, physics, game.colliders);
  // vrtulníky: heliporty z mapy (FN Lochotín, pivovar, Bory) a jeden na náměstí Republiky
  game.helis = HELI_SITES.map((site, i) => {
    const p = game._heliSpot(site.x, site.z);
    const heli = new Heli(game.scene, game.world, p.x, p.z, i * 1.3);
    heli.name = site.name;
    heli.aliases = site.aliases;
    return heli;
  });
}

export function initPlayerState(game) {
  game.mode = 'foot';
  game.car = null;
  game.heli = null;
  game.ride = null;
  game.focus = game.player;
  game.money = 500;
  game.wanted = 0;
  game.cool = 0;
  game.bust = 0;
  // scéna zatčení s policistou (E145); s ?zatykani=puvodni a bez profesí se nespustí
  game.arrest = new ArrestScene(game);
  game.pursuitOffence = null;
  game.stats = {};
  game.time = 0;
  game.envTimer = 0;
  game.placeTimer = 0;
  game.promptTimer = 0;
  game.saveTimer = 20;
  game.camYaw = 2.4;
  game.camPitch = BEHIND_PITCH;
  game.zoom = 1;
  game.legacyZoom = 1;
  game.overheadZoom = 1;
  game.overheadRecovery = 0;
  game.cameraViews = readCameraViews();
  game.cameraOcclusionEnabled = true;
  game.cameraLook = readCameraLook();
  game.mapLayers = readMapLayers();
  game.mapStyle = 'vector';
  game.exploration = new MapExploration(game.world);
  game.camInfo = {};
  game.camDist = 6;
  game.lookIdle = 9;
  game.camMode = 0;
  game.shake = 0;
  game.crashCool = 0;
  game.wantedCool = 0;
  game.paused = true;
  game.mapOpen = false;
  game.graphics = { ...SAVED_GRAPHICS };
  game.graphicsOverride = QUALITY_OVERRIDE;
  game.graphicsBusy = false;
  game.graphicsTime = 0;
  game.resolutionTime = 0;
  game.resolutionScale = 1;
  game.pixelRatio = game.renderer.getPixelRatio();
}

export function spawnStarterCar(game) {
  const w = game.world,
    p = game.player;
  const r = w.nearestRoad(p.x, p.z, 120, RC.LIVING, RC.TERTIARY, {});
  if (!r) return;
  const type = CAR_TYPES.hatch;
  const owner = w.chunkIndex(r.x, r.z),
    col = owner % w.cols,
    row = Math.floor(owner / w.cols);
  const lamps = [];
  // Vůz se parkuje dřív, než se do scény načtou stožáry z okolních dlaždic.
  for (let j = Math.max(0, row - 1); j <= Math.min(w.rows - 1, row + 1); j++) {
    for (let i = Math.max(0, col - 1); i <= Math.min(w.cols - 1, col + 1); i++) {
      lamps.push(...w.lampsInTile(j * w.cols + i));
    }
  }
  const off = w.r.w[r.road] / 2 + 0.8;
  for (const shift of [0, 6, -6, 12, -12, 18, -18]) {
    const at = shift ? w.nearestRoad(r.x + r.dx * shift, r.z + r.dz * shift, 5, RC.LIVING, RC.TERTIARY, {}) : r;
    if (!at || at.road !== r.road) continue;
    const x = at.x - at.dz * off,
      z = at.z + at.dx * off;
    if (w.blocked(x, z, 2.2, 0.3, 1.5) || w.isWater(x, z)) continue;
    const y = w.heightAt(x, z);
    // Před nárazníkem nech místo, aby řidič mohl od obrubníku vyjet.
    const lampInPath = lamps.some((lamp) => {
      if (lamp.mount && lamp.mount !== 'pole') return false;
      const dx = lamp.x - x,
        dz = lamp.z - z;
      const along = dx * at.dx + dz * at.dz;
      return (
        lamp.y < y + type.h &&
        lamp.y + lamp.height > y &&
        along > -type.len / 2 - 0.15 &&
        along < type.len / 2 + 8 &&
        Math.abs(dx * at.dz - dz * at.dx) < type.wid / 2 + 0.35
      );
    });
    if (lampInPath) continue;
    const car = game.vehicles.add(new Car('hatch', 0xc8922e));
    car.mode = 'parked';
    car.place(x, z, Math.atan2(at.dx, at.dz));
    game.player.lastCar = car;
    return;
  }
}

export function loadGame(game, start) {
  const s = readSave();
  let x = start.x,
    z = start.z,
    activityReturn;
  if (s) {
    if (s.pursuit) {
      game.wanted = s.pursuit.stars;
      game.pursuitOffence = { reason: s.pursuit.reason, serious: s.pursuit.serious };
    }
    game.money = s.money ?? 500;
    game.stats = s.stats || {};
    const day = s.clockMode === 'manual' ? parseDay(s.date) : null;
    if (day !== null && Number.isFinite(s.hour) && s.hour >= 0 && s.hour < 24) game.clock.set(day, s.hour);
    game.clockVisible = s.v === 1 || s.clockVisible !== false;
    game.particles.enabled = s.particlesEnabled !== false;
    game.flareEnabled = s.flareEnabled === true;
    game.motionEnabled = s.motionEnabled === true;
    game.foliageFxEnabled = s.foliageFxEnabled !== false;
    game.sunBeamsEnabled = s.sunBeamsEnabled !== false;
    game.atmosphereFxEnabled = s.atmosphereFxEnabled !== false;
    game.fullscreenEnabled = s.fullscreenEnabled !== false;
    game.falls.enabled = s.fallsEnabled !== false;
    const savedWeather = resolveWeatherMode(s.weatherMode, s.weatherModeV);
    if (!DEBUG || PARAMS.get('realweather') === '1' || savedWeather === 'clear') game.weather.mode = savedWeather;
    game.orthophotoEnabled = s.orthophotoEnabled !== false;
    game.audio.setMuted(s.soundEnabled === false);
    game.audio.setSpatial(s.spatialSound !== false);
    game.audio.setVolumes(s.soundVolumes);
    const w = game.world;
    if (
      Number.isFinite(s.x) &&
      Number.isFinite(s.z) &&
      s.x >= w.playMinX &&
      s.x <= w.playMaxX &&
      s.z >= w.playMinZ &&
      s.z <= w.playMaxZ
    ) {
      x = clamp(s.x, w.playMinX + 20, w.playMaxX - 20);
      z = clamp(s.z, w.playMinZ + 20, w.playMaxZ - 20);
    }
    const found = new Set(s.found || []);
    for (const lm of game.jobs.landmarks) lm.found = found.has(lm.name);
    game.freeLook = s.freeLook === true;
    if (s.cameraViews) game.cameraViews = s.cameraViews;
    game.cameraOcclusionEnabled = s.cameraOcclusionEnabled;
    if (s.cameraLook) game.cameraLook = s.cameraLook;
    if (s.mapLayers) game.mapLayers = s.mapLayers;
    if (s.mapStyle) game.mapStyle = s.mapStyle;
    game.heliAssist = s.heliAssist !== false;
    game.steering = s.steering === 'realistic' ? 'realistic' : 'arcade';
    game.garage.load(s.garage);
    game.jobs.load(s.job);
    game.shifts.load(s.shift);
    activityReturn = game.activities.load(s.activity);
    game.bikes.load(s.bikeShare);
    if (activityReturn) ({ x, z, yaw: game.camYaw } = activityReturn);
    game.hasSave = true;
  }
  const p = game._clearSpot(x, z, 0.6);
  game.player.place(p.x, p.z);
  if (game.hasSave && !activityReturn) game._restoreCar(s.car);
  game.exploration.load(s?.explored ?? null, {
    focus: { x: game.focus.x, z: game.focus.z },
    landmarks: game.jobs.landmarks,
  });
  game.exploration.markCircle(game.focus.x, game.focus.z, 260);
}

export function restoreCar(game, saved) {
  const w = game.world;
  if (
    !saved ||
    !Object.hasOwn(CAR_TYPES, saved.model) ||
    ![saved.x, saved.z, saved.y, saved.yaw].every(Number.isFinite) ||
    saved.x < w.playMinX ||
    saved.x > w.playMaxX ||
    saved.z < w.playMinZ ||
    saved.z > w.playMaxZ
  )
    return;
  const owned = saved.owned === true ? game.garage.owned : null;
  if (saved.owned === true && owned?.model !== saved.model) return;
  const safe = safeSavePosition(w, saved);
  const relocated = safe !== saved;
  const x = relocated ? safe.x : saved.x;
  const z = relocated ? safe.z : saved.z;
  const y = relocated ? (Number.isFinite(safe.y) ? safe.y : w.groundY(x, z)) : saved.y;
  const yaw = relocated && Number.isFinite(safe.yaw) ? safe.yaw : saved.yaw;
  const car = new Car(saved.model, Number.isInteger(saved.color) ? saved.color : 0xc8922e);
  car.place(x, z, yaw, y);
  car.dirt = dirtLevel(owned?.dirt ?? saved.dirt);
  car.health = owned?.health ?? (Number.isFinite(saved.health) ? clamp(saved.health, 0, 100) : 100);
  if (owned) {
    restorePanels(car, owned.damage);
    car.upgrades = owned.upgrades;
    game.garage.active = car;
  }
  game._enterCar(game.vehicles.add(car));
}

export function clearSpot(game, x, z, r) {
  const w = game.world;
  for (let ring = 0; ring < 14; ring++) {
    for (let a = 0; a < (ring ? 8 : 1); a++) {
      const px = x + Math.cos(a * 0.785) * ring * 4,
        pz = z + Math.sin(a * 0.785) * ring * 4;
      if (w.buildingAt(px, pz) < 0 && !w.blocked(px, pz, r + 0.4) && !w.isWater(px, pz)) return { x: px, z: pz };
    }
  }
  const rd = w.nearestRoad(x, z, 300, DRIVABLE_MAX, 0, _road);
  return rd ? { x: rd.x, z: rd.z } : { x, z };
}

export function heliSpot(game, x, z) {
  const w = game.world;
  if (w.buildingAt(x, z) >= 0) return { x, z };
  for (let ring = 0; ring < 10; ring++) {
    for (let a = 0; a < (ring ? 8 : 1); a++) {
      const px = x + Math.cos(a * 0.785) * ring * 6,
        pz = z + Math.sin(a * 0.785) * ring * 6;
      const r = w.nearestRoad(px, pz, 14, DRIVABLE_MAX, 0, _road);
      if (r && r.dist < w.r.w[r.road] / 2 + 5) continue;
      if (w.buildingAt(px, pz) < 0 && !w.blocked(px, pz, 6, 0.2, 3) && !w.isWater(px, pz)) return { x: px, z: pz };
    }
  }
  return { x, z };
}
