import assert from 'node:assert/strict';
import test from 'node:test';
import { LC, RC, RF } from '../src/config.js';
import { PATH_STAMP, stampPaths, terrainClassMask, terrainDetailMode } from '../src/world/terrain-classes.js';
import { BLEND_LATTICE, blendClasses, EDGE_FADE, interiorWeight, MASK_JITTER } from '../src/world/terrain-detail.js';

const box = (x, z, xx, zz) => [
  [x, z],
  [xx, z],
  [xx, zz],
  [x, zz],
];
function mock(polygons) {
  const l = { cls: [], pRing: [0], ringStart: [0], vx: [], vz: [] };
  for (const [cls, ...rings] of polygons) {
    l.cls.push(cls);
    for (const r of rings) {
      for (const [x, z] of r) {
        l.vx.push(x * 10);
        l.vz.push(z * 10);
      }
      l.ringStart.push(l.vx.length);
    }
    l.pRing.push(l.ringStart.length - 1);
  }
  return l;
}
test('maska terénu zachová otvor, břeh a přednost lesa před polem i na hraně dlaždice', () => {
  const l = mock([
    [LC.FARMLAND, box(0, 0, 8, 4)],
    [LC.FOREST, box(1, 0, 7, 4), box(3, 1, 5, 3)],
    [LC.WATER, box(5, 0, 8, 2)],
  ]);
  const groups = { [LC.FARMLAND]: 0, [LC.FOREST]: 1 };
  const west = terrainClassMask(l, [2, 0, 1], groups, 0, 0, 4, 4);
  const east = terrainClassMask(l, [2, 0, 1], groups, 4, 0, 4, 4);
  assert.deepEqual([...west], [4, 6, 6, 6, 4, 6, 6, 4, 4, 6, 6, 4, 4, 6, 6, 6]);
  assert.deepEqual([...east], [6, 0, 0, 0, 4, 0, 0, 0, 4, 6, 6, 4, 6, 6, 6, 4]);
  assert.equal(terrainClassMask(l, [2], groups, 0, 0, 4, 4), null);
});

// Dvě dlaždice po 8 m vedle sebe; cesty jsou zapsané jen v dlaždici, kde začínají.
function pathWorld(roads) {
  const world = {
    minX: 0,
    minZ: 0,
    cols: 2,
    rows: 1,
    r: { cls: [], flags: [], w: [] },
    rpx: [],
    rpz: [],
    rPieces: [[], []],
    tunnelRoads: new Set(),
  };
  for (const { cls, w = 1.4, flags = 0, tunnel = false, points, tile = 0 } of roads) {
    const road = world.r.cls.length;
    world.r.cls.push(cls);
    world.r.flags.push(flags);
    world.r.w.push(w);
    const start = world.rpx.length;
    for (const [x, z] of points) {
      world.rpx.push(x);
      world.rpz.push(z);
    }
    world.rPieces[tile].push(road, start, world.rpx.length - 1);
    if (tunnel) world.tunnelRoads.add(road);
  }
  return world;
}
const at = (mask, pixels, x, z, step = 0.5) => mask[Math.floor(z / step) * pixels + Math.floor(x / step)];

test('jemná maska kopíruje hranu plochy po půl metru', () => {
  const l = mock([[LC.MEADOW, box(0, 0, 4.3, 8)]]);
  const mask = terrainClassMask(l, [0], { [LC.MEADOW]: 0 }, 0, 0, 8, 16);
  // Střed bodu 8 leží na 4,25 m (uvnitř), bod 9 na 4,75 m (venku).
  assert.equal(mask[3 * 16 + 8], 1);
  assert.equal(mask[3 * 16 + 9], 0);
  assert.equal(mask.filter(Boolean).length, 9 * 16);
});

