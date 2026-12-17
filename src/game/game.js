import { allowed } from './player-state.js';
// Řízení hry: stav hráče, kamera, pravidla (hledanost, zdraví, peníze), ukládání.
import { stepSimulation, splashWater, stepWater, updateFrame } from './simulation-step.js';
import {
  heliSpot,
  clearSpot,
  loadGame,
  restoreCar,
  spawnStarterCar,
  initPhysics,
  initScene,
  initWorld,
  initPopulation,
  initPlayerState,
} from './game-setup.js';
import {
  renderGame,
  adaptGraphics,
  setResolutionScale,
  setAdaptiveResolution,
  setGraphicsChoice,
  changeGraphics,
  rebuildGraphics,
  resizeGame,
} from './game-renderer.js';
import { buildSave, safeSavePosition } from './save-snapshot.js';
import { cabinCamera, updateCamera } from './camera-rig.js';
import { onCrash, queuePedHit, applyPedHit, onPedHit } from './contact-events.js';
import { simulationRandom } from './random.js';
import { CABIN_SERVICES, PILOT_TRIP, TramCabin } from './tram-cabin.js';
import { ARREST_SECONDS, arrestDestination } from './police-stations.js';
import { RC, IS_TOUCH, DEBUG, PARAMS } from '../config.js';
import { env } from '../world/materials.js';
import { waterLevelAt } from '../world/water-profile.js';
import { setFoliageEffects } from '../world/vegetation.js';
import { clearLandmarkTextures, flushLandmarkTextures, landmarkTextureCount } from '../world/landmark-materials.js';
import { snowDepth, weatherFog, cloudCover } from '../world/weather-surfaces.js';
import { TRANSIT_NAME } from '../entities/transit.js';
import { Jobs } from './missions.js';
import { Activities } from './activities.js';
import { SharedBikes } from './shared-bikes.js';
import { Garage } from './garage.js';
import { Shifts } from './shift.js';
import { HOUR_SECONDS, parseDay } from './clock.js';
import { SAVE_KEY } from './save-data.js';
import { performFastTravel } from './map-fast-travel.js';
import { input } from './input.js';

const _road = {};
const START = { x: -42, z: 52 };

export class Game {
  constructor(renderer, data, physics) {
    initPhysics(this, physics);
    physics.step = (dt) => stepSimulation(this, dt);
    initScene(this, renderer, physics);
    initWorld(this, data, renderer, physics);
    initPopulation(this, data, physics);
    initPlayerState(this);
    this.garage = new Garage(this);
    this.jobs = new Jobs(this);
    this.shifts = new Shifts(this);
    this.activities = new Activities(this);
    this.bikes = new SharedBikes(this);
    this.saveEnabled = true;
    this._load();
    this.applyOptics();
    this.chunks.setOrthophotoEnabled(this.orthophotoEnabled);
    this.player.yaw = this.camYaw;
    if (!this.car) this._spawnStarterCar();
    this.hud.money(this.money);
    this.syncClock(true);
    if (DEBUG) {
      window.__game = this;
      // Zkoušky potřebují uvolnit sdílené textury památek bez čekání na lhůtu.
      this.landmarkTextures = { flush: flushLandmarkTextures, count: landmarkTextureCount };
    }
  }

  stopSimulation() {
    void this.renderer.setAnimationLoop(null).catch(console.error);
    this.physics.disposeManagers();
    clearLandmarkTextures();
  }

  get hour() {
    return this.clock.hour;
  }

  stepWater(vehicle, dt) {
    return stepWater(this, vehicle, dt);
  }

  splashWater(entity, level, strength) {
    return splashWater(this, entity, level, strength);
  }

  setClock(date, hour) {
    const day = date === null ? this.clock.day : parseDay(date);
    if (day === null || !Number.isFinite(hour) || hour < 0 || hour >= 24) return false;
    if (this.shifts.active) this.shifts.end('interrupted', 'Změna herního času');
    this.clock.set(day, hour);
    this.syncClock(true);
    return true;
  }

  usePragueTime() {
    if (this.shifts.active) this.shifts.end('interrupted', 'Změna herního času');
    this.clock.setPrague();
    this.syncClock(true);
  }

