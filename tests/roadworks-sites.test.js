// Pracovní místa (E146, krok 1): seznam, rozložení a pravidla polohy na skutečných datech světa.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { RF } from '../src/config.js';
import { POLICE_STATIONS } from '../src/game/police-stations.js';
import {
  CROSSING_GAP,
  ROADWORKS_CENTER_GAP,
  ROADWORKS_DISTRICTS,
  ROADWORKS_SITES,
  SIGN_DISTANCES,
  SQUARE_CENTER,
  STATION_GAP,
  STOP_GAP,
  crewSpots,
  footprintPoints,
  localYaw,
  roadworksLayout,
  siteFrame,
  sitePieces,
  sitePoint,
  spotProblem,
} from '../src/game/roadworks-sites.js';
import { worldFixture } from './helpers/world-fixture.js';

const stops = JSON.parse(readFileSync(new URL('../public/data/timetable.json', import.meta.url))).stops;
const items = (site) => [...sitePieces(site), ...crewSpots(site)];
const points = (site) =>
  items(site).flatMap((item) =>
    footprintPoints(item).map(([a, o]) => ({ item: item.druh ?? item.role, ...sitePoint(site, a, o) })),
  );

test('seznam: 12 míst, 8 u silnic a 4 u kolejí, aspoň dvě v každém obvodu', () => {
  assert.equal(ROADWORKS_SITES.length, 12);
  assert.equal(new Set(ROADWORKS_SITES.map((s) => s.id)).size, 12);
  assert.equal(ROADWORKS_SITES.filter((s) => s.druh === 'silnice').length, 8);
  assert.equal(ROADWORKS_SITES.filter((s) => s.druh === 'koleje').length, 4);
  for (const obvod of [1, 2, 3, 4]) {
    assert.ok(ROADWORKS_SITES.filter((s) => s.obvod === obvod).length >= 2, `obvod Plzeň ${obvod}`);
  }
  for (const site of ROADWORKS_SITES) {
    assert.ok(['male', 'velke'].includes(site.velikost), site.id);
    assert.ok(ROADWORKS_DISTRICTS[site.obvod].includes(site.ctvrt), `${site.id}: ${site.ctvrt}`);
    assert.ok(Math.hypot(site.x - SQUARE_CENTER.x, site.z - SQUARE_CENTER.z) >= ROADWORKS_CENTER_GAP, site.id);
  }
});

test('rozložení: díly, dělníci a směry jsou opakovatelné a odpovídají velikosti a druhu', () => {
  const road = ROADWORKS_SITES.find((s) => s.druh === 'silnice' && s.velikost === 'velke');
  const small = ROADWORKS_SITES.find((s) => s.druh === 'silnice' && s.velikost === 'male');
  const track = ROADWORKS_SITES.find((s) => s.druh === 'koleje');
  const count = (site, druh) => sitePieces(site).filter((p) => p.druh === druh).length;
  assert.deepEqual(
    ['vykop', 'hlina', 'zabrana', 'kuzel'].map((d) => count(road, d)),
    [1, 1, 6, 6],
  );
  assert.deepEqual(
    ['vykop', 'hlina', 'zabrana', 'kuzel'].map((d) => count(small, d)),
    [1, 1, 6, 4],
  );
  assert.deepEqual(
    ['vykop', 'hlina', 'zabrana', 'kuzel'].map((d) => count(track, d)),
    [1, 1, 8, 0],
  );
  assert.equal(crewSpots(road).length, 3);
  assert.equal(crewSpots(small).length, 2);
  // nejvýš 14 těles na místě (zábrany, kužely a tabule)
  for (const site of ROADWORKS_SITES) {
    assert.ok(count(site, 'zabrana') + count(site, 'kuzel') + 1 <= 14, site.id);
  }
  assert.deepEqual(roadworksLayout(road, null), roadworksLayout(road, null));
  // osa místa: smer 90° míří na východ, výkop leží vpravo od osy (na jih)
  const frame = siteFrame({ x: 0, z: 0, smer: 90 });
  assert.ok(Math.abs(frame.tx - 1) < 1e-9 && Math.abs(frame.tz) < 1e-9);
  assert.ok(Math.abs(frame.ox) < 1e-9 && Math.abs(frame.oz - 1) < 1e-9);
  // dělníci hledí k vozovce (proti ose o)
  const yaw = localYaw(frame, -Math.PI / 2);
  assert.ok(Math.abs(Math.sin(yaw)) < 1e-9 && Math.abs(Math.cos(yaw) + 1) < 1e-9);
  // zábrany na koncích stojí napříč osou
  const ends = sitePieces(road).filter((p) => p.druh === 'zabrana' && p.natoceni);
  assert.equal(ends.length, 2);
});