test('cesty v masce: polní cesta štěrk, pěšina hlína, chodník bez detailu', () => {
  const l = mock([[LC.MEADOW, box(0, 0, 8, 8)]]);
  const world = pathWorld([
    {
      cls: RC.TRACK,
      w: 2.8,
      points: [
        [0, 1],
        [8, 1],
      ],
    },
    {
      cls: RC.PATH,
      w: 1.4,
      points: [
        [0, 4],
        [8, 4],
      ],
    },
    {
      cls: RC.FOOTWAY,
      w: 2,
      points: [
        [0, 7],
        [8, 7],
      ],
    },
  ]);
  const mask = terrainClassMask(l, [0], { [LC.MEADOW]: 0 }, 0, 0, 8, 16, (m) => stampPaths(m, world, 0, 0, 8, 16));
  assert.equal(at(mask, 16, 4, 1), 3);
  assert.equal(at(mask, 16, 4, 4), 2);
  assert.equal(at(mask, 16, 4, 7), 0);
  // Mezi cestami zůstává louka; pás pěšiny má 85 % šířky (±0,595 m od osy).
  assert.equal(at(mask, 16, 4, 2.6), 1);
  assert.equal(at(mask, 16, 4, 4.4), 2);
  assert.equal(at(mask, 16, 4, 4.8), 1);
  assert.equal(PATH_STAMP, 0.85);
});

test('cesty v masce vynechají most, tunel a vodu a navazují přes hranu dlaždice', () => {
  const l = mock([
    [LC.MEADOW, box(0, 0, 16, 8)],
    [LC.WATER, box(0, 6, 16, 8)],
  ]);
  const groups = { [LC.MEADOW]: 0 };
  const world = pathWorld([
    {
      cls: RC.TRACK,
      w: 2,
      flags: RF.BRIDGE,
      points: [
        [0, 1],
        [16, 1],
      ],
    },
    {
      cls: RC.TRACK,
      w: 2,
      tunnel: true,
      points: [
        [0, 3],
        [16, 3],
      ],
    },
    {
      cls: RC.PATH,
      w: 2,
      points: [
        [2, 5],
        [14, 5],
      ],
    },
    {
      cls: RC.TRACK,
      w: 2,
      points: [
        [1, 0],
        [1, 8],
      ],
    },
  ]);
  const tile = (x) => terrainClassMask(l, [0, 1], groups, x, 0, 8, 16, (m) => stampPaths(m, world, x, 0, 8, 16));
  const west = tile(0),
    east = tile(8);
  assert.equal(at(west, 16, 4, 1), 1);
  assert.equal(at(west, 16, 4, 3), 1);
  assert.equal(at(west, 16, 1, 7), 0, 'voda zůstává bez detailu');
  assert.equal(at(west, 16, 1, 4), 3);
  // Pěšina je zapsaná jen v západní dlaždici, přesto ji má i východní a na hraně se shodují.
  assert.equal(at(east, 16, 2, 5), 2);
  for (let row = 0; row < 16; row++) assert.equal(west[row * 16 + 15], east[row * 16], 'řádek ' + row);
});

test('režim detailu terénu podle předvolby a přepínačů', () => {
  assert.equal(terrainDetailMode({ terrainDetail: false, name: 'low' }), 'vypnuto');
  assert.equal(terrainDetailMode({ terrainDetail: true, name: 'medium' }), 'zakladni');
  assert.equal(terrainDetailMode({ terrainDetail: true, name: 'high' }), 'plny');
  assert.equal(terrainDetailMode({ terrainDetail: true, name: 'ultra' }), 'plny');
  assert.equal(terrainDetailMode({ terrainDetail: true, name: 'high' }, 'puvodni'), 'puvodni');
  assert.equal(terrainDetailMode({ terrainDetail: true, name: 'medium' }, null, true), 'puvodni');
});