  syncClock(reposition = false) {
    const repaired = this.lampBodies.repair(this.clock.now);
    this.trafficFurniture.repair(repaired);
    this.colliders.roadFurniture.repair(repaired);
    this.roadworksBodies?.repair(repaired);
    if (reposition) {
      if (this.env.clouds) this.env.clouds.valid = false;
      this.postfx?.resetHistory();
      if (this.ride) this._alight(true);
      this.audio.resetWorld();
      this.transit.reset(this.clock, this.focus);
      this.placeTimer = 0;
      this.vehicles.spawnTimer = 0;
      this.peds.resetStationDepartures();
      this.peds.timer = 0;
    }
    this.chunks.heritage.updateTime(this.hour, 0);
    this.updateWeather();
    this.env.setHour(this.hour, this.clock.day);
    this.hud.clock(this.clock, this.clockVisible);
    this.updateDepartures();
    this.envTimer = 0.4;
  }

  applyOptics() {
    this.env.setFlare(this.flareEnabled);
    setFoliageEffects(this.foliageFxEnabled);
    if (this.postfx) {
      this.postfx.motion.value = this.motionEnabled;
      if (this.postfx.sunBeams && this.postfx.sunBeams.enabled !== this.sunBeamsEnabled) {
        this.postfx.sunBeams.enabled = this.sunBeamsEnabled;
        this.postfx.resetHistory();
      }
      if (this.postfx.contactShadows) this.postfx.contactShadows.enabled = this.atmosphereFxEnabled;
    }
    if (this.nightLights?.cones) {
      this.nightLights.cones.enabled = this.atmosphereFxEnabled;
      if (!this.atmosphereFxEnabled) this.nightLights.cones.hide();
    }
    if (this.skidMarks) {
      this.skidMarks.enabled = this.atmosphereFxEnabled;
      if (!this.atmosphereFxEnabled) this.skidMarks.mesh.visible = false;
    }
  }

  updateWeather() {
    this.weatherFeed?.tick();
    this.weather.update(this.clock.now);
    if (this.onWeatherStatus) {
      let text = this.weather.describe();
      if (this.weather.mode === 'real' && !this.weather.realActive && this.weatherFeed?.error)
        text = 'Předpověď se nepodařilo načíst, platí simulace';
      if (text !== this.weatherStatusText) this.onWeatherStatus((this.weatherStatusText = text));
    }
    snowDepth.value = this.weather.snow;
    weatherFog.value = this.weather.fog;
    const variable = this.weather.mode !== 'clear';
    cloudCover.value = variable ? this.weather.cloud : 0.41;
    if (this.env.clouds) this.env.clouds.enabled.value = variable;
    env.wetPaving.value = PARAMS.get('wet') === '1' ? 1 : this.weather.wet;
  }

  setWeatherMode(mode) {
    this.weather.mode = mode;
    this.updateWeather();
    this.env.setHour(this.hour, this.clock.day);
    this.save();
  }

  setClockVisible(visible) {
    this.clockVisible = visible;
    this.hud.clock(this.clock, visible);
    this.save();
  }

  setSoundEnabled(enabled) {
    this.audio.setMuted(!enabled);
    this.save();
  }

  setOrthophotoEnabled(enabled) {
    this.orthophotoEnabled = enabled;
    this.chunks.setOrthophotoEnabled(enabled);
    this.save();
  }

  updateDepartures() {
    if (this.mode !== 'foot') return this.hud.departures(null);
    const { x, z } = this.player,
      { timetable, active } = this.transit;
    const board = this.world.transitStops.nearest(x, z);
    const stop = board >= 0 ? board : timetable.nearest(x, z);
    this.hud.departures(stop >= 0 ? timetable.departuresAt(stop, this.clock, undefined, active) : null);
  }

  _load() {
    return loadGame(this, START);
  }

  _restoreCar(saved) {
    return restoreCar(this, saved);
  }

