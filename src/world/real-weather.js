// Skutečné počasí v Plzni z Open-Meteo (CC BY 4.0, nekomerční použití). Hodinová data jsou v UTC.
// Čisté funkce jdou testovat bez prohlížeče; síť a úložiště dostávají zvenku.
import { conditions } from './weather.js';

export const FORECAST_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=49.7475&longitude=13.3776' +
  '&hourly=temperature_2m,weather_code&timeformat=unixtime&timezone=GMT&past_days=2&forecast_days=4';
export const STORAGE_KEY = 'plzen-pocasi-v1';
const HOUR = 3600;
const MAX_HOURS = 24 * 8;
export const REFRESH_SECONDS = 30 * 60;
export const RETRY_SECONDS = 5 * 60;
const TIMEOUT_MS = 8000;

// Kódy WMO → druhy počasí ve hře. Neznámý kód vrací null a hodina se doplní simulací.
export function kindFromWmo(code) {
  if (!Number.isInteger(code)) return null;
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95 && code <= 99) return 'storm';
  return null;
}

// Z odpovědi vybere jen platné hodiny. Odpověď ze sítě se nikdy nebere na slovo.
export function parseForecast(json) {
  const hourly = json?.hourly;
  if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(hourly.weather_code)) return null;
  const temperatures = Array.isArray(hourly.temperature_2m) ? hourly.temperature_2m : [];
  const count = Math.min(hourly.time.length, hourly.weather_code.length, MAX_HOURS);
  const hours = new Map();
  for (let i = 0; i < count; i++) {
    const time = hourly.time[i];
    const kind = kindFromWmo(hourly.weather_code[i]);
    if (!Number.isFinite(time) || time % HOUR !== 0 || !kind) continue;
    const temperature = Number.isFinite(temperatures[i]) ? Math.max(-60, Math.min(60, temperatures[i])) : null;
    hours.set(time / HOUR, { kind, temperature });
  }
  return hours.size >= 12 ? hours : null;
}

export class RealWeather {
  constructor() {
    this.hours = new Map();
    this.fetchedAt = 0;
  }

  set(hours, fetchedAt) {
    this.hours = hours;
    this.fetchedAt = fetchedAt;
  }

  get ready() {
    return this.hours.size > 0;
  }

  // Hodina číslo `hour` = zlomek epochy v UTC děleno 3600. Teplotu bez údaje odvodí z druhu počasí.
  hour(hour) {
    const entry = this.hours.get(hour);
    if (!entry) return null;
    const fallback = entry.kind === 'snow' ? -2 : entry.kind === 'storm' ? 18 : 5;
    return { kind: entry.kind, temperature: entry.temperature ?? fallback };
  }

  stale(nowSeconds) {
    return nowSeconds - this.fetchedAt > REFRESH_SECONDS;
  }

  toJSON() {
    return { fetchedAt: this.fetchedAt, hours: [...this.hours].map(([hour, e]) => [hour, e.kind, e.temperature]) };
  }

  static fromJSON(value) {
    const real = new RealWeather();
    if (!value || !Number.isFinite(value.fetchedAt) || !Array.isArray(value.hours)) return real;
    const hours = new Map();
    for (const row of value.hours.slice(0, MAX_HOURS)) {
      if (!Array.isArray(row) || !Number.isInteger(row[0]) || !(row[1] in conditions)) continue;
      hours.set(row[0], { kind: row[1], temperature: Number.isFinite(row[2]) ? row[2] : null });
    }
    if (hours.size >= 12) real.set(hours, value.fetchedAt);
    return real;
  }
}

// Stahuje a obnovuje předpověď. Nikdy nevyhazuje chybu: při výpadku hra pokračuje se simulací.
export class WeatherFeed {
  constructor(
    weather,
    { fetchImpl = globalThis.fetch?.bind(globalThis), storage = null, now = () => Date.now() } = {},
  ) {
    this.weather = weather;
    this.fetchImpl = fetchImpl;
    this.storage = storage;
    this.now = now;
    this.pending = false;
    this.failedAt = -Infinity;
    this.error = null;
    this.restore();
  }

  restore() {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return;
      const real = RealWeather.fromJSON(JSON.parse(raw));
      if (real.ready) this.weather.setReal(real);
    } catch {
      /* poškozená mezipaměť se prostě nepoužije */
    }
  }

  // Volá se každý snímek, proto je levné. Stahuje jen v režimu „skutečné“, nejvýš jednou za 30 minut.
  tick() {
    if (this.weather.mode !== 'real' || this.pending || !this.fetchImpl) return;
    const seconds = this.now() / 1000;
    const real = this.weather.real;
    if (real?.ready && !real.stale(seconds)) return;
    if (seconds - this.failedAt < RETRY_SECONDS) return;
    this.promise = this.load();
  }

  async load() {
    this.pending = true;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
    try {
      const response = await this.fetchImpl(FORECAST_URL, { signal: controller?.signal, credentials: 'omit' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const hours = parseForecast(await response.json());
      if (!hours) throw new Error('neplatná data');
      const real = new RealWeather();
      real.set(hours, this.now() / 1000);
      this.weather.setReal(real);
      this.error = null;
      try {
        this.storage?.setItem(STORAGE_KEY, JSON.stringify(real));
      } catch {
        /* plné úložiště nevadí */
      }
    } catch (error) {
      this.failedAt = this.now() / 1000;
      this.error = String(error?.message ?? error);
    } finally {
      if (timer) clearTimeout(timer);
      this.pending = false;
    }
  }
}
