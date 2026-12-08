// Smyčky z nahraných balíků (auta, prostředí). Vrstva `layer` má začátek a konec v sekundách balíku,
// `data.offset` je posun kodéru MP3 (viz markerOffset v car-sound.js).

// Po této době ticha se smyčka zastaví. Hlasitost klesá s časovou konstantou nejvýš 0,6 s, takže
// za 4 s je pod −60 dB a zastavení není slyšet.
export const IDLE_STOP = 4;
// Nejnižší hlasitost, kterou smyčka potřebuje běžet.
export const AUDIBLE = 0.001;

let phase = 0;

// Spustí smyčku s nulovou hlasitostí. Každá začne jinde (řada se zlatým řezem), aby dvě stejná auta
// nezněla jako ozvěna.
export function loopSource(ctx, data, layer, output) {
  const source = ctx.createBufferSource();
  source.buffer = data.buffer;
  source.loop = true;
  source.loopStart = layer.zacatek + data.offset;
  source.loopEnd = layer.konec + data.offset;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  source.connect(gain).connect(output);
  phase = (phase + 0.618034) % 1;
  source.start(0, source.loopStart + phase * (layer.konec - layer.zacatek));
  return { source, gain, layer };
}

// Smyčka, která běží jen tehdy, když je slyšet: spustí se při první slyšitelné hlasitosti a po
// IDLE_STOP sekundách ticha se zastaví. Neslyšná smyčka by jinak zbytečně zatěžovala zvukové vlákno.
export class QuietLoop {
  constructor(ctx, data, layer, output) {
    this.ctx = ctx;
    this.data = data;
    this.layer = layer;
    this.output = output;
    this.voice = null;
    this.quietSince = null;
  }

  get running() {
    return this.voice !== null;
  }

  // level: cílová hlasitost, t: čas zvukového kontextu, gainTime: časová konstanta změny hlasitosti,
  // rate a rateTime: rychlost přehrávání (bez rate zůstává 1).
  set(level, t, gainTime = 0.1, rate, rateTime = 0.1) {
    if (level > AUDIBLE) {
      this.quietSince = null;
      this.voice ??= loopSource(this.ctx, this.data, this.layer, this.output);
    } else if (this.voice) {
      this.quietSince ??= t;
      if (t - this.quietSince >= IDLE_STOP) {
        this.stop();
        return;
      }
    } else {
      return;
    }
    this.voice.gain.gain.setTargetAtTime(Math.max(0, level), t, gainTime);
    if (rate !== undefined) this.voice.source.playbackRate.setTargetAtTime(rate, t, rateTime);
  }

  stop() {
    if (!this.voice) return;
    const { source, gain } = this.voice;
    source.stop();
    source.disconnect();
    gain.disconnect();
    this.voice = null;
    this.quietSince = null;
  }

  dispose() {
    this.stop();
  }
}
