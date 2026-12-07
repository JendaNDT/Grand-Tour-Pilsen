import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fastTravelState,
  findSafeFootSpot,
  performFastTravel,
  resolveFastTravelSpot,
} from '../src/game/map-fast-travel.js';
import { ACTIVITY_SITES } from '../src/game/activity-sites.js';
import { GARAGE } from '../src/game/garage.js';
import { insideMap } from '../src/game/map-view.js';
import { travelBounds } from '../src/world/travel-bounds.js';
import { worldFixture } from './helpers/world-fixture.js';

const LANDMARKS = [
  { name: 'Radnice', x: 20, z: -45, found: true },
  { name: 'Vodní hamr Dobřív', x: 20100, z: 3200, found: false },
];

test('fastTravelState povolí objevené památky, aktivity, garáž a zaparkované vlastní auto', () => {
  const radnice = fastTravelState({ name: 'Radnice', x: 20, z: -45, landmark: true }, { landmarks: LANDMARKS });
  assert.equal(radnice.supported, true);
  assert.equal(radnice.allowed, true);
  assert.equal(radnice.target.kind, 'landmark');
  assert.equal(radnice.confirm, '');

  const bowling = fastTravelState({ ...ACTIVITY_SITES[1], activity: true });
  assert.equal(bowling.allowed, true);
  assert.equal(bowling.target.kind, 'activity');
  assert.equal(bowling.target.x, ACTIVITY_SITES[1].returnPoint.x);
  assert.equal(bowling.target.direct, true);

  const garage = fastTravelState({ ...GARAGE, garage: true });
  assert.equal(garage.allowed, true);
  assert.equal(garage.target.kind, 'garage');

  const ownCar = { x: 140, z: 80, yaw: 1.1 };
  const toCar = fastTravelState({ name: 'Moje auto', x: 140, z: 80, ownedCar: true }, { garage: { active: ownCar } });
  assert.equal(toCar.allowed, true);
  assert.equal(toCar.target.kind, 'ownedCar');

  // Pokud hráč v autě už sedí, přesun k němu nedává smysl.
  const insideCar = fastTravelState(
    { name: 'Moje auto', x: 140, z: 80, ownedCar: true },
    { mode: 'car', car: ownCar, garage: { active: ownCar } },
  );
  assert.equal(insideCar.allowed, false);
  assert.equal(insideCar.locked, true);
  assert.match(insideCar.reason, /sedíš/);
});

test('fastTravelState zablokuje neobjevenou památku, pátrání a nepodporované cíle a vyžádá potvrzení při zakázce', () => {
  const hidden = fastTravelState(
    { name: 'Vodní hamr Dobřív', x: 20100, z: 3200, landmark: true },
    { landmarks: LANDMARKS },
  );
  assert.equal(hidden.supported, true);
  assert.equal(hidden.allowed, false);
  assert.equal(hidden.locked, true);
  assert.match(hidden.reason, /nejdřív objev/);

  const wanted = fastTravelState(
    { name: 'Radnice', x: 20, z: -45, landmark: true },
    { landmarks: LANDMARKS, wanted: 2 },
  );
  assert.equal(wanted.supported, true);
  assert.equal(wanted.allowed, false);
  assert.equal(wanted.locked, true);
  assert.match(wanted.reason, /pátrání/);

  const withJob = fastTravelState({ ...GARAGE, garage: true }, { hasActiveJob: true });
  assert.equal(withJob.allowed, true);
  assert.match(withJob.confirm, /ukončí/);

  const withBike = fastTravelState({ ...GARAGE, garage: true }, { hasActiveBike: true });
  assert.equal(withBike.allowed, true);
  assert.match(withBike.confirm, /ukončí/);
  assert.match(withBike.confirm, /elektrokole/);

  for (const unsupported of [
    { name: 'Americká', x: 100, z: 100, street: true },
    { name: 'Náměstí Republiky', x: 0, z: 0, stop: true },
    { name: 'Tramvaj 4', x: 0, z: 0, transitVehicle: true },
    { name: 'Kolo', x: 0, z: 0, bike: true },
    { name: 'Heliport', x: 0, z: 0, heli: true },
    { name: 'Služebna', x: 0, z: 0, police: true },
    { name: 'Vybrané místo', x: 500, z: 500 },
  ]) {
    const res = fastTravelState(unsupported, { landmarks: LANDMARKS });
    assert.equal(res.supported, false);
    assert.equal(res.allowed, false);
  }
});