  _writeSave(changes = {}) {
    if (!this.saveEnabled) return false;
    try {
      const focus = this.cabin?.platform ?? this.focus;
      const snapshot = buildSave({
        money: this.money,
        day: this.clock.day,
        hour: this.hour,
        clockVisible: this.clockVisible,
        followsPrague: this.clock.followsPrague,
        freeLook: this.freeLook,
        cameraViews: this.cameraViews,
        cameraOcclusionEnabled: this.cameraOcclusionEnabled,
        cameraLook: this.cameraLook,
        mapLayers: this.mapLayers,
        mapStyle: this.mapStyle,
        explored: this.exploration?.snapshot(),
        soundEnabled: !this.audio.muted,
        spatialSound: this.audio.spatial,
        soundVolumes: { ...this.audio.volumes },
        orthophotoEnabled: this.orthophotoEnabled,
        flareEnabled: this.flareEnabled,
        motionEnabled: this.motionEnabled,
        foliageFxEnabled: this.foliageFxEnabled,
        sunBeamsEnabled: this.sunBeamsEnabled,
        atmosphereFxEnabled: this.atmosphereFxEnabled,
        fullscreenEnabled: this.fullscreenEnabled,
        weatherMode: this.weather.mode,
        weatherModeV: 2,
        particlesEnabled: this.particles.enabled,
        fallsEnabled: this.falls.enabled,
        graphics: this.graphics,
        steering: this.steering,
        heliAssist: this.heliAssist,
        mode: this.mode,
        focus,
        owned: focus === this.garage.active,
        wanted: this.wanted,
        pursuitOffence: this.pursuitOffence,
        stats: this.stats,
        safe: safeSavePosition(this.world, focus),
        cabin: Boolean(this.cabin),
        landmarks: this.jobs.landmarks,
        garage: this.garage.snapshot(),
        job: this.jobs.snapshot(),
        shift: this.shifts.snapshot(),
        activity: this.activities.snapshot(),
        bikeShare: this.bikes.snapshot(),
        changes,
      });
      localStorage.setItem(SAVE_KEY, JSON.stringify(snapshot));
      return true;
    } catch {
      return false;
    }
  }

  save() {
    return this._writeSave();
  }

  get saveError() {
    return 'Uložení selhalo. Uvolni místo v úložišti prohlížeče a zkus to znovu.';
  }

  /** Peníze, statistiky a související stav patří do jednoho uloženého záznamu. */
  commitAccount({
    money = this.money,
    stats = this.stats,
    garage = this.garage.snapshot(),
    job = this.jobs.snapshot(),
    shift = this.shifts.snapshot(),
    activity = this.activities.snapshot(),
  }) {
    if (!this._writeSave({ money, stats, garage, job, shift, activity })) return false;
    this.money = money;
    this.stats = stats;
    this.garage.owned = garage;
    this.hud.money(money);
    return true;
  }

  clearSave() {
    if (!this.saveEnabled) return false;
    try {
      localStorage.removeItem(SAVE_KEY);
      this.exploration?.reset();
      this.saveEnabled = false;
      return true;
    } catch {
      return false;
    }
  }

  /** Najde poblíž volné místo (mimo budovy a vodu). */
  _clearSpot(x, z, r) {
    return clearSpot(this, x, z, r);
  }

  /** Místo pro vrtulník: mimo vozovku a s volným okolím (na střeše heliportu zůstane, kde je). */
  _heliSpot(x, z) {
    return heliSpot(this, x, z);
  }

  _spawnStarterCar() {
    return spawnStarterCar(this);
  }

  addMoney(n) {
    this.money = Math.max(0, this.money + n);
    this.hud.money(this.money);
  }

  addWanted(n, reason, { separateEvent = false, serious = false } = {}) {
    // Srážka s chodcem se do důvodu zatčení započítá i během prodlevy mezi hvězdami.
    if (serious || !this.pursuitOffence) this.pursuitOffence = { reason, serious };
    this.cool = 0;
    if (this.wantedCool > 0 && !separateEvent && this.wanted > 0) return;
    this.wantedCool = 2.5;
    const before = this.wanted;
    this.wanted = Math.min(5, this.wanted + n);
    if (this.wanted > before) this.hud.toast(`${reason} – jde po tobě policie!`, 'bad');
  }

