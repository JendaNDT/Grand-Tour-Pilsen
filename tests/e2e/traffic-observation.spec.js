import { waitForGame } from './ready.js';
import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { installTrafficMonitor } from './traffic-monitor.js';
import { gameUrl } from './game-url.js';

async function startObservation(page, site, seed) {
  await page.goto(gameUrl('/?debug&kolony=1&quality=high&adapt=0&date=2026-11-09&hour=7.5', { seed }));
  await waitForGame(page);
  await page.evaluate((site) => {
    const g = __game,
      w = g.world;
    g.fullscreenEnabled = false;
    __play();
    __freeze(true);
    g.setClock('2026-11-09', 7.5);
    if (site === 'Klatovská') {
      const [edge] = [...g.trafficRhythm.measured].find(
        ([, entry]) => entry.curve.id === 'klatovska-jih' && entry.distance === 0,
      );
      const point = w.edgePoint(edge, 58, 0, {});
      g.player.place(point.x - point.tz * 10, point.z + point.tx * 10);
    } else {
      const station = w.meta.landmarks.find(([, , name]) => name === 'Hlavní nádraží');
      const road = w.nearestRoad(station[0], station[1], 150, 8, 0, {});
      const offset = w.r.w[road.road] / 2 + 2;
      g.player.place(road.x - road.dz * offset, road.z + road.dx * offset);
    }
    for (let i = 0; i < 25; i++) g.colliders.update(g.player.x, g.player.z);
  }, site);
}

test('na Americké dá auto před odbočením do Jungmannovy přednost lince 20', async ({ page }) => {
  await startObservation(page, 'Klatovská', 20261118);
  const result = await page.evaluate(() => {
    const g = __game,
      americka = 56968,
      jungmannova = 56970;
    const junctionX = g.world.nodeX[g.world.eTo[americka]];
    let bus,
      car,
      yielded = false,
      passedAt = null,
      turnedAt = null;
    for (let frame = 0; frame < 40 * 30 && turnedAt === null; frame++) {
      g.camYaw += (Math.PI * 2) / 1800;
      g.update(1 / 30);
      bus ??= g.transit.vehicles.find((v) => v.visible && v.event.trip.id === '687260');
      car ??= g.vehicles.cars.find(
        (c) => c.mode === 'ai' && c.typeId === 'hatch' && c.edge === americka && c.next === jungmannova,
      );
      if (!bus || !car) continue;
      const turn = car.upcomingLeft;
      yielded ||=
        passedAt === null &&
        bus.x > junctionX &&
        bus.v > 1 &&
        turn?.from === americka &&
        car.blocked >= 1 &&
        car.s + car.halfLen < turn.entry;
      const rear = bus.footprints.at(-1);
      if (passedAt === null && rear.x - Math.sin(rear.yaw) * rear.halfLen < junctionX - 1) {
        passedAt = frame / 30;
      }
      if (car.edge === jungmannova && car.s > 6) turnedAt = frame / 30;
    }
    return { yielded, passedAt, turnedAt };
  });
  expect(result.yielded, JSON.stringify(result)).toBe(true);
  expect(result.passedAt).not.toBeNull();
  expect(result.turnedAt).not.toBeNull();
  expect(result.turnedAt).toBeGreaterThan(result.passedAt);
});

