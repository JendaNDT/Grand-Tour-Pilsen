import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three/webgpu';
import { RC } from '../src/config.js';
import { allowsAutoLamp, indexLampSurvey, streetLamps, wallLamp, wireLamp } from '../src/world/lamps.js';
import {
  lampArmOffset,
  lampHeadAntiAlias,
  lampSpan,
  lampTransform,
  POOL_LIFT,
  poolGrid,
  poolY,
  refinePools,
} from '../src/world/tile-lamps.js';

function street(rows = []) {
  const world = {
    rPieces: [[0, 0, 1]],
    r: { cls: [RC.RESIDENTIAL], flags: [0], w: [6] },
    rpx: [0, 190],
    rpz: [0, 0],
    chunkIndex: (x) => Math.floor(x / 200),
    heightAt: () => 2,
    deckAt: () => -1e9,
    buildingAt: () => -1,
    isWater: () => false,
    collideCircle: () => false,
    blocksTramTrack: () => false,
    insideOtherCarriageway: (_, x, z) => Math.abs(z) < 3.15,
    nearestRoad: (x, z) => (Math.abs(z) < 18 ? { road: 0, x, z: 0, dx: 1, dz: 0, dist: Math.abs(z) } : null),
  };
  world.lampSurvey = indexLampSurvey(world, rows);
  return world;
}

test('světlo obou řad automatických sloupů míří k ose ulice', () => {
  const lamps = streetLamps(street(), 0);
  assert.ok(lamps.some((l) => l.z < 0) && lamps.some((l) => l.z > 0));
  for (const lamp of lamps) assert.ok(Math.abs(lamp.lightZ) < Math.abs(lamp.z));
});

test('mapovaný sloup má přednost i přes hranici dlaždice a parková lampa svítí pod sebe', () => {
  const world = street([
    [42, 201, 4],
    [43, 240, 60],
  ]);
  world.rpx[0] = 20;
  world.rpx[1] = 199;
  const plain = street();
  plain.rpx = world.rpx;
  assert.ok(streetLamps(plain, 0).some((l) => Math.hypot(l.x - 201, l.z - 4) < 24));
  const lamps = streetLamps(world, 1);
  assert.deepEqual(
    lamps.map((l) => [l.x, l.z]),
    [
      [201, 4],
      [240, 60],
    ],
  );
  assert.equal(lamps[1].lightX, lamps[1].x);
  assert.equal(lamps[1].lightZ, lamps[1].z);
  for (const l of streetLamps(world, 0)) assert.ok(Math.hypot(l.x - 201, l.z - 4) >= 24);
  lamps[0].intact = false;
  assert.equal(streetLamps(world, 1)[0].intact, undefined);
});

test('sloup ve vozovce ustoupí za obrubník, vynechá vybavení i nepoužitelný bod', () => {
  const world = street([
    [10, 38, 1],
    [11, 110, 50],
  ]);
  world.isWater = (x, z) => z > 40;
  world.transitStops = { tiles: new Map([[0, [{ kind: 'shelter', x: 38, z: 4 }]]]) };
  const lamps = streetLamps(world, 0),
    corrected = lamps.find((l) => l.id.endsWith('osm-10'));
  assert.equal(corrected.z, 4);
  assert.ok(Math.hypot(corrected.x - 38, corrected.z - 4) >= 2.4);
  // I po posunu podél ulice míří výložník kolmo k vozovce.
  assert.ok(Math.abs(corrected.lightX - corrected.x) < 1e-6);
  assert.ok(corrected.lightZ < corrected.z);
  assert.ok(!lamps.some((l) => l.id.endsWith('osm-11')));
  assert.ok(lamps.some((l) => !l.id.includes('osm-')));
});

test('svítidlo se vejde pod spodní desku i když pod most zasahuje jen výložník', () => {
  const w = street([[42, 70, 4]]);
  w.deckAt = (x, z, max) => (z < 3 ? [9, 8, -1e9].find((y) => y <= max) : -1e9);
  const lamp = streetLamps(w, 0).find((l) => l.id.endsWith('osm-42'));
  assert.ok(lamp.height > 4.5);
  assert.ok(lamp.y + lamp.height + 0.14 < 8 - 0.94);
  w.deckAt = (x, z, max) => (z < 3 && max >= 5 ? 5 : -1e9);
  w.lampSurvey = indexLampSurvey(w, [[42, 70, 4]]);
  assert.ok(!streetLamps(w, 0).some((l) => l.id.endsWith('osm-42')));
});