  _enterCar(car) {
    const p = this.player;
    if (car.mode === 'ai' || car.mode === 'police') {
      const lx = Math.cos(car.yaw),
        lz = -Math.sin(car.yaw);
      this.peds.spawnAt(
        car.x + lx * (car.type.wid / 2 + 0.7),
        car.z + lz * (car.type.wid / 2 + 0.7),
        car.yaw + Math.PI / 2,
      );
      this.hud.toast(car.typeId === 'police' ? 'Ukrást policejní auto? Odvážné.' : '„Hej! To je moje auto!“');
      if (car.typeId === 'police') this.addWanted(2, 'Krádež policejního vozu');
      else if (simulationRandom() < 0.6) this.addWanted(1, 'Krádež auta');
      car.vx = Math.sin(car.yaw) * car.speed;
      car.vz = Math.cos(car.yaw) * car.speed;
    }
    car.mode = 'player';
    car.wasAI = false;
    car.noDriver = true;
    this.car = car;
    this.mode = 'car';
    this.focus = car;
    p.setWalking(false);
    p.mesh.visible = false;
    p.lastCar = car;
    this.lookIdle = 9;
    this.audio.door(car);
  }

  _exitCar() {
    const car = this.car,
      p = this.player,
      w = this.world;
    if (!car.floodTime && Math.abs(car.speed) > 5) {
      this.hud.toast('Nejdřív zpomal.');
      return;
    }
    const lx = Math.cos(car.yaw),
      lz = -Math.sin(car.yaw);
    const off = car.type.wid / 2 + 0.75;
    let x = car.x + lx * off,
      z = car.z + lz * off;
    if (w.collideCircle(x, z, 0.4, car.y + 0.2, car.y + 1.7)) {
      x = car.x - lx * off;
      z = car.z - lz * off;
      if (w.collideCircle(x, z, 0.4, car.y + 0.2, car.y + 1.7)) {
        x = w.hit.x;
        z = w.hit.z;
      }
    }
    car.mode = 'loose';
    car.rest = 0;
    car.noDriver = true;
    car.wasAI = false;
    this.car = null;
    this.mode = 'foot';
    this.focus = p;
    p.yaw = car.yaw;
    if (car.floodTime && w.isWater(x, z)) {
      p.place(x, z, waterLevelAt(w, x, z, w.heightAt(x, z)));
      p.setWalking(true);
      p.mesh.visible = true;
    } else p.leaveVehicle(x, z, car.y);
    this.audio.door(car);
    this.jobs.onExitCar(car);
    this.save();
  }

  _enterHeli(h) {
    if (h.physical) {
      const p = h.physical.body.GetPosition();
      if (Math.hypot(p.GetX() - h.x, p.GetY() - h.y, p.GetZ() - h.z) > 0.1) {
        h.physical.dispose();
        h.physical = null;
      }
    }
    h.occupied = true;
    this.heli = h;
    this.mode = 'heli';
    this.focus = h;
    this.player.setWalking(false);
    this.player.mesh.visible = false;
    this.lookIdle = 9;
    this.audio.door(h);
    this.hud.toast(
      IS_TOUCH
        ? 'Vrtulník: páčka = let, ▲ nahoru, ▼ dolů.'
        : 'Vrtulník: mezerník = nahoru, Shift = dolů, W/S = vpřed/vzad, A/D = otáčení.',
      '',
      6000,
    );
  }

  _exitHeli() {
    const h = this.heli,
      p = this.player,
      w = this.world;
    const surface = w.surfaceAt ? w.surfaceAt(h.x, h.z, h.y + 3) : w.groundY(h.x, h.z, h.y + 3);
    const lowAndSlow = h.speed <= 2 && Math.abs(h.vy || 0) <= 1.5 && h.y - surface <= 2.6;
    if ((!h.landed && !lowAndSlow) || h.speed > 2) {
      this.hud.toast('Vystoupit jde až po přistání.');
      return;
    }
    const lx = Math.cos(h.yaw),
      lz = -Math.sin(h.yaw);
    const baseY = Math.max(surface, Math.min(h.y, surface + 1));
    let x = h.x + lx * 2.2,
      z = h.z + lz * 2.2;
    let found = false;
    for (const offset of [2.2, -2.2, 3.1, -3.1]) {
      const cx = h.x + lx * offset,
        cz = h.z + lz * offset;
      if (!w.collideCircle(cx, cz, 0.4, baseY + 0.2, baseY + 1.7) && !w.isWater(cx, cz)) {
        x = cx;
        z = cz;
        found = true;
        break;
      }
    }
    if (!found) {
      if (w.collideCircle(x, z, 0.4, baseY + 0.2, baseY + 1.7)) {
        x = w.hit.x;
        z = w.hit.z;
      }
      if (w.isWater(x, z) && w.buildingAt(h.x, h.z) < 0 && !w.isWater(h.x, h.z)) {
        const spot = this._clearSpot(h.x, h.z, 0.5);
        x = spot.x;
        z = spot.z;
      }
    }
    h.occupied = false;
    this.heli = null;
    this.mode = 'foot';
    this.focus = p;
    p.yaw = h.yaw;
    if (w.isWater(x, z)) {
      p.place(x, z, waterLevelAt(w, x, z, w.heightAt(x, z)));
      p.setWalking(true);
      p.mesh.visible = true;
    } else p.leaveVehicle(x, z, baseY);
    this.audio.door(h);
    this.save();
  }