test('prolnutí dvou druhů povrchu podle vah rohů buňky mřížky', () => {
  assert.deepEqual(blendClasses([1, 1, 1, 1], 0.3, 0.7), { a: 1, b: 1, blend: 0 });
  const edge = blendClasses([1, 1, 6, 6], 0.5, 0.25);
  assert.equal(edge.a, 1);
  assert.equal(edge.b, 6);
  assert.ok(Math.abs(edge.blend - 0.25) < 1e-9);
  assert.ok(Math.abs(blendClasses([1, 1, 6, 6], 0.2, 0.5).blend - 0.5) < 1e-9);
  // Tři druhy: prolne se převládající s druhým nejsilnějším, nejslabší se vynechá.
  const three = blendClasses([1, 6, 4, 6], 0.6, 0.2);
  assert.equal(three.a, 6);
  assert.equal(three.b, 1);
  // Přechod je spojitý: malý posun v buňce mění podíl jen málo.
  const before = blendClasses([1, 6, 1, 6], 0.49, 0.5).blend,
    after = blendClasses([1, 6, 1, 6], 0.51, 0.5).blend;
  assert.ok(Math.abs(before - after) < 0.05);
});

test('materiál terénu má pro každý režim detailu vlastní sdílené uzly', async () => {
  const { makeTerrainMaterial } = await import('../src/world/materials.js');
  const { Texture } = await import('three/webgpu');
  const mask = new Texture(),
    map = new Texture();
  const nodes = new Map();
  for (const mode of ['puvodni', 'zakladni', 'plny']) {
    const a = makeTerrainMaterial(map, [], 0, true, mask, null, mode);
    const b = makeTerrainMaterial(new Texture(), [], 0, true, new Texture(), null, mode);
    assert.equal(a.normalNode, b.normalNode, mode);
    assert.equal(a.terrainClasses, mask);
    nodes.set(mode, a.normalNode);
    a.dispose();
    b.dispose();
  }
  assert.equal(new Set(nodes.values()).size, 3);
  // Bez masky se režim nepoužije.
  const plain = makeTerrainMaterial(map, [], 0, true, null, null, 'plny');
  assert.equal(plain.terrainClasses, undefined);
  plain.dispose();
});

test('dlážděná plocha PLAZA dostane kód dlažby a pěšina přes ni dlažbu nepřepíše', async () => {
  const { PLAZA_CODES } = await import('../src/world/terrain-classes.js');
  const l = mock([
    [LC.MEADOW, box(0, 0, 8, 8)],
    [LC.PLAZA, box(0, 0, 4, 8)],
    [LC.WATER, box(0, 6, 8, 8)],
  ]);
  const groups = { [LC.MEADOW]: 0, [LC.PLAZA]: 2 };
  const world = pathWorld([
    {
      cls: RC.FOOTWAY,
      w: 2,
      points: [
        [0, 3],
        [8, 3],
      ],
    },
  ]);
  const plaza = (id) => (id === 1 ? PLAZA_CODES.kostky : PLAZA_CODES.beton);
  const mask = terrainClassMask(l, [0, 1, 2], groups, 0, 0, 8, 16, (m) => stampPaths(m, world, 0, 0, 8, 16), plaza);
  assert.equal(at(mask, 16, 2, 1), PLAZA_CODES.kostky);
  // Pěšina přes náměstí: dlažba zůstane, na louce za ním pěšina detail vypne.
  assert.equal(at(mask, 16, 2, 3), PLAZA_CODES.kostky);
  assert.equal(at(mask, 16, 6, 3), 0);
  assert.equal(at(mask, 16, 6, 1), 1);
  // Voda přepíše i dlážděnou plochu.
  assert.equal(at(mask, 16, 2, 7), 0);
  // Bez kódu dlažby (?dlazba=0, nízká předvolba) zůstane plocha bez detailu jako dřív.
  const plain = terrainClassMask(l, [1], groups, 0, 0, 8, 16);
  assert.equal(plain, null);
});