test('každý díl i místo dělníka je mimo vozovku, chodník, pás chůze, koleje, budovy a vodu', async () => {
  const world = await worldFixture();
  for (const site of ROADWORKS_SITES) {
    let lo = Infinity,
      hi = -Infinity;
    for (const p of points(site)) {
      assert.equal(
        spotProblem(world, p.x, p.z),
        null,
        `${site.id}: ${p.item} v (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`,
      );
      const y = world.heightAt(p.x, p.z);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    assert.ok(hi - lo <= 0.3, `${site.id}: výška terénu se liší o ${(hi - lo).toFixed(2)} m`);
    assert.ok(
      world.districtAt(site.x, site.z) === site.ctvrt,
      `${site.id}: leží v ${world.districtAt(site.x, site.z)}`,
    );
  }
});

test('odstupy: zastávky MHD 30 m, přechody 15 m, služebny 50 m, žádný most ani tunel do 15 m', async () => {
  const world = await worldFixture();
  for (const site of ROADWORKS_SITES) {
    const layout = roadworksLayout(site, world);
    const all = [...points(site), ...(layout.sign ? [{ item: 'tabule', x: layout.sign.x, z: layout.sign.z }] : [])];
    for (const p of all) {
      for (const [name, x, z] of stops)
        assert.ok(Math.hypot(x - p.x, z - p.z) >= STOP_GAP, `${site.id}: ${p.item} u zastávky ${name}`);
      for (const [x, z] of world.meta.crossings)
        assert.ok(Math.hypot(x - p.x, z - p.z) >= CROSSING_GAP, `${site.id}: ${p.item} u přechodu`);
      for (const s of POLICE_STATIONS)
        assert.ok(Math.hypot(s.x - p.x, s.z - p.z) >= STATION_GAP, `${site.id}: ${p.item} u ${s.name}`);
    }
    const road = world.nearestRoad(site.x, site.z, 15, 99, 0, {});
    assert.ok(!road || !(world.r.flags[road.road] & (RF.BRIDGE | RF.TUNNEL)), `${site.id}: most nebo tunel`);
  }
});

test('tabule A15: u silnic 10–25 m před místem na volném místě, u kolejí žádná', async () => {
  const world = await worldFixture();
  for (const site of ROADWORKS_SITES) {
    const { sign } = roadworksLayout(site, world);
    if (site.druh === 'koleje') {
      assert.equal(sign, null, site.id);
      continue;
    }
    assert.ok(sign, `${site.id}: tabule nemá místo`);
    assert.ok(Math.abs(sign.a) >= SIGN_DISTANCES[0] && Math.abs(sign.a) <= SIGN_DISTANCES[1], site.id);
    assert.equal(spotProblem(world, sign.x, sign.z), null, site.id);
    // líc hledí proti přijíždějícím autům, tedy ven od místa
    const away = Math.sign(sign.a);
    const frame = siteFrame(site);
    assert.ok(Math.sin(sign.yaw) * frame.tx * away + Math.cos(sign.yaw) * frame.tz * away > 0.99, site.id);
  }
});
