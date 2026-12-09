// Režim „variable“ je simulace podle měsíčních vah pro západní Čechy (nejde o předpověď). Režim „real“ bere
// hodiny z předpovědi pro Plzeň (real-weather.js) a tam, kde ji nemá, spadne zpět na simulaci.
import { clamp01 } from '../util/math.js';
import { pragueLocalToEpoch } from '../game/clock.js';

const months = [
  // průměrná teplota, podíl srážkových, mlhavých a zatažených úseků
  [-1, 0.26, 0.16, 0.32],
  [0, 0.23, 0.12, 0.31],
  [4, 0.2, 0.1, 0.28],
  [9, 0.22, 0.06, 0.23],
  [13, 0.27, 0.04, 0.2],
  [17, 0.28, 0.04, 0.18],
  [19, 0.27, 0.03, 0.16],
  [18, 0.24, 0.04, 0.16],
  [14, 0.22, 0.08, 0.2],
  [9, 0.22, 0.15, 0.25],
  [4, 0.25, 0.17, 0.31],
  [0, 0.26, 0.16, 0.32],
];
export const conditions = {
  clear: [0.08, 0, 0, 0],
  partly: [0.41, 0, 0, 0],
  cloudy: [0.9, 0, 0, 0],
  rain: [0.93, 0.78, 0, 0.22],
  storm: [1, 1, 0, 0.37],
  fog: [0.64, 0, 0, 1],
  snow: [0.94, 0, 0.9, 0.36],
};
const blockSeconds = 3 * 3600,
  realBlockSeconds = 3600,
  realTransition = 900,
  stepSeconds = 300;
export const WEATHER_MODES = ['real', 'variable', 'clear'];

// Režim z uložené hry. Uložení bez značky `weatherModeV` je z doby před E132, kdy „variable“ byla jediná
// jiná možnost než „clear“ a nikdo ji nevybíral vědomě, takže přejde na skutečné počasí.
export function resolveWeatherMode(saved, version) {
  if (version === 2 && WEATHER_MODES.includes(saved)) return saved;
  return saved === 'clear' ? 'clear' : 'real';
}
const mix = (a, b, t) => a + (b - a) * t;