for (const site of ['Klatovská', 'hlavní nádraží']) {
  test('E20 – deset minut ranní špičky, ' + site, async ({ page }, info) => {
    // Linux se softwarovým WebGPU naměřil všech deset minut, ale doběhl těsně po 300 s.
    test.setTimeout(Math.max(info.timeout, 480_000));
    const seed = Number(process.env.PLZEN_TRAFFIC_SEED || 20261118);
    await page.addInitScript(installTrafficMonitor);
    await startObservation(page, site, seed);
    const result = await page.evaluate(async (site) => {
      const g = __game,
        w = g.world;
      const monitor = window.observeTraffic(g);
      const seen = new Map(),
        flow = [],
        departures = [];
      let longestStop = 0,
        stoppedAt = null,
        peak = 0,
        samples = 0;
      const queues = [],
        chains = [];
      const movement = (move) =>
        move && {
          signal: move.control.id,
          lane: move.lane,
          exit: move.edge,
          exitLane: move.exitLane,
          left: move.left,
        };
      const describe = (car) => ({
        type: car.typeId,
        mode: car.mode,
        edge: car.edge,
        next: car.next,
        lane: car.lane,
        x: car.x,
        y: car.y,
        z: car.z,
        yaw: car.yaw,
        s: car.s,
        speed: car.speed,
        halfLen: car.halfLen,
        radius: car.radius,
        crashed: car.crashed,
        pathBlocked: car.pathBlocked,
        target: car.physical?.input?.targetSpeed,
        turn: car.upcomingLeft?.to,
        following: car.exitPlan?.map((move) => move.to),
        junction: movement(car.junctionMovement),
        waitingFor: movement(car.trafficStop?.yieldingTo),
        signal: car.trafficStop?.rule.id,
        entering: car.trafficStop?.entering,
        planned: movement(car.trafficStop?.movement),
      });
      for (let minute = 0; minute < 10; minute++) {
        let distance = 0;
        for (let frame = 0; frame < 1800; frame++) {
          // Pozorovatel se rozhlíží na obě strany ulice. Každá otočka trvá minutu.
          g.camYaw += (Math.PI * 2) / 1800;
          g.trafficWaits.setEnabled(frame % 15 === 0);
          monitor.lights();
          g.update(1 / 30);
          if (frame % 15) continue;
          peak = Math.max(peak, g.trafficBodies.dynamic.size);
          for (const [car, body] of g.trafficBodies.dynamic) {
            if (car.mode !== 'ai') continue;
            const time = minute * 60 + frame / 30;
            const previous = seen.get(car);
            const continuous = previous && time - previous.time === 0.5;
            const moved = continuous ? Math.hypot(car.x - previous.x, car.z - previous.z) : 0;
            const stopped = continuous && moved < 0.15 ? previous.stopped + 0.5 : 0;
            seen.set(car, { x: car.x, z: car.z, time, stopped });
            if (stopped > longestStop) {
              longestStop = stopped;
              stoppedAt = {
                time,
                edge: car.edge,
                next: car.next,
                x: car.x,
                z: car.z,
                street: w.roadNames[w.r.name[w.eRoad[car.edge]]],
                targetSpeed: body.input?.targetSpeed,
                rule: car.trafficStop?.rule.kind,
              };
            }
            // Po dvou periodách už samotný bod na mapě neukáže příčinu fronty.
            if ((stopped === 60 || stopped === 120 || stopped === 180) && chains.length < 180) {
              chains.push({ time, stopped, chain: g.trafficWaits.chain(car) });
            }
            if (stopped === 120 && queues.length < 12) {
              const rule = car.trafficStop?.rule;
              const near = (o) => o !== car && Math.hypot(o.x - car.x, o.z - car.z) < 45;
              queues.push({
                time,
                car: describe(car),
                input: { ...body.input },
                rule: rule?.id,
                light: rule?.group && w.traffic.light(rule),
                neighbours: g.vehicles.cars.filter(near).map(describe),
                obstacles: g.vehicles.obstacles.filter(near).map(describe),
                lamps: [...g.lampBodies.nearby.values()].filter(near).map((l) => [l.id, l.x, l.z]),
                fixtures: [...g.trafficFurniture.nearby.values()].filter(near).map((f) => [f.id, f.x, f.z]),
              });
            }
            distance += moved;
            samples++;
            if (
              departures.length < 10 &&
              car.speed > 0.5 &&
              body.input?.throttle > 0 &&
              !w.onCarriageway(car.x, car.z, car.y)
            ) {
              departures.push({
                time,
                x: car.x,
                z: car.z,
                speed: car.speed,
                edge: car.edge,
                street: w.roadNames[w.r.name[w.eRoad[car.edge]]],
              });
            }
          }
        }
        flow.push(Math.round(distance));
        await new Promise(requestAnimationFrame);
      }
      return {
        site,
        cars: seen.size,
        peak,
        samples,
        flow,
        longestStop,
        stoppedAt,
        departures,
        queues,
        chains,
        ...monitor.totals(),
      };
    }, site);
    await writeFile(info.outputPath('pozorovani.json'), JSON.stringify({ seed, ...result }, null, 2));
    expect(result.cars).toBeGreaterThan(0);
    expect(Math.min(...result.flow), JSON.stringify(result)).toBeGreaterThan(0);
    expect(result.peak).toBeLessThanOrEqual(40);
    // Dvě celé periody místních semaforů poskytují prostor i k odbavení kolony.
    expect.soft(result.longestStop, JSON.stringify(result.stoppedAt)).toBeLessThan(120);
    expect.soft(result.departures).toEqual([]);
  });
}
