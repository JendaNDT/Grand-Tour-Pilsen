// Zvuk aut ze skutečných nahrávek: motor podle otáček, kola podle povrchu, smyk a vítr.
// Nahrávky jsou v jednom balíku public/audio/auta/auta.mp3 s časovým indexem index.json.
import { ROAD_SURFACE } from '../world/road-surfaces.js';
import { engineLevel, engineMix, estimateRpm, soundRpm } from './engine-mix.js';
import { loopSource, QuietLoop } from './loops.js';
import { soundChannel } from './sound-design.js';
import { SIREN_GAIN } from './sound-mix.js';

const BASE = `${import.meta.env?.BASE_URL || '/'}audio/auta/`;
const FALLBACK_PROFILE = 'bezny';
const MAX_ATTEMPTS = 5;

// Povaha motoru podle typu auta (src/entities/models.js).
export function carProfile(typeId) {
  if (typeId === 'sport') return 'sport';
  if (typeId === 'suv') return 'suv';
  if (typeId === 'van' || typeId === 'pickup') return 'diesel';
  return FALLBACK_PROFILE;
}

// Kodér MP3 posune začátek zvuku. Balík proto začíná impulzem v čase `expected`;
// jeho skutečná poloha v dekódovaném zvuku udává posun všech úseků.
// Za značkou je 0,25 s ticha. Hledá se jen do 0,2 s za ní, aby značku nepřehlušil první
// hlasitý úsek (kodér MP3 impulz zeslabí asi na polovinu).
export function markerOffset(data, sampleRate, expected) {
  const end = Math.min(data.length, Math.round(sampleRate * (expected + 0.2)));
  let best = 0,
    at = -1;
  for (let i = 0; i < end; i++) {
    const value = Math.abs(data[i]);
    if (value > best) {
      best = value;
      at = i;
    }
  }
  return best > 0.2 ? at / sampleRate - expected : 0;
}

// Vrstvy motoru pro profil a pohled. Chybějící profil nahradí běžné auto.
export function engineLayers(index, profile, view = 'zvenku') {
  const all = Object.entries(index.vrstvy)
    .filter(([, layer]) => layer.druh === 'motor')
    .map(([name, layer]) => ({ name, ...layer, rpm: layer.otacky, load: layer.plyn ?? 'both' }));
  for (const wanted of [profile, FALLBACK_PROFILE]) {
    const own = all.filter((layer) => layer.profil === wanted);
    if (!own.length) continue;
    const seen = own.filter((layer) => (layer.pohled ?? view) === view);
    return seen.length ? seen : own;
  }
  return [];
}

// Hlasitost vrstev pneumatik a větru. Rychlost v m/s, smyk 0–1.
export function tireMix(speed, surface, skid, braking = 0) {
  const rolling = Math.min(1, Math.max(0, speed) / 22);
  const roll = { asfalt: 0, dlazba: 0, sterk: 0 };
  const kind = surface === 'trava' ? 'sterk' : (surface ?? 'asfalt');
  roll[kind in roll ? kind : 'asfalt'] = Math.sqrt(rolling) * (kind === 'asfalt' ? 0.55 : 0.85);
  const squeal =
    speed > 1.5 ? Math.min(1, Math.max(skid, braking)) * (kind === 'asfalt' || kind === 'dlazba' ? 1 : 0.25) : 0;
  const wind = Math.min(1, (Math.max(0, speed) / 38) ** 2);
  return { roll, squeal, wind, rate: 0.85 + rolling * 0.35 };
}

// Všech pět balíků (auta, efekty, mhd, prostředí, rozhraní) sdílí jeden index.json. Stahuje se
// jednou na adresu; po chybě se zapomene, aby další pokus začal znovu.
const manifests = new Map();

export function clearManifestCache() {
  manifests.clear();
}

function loadManifest(base) {
  let pending = manifests.get(base);
  if (!pending) {
    pending = fetch(base + 'index.json').then((response) => {
      if (!response.ok) throw new Error(`Zvuky aut ${response.status}`);
      return response.json();
    });
    manifests.set(base, pending);
    pending.catch(() => {
      if (manifests.get(base) === pending) manifests.delete(base);
    });
  }
  return pending;
}