test('s plzeňským pasportem nevznikají automatické lampy v Plzni ani podél prázdných polí', () => {
  const w = street([[1, 20, 4]]);
  w.lampSurveyPlzen = true;
  w.districts = { at: (x) => (x < 100 ? 3 : 0) };
  w.bChunks = [Array(4).fill(0)];

  // Uvnitř Plzně se žádná automatická lampa negeneruje, zůstane jen zaměřený sloup.
  assert.equal(allowsAutoLamp(w, 0, RC.RESIDENTIAL, 50, 4), false);
  const plzenOnly = streetLamps(w, 0).filter((l) => l.x < 100);
  assert.deepEqual(
    plzenOnly.map((l) => [l.x, l.z]),
    [[20, 4]],
  );

  // Mimo Plzeň: prázdná silnice I.–III. třídy v polích bez budov nemá automatické lampy.
  assert.equal(allowsAutoLamp(w, 0, RC.PRIMARY, 150, 4), false);
  assert.equal(allowsAutoLamp(w, 0, RC.TERTIARY, 150, 4), false);
  // Obytná ulice nebo zastavěná dlaždice obce (>= 8 budov) mimo Plzeň osvětlení dostane.
  assert.equal(allowsAutoLamp(w, 0, RC.RESIDENTIAL, 150, 4), true);
  assert.equal(allowsAutoLamp(w, 0, RC.LIVING, 150, 4), true);
  w.bChunks = [Array(12).fill(0)];
  assert.equal(allowsAutoLamp(w, 0, RC.PRIMARY, 150, 4), true);
});

test('výložník i matice lampy míří ve světovém směru do silnice na všechny světové strany', () => {
  const entries = [
    { id: 'lamp/0/w', x: 10, y: 2, z: 20, height: 6.2, head: 0.5, lightX: 8.4, lightZ: 20, radius: 10 },
    { id: 'lamp/0/e', x: 10, y: 2, z: 20, height: 6.2, head: 0.5, lightX: 11.6, lightZ: 20, radius: 10 },
    { id: 'lamp/0/n', x: 30, y: 2, z: 40, height: 9, head: 0.7, lightX: 30, lightZ: 37, radius: 14 },
    { id: 'lamp/0/s', x: 50, y: 2, z: 60, height: 6.2, head: 0.5, lightX: 50, lightZ: 61.6, radius: 10 },
    { id: 'lamp/0/p', x: 70, y: 2, z: 80, height: 6.2, head: 0.5, lightX: 70, lightZ: 80, radius: 10 },
  ];
  const dir = new THREE.Vector3();
  const origin = new THREE.Vector3();

  for (const l of entries) {
    const [ax, az] = lampArmOffset(l);
    const ex = l.lightX - l.x,
      ez = l.lightZ - l.z;
    assert.ok(Math.abs(ax - ex) < 1e-5);
    assert.ok(Math.abs(az - ez) < 1e-5);
    const matrix = lampTransform(l);
    origin.set(0, 6.2, 0).applyMatrix4(matrix);
    assert.ok(Math.abs(origin.x - l.x) < 1e-5);
    assert.ok(Math.abs(origin.y - (l.y + l.height)) < 1e-5);
    assert.ok(Math.abs(origin.z - l.z) < 1e-5);
    // Výsledná světová poloha středu svítidla po posunu v shaderu musí přesně ležet nad (lightX, lightZ).
    assert.ok(Math.abs(origin.x + ax - l.lightX) < 1e-5);
    assert.ok(Math.abs(origin.z + az - l.lightZ) < 1e-5);
    const len = Math.hypot(ex, ez);
    if (len > 0) {
      dir.set(1, 0, 0).transformDirection(matrix);
      assert.ok(Math.abs(dir.x - ex / len) < 1e-5);
      assert.ok(Math.abs(dir.z - ez / len) < 1e-5);
    }
  }
});