  _recoverHeli() {
    const h = this.heli,
      w = this.world;
    const surface = w.surfaceAt ? w.surfaceAt(h.x, h.z, h.y + 3) : w.groundY(h.x, h.z, h.y + 3);
    const nearSurface = h.landed || (h.speed <= 2.5 && Math.abs(h.vy || 0) <= 2 && h.y - surface <= 3.5);
    if (!nearSurface) {
      this.hud.toast('Vyproštění vrtulníku funguje jen u země.');
      return;
    }
    let nx = h.x,
      nz = h.z;
    const onRoof = w.buildingAt(h.x, h.z) >= 0;
    if (!onRoof && (w.isWater(h.x, h.z) || w.blocked(h.x, h.z, 2.2, 0.2, 2.5))) {
      const spot = this._heliSpot(h.x, h.z);
      nx = spot.x;
      nz = spot.z;
    }
    const ny = (w.surfaceAt ? w.surfaceAt(nx, nz, onRoof ? h.y + 3 : 1e9) : w.groundY(nx, nz)) + 0.05;
    h.x = nx;
    h.z = nz;
    h.y = ny;
    h.vx = h.vy = h.vz = h.speed = 0;
    h.pitch = 0;
    h.roll = 0;
    h.landed = true;
    if (h.physical) {
      h.physical.dispose();
      h.physical = null;
    }
    h.sync();
    this.hud.toast('Vrtulník srovnán.');
  }

  startCabinRide(trip = PILOT_TRIP) {
    if (this.cabin && this.ride.event.trip.id === trip) return;
    if (!allowed(this, 'enterCabin')) {
      return 'Pro nástup nejdřív ukonči rozjetou aktivitu nebo vrať kolo.';
    }
    const table = this.transit.timetable,
      date = '2026-11-09',
      day = parseDay(date);
    const service = CABIN_SERVICES.find((item) => item.trip === trip);
    const event =
      service &&
      table
        .events(day)
        .find(
          (e) =>
            e.day === day &&
            e.trip.id === trip &&
            e.trip.route.type === service.type &&
            e.trip.route.ref === service.ref,
        );
    const index = event?.trip.stops.findIndex((s) => table.stops[s.stop][3] === service.stop);
    if (index == null || index < 0) return 'Průchozí spoj nemá v jízdním řádu zvolené nástupiště.';

    const [, x, z] = table.stops[event.trip.stops[index].stop];
    if (this.ride) this._alight(true);
    this._toFoot(x, z);
    this.setClock(date, event.trip.times[2 * index + 1] / HOUR_SECONDS);
    const vehicle = this.transit.placeAtStop(event, index);
    const door = this.transit.exitPoint(vehicle, {});
    this.player.place(door.x, door.z, vehicle.meshes[0].position.y);
    this._board(vehicle);
    this.cabin.x = 0;
    this.promptTimer = 0;
  }

  _board(v) {
    if (!this.shifts.active) {
      const p = this.player,
        door = v.cabinDoorAt(p.x, p.z, p.y);
      if (door === null) return;
      this.cabin = new TramCabin(door.door, { x: p.x, y: p.y, z: p.z }, v.sections, door.index);
      this.transit.setPassengerView(v, true);
      this.cabin.stop = v.stopIndex;
      this.camera.near = 0.06;
      this.camera.updateProjectionMatrix();
    }
    this.ride = v;
    this.mode = 'transit';
    this.focus = v;
    this.player.setWalking(false);
    this.player.mesh.visible = false;
    this.lookIdle = 9;
    this.jobs.onBoard(v);
    this.updateDepartures();
  }