test('findSafeFootSpot najde nejbližší volný bod mimo vozovku a respektuje minimální odstup u auta', () => {
  const world = {
    heightAt: () => 0,
    groundY: () => 0,
    onCarriageway: (x) => Math.abs(x) < 3,
  };
  const bounds = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };
  const spot = findSafeFootSpot(world, { x: 0, z: 0 }, bounds, () => true);
  assert.ok(spot);
  assert.ok(Math.abs(spot.x) >= 3);

  const besideCar = findSafeFootSpot(world, { x: 20, z: 0 }, bounds, () => true, { minRadius: 2.5 });
  assert.ok(besideCar);
  assert.ok(Math.hypot(besideCar.x - 20, besideCar.z) >= 2.49);
});

test('všech 53 památek, všechny 3 aktivity i garáž mají schůdný pěší bod uvnitř herní oblasti', async () => {
  const world = await worldFixture();
  const bounds = travelBounds(world, 'foot');
  const fakeGame = {
    world,
    _platformClear: (pt, radius = 0.65) =>
      world.inBounds(pt.x, pt.z, 0) &&
      world.buildingAt(pt.x, pt.z) < 0 &&
      !world.blocked(pt.x, pt.z, radius) &&
      !world.isWater(pt.x, pt.z),
  };

  assert.equal(world.meta.landmarks.length, 53);
  for (const [x, z, name] of world.meta.landmarks) {
    const spot = resolveFastTravelSpot(fakeGame, { kind: 'landmark', name, x, z, direct: false });
    assert.ok(spot, `Chybí bezpečný bod pro památku ${name}`);
    assert.ok(insideMap(bounds, spot.x, spot.z), `Bod mimo hranici pro památku ${name}`);
    assert.equal(world.isWater(spot.x, spot.z), false, `Bod ve vodě pro památku ${name}`);
  }

  for (const site of ACTIVITY_SITES) {
    const state = fastTravelState({ ...site, activity: true });
    const spot = resolveFastTravelSpot(fakeGame, state.target);
    assert.ok(spot, `Chybí bezpečný bod pro aktivitu ${site.name}`);
    assert.ok(insideMap(bounds, spot.x, spot.z), `Bod mimo hranici pro aktivitu ${site.name}`);
    assert.equal(world.isWater(spot.x, spot.z), false, `Bod ve vodě pro aktivitu ${site.name}`);
  }

  const garageSpot = resolveFastTravelSpot(fakeGame, fastTravelState({ ...GARAGE, garage: true }).target);
  assert.ok(garageSpot, 'Chybí bezpečný bod pro garáž');
  assert.ok(insideMap(bounds, garageSpot.x, garageSpot.z));
  assert.equal(world.isWater(garageSpot.x, garageSpot.z), false);
});

