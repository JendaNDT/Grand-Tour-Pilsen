import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlaceCard, formatTravelTime, landmarkProgress } from '../src/game/map-card.js';
import { formatDistance } from '../src/util/format.js';

test('formátování vzdálenosti, času a postupu památek', () => {
  assert.equal(formatDistance(340), '340 m');
  assert.equal(formatDistance(1450), '1,5 km');
  assert.equal(formatTravelTime(20), 'do 1 min');
  assert.equal(formatTravelTime(185), 'asi 3 min');
  assert.equal(formatTravelTime(4320), 'asi 1 h 12 min');
  assert.deepEqual(landmarkProgress([{ found: true }, { found: false }, { found: true }]), {
    found: 2,
    total: 3,
    text: 'Památky 2 / 3',
  });
});

test('karta památky odliší objevenou zajímavost a neobjevenou výzvu', () => {
  const landmarks = [
    { name: 'Radnice', x: 10, z: 20, found: true },
    { name: 'Velká synagoga', x: 100, z: 20, found: false },
  ];
  const foundCard = buildPlaceCard({ name: 'Radnice', x: 10, z: 20, landmark: true }, { landmarks });
  assert.equal(foundCard.badge, 'Objeveno');
  assert.match(foundCard.detail, /Renesanční radnice/);

  const hiddenCard = buildPlaceCard({ name: 'Velká synagoga', x: 100, z: 20, landmark: true }, { landmarks });
  assert.equal(hiddenCard.badge, 'Neobjeveno');
  assert.match(hiddenCard.detail, /Ještě neobjeveno/);
});

test('karta aktivit zobrazí osobní rekordy miniher i stav bez rekordu', () => {
  const stats = { minigolfBest: 9, bowlingBest: 142, targetSeriesBest: 8 };
  assert.equal(
    buildPlaceCard({ name: 'Škodaland', x: 0, z: 0, activity: true, golf: true }, { stats }).badge,
    'Minigolf · rekord 9 úderů',
  );
  assert.equal(
    buildPlaceCard({ name: 'Bowling U Papírny', x: 0, z: 0, activity: true, bowling: true }, { stats }).badge,
    'Bowling · rekord 142 bodů',
  );
  assert.equal(
    buildPlaceCard({ name: 'Sportovní terče v Lobzích', x: 0, z: 0, activity: true, targets: true }, { stats }).badge,
    'Terče · rekord 8 / 10',
  );
  assert.match(
    buildPlaceCard({ name: 'Škodaland', x: 0, z: 0, activity: true, golf: true }, { stats: {} }).detail,
    /Zatím bez rekordu/,
  );
});

test('karta zastávky MHD zobrazí až 3 nejbližší odjezdy včetně probíhajícího nástupu', () => {
  const timetable = {
    departuresAt: () => ({
      rows: [
        { ref: '1', type: 'tram', destination: 'Bolevec', time: 1005, boarding: true },
        { ref: '4', type: 'tram', destination: 'Košutka', time: 1180, boarding: false },
        { ref: '33', type: 'bus', destination: 'Goethova', time: 1360, boarding: false },
        { ref: '16', type: 'trolleybus', destination: 'Bory', time: 1600, boarding: false },
      ],
    }),
  };
  const card = buildPlaceCard(
    { name: 'Náměstí Republiky', title: 'Náměstí Republiky · stanoviště 1', x: 10, z: 10, stop: true, station: 5 },
    { timetable, clock: { now: 1000 } },
  );
  assert.equal(card.badge, 'Zastávka MHD');
  assert.equal(card.rows.length, 3);
  assert.equal(card.rows[0].timeText, 'Právě nastupuje');
  assert.equal(card.rows[1].timeText, 'za 3 min');
  assert.equal(card.rows[2].ref, '33');
});

test('karta garáže, vlastního auta a náhledu trasy ukáže stav a odhad času', () => {
  const garageEmpty = buildPlaceCard({ name: 'Garáž', x: 800, z: 200, garage: true }, { garage: { owned: null } });
  assert.match(garageEmpty.badge, /1\s350 Kč/);

  const garageOwned = buildPlaceCard(
    { name: 'Garáž', x: 800, z: 200, garage: true },
    {
      garage: { owned: { health: 55 }, active: { health: 55 }, repairPrice: 300, snapshot: () => ({ health: 55 }) },
      preview: { found: true, mode: 'car', distance: 2400, seconds: 192 },
    },
  );
  assert.equal(garageOwned.badgeTone, 'warn');
  assert.match(garageOwned.detail, /55 %/);
  assert.match(garageOwned.detail, /oprava za 300 Kč/);
  assert.equal(garageOwned.summary, 'Trasa 2,4 km · asi 3 min');

  const ownCar = buildPlaceCard(
    { name: 'Moje auto', x: 50, z: 50, ownedCar: true },
    {
      garage: { active: { health: 82 } },
      preview: { found: true, mode: 'foot', distance: 210, seconds: 150 },
    },
  );
  assert.equal(ownCar.badge, 'Moje auto · 82 %');
  assert.equal(ownCar.summary, 'Pěšky 210 m · asi 3 min');
});

test('karta jedoucího spoje MHD ukáže linku, příští zastávku a popisek tlačítka navigace', () => {
  const running = buildPlaceCard(
    {
      x: 120,
      z: 40,
      name: 'Tramvaj 4',
      title: 'Tramvaj 4 → Košutka',
      transitVehicle: true,
      type: 'tram',
      ref: '4',
      destination: 'Košutka',
      nextStop: { name: 'Náměstí Republiky', x: 180, z: 40, boarding: false, atTerminus: false, leavingRoute: false },
    },
    { focus: { x: 0, z: 40 }, preview: { found: true, mode: 'foot', distance: 180, seconds: 130 } },
  );
  assert.equal(running.badge, 'Tramvaj · linka 4');
  assert.equal(running.detail, 'Příští zastávka: Náměstí Republiky.');
  assert.equal(running.goLabel, 'Navigovat k příští zastávce');
  assert.equal(running.summary, 'Pěšky 180 m · asi 2 min');

  const ending = buildPlaceCard({
    x: 500,
    z: 40,
    name: 'Autobus 30',
    title: 'Autobus 30 → Bory',
    transitVehicle: true,
    type: 'bus',
    ref: '30',
    destination: 'Bory',
    nextStop: { name: 'Bory', x: 490, z: 40, boarding: false, atTerminus: true, leavingRoute: true },
  });
  assert.match(ending.detail, /Konečná zastávka: Bory/);
  assert.equal(ending.goLabel, 'Navigovat ke konečné');
});