  _leaveCabin() {
    if (!this.cabin) return;
    this.transit.setPassengerView(this.ride, false);
    this.cabin = null;
    this.camera.near = 0.4;
    this.camera.updateProjectionMatrix();
  }

  _cabinAction() {
    const c = this.cabin;
    if (c.seat) {
      c.seat = null;
      c.yaw = c.standingYaw;
    } else if (c.door !== null) {
      this._alight();
    } else {
      c.seat = c.nearbySeat();
      if (c.seat) {
        c.standingYaw = c.yaw;
        c.yaw = (Math.sign(c.seat.x) * Math.PI) / 5;
      }
    }
    this.promptTimer = 0;
  }

  _alight(force = false) {
    const v = this.ride,
      p = this.player;
    if (!force && (!v.canAlight || (this.cabin && (v.doorFraction < 0.85 || this.cabin.door === null)))) {
      this.hud.toast('Vystoupit jde v zastávce po otevření dveří.');
      return;
    }
    const o =
      this.cabin && force
        ? this.cabin.platform
        : this.transit.exitPoint(v, {}, this.cabin?.door ?? undefined, this.cabin?.section);
    if (this.cabin && !force && !this._platformClear(o)) {
      this.hud.toast('U těchto dveří je překážka. Zkus jiné dveře.');
      return;
    }
    const c = this.cabin ? o : this._clearSpot(o.x, o.z, 0.4);
    this._leaveCabin();
    this.ride = null;
    this.mode = 'foot';
    this.focus = p;
    p.leaveVehicle(c.x, c.z, c.y ?? v.y);
    this.jobs.onAlight(v);
    this.updateDepartures();
  }

  _nearestHeli() {
    const p = this.player;
    for (const h of this.helis) {
      if (Math.hypot(h.x - p.x, h.z - p.z) < 5 && Math.abs(h.y - p.y) < 2.5) return h;
    }
    return null;
  }

  doAction() {
    if (this.activities.playingTargets) return;
    if (this.activities.playingBowling) return this.activities.bowling.action();
    if (this.activities.golf.ball) return this.activities.golf.action();
    if (this.falls.active.has(this.player) || this.player.stun > 0) return;
    if (this.shifts.active) return this.shifts.doors();
    if (this.mode === 'car') return this._exitCar();
    if (this.mode === 'bike') return this.bikes.action();
    if (this.mode === 'heli') return this._exitHeli();
    if (this.mode === 'transit') return this.cabin ? this._cabinAction() : this._alight();
    return this._footAction()?.run() ?? null;
  }

  _footAction() {
    const p = this.player;
    if (!allowed(this, 'footAction')) return null;
    const activity = this.activities.choice();
    if (activity) return { label: activity.label, run: () => this.activities.act(activity) };
    if (!allowed(this, 'enterVehicle')) return null;
    const pizza = this.jobs.pizzaChoice();
    if (pizza) return pizza;
    const bike = this.bikes.footChoice();
    if (bike) return bike;
    const h = this._nearestHeli();
    if (h) return { label: 'Nasednout do vrtulníku', run: () => this._enterHeli(h) };
    const v = this.transit.boardable(p.x, p.z, p.y);
    if (v) {
      return {
        label: `Nastoupit · průchozí vůz · ${TRANSIT_NAME[v.route.type]} ${v.route.ref} → ${v.destination}`,
        run: () => this._board(v),
      };
    }
    const car = this.vehicles.nearestEnterable(p.x, p.z, p.y);
    return car
      ? {
          label: `${car.mode === 'parked' || car.mode === 'loose' ? 'Nastoupit' : 'Sebrat auto'} · ${car.type.name}`,
          run: () => this._enterCar(car),
        }
      : null;
  }

