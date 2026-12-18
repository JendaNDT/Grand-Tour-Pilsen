import { recordFrameAllocations } from './frame-allocations.mjs';
// Měří běžnou smyčku hry v Chromiu. Jízda a let mají pevné výchozí body.
import { ARTICULATED_TRIP, BUS_TRIP, CABIN_SERVICES, PILOT_TRIP } from '../src/game/tram-cabin.js';
import { frameBudgets } from '../src/game/frame-budget.js';
import { crowdPolice } from '../src/game/police-patrols.js';
import { ROADWORKS_SITES, roadworksLayout } from '../src/game/roadworks-sites.js';
import { chromium } from '@playwright/test';
import { webgpuFlags } from '../tests/e2e/browser-flags.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const allocations = args.includes('--allocations');
const centerFlight = args.includes('--center-flight');
const release = args.includes('--release');
const rush = args.includes('--rush');
const cabinArg = args.find((arg) => arg.startsWith('--cabin-trip='));
const cabin = !!cabinArg || args.includes('--tram-cabin');
const cabinTrip =
  cabinArg?.slice('--cabin-trip='.length) ??
  args.find((arg) => arg.startsWith('--tram-trip='))?.slice('--tram-trip='.length) ??
  PILOT_TRIP;
const service = CABIN_SERVICES.find((item) => item.trip === cabinTrip);
if (cabin && !service) throw new Error('Neznámý průchozí spoj ' + cabinTrip);
const opponent = args.includes('--pool-opponent');
const eightBall = opponent || args.includes('--eight-ball');
const pool = eightBall || args.includes('--pool-practice');
const pizza = args.includes('--pizza');
const cameraScenario = args.find((arg) => arg.startsWith('--camera='))?.slice('--camera='.length);
// --dav: hrdina stojí na náměstí Republiky a před ním stojí chodci předvolby 3–95 m daleko (E144).
const crowd = args.includes('--dav');
// --profese (s --dav, E145): v davu stojí čtyři policisté místo chodců ve stejných vzdálenostech
// (crowdPolice). S ?profese=0 nebo bez modelu profesí zůstane dav E144, výsledek to uvede (police: 0).
const professionCrowd = args.includes('--profese');
// --prace (E146): hrdina pěšky u největšího místa se třemi dělníky, kamera za ním hledí na místo. Dělníci
// přijdou dřív, než se hrdina přiblíží (vznikají mimo záběr). S ?prace=0 stejné místo a čas bez míst.
const roadworks = args.includes('--prace');
const ROADWORKS_SITE = (() => {
  const big = ROADWORKS_SITES.map((site) => roadworksLayout(site, null)).filter((l) => l.crew.length === 3);
  const { site, frame } = big.reduce((a, b) => (b.pieces.length > a.pieces.length ? b : a));
  return { id: site.id, x: site.x, z: site.z, ...frame };
})();
// --ridici (E147): hrdina stojí u nástupiště 54527/2 zastávky Sady Pětatřicátníků, kde jezdí tramvaje
// i autobusy. Zmrazená hra běží od 14:12, dokud nejsou do 60 m od hrdiny aspoň 3 vozy MHD (podle jízdního
// řádu kolem 14:15); kamera pak hledí k nim a měří se 10 s. S ?ridici=0 stejné místo a chvíle bez řidičů.
// --ridici --svezeni: hráč jede článkovou tramvají a autobusem z CABIN_SERVICES, stojí vpředu a hledí
// na hlavu řidiče; s ?ridici=0 stejný záběr na prázdné stanoviště.
const drivers = args.includes('--ridici');
const driverRide = args.includes('--svezeni');
if (driverRide && !drivers) throw new Error('Svezení s řidičem měř s --ridici --svezeni.');
const DRIVER_STOP = { name: 'Sady Pětatřicátníků', code: '54527/2' };
// Oči řidiče v osách prvního článku: pánev ze zkoušky transit-drivers.spec.js a 0,68 m nahoru. Stejný cíl
// pohledu i s ?ridici=0, aby obě verze měřily stejný záběr.
const DRIVER_EYES = { [ARTICULATED_TRIP]: [0, 1.66, 3.76], [BUS_TRIP]: [0.62, 1.63, 4.62] };
// stejný počet jako QUALITY.peds v src/game/graphics-quality.js
const CROWD = { ultra: 32, high: 32, medium: 20, low: 10 };
const cameraCases = {
  'foot-behind': { name: 'foot', mode: 'foot', cameraView: 'behind' },
  'foot-overhead': { name: 'foot', mode: 'foot', cameraView: 'overhead' },
  'car-behind': { name: 'car', mode: 'car', cameraView: 'behind' },
  'car-overhead': { name: 'car', mode: 'car', cameraView: 'overhead' },
};
if (cameraScenario !== undefined && !Object.hasOwn(cameraCases, cameraScenario))
  throw new Error('Zadej --camera=foot-behind, foot-overhead, car-behind nebo car-overhead.');
