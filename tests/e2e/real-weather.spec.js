import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

const hour = 3600;
const start = Date.parse('2026-12-07T00:00:00Z') / 1000;

// Podvržená odpověď Open-Meteo: čtyři dny, ve čtvrtek 10. 12. 2026 od 08:00 do 14:00 UTC sněží.
function forecast() {
  const time = [],
    weather_code = [],
    temperature_2m = [];
  for (let i = 0; i < 96; i++) {
    const t = start + i * hour;
    const snowing = t >= Date.parse('2026-12-10T08:00:00Z') / 1000 && t < Date.parse('2026-12-10T14:00:00Z') / 1000;
    time.push(t);
    weather_code.push(snowing ? 73 : 3);
    temperature_2m.push(snowing ? -2 : 1);
  }
  return { hourly: { time, weather_code, temperature_2m } };
}

// 10. 12. 2026 ve 12:30 v Plzni (11:30 UTC) sněží; v adrese je `weather` prázdné, aby ho nepřebila zkouška.
const url = (extra = '') =>
  gameUrl(`/?debug&realweather=1&quality=low&view=300&adapt=0&date=2026-12-10&hour=12.5${extra}`, { weather: null });

test('E132 – skutečné počasí: sněžení z předpovědi se projeví ve hře i v Nastavení @webgpu @zaklad', async ({
  page,
}) => {
  let requests = 0;
  await page.route('**/api.open-meteo.com/**', (route) => {
    requests++;
    return route.fulfill({ json: forecast(), headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto(url());
  await waitForGame(page);
  await expect.poll(() => page.evaluate(() => __game.weather.realActive)).toBe(true);
  const state = await page.evaluate(() => {
    const { weather } = __game;
    return { mode: weather.mode, kind: weather.kind, flakes: weather.flakes, grip: __game.tireSurface(0, 0) };
  });
  expect(state.mode).toBe('real');
  expect(state.kind).toBe('snow');
  expect(state.flakes).toBeGreaterThan(0.8);
  expect(state.grip).toBeLessThan(0.9);
  expect(requests).toBe(1);
  await expect(page.locator('#weather-mode')).toHaveValue('real');
  await expect(page.locator('#weather-status')).toHaveText('Skutečné počasí v Plzni: sněžení, -2 °C');
  const url0 = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name));
  expect(url0.filter((name) => name.includes('open-meteo')).every((name) => !/key|token/i.test(name))).toBe(true);
});

test('E132 – skutečné počasí: výpadek sítě hru nezastaví a Nastavení to řekne @webgpu @zaklad', async ({ page }) => {
  await page.route('**/api.open-meteo.com/**', (route) => route.abort());
  await page.goto(url());
  await waitForGame(page);
  await expect.poll(() => page.evaluate(() => __game.weatherFeed.error)).not.toBeNull();
  await expect(page.locator('#weather-status')).toHaveText('Předpověď se nepodařilo načíst, platí simulace');
  expect(await page.evaluate(() => [__game.weather.realActive, __game.weather.kind.length > 0])).toEqual([false, true]);
});

test('E132 – skutečné počasí: přepnutí na simulaci a jasno a uložení volby @webgpu @zaklad', async ({ page }) => {
  await page.route('**/api.open-meteo.com/**', (route) =>
    route.fulfill({ json: forecast(), headers: { 'access-control-allow-origin': '*' } }),
  );
  await page.goto(url());
  await waitForGame(page);
  await expect.poll(() => page.evaluate(() => __game.weather.kind)).toBe('snow');
  // Nastavení je při zkoušce zavřené, takže volbu přepneme přímo jako ve zkoušce E24 (`selectOption` by čekal na viditelnost).
  await page.evaluate(() => {
    const setting = document.getElementById('weather-mode');
    setting.value = 'clear';
    setting.dispatchEvent(new Event('change'));
  });
  await expect.poll(() => page.evaluate(() => __game.weather.kind)).toBe('clear');
  await expect(page.locator('#weather-status')).toHaveText('Vždy jasno');
  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#weather-mode')).toHaveValue('clear');
});

test('E132 – zkoušky v ladicím režimu bez ?realweather nesahají na síť @webgpu @zaklad', async ({ page }) => {
  let requests = 0;
  await page.route('**/api.open-meteo.com/**', (route) => {
    requests++;
    return route.abort();
  });
  await page.goto(gameUrl('/?debug&quality=low&view=300&adapt=0', { weather: null }));
  await waitForGame(page);
  expect(await page.evaluate(() => __game.weather.mode)).toBe('variable');
  expect(requests).toBe(0);
});