  /** Klávesa R: vrátí hráče (i s autem) na nejbližší silnici. */
  unstuck() {
    if (this.activities.playingGolf || this.activities.playingBowling) return this.activities.end('cancelled');
    if (this.mode === 'bike') return this.bikes.recover();
    if (this.falls.active.has(this.player) || this.player.stun > 0) return;
    const f = this.focus,
      w = this.world;
    if (this.mode === 'heli') return this._recoverHeli();
    if (this.mode === 'transit') return;
    let r = w.nearestRoad(f.x, f.z, 400, RC.LIVING, 0, _road, f.y);
    if (!r) return;
    if (this.mode === 'car') {
      const first = r;
      const occupied = (obstacle, road) =>
        obstacle !== f &&
        Math.abs(obstacle.y - f.y) < 3 &&
        Math.hypot(obstacle.x - road.x, obstacle.z - road.z) < f.halfLen + obstacle.halfLen + 1;
      const free = (road) =>
        !this.vehicles.cars.some((other) => occupied(other, road)) &&
        !this.transit.obstacles.some((other) => occupied(other, road));
      if (!free(first)) {
        r = null;
        for (const shift of [8, -8, 16, -16, 24, -24, 32, -32]) {
          const candidate = w.nearestRoad(
            first.x + first.dx * shift,
            first.z + first.dz * shift,
            6,
            RC.LIVING,
            0,
            {},
            f.y,
          );
          if (candidate && free(candidate)) {
            r = candidate;
            break;
          }
        }
        if (!r) {
          this.hud.toast('Silnice je obsazená. Zkus to za chvíli.');
          return;
        }
      }
    }
    const tube = w.tunnelAt(r.x, r.z, f.y);
    const y = tube?.floor ?? w.roadSurfaceY(r.road, r.seg, r.t, r.x, r.z);
    if (this.mode === 'car') {
      this.car.place(r.x, r.z, Math.atan2(r.dx, r.dz), y);
      if (this.car !== this.garage.active) this.car.health = Math.max(this.car.health, 40);
    } else {
      this.player.place(r.x, r.z, y);
      this.activities.end('cancelled');
    }
    this.hud.toast('Zpět na silnici.');
  }

  onCrash(car, impact, other) {
    return onCrash(this, car, impact, other);
  }

  queuePedHit(ped, car, velocity) {
    return queuePedHit(this, ped, car, velocity);
  }

  applyPedHit(ped, hit) {
    return applyPedHit(this, ped, hit);
  }

  onPedHit(ped, car, speed) {
    return onPedHit(this, ped, car, speed);
  }

  _hurt(n) {
    const p = this.player;
    p.health = Math.max(0, p.health - n);
    if (p.health <= 0) this._hospital();
  }

