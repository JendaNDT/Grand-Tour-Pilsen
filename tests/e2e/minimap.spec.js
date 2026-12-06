import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

test('minimapa připraví zastávky a aktuální cíl až při překreslení', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=low&adapt=0'));
  await waitForGame(page);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  const frames = await page.evaluate(() => {
    __freeze(true);
    const g = __game,
      hud = g.hud,
      timetable = g.transit.timetable;
    const write = g.jobs.writeMarkers,
      nearby = timetable.nearbyStopIndices;
    let markers = 0,
      stops = 0,
      draws = 0;
    g.jobs.writeMarkers = function (out) {
      if (out === g.mapMarkers) markers++;
      return write.call(this, out);
    };
    timetable.nearbyStopIndices = function (out, ...args) {
      if (out === g.nearbyStops) stops++;
      return nearby.call(this, out, ...args);
    };
    const fill = hud.mm.fillRect.bind(hud.mm);
    hud.mm.fillRect = (...args) => {
      draws++;
      return fill(...args);
    };
    const dt = 1 / 60;
    const step = () => {
      hud.update(g, dt);
      const target = g.mapMarkers.find((m) => m.color === '#b07cff');
      return [markers, stops, draws, target?.x ?? null];
    };
    hud.frame = 0;
    g.jobs.setWaypoint(15, 20, 'První cíl');
    const result = [step(), step()];
    g.jobs.setWaypoint(45, 50, 'Druhý cíl');
    result.push(step(), step());
    g._enterCar(g.player.lastCar);
    result.push(step(), step());
    return result;
  });
  expect(frames).toEqual([
    [0, 0, 0, null],
    [1, 1, 1, 15],
    [1, 1, 1, 15],
    [2, 2, 2, 45],
    [2, 2, 2, 45],
    [3, 2, 3, 45],
  ]);
});
