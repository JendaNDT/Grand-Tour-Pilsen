import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Weather, resolveWeatherMode } from '../src/world/weather.js';
import {
  FORECAST_URL,
  REFRESH_SECONDS,
  RETRY_SECONDS,
  RealWeather,
  STORAGE_KEY,
  WeatherFeed,
  kindFromWmo,
  parseForecast,
} from '../src/world/real-weather.js';
import { pragueLocalToEpoch } from '../src/game/clock.js';

const utc = (iso) => Date.parse(`${iso}Z`) / 1000;

// Odpověď ve tvaru Open-Meteo: `hours` jsou dvojice [UTC čas ISO, kód WMO, teplota].
function forecast(start, count, code, temperature = 0) {
  const time = [],
    weather_code = [],
    temperature_2m = [];
  for (let i = 0; i < count; i++) {
    time.push(utc(start) + i * 3600);
    weather_code.push(code);
    temperature_2m.push(temperature);
  }
  return { hourly: { time, weather_code, temperature_2m } };
}

test('kódy WMO se převádějí na druhy počasí ve hře', () => {
  const expected = {
    0: 'clear',
    1: 'clear',
    2: 'partly',
    3: 'cloudy',
    45: 'fog',
    48: 'fog',
    51: 'rain',
    61: 'rain',
    67: 'rain',
    80: 'rain',
    82: 'rain',
    71: 'snow',
    73: 'snow',
    77: 'snow',
    85: 'snow',
    86: 'snow',
    95: 'storm',
    99: 'storm',
  };
  for (const [code, kind] of Object.entries(expected)) assert.equal(kindFromWmo(Number(code)), kind, `kód ${code}`);
  for (const code of [4, 44, 70, 78, 100, -1, 1.5, '71', null, undefined, NaN]) assert.equal(kindFromWmo(code), null);
});

test('pražský místní čas se převádí na UTC v zimě, v létě i při změně času', () => {
  assert.equal(pragueLocalToEpoch(utc('2026-12-09T12:00:00')), utc('2026-12-09T11:00:00'));
  assert.equal(pragueLocalToEpoch(utc('2026-07-01T12:00:00')), utc('2026-07-01T10:00:00'));
  assert.equal(pragueLocalToEpoch(utc('2026-03-29T01:30:00')), utc('2026-03-29T00:30:00'));
  assert.equal(pragueLocalToEpoch(utc('2026-03-29T03:30:00')), utc('2026-03-29T01:30:00'));
  assert.equal(pragueLocalToEpoch(utc('2026-10-25T01:30:00')), utc('2026-10-24T23:30:00'));
  assert.equal(pragueLocalToEpoch(utc('2026-10-25T03:30:00')), utc('2026-10-25T02:30:00'));
});

test('odpověď ze sítě se ověřuje a vadné hodiny se zahodí', () => {
  assert.equal(parseForecast(null), null);
  assert.equal(parseForecast({}), null);
  assert.equal(parseForecast({ hourly: { time: 'x', weather_code: [] } }), null);
  assert.equal(parseForecast(forecast('2026-12-09T00:00:00', 6, 71)), null, 'méně než 12 hodin je málo');
  const good = parseForecast(forecast('2026-12-09T00:00:00', 24, 71, -2));
  assert.equal(good.size, 24);
  const raw = forecast('2026-12-09T00:00:00', 24, 71, 1000);
  raw.hourly.weather_code[3] = 999;
  raw.hourly.time[4] = utc('2026-12-09T04:00:00') + 17;
  raw.hourly.temperature_2m[5] = 'teplo';
  const parsed = parseForecast(raw);
  assert.equal(parsed.size, 22, 'neznámý kód a neceločíselná hodina odpadnou');
  assert.equal(parsed.get(utc('2026-12-09T06:00:00') / 3600).temperature, 60, 'teplota se omezí');
  assert.equal(parsed.get(utc('2026-12-09T05:00:00') / 3600).temperature, null);
});

test('mezipaměť přežije převod do JSON a poškozená data se zahodí', () => {
  const real = new RealWeather();
  real.set(parseForecast(forecast('2026-12-09T00:00:00', 24, 73, -3)), 1234);
  const again = RealWeather.fromJSON(JSON.parse(JSON.stringify(real)));
  assert.equal(again.fetchedAt, 1234);
  assert.deepEqual(again.hour(utc('2026-12-09T10:00:00') / 3600), { kind: 'snow', temperature: -3 });
  for (const bad of [null, 7, {}, { fetchedAt: 'x', hours: [] }, { fetchedAt: 1, hours: [[1, 'nic', 2]] }]) {
    assert.equal(RealWeather.fromJSON(bad).ready, false);
  }
});