  _serviceNear(kind) {
    const f = this.focus;
    let best = null,
      bd = 1e18;
    for (const s of this.world.meta.services) {
      if (s[2] !== kind) continue;
      const d = (s[0] - f.x) ** 2 + (s[1] - f.z) ** 2;
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  _toFoot(x, z) {
    this.bikes.interrupt();
    this.activities.end('interrupted', false);
    this.falls.finish(this.player);
    this.player.stun = 0;
    if (this.car) {
      this.car.mode = 'loose';
      this.car.noDriver = true;
      this.car.wasAI = false;
      this.car = null;
    }
    if (this.heli) {
      this.heli.occupied = false;
      this.heli = null;
    }
    this._leaveCabin();
    this.ride = null;
    this.mode = 'foot';
    this.focus = this.player;
    const c = this._clearSpot(x, z, 0.5);
    this.player.place(c.x, c.z);
    this.player.mesh.visible = true;
  }

  _hospital() {
    const s = this._serviceNear('hospital');
    const fee = Math.min(this.money, 300);
    this.addMoney(-fee);
    this.shifts.end('interrupted', 'Ošetření v nemocnici', false);
    this._toFoot(s ? s[0] : START.x, s ? s[1] : START.z);
    this.jobs.interrupt('Ošetření v nemocnici', false);
    this.player.health = 100;
    this._endPursuit();
    this.hud.toast(`Probral ses v nemocnici${s && s[3] ? ` (${s[3]})` : ''}. Ošetření: ${fee} Kč.`, 'bad', 5000);
    this.save();
  }

  _busted() {
    const offence = this.pursuitOffence;
    const destination = arrestDestination(this.focus, offence?.serious);
    const fine = Math.min(this.money, Math.max(200, Math.round((this.money * 0.1) / 10) * 10));
    this.addMoney(-fine);
    this.shifts.end('interrupted', `Zatčení a pokuta ${fine} Kč`, false);
    this._toFoot(destination.x, destination.z);
    this.player.yaw = this.camYaw = destination.yaw;
    this.camPitch = 0.12;
    this.jobs.interrupt(`Zatčení a pokuta ${fine} Kč`, false);
    this._endPursuit();
    this.stats.busted = (this.stats.busted || 0) + 1;
    const reason = offence ? ` Důvod: ${offence.reason}.` : '';
    this.hud.toast(`Zatčen! Pokuta ${fine} Kč. ${destination.name}.${reason}`, 'bad', 6500);
    this.audio.fail();
    this.save();
  }

  _endPursuit() {
    this.wanted = 0;
    this.bust = 0;
    this.cool = 0;
    this.wantedCool = 0;
    this.pursuitOffence = null;
    this.vehicles.crashPoints = 0;
  }

  _updateWanted(dt) {
    const f = this.focus;
    let near = 1e9,
      nearCar = null;
    for (const c of this.vehicles.cars) {
      if (c.mode !== 'police') continue;
      const d = Math.hypot(c.x - f.x, c.z - f.z);
      if (d < near) {
        near = d;
        nearCar = c;
      }
    }
    // Scéna zatčení (E145) odloží _busted() o nejvýš 4 s; během ní doba zatýkání neklesá.
    const scene = this.arrest?.enabled ? this.arrest : null;
    const previous = this.bust;
    if (this.wanted > 0) {
      if (near > 125) this.cool += dt;
      else this.cool = 0;
      if (this.cool > 11 + 3 * this.wanted) {
        this.wanted--;
        this.cool = 0;
        if (this.wanted === 0) {
          this._endPursuit();
          this.hud.toast('Policie tě ztratila.');
        }
      }
      const speed = this.mode === 'transit' ? Math.abs(this.ride?.v || 0) : Math.hypot(f.vx || 0, f.vz || 0);
      if (near < 9 && speed < 2.2 && this.mode !== 'heli') this.bust += dt;
      else if (!scene?.locked) this.bust = Math.max(0, this.bust - dt * 2);
      if (this.bust > ARREST_SECONDS && !scene) this._busted();
    } else this.bust = 0;
    scene?.update(dt, previous, nearCar);
  }

  _platformClear(point, radius = 0.65) {
    const w = this.world;
    return (
      w.inBounds(point.x, point.z, 0) &&
      w.buildingAt(point.x, point.z) < 0 &&
      !w.blocked(point.x, point.z, radius) &&
      !w.isWater(point.x, point.z) &&
      !this.vehicles.cars.some((car) => car.blocksPassenger(point, this.player.radius))
    );
  }

  _cabinCamera() {
    return cabinCamera(this);
  }

  _updateCamera(dt) {
    return updateCamera(this, dt);
  }

  update(dt, elapsed = dt) {
    return updateFrame(this, dt, elapsed);
  }

  _updateHud(dt) {
    this.exploration?.record(this.focus.x, this.focus.z, this.mode);
    return this.hud.update(this, dt);
  }

  toggleMap(force) {
    const el = document.getElementById('bigmap');
    this.mapOpen = force !== undefined ? force : !this.mapOpen;
    if (this.mapOpen) input.resetTouch();
    this.audio.setMapPaused(this.mapOpen);
    el.classList.toggle('hidden', !this.mapOpen);
    if (this.mapOpen) this.areaMap.open();
    else {
      this.areaMap.close();
      if (el.contains(document.activeElement)) document.activeElement.blur();
    }
  }

  async fastTravel(place, options) {
    return performFastTravel(this, place, options);
  }

  render() {
    return renderGame(this);
  }

  adapt(elapsed, measure) {
    return adaptGraphics(this, elapsed, measure);
  }

  setResolutionScale(scale) {
    return setResolutionScale(this, scale);
  }

  setAdaptiveResolution(enabled) {
    setAdaptiveResolution(this, enabled);
  }

  async setGraphicsChoice(choice) {
    return setGraphicsChoice(this, choice);
  }

  async changeGraphics(profile) {
    return changeGraphics(this, profile);
  }

  async rebuildGraphics(profile) {
    return rebuildGraphics(this, profile);
  }

  resize() {
    return resizeGame(this);
  }
}