test('nástěnná lampa se přichytí k vnější fasádě, podhled pod most a převěs mezi dvě protější zdi', () => {
  // Jedna budova [0..20] x [-12..-4] vysoká 14 m, ulice mezi z = -4 a z = +6, druhá budova [0..20] x [6..14]
  const bx = [0, 20, 20, 0, 0, 20, 20, 0];
  const bz = [-12, -12, -4, -4, 6, 6, 14, 14];
  const inBox = (x, z) => {
    if (x >= 0 && x <= 20 && z >= -12 && z <= -4) return 0;
    if (x >= 0 && x <= 20 && z >= 6 && z <= 14) return 1;
    return -1;
  };
  const world = {
    minX: -64,
    minZ: -64,
    gcols: 4,
    grows: 4,
    b: { bRing: [0, 1, 2], ringStart: [0, 4, 8] },
    bvx: bx,
    bvz: bz,
    bTop: [14, 14],
    bMinX: [0, 0],
    bMaxX: [20, 20],
    bMinZ: [-12, 6],
    bMaxZ: [-4, 14],
    bCellStart: Array.from({ length: 17 }, (_, i) => i * 2),
    bCellItems: Array.from({ length: 32 }, (_, i) => i % 2),
    heightAt: () => 2,
    deckAt: (x, _z, max = Infinity) => (x > 30 && x < 40 && max >= 8.2 ? 8.2 : -1e9),
    buildingAt: inBox,
    isWater: () => false,
    nearestRoad: (x, z) => ({ road: 0, x, z: 1, dx: 1, dz: 0, dist: Math.abs(z - 1) }),
    raycast: (x0, z0, x1, z1) => {
      const dz = z1 - z0;
      if (Math.abs(dz) < 1e-6) return 1;
      const tNorth = (-4 - z0) / dz;
      const tSouth = (6 - z0) / dz;
      let best = 1;
      for (const t of [tNorth, tSouth]) {
        if (t > 0 && t < best) {
          const hx = x0 + (x1 - x0) * t;
          if (hx >= 0 && hx <= 20) best = t;
        }
      }
      return best;
    },
  };

  // Nástěnná lampa u jižní fasády severního domu (z = -4) míří ven na jih (z = -3.1).
  const wall = wallLamp(world, { id: 'lamp/0/wall-1', x: 10, z: -3.5 });
  assert.equal(wall.mount, 'wall');
  assert.ok(Math.abs(wall.z - -4) < 1e-5);
  assert.ok(Math.abs(wall.lightZ - -3.1) < 1e-5);
  assert.equal(inBox(wall.lightX, wall.lightZ), -1);

  // Podhledové svítidlo pod mostovkou (x = 35, deck = 8.2) má mount === 'ceiling' a žádný výložník.
  const ceiling = wallLamp(world, { id: 'lamp/0/wall-2', x: 35, z: 0 });
  assert.equal(ceiling.mount, 'ceiling');
  assert.equal(ceiling.reach, 0);
  assert.ok(ceiling.height > 3.2 && ceiling.y + ceiling.height < 8.2 - 0.8);

  // Bod bez budovy i bez mostu nevisí ve vzduchu.
  assert.equal(wallLamp(world, { id: 'lamp/0/wall-3', x: 55, z: 50 }), null);

  // Převěsná lampa nad středem ulice (z = 1) se zavěsí na lanko mezi z = -4 a z = 6.
  const wire = wireLamp(world, { id: 'lamp/0/wire-1', x: 10, z: 1 });
  assert.equal(wire.mount, 'wire');
  assert.ok(Math.abs(wire.reach - 10) < 1e-3);
  assert.ok(Math.abs(wire.x + (wire.endX - wire.x) * wire.headT - 10) < 1e-4);
  assert.ok(Math.abs(wire.z + (wire.endZ - wire.z) * wire.headT - 1) < 1e-4);
  assert.equal(wireLamp(world, { id: 'lamp/0/wire-2', x: 55, z: 1 }), null);

  // lampSpan skryje stožár pro wall/ceiling/wire a zachová ho pro pole.
  assert.equal(lampSpan({ mount: 'pole', x: 0, y: 0, z: 0, height: 6.2, lightX: 1.6, lightZ: 0 })[3], 0);
  assert.ok(lampSpan(wall)[3] > 5);
  assert.ok(lampSpan(ceiling)[3] > 3);
  const [sx, sz, headT, lift] = lampSpan(wire);
  assert.ok(Math.abs(wire.x + sx * headT - wire.lightX) < 1e-4);
  assert.ok(Math.abs(wire.z + sz * headT - wire.lightZ) < 1e-4);
  assert.ok(lift > 6);
});

test('vyhlazení vzdálených svítidel ve dne ani zblízka nemění velikost a do dálky tlumí jas', () => {
  // Ve dne zůstává hlava lampy vždy v přesné fyzické velikosti.
  assert.deepEqual(lampHeadAntiAlias(0.4, 0), { expand: 0, energy: 1 });
  // Zblízka v noci (1 pixel = 0,03 m) také není potřeba zvětšovat.
  assert.deepEqual(lampHeadAntiAlias(0.03, 1), { expand: 0, energy: 1 });
  // V dálce hlava roste plynule s velikostí pixelu a úměrně tlumí jas.
  const mid = lampHeadAntiAlias(0.18, 1);
  const far = lampHeadAntiAlias(0.45, 1);
  assert.ok(mid.expand > 0 && far.expand > mid.expand);
  assert.ok(mid.energy < 1 && far.energy <= mid.energy && far.energy >= 0.24);
});