test('performFastTravel připraví okolí při vzdáleném cíli, respektuje zamítnutí potvrzení a brání dvojímu spuštění', async () => {
  const calls = [];
  const makeGame = (extra = {}) => ({
    wanted: 0,
    mode: 'foot',
    car: null,
    focus: { x: 0, z: 0 },
    player: {
      x: 0,
      z: 0,
      yaw: 0,
      place(x, z) {
        this.x = x;
        this.z = z;
      },
      setWalking: () => calls.push('walk'),
    },
    world: {
      playMinX: -5000,
      playMaxX: 25000,
      playMinZ: -5000,
      playMaxZ: 5000,
      heightAt: () => 0,
      groundY: () => 0,
      isWater: () => false,
      onCarriageway: () => false,
    },
    _platformClear: () => true,
    _toFoot(x, z) {
      this.player.place(x, z);
      this.focus = this.player;
      calls.push(['toFoot', x, z]);
    },
    jobs: {
      landmarks: [{ name: 'Dobřív', x: 2000, z: 0, found: true }],
      job: null,
      interrupt: () => calls.push('job'),
    },
    shifts: { active: null, end: () => calls.push('shift') },
    activities: { active: null },
    ride: null,
    garage: { active: null },
    chunks: {
      prepareStart: async () => {
        calls.push('prepareStart');
      },
    },
    colliders: { update: () => calls.push('colliders') },
    exploration: { markCircle: () => calls.push('explored') },
    render: () => calls.push('render'),
    areaMap: { notify: (msg, tone) => calls.push(['mapNotice', msg, tone]) },
    toggleMap: (open) => {
      calls.push(['map', open, Boolean(gameRef._resumeAfterMap)]);
    },
    save: () => {
      calls.push('save');
      return true;
    },
    hud: { toast: (msg) => calls.push(['toast', msg]) },
    ...extra,
  });
  let gameRef = null;

  // Zamítnutí potvrzení při aktivní zakázce nesmí hráče přesunout.
  const withJob = makeGame({
    jobs: { landmarks: [{ name: 'Dobřív', x: 2000, z: 0, found: true }], job: { type: 'taxi' } },
  });
  gameRef = withJob;
  const cancelled = await performFastTravel(
    withJob,
    { name: 'Dobřív', x: 2000, z: 0, landmark: true },
    { confirmFn: () => false },
  );
  assert.equal(cancelled, false);
  assert.equal(withJob.player.x, 0);
  assert.equal(calls.length, 0);
  assert.equal(await performFastTravel(withJob, { name: 'Dobřív', x: 2000, z: 0, landmark: true }), false);

  // Zamítnutí potvrzení při vypůjčeném elektrokole nesmí hráče přesunout.
  const withBike = makeGame({ bikes: { rental: { stand: { id: 'a' } } } });
  gameRef = withBike;
  let bikePrompt = '';
  const bikeCancelled = await performFastTravel(
    withBike,
    { name: 'Dobřív', x: 2000, z: 0, landmark: true },
    {
      confirmFn: (msg) => {
        bikePrompt = msg;
        return false;
      },
    },
  );
  assert.equal(bikeCancelled, false);
  assert.match(bikePrompt, /elektrokole/);
  assert.equal(calls.length, 0);

  // Během čekání se přesun nesmí spustit podruhé ani projít nově vzniklým pátráním.
  const nextPlace = { name: 'Dobřív', x: 2000, z: 0, landmark: true };
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  const waiting = performFastTravel(withBike, nextPlace, { confirmFn: () => pending });
  assert.equal(withBike.fastTravelBusy, true);
  assert.equal(await performFastTravel(withBike, nextPlace, { confirmFn: () => assert.fail('druhý dotaz') }), false);
  withBike.wanted = 1;
  answer(true);
  assert.equal(await waiting, false);
  assert.equal(withBike.fastTravelBusy, false);
  assert.equal(calls.length, 0);

  // Nenalezený schůdný bod zobrazí hlášku nad 2D mapou.
  const blocked = makeGame({ _platformClear: () => false });
  gameRef = blocked;
  const noSpot = await performFastTravel(blocked, { name: 'Dobřív', x: 2000, z: 0, landmark: true });
  assert.equal(noSpot, false);
  assert.deepEqual(calls.pop(), ['mapNotice', 'U tohoto místa se nepodařilo najít schůdné místo.', 'bad']);

  // Vzdálený přesun nad 400 m připraví dlaždice, kolize, překreslí scénu, zavře mapu s návratem do hry a uloží hru.
  const game = makeGame();
  gameRef = game;
  const statuses = [];
  const moved = await performFastTravel(
    game,
    { name: 'Dobřív', x: 2000, z: 0, landmark: true },
    { onStatus: (msg) => statuses.push(msg) },
  );
  assert.equal(moved, true);
  assert.equal(game.player.x, 2000);
  assert.equal(game.fastTravelBusy, false);
  assert.deepEqual(statuses, ['Připravuji okolí…']);
  assert.ok(calls.includes('prepareStart'));
  assert.ok(calls.includes('colliders'));
  assert.ok(calls.includes('render'));
  assert.ok(calls.includes('save'));
  assert.deepEqual(
    calls.find((c) => Array.isArray(c) && c[0] === 'map'),
    ['map', false, true],
  );

  // Vlastní cíl do 45 m od místa přistání se po přesunu zruší jedním voláním, vzdálenější zůstane.
  for (const [waypoint, cleared] of [
    [{ x: 1990, z: 0 }, true],
    [{ x: 500, z: 500 }, false],
  ]) {
    calls.length = 0;
    const jobs = {
      landmarks: [{ name: 'Dobřív', x: 2000, z: 0, found: true }],
      job: null,
      waypoint,
      clearWaypoint() {
        this.waypoint = null;
        calls.push('clearWaypoint');
      },
    };
    const traveller = makeGame({ jobs });
    gameRef = traveller;
    assert.equal(await performFastTravel(traveller, { name: 'Dobřív', x: 2000, z: 0, landmark: true }), true);
    assert.equal(calls.includes('clearWaypoint'), cleared);
    assert.equal(jobs.waypoint === null, cleared);
  }
});