test('sněžení z předpovědi se do hry dostane ve správnou místní hodinu', () => {
  const weather = new Weather();
  const hours = parseForecast(forecast('2026-12-08T00:00:00', 96, 3, 1));
  const snowHour = utc('2026-12-09T11:00:00') / 3600; // 11:00 UTC = 12:00 v Plzni
  hours.set(snowHour, { kind: 'snow', temperature: -1 });
  hours.set(snowHour + 1, { kind: 'snow', temperature: -1 });
  const real = new RealWeather();
  real.set(hours, 0);
  weather.setReal(real);
  weather.mode = 'real';

  weather.update(utc('2026-12-09T12:30:00')); // místní čas 12:30, hra ho vede jako „UTC“
  assert.equal(weather.kind, 'snow');
  assert.ok(weather.flakes > 0.8);
  assert.equal(weather.realActive, true);
  assert.match(weather.describe(), /^Skutečné počasí v Plzni: sněžení, -1 °C$/);

  weather.update(utc('2026-12-09T11:30:00')); // místní 11:30 je ještě v hodině s kódem 3
  assert.equal(weather.kind, 'cloudy');
  assert.equal(weather.flakes, 0);
});

test('sníh na zemi vychází ze skutečné historie sněžení', () => {
  const weather = new Weather();
  const hours = new Map();
  for (let h = utc('2026-12-07T00:00:00') / 3600; h < utc('2026-12-11T00:00:00') / 3600; h++) {
    const snowing = h >= utc('2026-12-08T22:00:00') / 3600 && h < utc('2026-12-09T08:00:00') / 3600;
    hours.set(h, { kind: snowing ? 'snow' : 'cloudy', temperature: -2 });
  }
  const real = new RealWeather();
  real.set(hours, 0);
  weather.setReal(real);
  weather.mode = 'real';
  weather.update(utc('2026-12-09T12:00:00'));
  assert.ok(weather.snow > 0.3, `po noci se sněžením leží sníh, má ${weather.snow}`);
  weather.update(utc('2026-12-08T20:00:00'));
  assert.ok(weather.snow < 0.01, 'před sněžením neleží');
});

test('mimo pokrytí předpovědi i bez dat platí simulace', () => {
  const weather = new Weather();
  weather.mode = 'real';
  const time = utc('2026-12-09T12:00:00');
  weather.update(time);
  assert.equal(weather.realActive, false);
  assert.match(weather.describe(), /načítá/);
  const real = new RealWeather();
  real.set(parseForecast(forecast('2026-12-08T00:00:00', 48, 71, -2)), 0);
  weather.setReal(real);
  weather.update(utc('2027-03-01T12:00:00'));
  assert.equal(weather.realActive, false);
  assert.match(weather.describe(), /nepokrývá/);
  const simulated = new Weather();
  simulated.update(utc('2027-03-01T12:00:00'));
  assert.equal(weather.kind, simulated.kind, 'mimo pokrytí vychází stejné počasí jako v simulaci');
});

test('změna režimu zahodí vypočtené bloky a vynucené počasí má přednost', () => {
  const weather = new Weather('rain');
  weather.mode = 'real';
  weather.update(utc('2026-12-09T12:00:00'));
  assert.equal(weather.kind, 'rain');
  weather.mode = 'nesmysl';
  assert.equal(weather.mode, 'variable');
  const real = new RealWeather();
  real.set(parseForecast(forecast('2026-12-08T00:00:00', 96, 71, -2)), 0);
  const free = new Weather();
  free.setReal(real);
  free.mode = 'real';
  free.update(utc('2026-12-09T12:00:00'));
  assert.equal(free.kind, 'snow');
  free.mode = 'variable';
  free.update(utc('2026-12-09T12:00:00'));
  assert.equal(free.realActive, false);
});

test('uložený režim počasí: stará uložení přejdou na skutečné počasí', () => {
  assert.equal(resolveWeatherMode('variable', undefined), 'real');
  assert.equal(resolveWeatherMode(undefined, undefined), 'real');
  assert.equal(resolveWeatherMode('clear', undefined), 'clear');
  assert.equal(resolveWeatherMode('variable', 2), 'variable');
  assert.equal(resolveWeatherMode('real', 2), 'real');
  assert.equal(resolveWeatherMode('clear', 2), 'clear');
  assert.equal(resolveWeatherMode('nesmysl', 2), 'real');
  assert.equal(resolveWeatherMode(42, 2), 'real');
});