function random(id, salt) {
  let h = Math.imul(id ^ salt, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function weatherBlock(id) {
  const day = Math.floor(id / 8);
  const [mean, precip, fog, overcast] = months[new Date(day * 86400000).getUTCMonth()];
  const temperature = mean + (random(day, 671) - 0.5) * 11;
  const roll = random(id, 827);
  let kind;
  if (roll < precip) {
    if (temperature < 1) kind = 'snow';
    else kind = temperature > 15 && random(id, 917) < 0.21 ? 'storm' : 'rain';
  } else if (roll < precip + fog) kind = 'fog';
  else if (roll < precip + fog + overcast) kind = 'cloudy';
  else kind = random(id, 531) < 0.49 ? 'clear' : 'partly';
  return { kind, temperature, transition: 600 + 1200 * random(id, 5318) };
}

function atmosphere(time, get, length = blockSeconds) {
  const id = Math.floor(time / length),
    current = get(id),
    previous = get(id - 1);
  const t = clamp01((time - id * length) / current.transition);
  const fraction = t * t * (3 - 2 * t);
  const a = conditions[previous.kind],
    b = conditions[current.kind];
  return {
    kind: fraction < 0.5 ? previous.kind : current.kind,
    cloud: mix(a[0], b[0], fraction),
    rain: mix(a[1], b[1], fraction),
    flakes: mix(a[2], b[2], fraction),
    fog: mix(a[3], b[3], fraction),
    temperature: mix(previous.temperature, current.temperature, fraction),
  };
}

export class Weather {
  constructor(forced = null) {
    this.forced = Object.hasOwn(conditions, forced) ? forced : null;
    this._mode = 'variable';
    this.real = null;
    this.realActive = false;
    this.wet = this.snow = 0;
    this.blocks = new Map();
    this.waterSamples = new Map();
    this.getBlock = (id) => {
      if (!this.blocks.has(id)) {
        const block = this._mode === 'real' ? this.realBlock(id) : weatherBlock(id);
        if (this.forced) {
          block.kind = this.forced;
          if (this.forced === 'snow') block.temperature = -3;
        }
        this.blocks.set(id, block);
      }
      return this.blocks.get(id);
    };
  }

  get mode() {
    return this._mode;
  }

  // Změna režimu zahodí vypočtené bloky, protože mají jinou délku i zdroj.
  set mode(value) {
    const mode = WEATHER_MODES.includes(value) ? value : 'variable';
    if (mode === this._mode) return;
    this._mode = mode;
    this.resetCache();
  }

  setReal(real) {
    this.real = real;
    this.resetCache();
  }

  resetCache() {
    this.blocks.clear();
    this.waterSamples.clear();
  }

  // Hodinový blok z předpovědi, nebo simulovaný blok pro hodiny, které předpověď nepokrývá.
  realBlock(id) {
    const hour = this.real?.hour(pragueLocalToEpoch(id * realBlockSeconds) / 3600);
    if (hour) return { ...hour, transition: realTransition, real: true };
    return weatherBlock(Math.floor((id * realBlockSeconds) / blockSeconds));
  }

  // Popis pro Nastavení: co hra právě ukazuje a odkud to je.
  describe() {
    if (this._mode === 'clear') return 'Vždy jasno';
    if (this._mode === 'variable') return 'Simulované počasí';
    if (!this.realActive)
      return this.real?.ready
        ? 'Předpověď nepokrývá tuto chvíli, platí simulace'
        : 'Počasí se načítá, zatím platí simulace';
    const names = {
      clear: 'jasno',
      partly: 'polojasno',
      cloudy: 'zataženo',
      rain: 'déšť',
      storm: 'bouřka',
      fog: 'mlha',
      snow: 'sněžení',
    };
    const t = Math.round(this.temperature);
    return `Skutečné počasí v Plzni: ${names[this.kind] ?? this.kind}, ${t} °C`;
  }

  // Voda vyschne do šesti hodin. Stopy sněžení lze dohledat do druhého dne.
  surfaceAtStep(step) {
    if (this.waterSamples.has(step)) return this.waterSamples.get(step);
    let wet = 0,
      snow = 0;
    for (let back = 288; back > 0; back--) {
      const state = atmosphere(
        (step - back + 0.5) * stepSeconds,
        this.getBlock,
        this._mode === 'real' ? realBlockSeconds : blockSeconds,
      );
      wet = clamp01(wet + state.rain * 0.18 - (1 - state.rain) * (0.014 + Math.max(0, state.temperature) * 0.001));
      snow = clamp01(
        snow + state.flakes * 0.057 - (1 - state.flakes) * (0.004 + Math.max(0, state.temperature) * 0.006),
      );
    }
    const sample = { wet, snow };
    this.waterSamples.set(step, sample);
    return sample;
  }

  update(time) {
    if (this.mode === 'clear') {
      Object.assign(this, { kind: 'clear', cloud: 0.08, rain: 0, flakes: 0, fog: 0, wet: 0, snow: 0 });
      return;
    }
    if (this.blocks.size > 120) this.blocks.clear();
    if (this.waterSamples.size > 32) this.waterSamples.clear();
    const length = this._mode === 'real' ? realBlockSeconds : blockSeconds;
    Object.assign(this, atmosphere(time, this.getBlock, length));
    this.realActive = this._mode === 'real' && this.getBlock(Math.floor(time / length)).real === true;
    const step = Math.floor(time / stepSeconds);
    const a = this.surfaceAtStep(step),
      b = this.surfaceAtStep(step + 1);
    const t = time / stepSeconds - step;
    this.wet = mix(a.wet, b.wet, t);
    this.snow = mix(a.snow, b.snow, t);
  }

  surfaceGrip(x, z) {
    // Místní materiál (asfalt, dlažba, hlína) zůstává součástí dotazu světa.
    return mix(mix(1, 0.7, this.wet), 0.35, this.snow);
  }
}
