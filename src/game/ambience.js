// Prostředí z nahrávek (balík `prostredi`), ozvěna v tunelu a změna tónu při míjení.
// Výpočty jsou čisté funkce testovatelné v Node, třídy jen zapojují uzly Web Audio.
import { loopSource, QuietLoop } from './loops.js';
import { soundChannel } from './sound-design.js';

const SOUND_SPEED = 343;

// Dopplerův jev: zdroj, který se vzdaluje (radiální rychlost > 0), zní hlouběji. Změna je
// omezená, aby rychlé auto nebo chyba měření (přeskok polohy) nezněly nepřirozeně.
export function dopplerFactor(radialSpeed, limit = 0.12) {
  if (!Number.isFinite(radialSpeed)) return 1;
  const factor = SOUND_SPEED / (SOUND_SPEED + radialSpeed);
  return Math.min(1 + limit, Math.max(1 - limit, factor));
}

// Radiální rychlost ze dvou vzdáleností a času mezi nimi. Příliš krátký interval nic neříká.
export function radialSpeed(previous, current, seconds) {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || !(seconds >= 0.02)) return 0;
  return (current - previous) / seconds;
}

// Odezva tunelu pro ozvěnu: první odrazy od stěn a doznívání šumu, levý a pravý kanál
// se liší. Deterministická (bez náhody prohlížeče), aby se dala ověřit v Node.
export function tunnelImpulse(sampleRate, seconds = 1.8, decay = 0.55, seed = 7919) {
  const length = Math.max(1, Math.round(sampleRate * seconds));
  const channels = [new Float32Array(length), new Float32Array(length)];
  let state = seed;
  const random = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 1073741824 - 1;
  };
  // Doba doznění −60 dB = `decay` s, tedy obálka 10^(−3 t / decay).
  for (let i = 0; i < length; i++) {
    const envelope = 10 ** ((-3 * i) / (sampleRate * decay));
    channels[0][i] = random() * envelope;
    channels[1][i] = random() * envelope;
  }
  // Ozvěny od stěn tunelu po 23 a 41 ms (stěny asi 4 a 7 m daleko), střídavě vlevo a vpravo.
  for (const [ms, gain, channel] of [
    [23, 0.6, 0],
    [29, 0.55, 1],
    [41, 0.42, 0],
    [52, 0.38, 1],
    [83, 0.25, 0],
    [97, 0.22, 1],
  ]) {
    const index = Math.round((ms / 1000) * sampleRate);
    if (index < length) channels[channel][index] += gain;
  }
  return channels;
}

// Síla ozvěny podle toho, zda je posluchač v tunelu. Ve vozidle je ozvěna slabší.
export function echoLevel(listener) {
  if (!listener?.tube) return 0;
  return listener.cabin ? 0.16 : 0.3;
}

const CITY_DAY = 0.09;
const CITY_NIGHT = 0.055;

function clamp01(value) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

// Hlasitost podkladu města a deště. night 0–1 (den–noc), rain 0–1. V tunelu je město téměř
// neslyšné a déšť zmizí, v kabině vozidla je obojí tlumené.
export function ambienceMix({ night = 0, rain = 0, tube = false, cabin = false } = {}) {
  const n = clamp01(night),
    r = clamp01(rain);
  const place = tube ? 0.12 : cabin ? 0.5 : 1;
  // Prolínání se stálým výkonem, aby přechod večer nezeslábl.
  // Město je jen tichý podklad pod zvuky s místem (řeka, auta). Noc je asi o 4 dB tišší než den.
  const city = { den: Math.cos((n * Math.PI) / 2) * CITY_DAY, noc: Math.sin((n * Math.PI) / 2) * CITY_NIGHT };
  // Silný déšť město přehluší.
  const masked = 1 - 0.5 * r;
  const wet = tube ? 0 : place;
  return {
    'mesto-den': city.den * place * masked,
    'mesto-noc': city.noc * place * masked,
    // Slabý déšť nastoupí rychle a se sílícím deštěm přejde do silného.
    'dest-slaby': Math.min(1, r * 4) * Math.cos((r * Math.PI) / 2) * 0.5 * wet,
    'dest-silny': Math.sin((r * Math.PI) / 2) * 0.6 * wet,
  };
}