if (crowd && cameraScenario !== 'foot-behind') throw new Error('Dav měř s --camera=foot-behind.');
if (professionCrowd && !crowd) throw new Error('Policisty v davu měř s --dav.');
if (roadworks && (cameraScenario || crowd)) throw new Error('Pracovní místo měř samostatně.');
if (
  drivers &&
  (cameraScenario ||
    crowd ||
    roadworks ||
    pizza ||
    pool ||
    cabin ||
    rush ||
    release ||
    centerFlight ||
    args.includes('--pilot'))
)
  throw new Error('Řidiče MHD měř samostatně.');
if (cameraScenario && (pizza || pool || cabin || rush || release || centerFlight || args.includes('--pilot')))
  throw new Error('Pohled kamery měř samostatně.');
const work =
  Boolean(cameraScenario) || drivers || roadworks || pizza || pool || cabin || rush || args.includes('--work');
const pilot = !cabin && !rush && (release || centerFlight || args.includes('--pilot'));
if (allocations && !work) throw Error('Sledování paměti zapni u pracovního scénáře.');
if (cabin && (rush || release)) throw new Error('Jízdu v MHD měř samostatně.');
if (rush && release) throw new Error('Špičku a vydání měř samostatně.');
const url = new URL(args.find((arg) => !arg.startsWith('--')) || 'http://127.0.0.1:4173/');
url.searchParams.set('debug', '');
if (!url.searchParams.has('seed')) url.searchParams.set('seed', 1729);
if (work) {
  url.searchParams.set('adapt', args.includes('--adaptive') ? '1' : '0');
  if (rush && !url.searchParams.has('quality')) url.searchParams.set('quality', 'high');
  if (!url.searchParams.has('date'))
    url.searchParams.set('date', rush || cabin || driverRide ? '2026-11-09' : '2026-11-17');
  if (!url.searchParams.has('hour'))
    url.searchParams.set('hour', rush ? '7.5' : drivers && !driverRide ? '14.2' : '10');
}
const workFlags = args.includes('--paced') ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit'];
if (args.includes('--software-webgpu')) workFlags.push(...webgpuFlags);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  // --headed: viditelné okno (pod xvfb-run); softwarové WebGPU v cloudu bez okna nenastartuje
  headless: !args.includes('--headed'),
  // Plná verze Chromia může používat skutečný GPU i bez viditelného okna.
  ...(work && { channel: 'chromium', args: workFlags }),
});
const report = { browser: browser.version(), viewport: '1920 × 1080', pilot, centerFlight, coldStartMs: [] };
const scenarios = cameraScenario
  ? [cameraCases[cameraScenario]]
  : drivers
    ? driverRide
      ? [
          { name: 'tramvaj', mode: 'cabin', trip: ARTICULATED_TRIP },
          { name: 'autobus', mode: 'cabin', trip: BUS_TRIP },
        ]
      : [{ name: 'zastavka', mode: 'stop', site: `${DRIVER_STOP.name} ${DRIVER_STOP.code}` }]
    : roadworks
      ? [{ name: 'prace', mode: 'roadworks', site: ROADWORKS_SITE.id }]
      : pizza
        ? [{ name: 'pizza', mode: 'pizza', site: 'Prokopova' }]
        : pool
          ? [{ name: 'pool', mode: 'pool', site: 'U Papírny' }]
          : cabin
            ? [{ name: service.type, mode: 'cabin' }]
            : rush
              ? [{ name: 'rush', mode: 'traffic', site: 'Klatovská třída' }]
              : release
                ? [
                    { name: 'car', mode: 'car', site: 'Plzeň' },
                    { name: 'heli', mode: 'heli', site: 'Dobřív' },
                    { name: 'carEast', mode: 'car', site: 'Hrádek' },
                    { name: 'heliCenter', mode: 'heli', site: 'Plzeň' },
                  ]
                : [
                    { name: 'car', mode: 'car' },
                    { name: 'heli', mode: 'heli', site: centerFlight ? 'Plzeň' : undefined },
                  ];
