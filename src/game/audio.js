import { IS_MOBILE, DRIVABLE_MAX } from '../config.js';
import { forgeXZ } from '../world/mill.js';
import { pathSurfaceCode } from '../world/path-field.js';
import { onSquarePaving } from '../world/start-area.js';
import {
  AmbienceVoice,
  ambienceMix,
  dopplerFactor,
  echoLevel,
  PLACE_KINDS,
  placeLayers,
  radialSpeed,
  SampleLoopVoice,
  TunnelEcho,
} from './ambience.js';
import { CarSamples, carProfile, SampleCarVoice, wheelSurface } from './car-sound.js';
import {
  effectGroup,
  effectTrim,
  ENGINE_CLIP_GAIN,
  groupGain,
  GROUPS,
  loopGroup,
  normalizeVolumes,
  VOICE_TRIM,
} from './sound-mix.js';
import { DESTRUCTION_LOOPS, effectPack, pickEffect, RECORDED_KINDS } from './effect-sound.js';
import { advanceScrapes, hubLevel, lostCount, recordScrape } from './scrape-sound.js';
import { fireLevel, glassAllowed, glassStrength } from './destruction-sound.js';
import { carWreckPhase } from '../entities/wreck.js';
import { SampleTransitVoice, transitModel } from './transit-sound.js';
import { soundField, soundListener, WaterSound } from './sound-field.js';
import { effectRange, soundChannel } from './sound-design.js';