// Smyčky prostředí, které nemají místo ve světě (město, déšť). Hlasitost sleduje `ambienceMix`, aby
// přechody mezi dnem, nocí a deštěm byly plynulé. Neslyšná smyčka (déšť za sucha, město v opačné
// denní době) se po několika sekundách zastaví a při dalším nárůstu hlasitosti znovu rozběhne.
export class AmbienceVoice {
  constructor(ctx, master, samples) {
    const { data } = samples;
    this.gain = ctx.createGain();
    this.gain.connect(master);
    this.layers = new Map();
    for (const [name, layer] of Object.entries(data.index.vrstvy)) {
      if (!['mesto-den', 'mesto-noc', 'dest-slaby', 'dest-silny'].includes(layer.druh)) continue;
      if (!this.layers.has(layer.druh))
        this.layers.set(layer.druh, new QuietLoop(ctx, data, { name, ...layer }, this.gain));
    }
  }

  update(mix, t) {
    this.mix = mix;
    for (const [kind, loop] of this.layers) loop.set(mix[kind] ?? 0, t, 0.6);
  }

  dispose() {
    for (const loop of this.layers.values()) loop.dispose();
    this.gain.disconnect();
  }
}

// Zvuky s místem ve světě z nahrávek: řeka, jez, vrtulník, kovárna a oheň vraku (balík `niceni`, E142).
// `druh` vrstvy odpovídá druhu zvuku ve hře (water, weir, rotor, forge, fire); kovárna může mít víc
// vrstev (buchar a vodní kolo).
export const PLACE_KINDS = {
  water: 'reka',
  weir: 'jez',
  rotor: 'vrtulnik',
  forge: 'kovarna',
  fire: 'ohen',
  scrape: 'skripani',
  grind: 'drhnuti',
};
// Jak rychle smyčka sleduje změnu hlasitosti (s). Dření plechu začíná a končí rychle (E143).
const PLACE_SMOOTH = { scrape: 0.04, grind: 0.05 };

export function placeLayers(index, kind) {
  const druh = PLACE_KINDS[kind];
  return Object.entries(index?.vrstvy ?? {})
    .filter(([, layer]) => layer.druh === druh)
    .map(([name, layer]) => ({ name, ...layer }));
}

// Hlasitost a výška smyček místa. Vrtulník podle výkonu rotoru, ostatní podle síly zdroje.
// Skřípění a drhnutí plechu se rychlejším dřením zvýší (E143).
export function placeMix(kind, layers, power = 1, pitch = 1) {
  const p = clamp01(power);
  return layers.map(() => {
    if (kind === 'rotor') return { gain: 0.3 + 0.7 * p, rate: (0.85 + 0.2 * p) * pitch };
    if (kind === 'water') return { gain: 0.35 + 0.65 * p, rate: pitch };
    if (kind === 'scrape') return { gain: p, rate: (0.8 + 0.4 * p) * pitch };
    if (kind === 'grind') return { gain: p, rate: (0.85 + 0.3 * p) * pitch };
    return { gain: p, rate: pitch };
  });
}

export class SampleLoopVoice {
  constructor(ctx, master, samples, kind) {
    this.channel = soundChannel(ctx, master);
    this.kind = kind;
    const { data } = samples;
    this.layers = placeLayers(data.index, kind);
    this.voices = this.layers.map((layer) => loopSource(ctx, data, layer, this.channel.input));
  }

  update(state, field, ctx) {
    const t = ctx.currentTime;
    this.channel.apply(field, t, true);
    this.mix = placeMix(this.kind, this.layers, state.power, state.pitch ?? 1);
    this.mix.forEach((entry, i) => {
      this.voices[i].gain.gain.setTargetAtTime(0.5 * entry.gain, t, PLACE_SMOOTH[this.kind] ?? 0.2);
      this.voices[i].source.playbackRate.setTargetAtTime(entry.rate, t, 0.15);
    });
  }

  dispose() {
    for (const { source, gain } of this.voices) {
      source.stop();
      source.disconnect();
      gain.disconnect();
    }
    this.channel.disconnect();
  }
}

// Jeden společný dozvuk pro celou hru: vstup je hlavní hlasitost, výstup jde za ni.
export class TunnelEcho {
  constructor(ctx, input, output) {
    const [left, right] = tunnelImpulse(ctx.sampleRate);
    const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
    buffer.copyToChannel(left, 0);
    buffer.copyToChannel(right, 1);
    this.convolver = ctx.createConvolver();
    this.convolver.normalize = true;
    this.convolver.buffer = buffer;
    this.send = ctx.createGain();
    this.send.gain.value = 0;
    input.connect(this.send).connect(this.convolver).connect(output);
    this.level = 0;
  }

  update(level, t) {
    this.level = level;
    this.send.gain.setTargetAtTime(level, t, 0.25);
  }

  dispose() {
    this.send.disconnect();
    this.convolver.disconnect();
  }
}