// Louže pod lampou má ležet nad skutečným povrchem: terénem, 10 cm vyvýšeným chodníkem i mostovkou
// u paty lampy, ne pod nimi (E131). Mostovka vysoko nad lampou se nepočítá.
function poolWorld({ sidewalk = 0, deck = null } = {}) {
  const lamp = {
    id: 7,
    mount: 'pole',
    x: 10,
    y: 2,
    z: 0,
    height: 6.2,
    head: 0.5,
    reach: 1.6,
    lightX: 11,
    lightZ: 0,
    radius: 10,
    intact: true,
  };
  const ground = (x, z, hint) => {
    const terrain = 2.05;
    const deckY = deck && x > deck.x ? deck.y : -Infinity;
    return deckY > terrain && deckY <= hint + 0.9 ? deckY : terrain;
  };
  return {
    lamp,
    world: {
      lampsInTile: () => [lamp],
      groundY: ground,
      walkY: (x, z, hint) => Math.max(ground(x, z, hint), z > 3 && z < 5 ? 2.05 + sidewalk : -Infinity),
      addObstacles() {},
      removeObstacles() {},
    },
  };
}

function poolVertices(world, lamp) {
  const { pp } = poolGrid(world, [lamp]);
  return Array.from({ length: pp.length / 3 }, (_, i) => [pp[i * 3], pp[i * 3 + 1], pp[i * 3 + 2]]);
}

test('louže lampy leží 10 cm nad chodníkem i nad terénem u vozovky', () => {
  const { world, lamp } = poolWorld({ sidewalk: 0.1 });
  const vertices = poolVertices(world, lamp);
  assert.equal(vertices.length, 16);
  for (const [x, y, z] of vertices) assert.equal(y, poolY(world, lamp, x, z));
  const onWalk = vertices.filter(([, , z]) => z > 3 && z < 5);
  const onRoad = vertices.filter(([, , z]) => z <= 3 || z >= 5);
  assert.ok(onWalk.length > 0 && onRoad.length > 0);
  for (const [, y] of onWalk) assert.ok(y >= 2.05 + 0.1 + 0.02, 'louže je nad chodníkem');
  for (const [, y] of onRoad) assert.ok(Math.abs(y - (2.05 + POOL_LIFT)) < 1e-9);
});

test('louže lampy u paty mostovky leží na ní, pod vysokým mostem na terénu', () => {
  const near = poolWorld({ deck: { x: 12, y: 2.4 } });
  const onDeck = poolVertices(near.world, near.lamp).filter(([x]) => x > 12);
  assert.ok(onDeck.length > 0);
  for (const [, y] of onDeck) assert.ok(Math.abs(y - (2.4 + POOL_LIFT)) < 1e-9, 'louže leží na mostovce');
  const high = poolWorld({ deck: { x: 0, y: 14 } });
  for (const [, y] of poolVertices(high.world, high.lamp))
    assert.ok(Math.abs(y - (2.05 + POOL_LIFT)) < 1e-9, 'louže pod mostem leží na terénu');
});

test('rychlý odhad louže nezná chodník, dopočítání po částech ho doplní a skončí u přesné sítě', () => {
  const { world, lamp } = poolWorld({ sidewalk: 0.1 });
  const second = { ...lamp, id: 8, lightZ: 20 };
  const entries = [lamp, second];
  const exact = poolGrid(world, entries).pp;
  const fast = poolGrid(world, entries, false).pp;
  assert.equal(fast.length, exact.length);
  // Odhad se liší jen tam, kde je chodník (z mezi 3 a 5), a je pak nižší.
  let lower = 0;
  for (let i = 1; i < exact.length; i += 3) {
    assert.ok(fast[i] <= exact[i] + 1e-12);
    if (fast[i] < exact[i] - 1e-9) lower++;
  }
  assert.ok(lower > 0);
  const position = new THREE.Float32BufferAttribute(fast, 3);
  // Hodiny postupují po 5 ms za lampu, lhůta 3 ms: každé volání zpracuje právě jednu lampu.
  let clock = 0;
  const now = () => (clock += 5);
  const first = refinePools(world, entries, position, 0, 3, now);
  assert.equal(first, 1, 'aspoň jedna lampa se dopočítá vždy, další už lhůta nedovolí');
  const rest = refinePools(world, entries, position, first, 3, now);
  assert.equal(rest, 2);
  for (let i = 0; i < exact.length; i++) assert.ok(Math.abs(position.array[i] - exact[i]) < 1e-5);
  // Bez lhůty se vše dopočítá najednou a už hotová síť zůstane stejná.
  const again = new THREE.Float32BufferAttribute(fast, 3);
  assert.equal(refinePools(world, entries, again, 0), 2);
  assert.deepEqual(Array.from(again.array), Array.from(position.array));
});