const BASE = `${import.meta.env?.BASE_URL || '/'}audio/`;
const MAX_LOOPS = IS_MOBILE ? 8 : 13;
const MAX_EFFECTS = IS_MOBILE ? 5 : 8;
const MAX_PACKS = IS_MOBILE ? 2 : 4;
const SPEECH_LIFETIME = 1.8;
// Jak často se při výpadku sítě znovu zkusí stáhnout chybějící zvukový balík.
const RETRY_SECONDS = 15;
async function checked(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Zvuk ${url} (${response.status})`);
  return response;
}

class Announcements {
  constructor(ctx) {
    this.ctx = ctx;
    this.packs = new Map();
    this.loadManifest();
  }

  loadManifest() {
    this.manifest ??= checked(BASE + 'stops.json')
      .then((response) => response.json())
      .catch(() => {
        this.manifest = null;
        return null;
      });
    return this.manifest;
  }

  async clip(stop) {
    const manifest = await this.loadManifest();
    if (!manifest || !Object.hasOwn(manifest.clips, stop)) return null;
    const [file, offset, duration] = manifest.clips[stop];
    let pack = this.packs.get(file);
    this.packs.delete(file);
    pack ??= checked(BASE + file)
      .then((response) => response.arrayBuffer())
      .then((bytes) => this.ctx.decodeAudioData(bytes))
      .catch(() => null);
    this.packs.set(file, pack);
    if (this.packs.size > MAX_PACKS) this.packs.delete(this.packs.keys().next().value);
    const buffer = await pack;
    if (!buffer && this.packs.get(file) === pack) this.packs.delete(file);
    return buffer ? { buffer, offset, duration } : null;
  }
}

export class GameAudio {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.muted = false;
    this.paused = true;
    this.mapPaused = false;
    this.loops = new Map();
    this.effects = new Set();
    // Seznam slyšitelných dření jednoho auta (E143), znovu používaný při každé aktualizaci.
    this.scraping = [];
    this.pendingSpeech = new Map();
    this.timer = 0;
    this.roadPosition = {};
    this.surfaceKind = 'asfalt';
    this.lastCar = null;
    // Ozvěna v tunelu a změna tónu při míjení (E99), v nastavení lze vypnout.
    this.spatial = true;
    this.ambience = null;
    // Hlasitost skupin 0–1 z nastavení (E100).
    this.volumes = normalizeVolumes();
  }

  start() {
    if (this.ctx) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.64;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -15;
    compressor.ratio.value = 4;
    this.master.connect(compressor).connect(ctx.destination);
    this.echo = new TunnelEcho(ctx, this.master, compressor);
    this.groups = Object.fromEntries(
      GROUPS.map((group) => {
        const node = ctx.createGain();
        node.gain.value = groupGain(group, this.volumes);
        node.connect(this.master);
        return [group, node];
      }),
    );
    this.announcements = new Announcements(ctx);
    this.carSamples = new CarSamples(ctx);
    this.effectSamples = new CarSamples(ctx, undefined, 'efekty');
    this.transitSamples = new CarSamples(ctx, undefined, 'mhd');
    this.ambienceSamples = new CarSamples(ctx, undefined, 'prostredi');
    this.uiSamples = new CarSamples(ctx, undefined, 'rozhrani');
    // Zvuky ničení aut a MHD (E142): sklo, dopad dílu, vzplanutí a smyčka ohně.
    this.destructionSamples = new CarSamples(ctx, undefined, 'niceni');
    this.effectCount = 0;
    this.glassTimes = new WeakMap();

    this.retryTimer = RETRY_SECONDS;
    for (const samples of this.packs) samples.load();
    const [ax, az] = forgeXZ(5.8, -17),
      [bx, bz] = forgeXZ(5.8, 18);
    const { world } = this.game;
    this.water = new WaterSound(world, [ax, az, bx, bz], this.game.soundPlaces);
    const [x, z] = forgeXZ(4.6, 0);
    this.forge = { x, z, y: world.heightAt(x, z) };
  }

  get available() {
    return this.ctx && !this.muted && !this.paused && !this.mapPaused;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.64, this.ctx.currentTime, 0.025);
    if (muted) this.resetWorld();
    else if (this.ctx) this.retryPacks();
  }

  get packs() {
    return [
      this.carSamples,
      this.effectSamples,
      this.transitSamples,
      this.ambienceSamples,
      this.uiSamples,
      this.destructionSamples,
    ];
  }

  // Balík, který se kvůli výpadku sítě nestáhl, se zkusí stáhnout znovu: při zapnutí zvuku, po návratu
  // z pauzy a pak každých pár sekund. Všechny balíky sdílejí jedno stažení index.json.
  retryPacks() {
    this.retryTimer = RETRY_SECONDS;
    for (const samples of this.packs ?? []) samples.retry();
  }

  get samplesReady() {
    return Boolean(this.carSamples?.data);
  }

  get effectsReady() {
    return Boolean(this.effectSamples?.data);
  }

  get transitReady() {
    return Boolean(this.transitSamples?.data);
  }

  get uiReady() {
    return Boolean(this.uiSamples?.data);
  }

  get ambienceReady() {
    return Boolean(this.ambienceSamples?.data);
  }

  get destructionReady() {
    return Boolean(this.destructionSamples?.data);
  }

  // Balík se zvuky daného druhu (jednorázové zvuky i smyčky s místem).
  samplesFor(kind) {
    const pack = DESTRUCTION_LOOPS.has(kind) ? 'niceni' : effectPack(kind);
    return pack === 'mhd'
      ? this.transitSamples
      : pack === 'niceni'
        ? this.destructionSamples
        : PLACE_KINDS[kind]
          ? this.ambienceSamples
          : this.effectSamples;
  }

  setSpatial(spatial) {
    this.spatial = spatial;
    if (this.ctx && !spatial) this.echo.update(0, this.ctx.currentTime);
  }

  // Hlasitost skupiny 0–1 z nastavení. Uzel skupiny se mění plynule, aby posuvník necvakal.
  setVolume(group, value) {
    this.volumes = normalizeVolumes({ ...this.volumes, [group]: value });
    if (this.ctx) this.groups[group]?.gain.setTargetAtTime(groupGain(group, this.volumes), this.ctx.currentTime, 0.03);
  }

  setVolumes(volumes) {
    this.volumes = normalizeVolumes(volumes);
    if (this.ctx)
      for (const group of GROUPS)
        this.groups[group].gain.setTargetAtTime(groupGain(group, this.volumes), this.ctx.currentTime, 0.03);
  }

  disposeAmbience() {
    this.ambience?.dispose();
    this.ambience = null;
  }

  // Jednorázové zvuky bereme z příslušného načteného balíku.
  recordedEffect(kind, strength, source) {
    const samples = this.samplesFor(kind);
    if (!samples?.data || !RECORDED_KINDS.has(kind)) return null;
    const pick = pickEffect(samples.data.index, kind, strength, this.effectCount++, source?.route?.type);
    if (!pick) return null;
    const { buffer, offset } = samples.data;
    return {
      buffer,
      offset: pick.zacatek + offset,
      duration: pick.konec - pick.zacatek,
      rate: pick.rate,
      gain: pick.gain * 0.9 * effectTrim(kind),
      name: pick.name,
    };
  }

  setMapPaused(paused) {
    this.mapPaused = paused;
    if (paused) this.resetWorld();
  }

  suspend() {
    this.paused = true;
    this.resetWorld();
    this.ctx?.suspend().catch(() => {});
  }

  resume() {
    this.paused = false;
    this.ctx?.resume().catch(() => {});
    if (this.ctx) this.retryPacks();
  }

  resetWorld() {
    this.disposeAmbience();
    if (this.ctx) this.echo.update(0, this.ctx.currentTime);
    for (const voice of this.loops.values()) voice.dispose();
    this.loops.clear();
    for (const effect of this.effects) this.stopEffect(effect);
    this.pendingSpeech.clear();
    this.timer = 0;
  }

  remove(source) {
    this.loops.get(source)?.dispose();
    this.loops.delete(source);
    for (const effect of this.effects) if (effect.source === source) this.stopEffect(effect);
    this.pendingSpeech.delete(source);
  }

  stopEffect(effect) {
    this.effects.delete(effect);
    if (this.ctx.currentTime < effect.end) for (const node of effect.nodes) node.stop();
    effect.channel.disconnect();
  }

  // Povrch pod vozidlem pro nahrávky kol: dlažba náměstí, jinak povrch nejbližší silnice z OpenStreetMap
  // (E108, jinak výchozí podle druhu cesty), mimo silnice tráva nebo štěrk. Používá se jen pro auto,
  // které řídí hráč, a výsledek je v `surfaceKind`.
  roadSurface(car) {
    const world = this.game.world;
    if (onSquarePaving(car.x, car.z)) return (this.surfaceKind = 'dlazba');
    const road = world.nearestRoad(car.x, car.z, 9, DRIVABLE_MAX + 3, 0, this.roadPosition, car.y);
    const onRoad = road && road.dist <= world.r.w[road.road] * 0.5 + 0.8 && world.r.cls[road.road] <= DRIVABLE_MAX;
    if (onRoad) return (this.surfaceKind = wheelSurface(pathSurfaceCode(world, road.road)));
    return (this.surfaceKind = world.isSoft(car.x, car.z) ? 'trava' : 'sterk');
  }

  // Start a vypnutí motoru při nastoupení a vystoupení hráče.
  engineEvents(g) {
    if (g.car === this.lastCar) return;
    const leaving = this.lastCar;
    this.lastCar = g.car;
    if (!this.samplesReady) return;
    if (leaving && !leaving.dead && leaving.health > 0) this.engineClip(leaving, 'vypnuti');
    if (g.car && g.car.health > 0) this.engineClip(g.car, 'start');
  }

  engineClip(car, event) {
    const clip = this.carSamples.clip(`${carProfile(car.type?.id)}-${event}`) ?? this.carSamples.clip(`bezny-${event}`);
    if (clip) this.effect('engine', car, 1, { ...clip, gain: ENGINE_CLIP_GAIN });
  }

  update(dt) {
    if (!this.available) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    const elapsed = Math.max(0.07, 0.075 - this.timer);
    this.timer = 0.075;
    this.retryTimer -= elapsed;
    if (this.retryTimer <= 0) this.retryPacks();
    const g = this.game,
      listener = soundListener(g),
      t = this.ctx.currentTime;
    const rain = g.weather?.rain ?? 0;
    if (this.ambienceReady) {
      this.ambience ??= new AmbienceVoice(this.ctx, this.groups.prostredi, this.ambienceSamples);
      this.ambience.update(
        ambienceMix({ night: g.env?.night ?? 0, rain, tube: listener.tube, cabin: listener.cabin }),
        t,
      );
    } else if (this.ambience) this.disposeAmbience();
    this.echo.update(this.spatial ? echoLevel(listener) : 0, t);
    this.engineEvents(g);
    const candidates = [];
    const add = (source, kind, range, state, priority = 0) => {
      const distance = Math.hypot(source.x - listener.x, source.y - listener.y, source.z - listener.z);
      if (distance < range) {
        const score =
          source === listener.focus ? -10 : distance / range - priority - (this.loops.has(source) ? 0.055 : 0);
        candidates.push({ source, kind, range, score, state });
      }
    };
    const vehicleState = (source, speed, engine, siren) => {
      const previous = this.loops.get(source)?.speed ?? speed;
      const change = Math.min(1, Math.max(0, (speed - previous) / (elapsed * 3)));
      return { speed, power: source === g.car ? (source.engineLoad ?? 0) : change, engine, siren };
    };
    for (const car of g.vehicles.cars) {
      const speed = Math.abs(car.speed);
      const engine = car.health > 0 && (car.mode === 'ai' || car.mode === 'police' || car === g.car);
      const siren = car.mode === 'police' && Boolean(g.wanted) && car.health > 0;
      if (!car.dead && (engine || (car.mode === 'loose' && speed > 0.45) || siren)) {
        const own = car === g.car;
        const braking = own && car.brakeLights && speed > 8 ? Math.min(0.6, (speed - 8) / 14) : 0;
        add(
          car,
          'car',
          siren ? 192 : 105,
          {
            ...vehicleState(car, speed, engine, siren),
            rpm: car.rpm,
            gear: car.gear,
            skid: own ? car.skid : 0,
            braking,
          },
          siren ? 0.48 : 0,
        );
      }
    }
    for (const v of g.transit.vehicles)
      if (v.visible) {
        // Z nahrávek je slyšet i stojící tramvaj a trolejbus (ventilace, kompresor).
        const engine = v.route.type === 'bus' || v.v > 0.15 || this.transitReady;
        if (engine) add(v, v.route.type, 120, vehicleState(v, v.v, engine, false), 0.1);
      }
    for (const car of g.vehicles.cars) {
      // Hořící a doutnající vrak (E142); pod vodou nehoří.
      const level = car.floodTime || !carWreckPhase(car) ? 0 : fireLevel(car.burn);
      if (level < 0.01) continue;
      const fire = (car.fireSound ??= { x: 0, y: 0, z: 0 });
      fire.x = car.x;
      fire.y = car.y + (car.type?.h ?? 1.4) * 0.5;
      fire.z = car.z;
      add(fire, 'fire', effectRange.fire, { power: level }, 0.2);
    }
    // Skřípění a drhnutí plechu (E143). Dření hlásí fyzika, náboj bez kola drhne podle rychlosti auta.
    for (const car of g.vehicles.cars) {
      if (!car.dead) {
        const hubs = lostCount(car.mesh?.userData.wheels?.userData.lost ?? 0);
        const hub = hubs ? hubLevel(Math.abs(car.speed ?? 0), hubs) : 0;
        if (hub > 0) recordScrape(car, 'grind', hub, car.x, car.y + 0.15, car.z);
      }
      if (!car.scrapeSound) continue;
      this.scraping.length = 0;
      for (const kind of advanceScrapes(car, elapsed, this.scraping)) {
        const source = car.scrapeSound[kind];
        add(source, kind, effectRange[kind], { power: source.env }, car === g.car ? 0.45 : 0.25);
      }
    }
    for (const h of g.helis) if (h.rotor > 0.4) add(h, 'rotor', 260, { power: h.rotor / 30 }, 0.34);
    this.water.nearby(listener, add);
    if (g.chunks.heritage.forgeWorking) add(this.forge, 'forge', 102, { power: 1 }, 0.22);

    const active = new Set();
    candidates.sort((a, b) => a.score - b.score);
    for (const { source, kind, range, state } of candidates) {
      if (active.size >= MAX_LOOPS) break;
      const field = soundField(g.world, listener, source, range);
      if (!field || field.gain < 0.008) continue;
      let voice = this.loops.get(source);
      const transit = kind === 'tram' || kind === 'trolleybus' || kind === 'bus';
      const place = kind in PLACE_KINDS;
      const placeSamples = place ? this.samplesFor(kind) : null;
      const ready =
        kind === 'car'
          ? this.samplesReady
          : transit
            ? this.transitReady
            : place && Boolean(placeSamples.data) && placeLayers(placeSamples.data.index, kind).length > 0;
      const own = source === g.car;
      if (!ready) continue;
      if (voice && kind === 'car' && voice.own !== own) {
        voice.dispose();
        this.loops.delete(source);
        voice = null;
      }
      if (!voice) {
        voice = transit
          ? new SampleTransitVoice(this.ctx, this.groups.vozidla, this.transitSamples, kind, transitModel(source))
          : place
            ? new SampleLoopVoice(this.ctx, this.groups[loopGroup(kind)], placeSamples, kind)
            : new SampleCarVoice(this.ctx, this.groups.vozidla, this.carSamples, {
                trim: own ? 1 : VOICE_TRIM.ciziAuto,
                typeId: source.type?.id,
                own,
                maxRpm: source.type?.id === 'sport' ? 7200 : 6200,
                sirenData: this.effectsReady ? this.effectSamples.data : null,
                effects: this.groups.efekty,
              });
        if (transit) voice.trim = VOICE_TRIM.mhd;
        voice.own = own;
        this.loops.set(source, voice);
      }
      if (kind === 'car' && !voice.sirenData) voice.sirenData = this.effectSamples.data;
      if (own && kind === 'car') state.surface = this.roadSurface(source);
      // Změna tónu podle rychlosti přibližování; měří se ze vzdálenosti mezi aktualizacemi.
      const radial = radialSpeed(voice.distance, field.distance, t - (voice.distanceTime ?? t));
      if (voice.distanceTime === undefined || t - voice.distanceTime >= 0.02) {
        voice.pitch = this.spatial && source !== g.focus ? dopplerFactor(radial) : 1;
        voice.distance = field.distance;
        voice.distanceTime = t;
      }
      state.pitch = voice.pitch ?? 1;
      voice.speed = state.speed;
      voice.update(state, field, this.ctx);
      active.add(source);
    }
    for (const [source, voice] of this.loops) {
      if (!active.has(source)) {
        voice.dispose();
        this.loops.delete(source);
      }
    }
    for (const effect of this.effects) {
      const field = soundField(g.world, listener, effect.source, effectRange[effect.kind]);
      if (!field || effect.end <= t) this.stopEffect(effect);
      else {
        effect.distance = field.distance;
        effect.channel.apply(field, t, true);
      }
    }
  }

  effect(kind, source, strength = 1, clip, stop) {
    if (!this.available || !source) return;
    const { game, ctx } = this;
    const t = ctx.currentTime;
    const field = soundField(game.world, soundListener(game), source, effectRange[kind]);
    if (!field || field.gain < 0.008) return;
    clip ??= this.recordedEffect(kind, strength, source);
    if (!clip) return;
    const priority =
      (source === game.focus ? 4 : 0) +
      (kind === 'speech' ? 3 : kind === 'horn' || kind === 'horn-mhd' || kind === 'bell' ? 2 : 1);
    const compare = (a, b) => a.priority - b.priority || b.distance - a.distance;
    const scored = { priority, distance: field.distance };
    const effects = [...this.effects];
    const speaking = kind === 'speech' ? effects.filter((effect) => effect.kind === 'speech') : [];
    if (speaking.length >= 2 || effects.length >= MAX_EFFECTS) {
      const weakest = (speaking.length >= 2 ? speaking : effects).sort(compare)[0];
      if (!weakest || compare(scored, weakest) < 0) return;
      this.stopEffect(weakest);
    }
    const channel = soundChannel(ctx, this.groups[effectGroup(kind)]);
    channel.apply(field, t, false);
    const speech = ctx.createBufferSource();
    speech.buffer = clip.buffer;
    const rate = clip.rate ?? 1;
    speech.playbackRate.value = rate;
    const input = ctx.createGain();
    input.gain.value = clip.gain ?? 0.9;
    speech.connect(input).connect(channel.input);
    speech.start(t, clip.offset, clip.duration);
    speech.onended = () => {
      speech.disconnect();
      input.disconnect();
    };
    this.lastEffect = clip.name ?? kind;
    this.effects.add({
      source,
      kind,
      channel,
      nodes: [speech],
      stop,
      ...scored,
      end: t + clip.duration / rate + 0.015,
    });
  }

  transitDoors(vehicle, open, stop) {
    this.effect(open ? 'open' : 'close', vehicle);
    // Syčení vzduchu brzd při zastavení autobusu a trolejbusu má jen nahraná verze.
    if (open && !vehicle.isTram && this.transitReady) this.effect('hiss', vehicle);
    if (!open) {
      this.pendingSpeech.delete(vehicle);
      return;
    }
    if (!this.available || !stop) return;
    const field = soundField(this.game.world, soundListener(this.game), vehicle, effectRange.speech);
    if (!field || field.gain < 0.008) return;
    const distance = vehicle === this.game.focus ? -1 : field.distance;
    if (!this.pendingSpeech.has(vehicle) && this.pendingSpeech.size >= 4) {
      const [oldSource, oldRequest] = [...this.pendingSpeech].sort((a, b) => b[1].distance - a[1].distance)[0];
      if (oldRequest.distance <= distance) return;
      this.pendingSpeech.delete(oldSource);
    }
    const request = { time: this.ctx.currentTime, distance };
    this.pendingSpeech.set(vehicle, request);
    this.announcements
      .clip(stop)
      .then((clip) => {
        if (this.pendingSpeech.get(vehicle) !== request) return;
        this.pendingSpeech.delete(vehicle);
        if (
          clip &&
          this.ctx.currentTime - request.time < SPEECH_LIFETIME &&
          vehicle.visible &&
          vehicle.doorsOpen &&
          vehicle.stopTarget?.[1] === stop
        )
          this.effect('speech', vehicle, 1, clip, stop);
      })
      .catch(() => {
        if (this.pendingSpeech.get(vehicle) === request) this.pendingSpeech.delete(vehicle);
      });
  }

  crash(power, source, material = 'crash') {
    this.effect(material, source, Math.max(0, Math.min(1, power / 18)));
  }
  horn(source) {
    // Autobus a trolejbus mají vlastní klakson (balík mhd), osobní auta klakson z balíku efektů.
    this.effect(source?.route ? 'horn-mhd' : 'horn', source);
  }
  bell(source) {
    this.effect('bell', source);
  }
  door(source) {
    this.effect('door', source);
  }
  splash(source) {
    this.effect('splash', source);
  }

  // Rozbité okno nebo světlo auta (E142). Víc tabulí naráz zahraje jeden zvuk.
  glassBreak(car, count, lamp) {
    if (!this.available || !car) return;
    const kind = lamp ? 'svetlo' : 'okno';
    const times = this.glassTimes.get(car) ?? {};
    const now = this.ctx.currentTime;
    if (!glassAllowed(times[kind] ?? -Infinity, now)) return;
    times[kind] = now;
    this.glassTimes.set(car, times);
    this.effect(kind, car, glassStrength(count));
  }

  // Vrak začal hořet (E142).
  ignite(car) {
    this.effect('vzplanuti', car);
  }

  uiClip(kind) {
    if (!this.available || !this.uiReady) return false;
    const entry = Object.entries(this.uiSamples.data.index.jednorazove).find(([, clip]) => clip.druh === kind);
    if (!entry) return false;
    const [name, clip] = entry;
    const { buffer, offset } = this.uiSamples.data;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.groups.rozhrani);
    source.start(this.ctx.currentTime, clip.zacatek + offset, clip.konec - clip.zacatek);
    source.onended = () => source.disconnect();
    this.lastUi = name;
  }

  coin() {
    this.uiClip('coin');
  }
  fail() {
    this.uiClip('fail');
  }
  discover() {
    this.uiClip('discover');
  }
}