function makeFeed({ mode = 'real', response, storage = null, start = 1_000_000 } = {}) {
  const weather = new Weather();
  weather.mode = mode;
  const clock = { now: start * 1000 };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const value = typeof response === 'function' ? response(calls.length) : response;
    if (value instanceof Error) throw value;
    return value;
  };
  const feed = new WeatherFeed(weather, { fetchImpl, storage, now: () => clock.now });
  return { weather, feed, clock, calls };
}
const ok = (json) => ({ ok: true, status: 200, json: async () => json });

test('stahování: úspěch uloží data a zapíše mezipaměť', async () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const { weather, feed, calls } = makeFeed({ response: ok(forecast('2026-12-08T00:00:00', 96, 71, -2)), storage });
  feed.tick();
  await feed.promise;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, FORECAST_URL);
  assert.equal(calls[0].options.credentials, 'omit');
  assert.ok(weather.real.ready);
  assert.equal(feed.error, null);
  assert.ok(store.has(STORAGE_KEY));
  const second = new Weather();
  new WeatherFeed(second, { fetchImpl: null, storage });
  assert.ok(second.real.ready, 'nová hra použije uloženou předpověď hned');
});

test('stahování: dotaz neobsahuje nic o hráči a míří na Plzeň', () => {
  const url = new URL(FORECAST_URL);
  assert.equal(url.host, 'api.open-meteo.com');
  assert.equal(url.searchParams.get('latitude'), '49.7475');
  assert.equal(url.searchParams.get('longitude'), '13.3776');
  assert.deepEqual([...url.searchParams.keys()].sort(), [
    'forecast_days',
    'hourly',
    'latitude',
    'longitude',
    'past_days',
    'timeformat',
    'timezone',
  ]);
});

test('stahování: mimo režim „skutečné“ se na síť nesahá', async () => {
  for (const mode of ['variable', 'clear']) {
    const { feed, calls } = makeFeed({ mode, response: ok({}) });
    feed.tick();
    assert.equal(feed.pending, false);
    assert.equal(calls.length, 0);
  }
});

test('stahování: výpadek se zkusí znovu nejdřív za pět minut a hra nespadne', async () => {
  const { weather, feed, clock, calls } = makeFeed({
    response: (n) => (n < 3 ? new Error('síť nejde') : ok(forecast('2026-12-08T00:00:00', 96, 71, -2))),
  });
  feed.tick();
  await feed.promise;
  assert.equal(calls.length, 1);
  assert.match(feed.error, /síť nejde/);
  assert.equal(weather.real, null);
  clock.now += (RETRY_SECONDS - 10) * 1000;
  feed.tick();
  assert.equal(calls.length, 1, 'před uplynutím pěti minut se nezkouší');
  clock.now += 20 * 1000;
  feed.tick();
  await feed.promise;
  assert.equal(calls.length, 2);
  clock.now += (RETRY_SECONDS + 1) * 1000;
  feed.tick();
  await feed.promise;
  assert.equal(calls.length, 3);
  assert.ok(weather.real.ready);
  assert.equal(feed.error, null);
});

test('stahování: chybná odpověď a stav HTTP se berou jako výpadek', async () => {
  for (const response of [
    { ok: false, status: 429, json: async () => ({}) },
    ok({ hourly: { time: [1], weather_code: [71] } }),
    { ok: true, status: 200, json: async () => Promise.reject(new SyntaxError('špatný JSON')) },
  ]) {
    const { weather, feed } = makeFeed({ response });
    feed.tick();
    await feed.promise;
    assert.ok(feed.error, 'chyba se zaznamená');
    assert.equal(weather.real, null);
  }
});

test('stahování: čerstvá data se neobnovují, stará po třiceti minutách ano', async () => {
  const { feed, clock, calls } = makeFeed({ response: ok(forecast('2026-12-08T00:00:00', 96, 71, -2)) });
  feed.tick();
  await feed.promise;
  clock.now += (REFRESH_SECONDS - 60) * 1000;
  feed.tick();
  assert.equal(calls.length, 1);
  clock.now += 120 * 1000;
  feed.tick();
  await feed.promise;
  assert.equal(calls.length, 2);
});

test('stahování: současně běží nejvýš jeden dotaz', async () => {
  const { feed, calls } = makeFeed({ response: ok(forecast('2026-12-08T00:00:00', 96, 71, -2)) });
  feed.tick();
  feed.tick();
  feed.tick();
  await feed.promise;
  assert.equal(calls.length, 1);
});