test('materiál terénu s dlažbou má vlastní variantu uzlů', async () => {
  const { makeTerrainMaterial } = await import('../src/world/materials.js');
  const { Texture } = await import('three/webgpu');
  const a = makeTerrainMaterial(new Texture(), [], 1, true, new Texture(), null, 'plny', true);
  const b = makeTerrainMaterial(new Texture(), [], 1, true, new Texture(), null, 'plny', true);
  const c = makeTerrainMaterial(new Texture(), [], 1, true, new Texture(), null, 'plny', false);
  assert.equal(a.colorNode, b.colorNode);
  assert.notEqual(a.colorNode, c.colorNode);
  for (const m of [a, b, c]) m.dispose();
});

test('maska v obytné ploše dává kód 1 (tráva) jen tam, kde je zeleň (E112)', async () => {
  const { greenCoverEligible, stampGreenCover } = await import('../src/world/ground-cover.js');
  const l = mock([
    [LC.RESIDENTIAL, box(0, 0, 8, 8)],
    [LC.PARK, box(6, 0, 8, 4)],
    [LC.WATER, box(0, 6, 8, 8)],
  ]);
  const groups = { [LC.RESIDENTIAL]: 0, [LC.PARK]: 1 };
  // Zeleň z ortofota leží v levé polovině dlaždice (x < 4 m).
  const cover = (m) =>
    stampGreenCover(m, greenCoverEligible(l, [0, 1, 2], groups, 0, 0, 8, 16), 16, (i) => (i < 8 ? 230 : 20));
  const mask = terrainClassMask(l, [0, 1, 2], groups, 0, 0, 8, 16, null, null, cover);
  assert.equal(at(mask, 16, 1, 1), 1, 'zeleň v obytné ploše je tráva');
  assert.equal(at(mask, 16, 5, 1), 0, 'zpevněná místa zůstanou bez detailu');
  assert.equal(at(mask, 16, 7, 1), 1, 'park má trávu vlastní');
  assert.equal(at(mask, 16, 1, 7), 0, 'voda zůstane');
  // Bez zeleně v ortofotu nic nepřibude a maska obytné plochy zůstane prázdná jako dřív.
  const empty = terrainClassMask(l, [0], groups, 0, 0, 8, 16, null, null, (m) =>
    stampGreenCover(m, greenCoverEligible(l, [0], groups, 0, 0, 8, 16), 16, () => 0),
  );
  assert.equal(empty, null);
});

test('u hrany dlaždice posun šumem a prolnutí povrchů plynule slábnou, uvnitř se nemění', () => {
  const size = 128;
  assert.equal(EDGE_FADE, MASK_JITTER + BLEND_LATTICE);
  // Na hraně (v obou osách) je váha 0, od EDGE_FADE metrů dovnitř 1.
  assert.equal(interiorWeight(0, 64, size), 0);
  assert.equal(interiorWeight(64, size, size), 0);
  assert.equal(interiorWeight(size, 0, size), 0);
  assert.equal(interiorWeight(EDGE_FADE, 64, size), 1);
  assert.equal(interiorWeight(64, 64, size), 1);
  // Dlaždice jsou souměrné: stejně daleko od kterékoli hrany je stejná váha.
  const near = interiorWeight(0.7, 64, size);
  assert.ok(near > 0 && near < 1);
  for (const weight of [
    interiorWeight(size - 0.7, 64, size),
    interiorWeight(64, 0.7, size),
    interiorWeight(64, size - 0.7, size),
  ])
    assert.ok(Math.abs(weight - near) < 1e-12);
  // Váha roste od hrany dovnitř, takže na styku dvou dlaždic nevzniká schod.
  let previous = -1;
  for (let d = 0; d <= EDGE_FADE + 0.5; d += 0.1) {
    const weight = interiorWeight(d, 64, size);
    assert.ok(weight >= previous);
    previous = weight;
  }
  // V rohu rozhoduje bližší hrana.
  assert.equal(interiorWeight(0.4, 0.4, size), interiorWeight(0.4, 64, size));
});