// Povrch pro nahrávky kol z kódu OpenStreetMap (E108). Hra má tři nahrávky: asfalt, dlažbu a štěrk.
// Tráva zní jako štěrk (viz tireMix), dřevěná paluba jako dlažba.
const WHEEL_SURFACE = new Map([
  [ROAD_SURFACE.asfalt, 'asfalt'],
  [ROAD_SURFACE.beton, 'asfalt'],
  [ROAD_SURFACE.dlazba, 'dlazba'],
  [ROAD_SURFACE.kostky, 'dlazba'],
  [ROAD_SURFACE.drevo, 'dlazba'],
  [ROAD_SURFACE.trava, 'trava'],
]);

export function wheelSurface(code) {
  return code === ROAD_SURFACE.neznamo ? 'asfalt' : (WHEEL_SURFACE.get(code) ?? 'sterk');
}

export class CarSamples {
  // pack: 'auta' pro hru, 'kandidati' jen pro zvukovou zkušebnu.
  constructor(ctx, base = BASE, pack = 'auta') {
    this.ctx = ctx;
    this.base = base;
    this.pack = pack;
    this.data = null;
    this.failed = false;
    this.final = false;
    this.attempts = 0;
    this.loading = null;
  }

  // Po neúspěchu zavolání load() zkusí stažení znovu; po úspěchu vrací načtená data.
  load() {
    if (this.data) return Promise.resolve(this.data);
    if (this.loading) return this.loading;
    this.failed = false;
    this.attempts++;
    this.loading = (async () => {
      const manifest = await loadManifest(this.base);
      const index = manifest[this.pack];
      if (!index) throw Object.assign(new Error(`Balík ${this.pack} chybí`), { final: true });
      const bytes = await fetch(this.base + index.soubor).then((r) => {
        if (!r.ok) throw new Error(`Zvuky aut ${r.status}`);
        return r.arrayBuffer();
      });
      const buffer = await this.ctx.decodeAudioData(bytes);
      const offset = markerOffset(buffer.getChannelData(0), buffer.sampleRate, index.znacka);
      this.data = { index, buffer, offset, sources: manifest.zdroje ?? {} };
      return this.data;
    })().catch((error) => {
      this.failed = true;
      this.final = Boolean(error?.final);
      this.loading = null;
      console.warn(`Zvukový balík ${this.pack} se nepodařilo načíst.`, error);
      return null;
    });
    return this.loading;
  }

  // Další pokus po výpadku sítě. Balík, který v indexu chybí, ani pátý neúspěšný pokus se nezkouší znovu.
  retry() {
    if (!this.failed || this.final || this.attempts >= MAX_ATTEMPTS) return false;
    this.load();
    return true;
  }

  clip(name) {
    const entry = this.data?.index.jednorazove[name];
    if (!entry) return null;
    return {
      buffer: this.data.buffer,
      offset: entry.zacatek + this.data.offset,
      duration: entry.konec - entry.zacatek,
    };
  }
}

export class SampleCarVoice {
  // own: auto, které řídí hráč. Ostatní auta mají jen dvě vrstvy motoru a žádné pneumatiky.
  // view: 'zvenku' nebo 'zevnitr'. Hra zatím používá pohled zvenku, zkušebna oba.
  // sirenData: načtený balík efektů se smyčkou sirény (druh "sirena"), effects: skupina Efekty, kam siréna
  // patří (bez ní hraje siréna přes kanál auta).
  constructor(
    ctx,
    master,
    samples,
    { typeId, own, maxRpm = 6200, view = 'zvenku', sirenData = null, trim = 1, effects = null },
  ) {
    this.channel = soundChannel(ctx, master);
    this.trim = trim;
    this.sirenData = sirenData;
    this.effects = effects;
    this.ctx = ctx;
    this.own = own;
    this.maxRpm = maxRpm;
    const { data } = samples;
    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = 0;
    this.engineBus.connect(this.channel.input);
    let layers = engineLayers(data.index, carProfile(typeId), view);
    if (!own && layers.length > 2) {
      const onLoad = layers.filter((layer) => layer.load !== 'off').sort((a, b) => a.rpm - b.rpm);
      const middle = onLoad.reduce((a, b) => (Math.abs(b.rpm - 2800) < Math.abs(a.rpm - 2800) ? b : a));
      layers = onLoad[0] === middle ? [middle] : [onLoad[0], middle];
    }
    this.engine = layers.map((layer) => loopSource(ctx, data, layer, this.engineBus));
    this.layers = layers;
    this.tires = {};
    if (own) {
      for (const [name, layer] of Object.entries(data.index.vrstvy)) {
        if (layer.druh === 'kola' || layer.druh === 'piskani' || layer.druh === 'vitr') {
          const key = layer.druh === 'kola' ? layer.povrch : layer.druh;
          if (!this.tires[key]) this.tires[key] = new QuietLoop(ctx, data, { name, ...layer }, this.channel.input);
        }
      }
    }
    this.gear = null;
    this.shiftUntil = 0;
  }