if (cabin) report.trip = cabinTrip;
if (release || work) report.quality = url.searchParams.get('quality') ?? 'high';
if (work) {
  report.work = {
    date: url.searchParams.get('date'),
    hour: +url.searchParams.get('hour'),
    adaptive: url.searchParams.get('adapt') !== '0',
    durationMs: 10_000,
    chromiumFlags: workFlags,
  };
}

try {
  const session = await browser.newBrowserCDPSession();
  const { gpu } = await session.send('SystemInfo.getInfo');
  await session.detach();
  for (const { name, mode, site, cameraView, trip } of [...scenarios, { mode: null }]) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.addInitScript(() => {
      function ready() {
        if (window.__ready) window.readyAt = performance.now();
        else requestAnimationFrame(ready);
      }
      requestAnimationFrame(ready);
    });
    await page.goto(url.href);
    // I pomalý první start je výsledek měření. Doba přípravy nepatří do desetisekundového vzorku jízdy.
    await page.waitForFunction(() => window.readyAt, null, { timeout: 300_000 });
    const startup = await page.evaluate(async () => {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const info = adapter?.info;
      const label = info?.description || [info?.vendor, info?.architecture].filter(Boolean).join(' / ');
      return { ms: Math.round(window.readyAt), renderer: 'WebGPU', adapter: label || null };
    });
    report.coldStartMs.push(startup.ms);
    report.renderer = startup.renderer;
    report.gpu = startup.adapter || gpu.auxAttributes?.glRenderer || null;
    if (mode) {
      await page.getByRole('button', { name: 'Hrát', exact: true }).click();
      const allocationSample = allocations ? await recordFrameAllocations(page) : null;
      report[name] = await page.evaluate(
        async ({
          mode,
          pilot,
          site,
          work,
          pilotTrip,
          eightBall,
          opponent,
          cameraView,
          crowd,
          count,
          police,
          place,
          drivers,
          driverEyes,
          stopCode,
        }) => {
          const game = window.__game,
            world = game.world;
          // Nejdelší krok těles a vykreslení pracovních míst (vznik těles a stavba sítě při přiblížení).
          const roadworksTimes = { bodiesMs: 0, viewMs: 0 };
          for (const [key, target, method] of [
            ['bodiesMs', game.roadworksBodies, 'step'],
            ['viewMs', game.roadworksView, 'update'],
          ]) {
            if (!target) continue;
            const original = target[method].bind(target);
            target[method] = (...callArgs) => {
              const start = performance.now();
              const result = original(...callArgs);
              roadworksTimes[key] = Math.max(roadworksTimes[key], performance.now() - start);
              return result;
            };
          }
          // Nejdelší výběr a posazení řidičů MHD za snímek (E147).
          const driverTimes = { updateMs: 0 };
          const driverManager = game.transit?.drivers;
          if (drivers && driverManager) {
            const original = driverManager.update.bind(driverManager);
            driverManager.update = (...callArgs) => {
              const start = performance.now();
              const result = original(...callArgs);
              driverTimes.updateMs = Math.max(driverTimes.updateMs, performance.now() - start);
              return result;
            };
          }
          const near = (x, z) =>
            game.transit.vehicles.filter(
              (v) => v.visible && Math.hypot(v.meshes[0].position.x - x, v.meshes[0].position.z - z) <= 60,
            );
          let stopWait = null;
          let crewAt = null;
          if (mode === 'stop') {
            window.__freeze(true);
            await game.professions.ready;
            const [, x, z] = game.transit.timetable.stops.find((stop) => stop[3] === stopCode);
            game.player.place(x, z);
            // Vozy přijedou během herních minut; čeká se nejvýš 10 minut, stejně s řidiči i bez nich.
            let found = near(x, z),
              i = 0;
            for (; i < 10 * 60 * 30 && found.length < 3; i++) {
              game.update(1 / 30);
              found = near(x, z);
              if (i % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
            }
            if (found.length < 3) throw new Error('U zastávky ' + site + ' nejsou do 60 m tři vozy MHD.');
            const cx = found.reduce((sum, v) => sum + v.meshes[0].position.x, 0) / found.length,
              cz = found.reduce((sum, v) => sum + v.meshes[0].position.z, 0) / found.length;
            game.player.yaw = game.camYaw = Math.atan2(cx - x, cz - z);
            stopWait = {
              seconds: +(i / 30).toFixed(1),
              vehicles: found.map((v) => `${v.route.type} ${v.route.ref} ${v.event.trip.id}`),
            };
          } else if (mode === 'roadworks') {
            window.__freeze(true);
            await game.professions.ready;
            const { x, z, ox, oz, tx, tz } = place;
            // Dělníci vzniknou mimo záběr: hrdina 60 m za místem hledí od něj. Stejně dlouho i s ?prace=0.
            game.player.place(x + ox * 60, z + oz * 60);
            game.player.yaw = game.camYaw = Math.atan2(ox, oz);
            for (let i = 0; i < 75 * 60; i++) {
              game.update(1 / 60);
              if (crewAt === null && game.peds.crew?.crews.size) crewAt = i / 60;
              // pózy s lopatou se po načtení profesí počítají v dalších úlohách
              if (i % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
            }
            if (game.roadworksLayouts.length && crewAt === null)
              throw new Error('U místa ' + site + ' nejsou dělníci.');
            // Hrdina stojí 12 m od místa podél silnice za výkopem, kamera za ním hledí na místo.
            game.player.place(x + tx * 12 + ox * 2, z + tz * 12 + oz * 2);
            game.player.yaw = game.camYaw = Math.atan2(-tx, -tz);
          } else if (mode === 'pizza') {
            window.__freeze(true);
            const error = game.jobs.start('pizza');
            if (error) throw new Error(error);
            const { pick, bike } = game.jobs.job;
            game.player.place(pick.x, pick.z);
            game.doAction();
            game.player.place(bike.x, bike.z);
            game.doAction();
            if (game.mode !== 'bike') throw new Error('Kurýr nenasedl na kolo.');
            // Měřený rovný úsek začíná za kruhovým objezdem na Prokopově.
            game.player.place(98.4, 514);
            game.player.yaw = game.camYaw = Math.atan2(8.2, 35);
          } else if (mode === 'pool') {
            window.__freeze(true);
            game.player.place(638, 1217);
            game.doAction();
            game.activities.bowling.pool.enter(opponent ? 'computer' : eightBall);
            if (!game.activities.bowling.pool.table) throw new Error('Tréninkový stůl se neotevřel.');
          } else if (mode === 'cabin') {
            window.__freeze(true);
            const error = game.startCabinRide(pilotTrip);
            if (error || !game.cabin) throw new Error(error || 'Při měření chybí cestující v interiéru.');
            const v = game.ride;
            site = v.stopTarget[1];
            for (let i = 0; i < 1800 && v.v < 1; i++) game.update(1 / 60);
            if (v.v < 1) throw new Error('Měření vyžaduje jedoucí vůz.');
            if (driverEyes) {
              // vpředu ve voze (místa zkoušky transit-drivers.spec.js) a pohled na oči řidiče
              const c = game.cabin,
                section = c.layout[0];
              c.section = 0;
              if (section.driver) Object.assign(c, { x: -0.3, z: section.driver.z - 0.9 });
              else Object.assign(c, { x: 0.75, z: section.max - 1.0 });
              window.__step(1 / 60);
              const mesh = v.meshes[0];
              mesh.updateMatrixWorld(true);
              const eye = mesh.worldToLocal(game.camera.position.clone());
              const [fx, fy, fz] = driverEyes;
              c.yaw = Math.atan2(fx - eye.x, fz - eye.z);
              c.pitch = Math.atan2(eye.y - fy, Math.hypot(fx - eye.x, fz - eye.z));
              window.__step(1 / 60);
            }
          } else if (mode === 'traffic') {
            window.__freeze(true);
            const [edge] = [...game.trafficRhythm.measured].find(
              ([, entry]) => entry.curve.id === 'klatovska-jih' && entry.distance === 0,
            );
            const p = world.edgePoint(edge, 58, 0, {});
            game.player.place(p.x - p.tz * 10, p.z + p.tx * 10);
          } else if (mode === 'foot' && crowd) {
            window.__freeze(true);
            const peds = game.peds;
            peds.timer = Infinity;
            while (peds.peds.length) peds.remove(0);
            const [x0, z0] = [-42, 52];
            game.player.place(x0, z0);
            game.player.yaw = game.camYaw = Math.PI;
            // policisté až s modelem profesí a jejich atlasem (nejvýš 60 s)
            const professions = police.length > 0 && (await game.professions.ready);
            for (let i = 0; professions && i < 600 && !game.characterLod.professionTextured(); i++)
              await new Promise((resolve) => setTimeout(resolve, 100));
            if (professions && !game.characterLod.professionTextured()) throw new Error('Atlas profesí se nenačetl.');
            const slots = new Map(professions ? police : []);
            for (let i = 0; i < count; i++) {
              const d = 3 + (92 * i) / Math.max(1, count - 1);
              let x = x0,
                z = z0 - d;
              for (let k = 0; k < 12; k++) {
                const side = ((((i + k) % 5) - 2) * (0.9 + d * 0.12) * (1 + k)) / 2;
                x = x0 + side;
                if (world.buildingAt(x, z) < 0) break;
              }
              const ped = slots.has(i)
                ? peds.spawnProfessionAt(slots.get(i), x, z, (i % 7) * 0.4)
                : peds.spawnAt(x, z, (i % 7) * 0.4);
              // stojí a přešlapuje; bez hrany ani výletu nikam nejde
              ped.state = 'walk';
              ped.timer = 0;
            }
          } else if (mode === 'foot') {
            game.player.yaw = game.camYaw = Math.PI;
          } else if (mode === 'car') {
            const [x, z] = site === 'Hrádek' ? [19592, 4145] : pilot ? [45, -48] : [90, 530];
            const road = world.nearestRoad(x, z, 120, 13, 0, {});
            if (!road) throw new Error(`Chybí výchozí silnice u ${site ?? 'Plzně'}.`);
            const car = game.player.lastCar;
            car.place(road.x - road.dz * 1.8, road.z + road.dx * 1.8, Math.atan2(road.dx, road.dz));
            game._enterCar(car);
          } else {
            const centerFlight = site === 'Plzeň';
            const heli = game.helis[3];
            heli.x = centerFlight ? -325 : pilot ? 22495 : world.playMaxX - 900;
            heli.z = centerFlight ? 162 : pilot ? 3101 : 0;
            heli.y = world.heightAt(heli.x, heli.z) + (centerFlight ? 70 : pilot ? 45 : 90);
            heli.yaw = Math.PI / 2;
            heli.rotor = 30;
            game._enterHeli(heli);
          }

          if (cameraView) game.cameraViews[mode] = cameraView;
          const focus = game.focus;
          let driverProbe = null;
          if (work) {
            window.__freeze(true);
            window.__setInput(0, 0);
            let previousState,
              lastProgress = performance.now();
            let built;
            do {
              built = game.chunks.update(focus.x, focus.z, game.camera.far / 1.35, 40, focus.y);
              const state = [
                game.chunks.pending,
                game.chunks.heritage.fetching,
                game.chunks.orthophoto?.revision,
                game.chunks.orthophoto?.requests,
                game.chunks.orthophotoPending,
                game.world.structures?.loading,
              ].join('/');
              if (built || state !== previousState) lastProgress = performance.now();
              previousState = state;
              if (performance.now() - lastProgress > 90_000)
                throw new Error('Stavba okolí měření se zastavila: ' + state);
              // Příprava dlaždic nepotřebuje pro každý krok vykreslit město ve Full HD.
              await new Promise((resolve) => setTimeout(resolve, 0));
            } while (
              built ||
              game.chunks.pending ||
              game.chunks.heritage.fetching ||
              game.chunks.orthophotoPending ||
              game.world.structures?.loading
            );
            window.__step(1 / 60);
            if (mode === 'traffic') {
              // Po načtení okolí necháme přijet běžný ranní provoz. Měření začne při plném počtu aut.
              for (let i = 0; i < 10 * 60 * 30 && game.trafficBodies.dynamic.size < 40; i++) {
                game.update(1 / 30);
                if ((i + 1) % 300 === 0) await new Promise(requestAnimationFrame);
              }
              if (game.trafficBodies.dynamic.size !== 40)
                throw new Error('Na Klatovské se během deseti herních minut nesešlo 40 fyzikálních aut.');
            }
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            if (drivers) {
              // Volání a trojúhelníky řidiče vozu, kterým hráč jede, ostatních řidičů a průhledného skla
              // kabin ve všech průchodech snímku: rozdíl snímků s nimi a bez nich (jako crowdCost
              // v tests/e2e/crowd.js). Část obrazu se kreslí jen v některých snímcích a ve střední
              // předvolbě se obraz mění i ve zmrazené hře, proto průměr ze 4 snímků a třikrát střídavě
              // s nimi a bez nich; výsledek je prostřední rozdíl, rozpětí ukazuje nejmenší a největší.
              const frame = async () => {
                game.render();
                await game.renderer.backend.device?.queue.onSubmittedWorkDone();
                return window.__perf.renderStats();
              };
              const frames = async () => {
                await frame();
                const sum = { calls: 0, triangles: 0 };
                for (let i = 0; i < 4; i++) {
                  const stats = await frame();
                  sum.calls += stats.calls / 4;
                  sum.triangles += stats.triangles / 4;
                }
                return sum;
              };
              const cost = async (hidden) => {
                const diffs = { calls: [], triangles: [] };
                for (let k = 0; hidden.length && k < 3; k++) {
                  const shown = await frames();
                  for (const mesh of hidden) mesh.visible = false;
                  const without = await frames();
                  for (const mesh of hidden) mesh.visible = true;
                  diffs.calls.push(shown.calls - without.calls);
                  diffs.triangles.push(shown.triangles - without.triangles);
                }
                const out = {};
                for (const [key, values] of Object.entries(diffs)) {
                  values.sort((a, b) => a - b);
                  out[key] = values[1] ?? 0;
                  out[key + 'Range'] = values.length ? [values[0], values.at(-1)] : [0, 0];
                }
                return out;
              };
              const meshes = [...game.transit.drivers.drivers.values()].map((d) => d.mesh);
              const rideDriver = game.ride ? game.transit.drivers.driverOf(game.ride)?.mesh : null;
              const glass = game.transit.vehicles
                .map((v) => v.meshes?.[0]?.userData.transitModel?.cabGlass)
                .filter((mesh) => mesh?.visible);
              const whole = await frames();
              driverProbe = {
                drivers: meshes.length,
                levels: { ...game.transit.drivers.stats },
                // úrovně chodců a hrdiny: řidič L0 sdílí s nimi místa L0 (L0_CACHE_LIMIT)
                characters: game.characterLod && { ...game.characterLod.stats.levels },
                glass: glass.length,
                frame: { calls: whole.calls, triangles: whole.triangles },
                rideDriverCost: await cost(rideDriver ? [rideDriver] : []),
                driverCost: await cost(meshes.filter((mesh) => mesh !== rideDriver)),
                glassCost: await cost(glass),
              };
              await frame();
            }
            window.__freeze(false);
          } else if (pilot) {
            // Po přesunu v debug režimu nech vykreslit výchozí oblast, stejně jako při vstupu do hry.
            window.__freeze(true);
            window.__setInput(0, 0);
            for (let i = 0; i < 5; i++) game.chunks.update(focus.x, focus.z, game.camera.far / 1.35, 180);
            window.__step(1 / 60);
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            window.__freeze(false);
          }
          const start = [focus.x, focus.z];
          // Na stejné trase musí pilot i s převodovkou Jolt projet do další dlaždice.
          const pedal = game.driver ? 0.38 : 0.27;
          window.__setInput(
            0,
            mode === 'traffic' ||
              mode === 'cabin' ||
              mode === 'pool' ||
              mode === 'roadworks' ||
              mode === 'stop' ||
              crowd
              ? 0
              : mode === 'car'
                ? pilot
                  ? pedal
                  : 0.55
                : 1,
          );
          const physicsTimes = [];
          const obstacleSearch = { calls: 0, candidates: 0, ms: 0 };
          const vehicles = game.vehicles,
            originalLimit = vehicles._obstacleLimit;
          if (mode === 'traffic')
            vehicles._obstacleLimit = function (car, limit, ignore, pointAt) {
              const start = performance.now();
              const result = originalLimit.call(this, car, limit, ignore, pointAt);
              obstacleSearch.ms += performance.now() - start;
              obstacleSearch.calls++;
              // Starší sestavení porovnávala celé seznamy aut a překážek.
              obstacleSearch.candidates +=
                this.lastObstacleCandidates ??
                this.cars.length -
                  1 +
                  this.obstacles.length -
                  Number((ignore && (this.cars.includes(ignore) || this.obstacles.includes(ignore))) || false);
              return result;
            };
          let peakCars = 0,
            peakDriven = 0;
          const physics = mode === 'pool' ? game.activities.bowling.pool.table.world : game.physics;
          const originalStep = physics?.step;
          if (work && physics)
            physics.step = (dt) => {
              const start = performance.now();
              originalStep(dt);
              physicsTimes.push(performance.now() - start);
            };
          const frames = [],
            chunks = new Set([world.chunkIndex(...start)]);
          const ahead = {};
          let maxPending = 0;
          let overheadFrames = 0;
          // řidiči a vozy MHD do 60 m od kamery v každém snímku měření
          const driverFrames = { frames: 0, count: [Infinity, 0, 0], near: [Infinity, 0, 0], L0: 0, L1: 0, L2: 0 };
          if (window.__beginFrameAllocationSample) await window.__beginFrameAllocationSample();
          let previous = await new Promise(requestAnimationFrame);
          if (work) window.__perf.reset();
          const lodBefore = crowd && game.characterLod ? { ...game.characterLod.stats } : null;
          const until = previous + 10_000;
          while (previous < until) {
            const now = await new Promise(requestAnimationFrame);
            frames.push(now - previous);
            if (cameraView && game.camInfo.heading !== undefined) overheadFrames++;
            if (mode === 'pool') {
              const practice = game.activities.bowling.pool;
              if (opponent) {
                if (practice.table.complete) practice.table.reset();
                if (!practice.computerTurn && !practice.table.rolling) practice.action();
              } else if (!practice.table.rolling) {
                practice.table.reset();
                practice.action();
              }
            }
            chunks.add(world.chunkIndex(focus.x, focus.z));
            maxPending = Math.max(maxPending, game.chunks.pending);
            if (drivers) {
              const stats = game.transit.drivers.stats,
                cam = game.camInfo;
              const nearby = near(cam.x, cam.z).length;
              driverFrames.frames++;
              for (const [key, value] of [
                ['count', stats.count],
                ['near', nearby],
              ]) {
                const range = driverFrames[key];
                range[0] = Math.min(range[0], value);
                range[1] = Math.max(range[1], value);
                range[2] += value;
              }
              for (const level of ['L0', 'L1', 'L2']) driverFrames[level] += stats[level];
            }
            if (mode === 'traffic') {
              peakCars = Math.max(peakCars, game.trafficBodies.dynamic.size);
              let driven = 0;
              for (const c of game.trafficBodies.dynamic.keys()) if (c.mode === 'ai' || c.mode === 'police') driven++;
              peakDriven = Math.max(peakDriven, driven);
            }
            if (pilot && mode === 'car') {
              const x = focus.x + Math.sin(focus.yaw) * 7,
                z = focus.z + Math.cos(focus.yaw) * 7;
              const rd = world.nearestRoad(x, z, 8, 13, 0, ahead);
              if (rd) {
                const yaw = Math.atan2(rd.x - rd.dz * 1.3 - focus.x, rd.z + rd.dx * 1.3 - focus.z);
                const angle = Math.atan2(Math.sin(focus.yaw - yaw), Math.cos(focus.yaw - yaw));
                window.__setInput(Math.max(-0.48, Math.min(0.48, angle * 1.5)), pedal);
              }
            }
            previous = now;
          }
          if (work && physics) physics.step = originalStep;
          if (mode === 'traffic') vehicles._obstacleLimit = originalLimit;
          physicsTimes.sort((a, b) => a - b);
          const measurement = work ? window.__perf.summary() : null;
          if (work && !measurement.workMs) throw new Error('Měření práce snímku nezískalo žádné vzorky.');
          window.__setInput(0, 0);
          const elapsed = frames.reduce((sum, value) => sum + value, 0);
          frames.sort((a, b) => a - b);
          const result = {
            ...(mode === 'cabin' && { site }),
            ...(cameraView && { cameraView, overheadFrames, frames: frames.length }),
            metres: Math.round(Math.hypot(focus.x - start[0], focus.z - start[1])),
            start: start.map(Math.round),
            end: [Math.round(focus.x), Math.round(focus.z)],
            chunks: chunks.size,
            maxPending,
            shadowEnabled: game.env.sun.castShadow,
            drawingBuffer: [game.renderer.domElement.width, game.renderer.domElement.height],
            cityTiles: [...game.chunks.chunks.values()].filter((c) => c.heritage?.city).length,
            fps: +((1000 * frames.length) / elapsed).toFixed(1),
            p95FrameMs: +frames[Math.ceil(frames.length * 0.95) - 1].toFixed(1),
            maxFrameMs: +frames.at(-1).toFixed(1),
            framesOver50Ms: frames.filter((value) => value > 50).length,
            ...(work && { measurement }),
            ...(mode === 'traffic' && { peakCars, peakDriven, obstacleSearch }),
            ...(crowd && {
              peds: game.peds.peds.length,
              police: game.peds.peds.filter((p) => p.mesh.userData.geo?.profession).length,
              characterLod: game.characterLod && {
                ...game.characterLod.stats,
                msPerFrame:
                  (game.characterLod.stats.totalMs - lodBefore.totalMs) /
                  Math.max(1, game.characterLod.stats.frames - lodBefore.frames),
                install: game.characterLod.install,
                geometryBytes: game.characterLod.geometryBytes(),
              },
            }),
            ...(drivers && {
              driverProbe,
              ...(stopWait && { stopWait }),
              driverFrames: {
                frames: driverFrames.frames,
                ...Object.fromEntries(
                  ['count', 'near'].map((key) => {
                    const [min, max, sum] = driverFrames[key];
                    return [key, { min, max, mean: +(sum / Math.max(1, driverFrames.frames)).toFixed(2) }];
                  }),
                ),
                levels: Object.fromEntries(
                  ['L0', 'L1', 'L2'].map((level) => [
                    level,
                    +(driverFrames[level] / Math.max(1, driverFrames.frames)).toFixed(2),
                  ]),
                ),
              },
              longestDriversUpdateMs: +driverTimes.updateMs.toFixed(2),
            }),
            ...(mode === 'roadworks' && {
              roadworks: game.roadworksLayouts.length > 0,
              crewAfterS: crewAt,
              workers: game.peds.peds.filter((p) => p.worker).length,
              workersVisible: game.peds.peds.filter((p) => p.worker && p.mesh.visible).length,
              peds: game.peds.peds.length,
              view: game.roadworksView && { ...game.roadworksView.stats, shadows: game.roadworksView.mesh.castShadow },
              bodies: game.roadworksBodies?.bodies.size ?? 0,
              longestBodiesStepMs: +roadworksTimes.bodiesMs.toFixed(2),
              longestViewUpdateMs: +roadworksTimes.viewMs.toFixed(2),
            }),
            ...(physicsTimes.length > 0 && {
              physicsSteps: physicsTimes.length,
              physicsP95Ms: physicsTimes[Math.ceil(physicsTimes.length * 0.95) - 1],
            }),
          };
          if (window.__endFrameAllocationSample) await window.__endFrameAllocationSample();
          return result;
        },
        {
          mode,
          pilot,
          site,
          work,
          eightBall,
          opponent,
          pilotTrip: trip ?? cabinTrip,
          cameraView,
          crowd,
          count: CROWD[report.quality ?? 'high'] ?? 32,
          police: professionCrowd ? crowdPolice(CROWD[report.quality ?? 'high'] ?? 32) : [],
          place: ROADWORKS_SITE,
          drivers,
          driverEyes: driverRide ? DRIVER_EYES[trip] : null,
          stopCode: DRIVER_STOP.code,
        },
      );
      if (allocationSample) report[name].memory = await allocationSample();
      if (work) report[name].budgets = frameBudgets(report[name].measurement, report.work.durationMs / 1000);
      if (site) report[name].site = site;
    }
    await context.close();
  }
  const json = JSON.stringify(report, null, 2) + '\n';
  if (work) {
    const cabinOutput =
      cabinTrip === PILOT_TRIP
        ? 'data-raw/e59/jizda.json'
        : service?.type === 'trolleybus'
          ? 'data-raw/e60/trolejbus/jizda.json'
          : service?.type === 'bus'
            ? 'data-raw/e60/bus/jizda.json'
            : 'data-raw/e60/jizda.json';
    const output =
      args.find((arg) => arg.startsWith('--output='))?.slice('--output='.length) ??
      (drivers
        ? `data-raw/e147/${driverRide ? 'svezeni' : 'zastavka'}-${report.quality}${url.searchParams.get('ridici') === '0' ? '-vypnuto' : ''}.json`
        : roadworks
          ? `data-raw/e146/prace-${report.quality}${url.searchParams.get('prace') === '0' ? '-vypnuto' : ''}.json`
          : crowd
            ? `data-raw/${professionCrowd ? 'e145' : 'e144'}/dav-${report.quality}.json`
            : cameraScenario
              ? `data-raw/e115/${cameraScenario}.json`
              : pizza
                ? 'data-raw/e68/vykon.json'
                : opponent
                  ? 'data-raw/e65/vykon.json'
                  : eightBall
                    ? 'data-raw/e64/vykon.json'
                    : pool
                      ? 'data-raw/e63/vykon.json'
                      : cabin
                        ? cabinOutput
                        : rush
                          ? 'data-raw/e20/vykon-spicka.json'
                          : 'data-raw/e13/measure-work.json');
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, json);
  }
  process.stdout.write(json);
  if (
    work &&
    scenarios.some(({ name }) => Object.values(report[name].budgets).some((budget) => budget.status !== 'splněno'))
  )
    process.exitCode = 1;
  if (
    rush &&
    (report.rush.physicsP95Ms > 4 ||
      !report.rush.physicsSteps ||
      report.rush.peakCars !== 40 ||
      !report.rush.peakDriven)
  )
    process.exitCode = 1;
  if (pizza && report.pizza.metres < 30) process.exitCode = 1;
  if (release && (report.carEast.metres < 25 || report.heliCenter.chunks < 2 || !report.heliCenter.cityTiles))
    process.exitCode = 1;
  if (
    pilot &&
    ([report.car, report.heli].some(({ chunks }) => chunks < 2) ||
      !report.car.cityTiles ||
      (centerFlight && !report.heli.cityTiles))
  )
    process.exitCode = 1;
} finally {
  await browser.close();
}