  update(state, field, ctx) {
    const t = ctx.currentTime;
    this.channel.apply(field, t, true);
    const target = (parameter, value, time = 0.06) => parameter.setTargetAtTime(value, t, time);
    const { speed = 0, power = 0, engine, siren, skid = 0, gear, surface, braking = 0, pitch = 1 } = state;
    // Při přeřazení motor na okamžik ubere plyn.
    if (Number.isFinite(gear)) {
      if (this.gear !== null && gear > 0 && this.gear > 0 && gear !== this.gear) this.shiftUntil = t + 0.16;
      this.gear = gear;
    }
    const gameRpm = Number.isFinite(state.rpm) ? state.rpm : estimateRpm(speed);
    const rpm = soundRpm(gameRpm, this.maxRpm, this.layers);
    const load = t < this.shiftUntil ? 0 : power;
    const mix = engineMix(this.layers, rpm, load);
    // Poslední cílové hodnoty pro zkoušky. Skutečné parametry se k nim blíží plynule.
    this.mix = mix;
    this.soundRpm = rpm;
    mix.forEach((entry, i) => {
      target(this.engine[i].gain.gain, entry.gain);
      target(this.engine[i].source.playbackRate, entry.rate * pitch, 0.04);
    });
    target(
      this.engineBus.gain,
      engine ? 0.5 * this.trim * engineLevel(gameRpm, load, this.maxRpm) : 0,
      engine ? 0.06 : 0.25,
    );
    if (this.own) {
      const tires = tireMix(speed, surface, skid, braking);
      this.tireLevels = tires;
      for (const kind of ['asfalt', 'dlazba', 'sterk']) {
        this.tires[kind]?.set(0.32 * tires.roll[kind], t, 0.12, tires.rate, 0.2);
      }
      this.tires.piskani?.set(0.42 * tires.squeal, t, 0.05);
      this.tires.vitr?.set(0.3 * tires.wind, t, 0.3);
    }
    if (siren && !this.siren && this.sirenData) {
      const entry = Object.entries(this.sirenData.index.vrstvy).find(([, layer]) => layer.druh === 'sirena');
      if (entry) {
        // Siréna je jeden ze zvuků skupiny Efekty, ale slyší se z místa auta jako jeho motor.
        this.sirenChannel = this.effects ? soundChannel(ctx, this.effects) : null;
        const output = this.sirenChannel?.input ?? this.channel.input;
        this.siren = new QuietLoop(ctx, this.sirenData, { name: entry[0], ...entry[1] }, output);
      }
    }
    if (this.siren) {
      this.sirenChannel?.apply(field, t, true);
      this.siren.set(siren ? SIREN_GAIN : 0, t, 0.075, pitch, 0.1);
    }
  }

  dispose() {
    for (const { source, gain } of this.engine) {
      source.stop();
      source.disconnect();
      gain.disconnect();
    }
    for (const loop of Object.values(this.tires)) loop.dispose();
    this.siren?.dispose();
    this.sirenChannel?.disconnect();
    this.engineBus.disconnect();
    this.channel.disconnect();
  }
}
