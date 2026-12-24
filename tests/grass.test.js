import test from 'node:test';
import assert from 'node:assert/strict';
import { grassPatch, grassGreenness } from '../src/world/grass.js';
import { LC } from '../src/config.js';

test('trsy se při návratu nemění a vynechají okraj louky, cestu, vodu i dům', () => {
  const w = {
    l: { cls: [LC.MEADOW] },
    chunkIndex: () => 0,
    landContains: (i, x, z) => x < 15,
    buildingAt: (x, z) => (z > 13 ? 1 : -1),
    isWater: (x, z) => x < 3,
    heightAt: () => 5,
    onCarriageway: (x, z, y, pad, maxClass) => {
      assert.equal(maxClass, 99);
      return z < 3;
    },
  };
  const manager = { world: w, landIndex: { polys: [[0]] } };
  const sample = () => grassPatch(manager, 0, 0, () => null);
  const rows = sample();
  assert.deepEqual(rows, sample());
  assert.ok(rows.length > 40);
  for (let k = 0; k < rows.length; k += 4) {
    assert.ok(rows[k] >= 3 && rows[k] < 15 && rows[k + 2] >= 3 && rows[k + 2] <= 13);
    assert.equal(rows[k + 1], 5);
  }
  assert.ok(grassGreenness(48, 130, 45) > grassGreenness(142, 110, 87));
});

test('trs nestojí do 0,3 m od okraje pěšiny a šířka z mapy má přednost (E109)', async () => {
  const { worldFixture } = await import('./helpers/world-fixture.js');
  const { pathWidths, TRODDEN_EDGE } = await import('../src/world/path-field.js');
  const world = await worldFixture();
  const widths = pathWidths(world);
  assert.equal(TRODDEN_EDGE, 0.3);
  // Pěšina 13277 má ve hře šířku 1 m, podle mapy 0,3 m.
  const road = 13277,
    p = world.rOff[road];
  assert.equal(widths[road], Math.fround(world.roadTaggedWidth(road)));
  const ax = world.rpx[p],
    az = world.rpz[p],
    dx = world.rpx[p + 1] - ax,
    dz = world.rpz[p + 1] - az,
    length = Math.hypot(dx, dz);
  const at = (offset) => {
    const x = ax + dx / 2 + (-dz / length) * offset,
      z = az + dz / 2 + (dx / length) * offset;
    return world.onCarriageway(x, z, world.heightAt(x, z), TRODDEN_EDGE, 99, undefined, widths);
  };
  assert.ok(at(0.4), '0,25 m od okraje podle mapy trs nestojí');
  assert.ok(!at(0.6), '0,45 m od okraje už ano');
  const x = ax + dx / 2 + (-dz / length) * 0.6,
    z = az + dz / 2 + (dx / length) * 0.6;
  assert.ok(world.onCarriageway(x, z, world.heightAt(x, z), TRODDEN_EDGE, 99), 'bez E109 platí šířka hry');
});

test('trsy předají šířky pěšin z mapy a odstup sešlapaného okraje', () => {
  const widths = Object.assign(new Float32Array(1), { maxHalf: 1 });
  const calls = [];
  const w = {
    l: { cls: [LC.MEADOW] },
    chunkIndex: () => 0,
    landContains: () => true,
    buildingAt: () => -1,
    isWater: () => false,
    heightAt: () => 5,
    onCarriageway: (...args) => calls.push(args) && false,
  };
  grassPatch({ world: w, landIndex: { polys: [[0]] }, pathWidths: widths }, 0, 0, () => null);
  assert.ok(calls.length > 0);
  for (const args of calls) {
    assert.equal(args[3], 0.3);
    assert.equal(args[6], widths);
  }
});

test('trsy v obytné ploše jen na zeleni z ortofota, s hustotou 0,35 (E112)', async () => {
  const { URBAN_DENSITY } = await import('../src/world/grass.js');
  assert.equal(URBAN_DENSITY, 0.35);
  const w = {
    l: { cls: [LC.RESIDENTIAL] },
    chunkIndex: () => 0,
    landContains: () => true,
    buildingAt: () => -1,
    isWater: () => false,
    heightAt: () => 5,
    onCarriageway: () => false,
  };
  const cells = (greenery) => {
    const out = [];
    for (let c = 0; c < 6; c++)
      out.push(
        ...grassPatch(
          {
            world: w,
            landIndex: { polys: [[0]] },
            greenery,
            orthophotoEnabled: true,
            // Zeleň jen v západní polovině každé buňky (x mod 16 < 8).
            groundCover: (x) => (((x % 16) + 16) % 16 < 8 ? 255 : 0),
          },
          c,
          0,
          () => null,
        ),
      );
    return out;
  };
  const rows = cells(true);
  assert.ok(rows.length > 0, 'na zeleni trsy rostou');
  for (let k = 0; k < rows.length; k += 4) assert.ok(((rows[k] % 16) + 16) % 16 < 8, `trs ${rows[k]} stojí na zeleni`);
  // Hustota: 49 míst v buňce, polovina na zeleni, z nich asi 35 %.
  const share = rows.length / 4 / (6 * 49 * 0.5);
  assert.ok(share > 0.2 && share < 0.5, `podíl ${share}`);
  assert.equal(cells(false).length, 0, 'bez zeleně (?zelen=0) v zástavbě tráva neroste jako dřív');
});

// E111: rychlá cesta a blízký prstenec nad testovacím světem.
async function fixtureManager() {
  const { worldFixture } = await import('./helpers/world-fixture.js');
  const { buildLandIndex } = await import('../src/world/ground-texture.js');
  const { pathWidths } = await import('../src/world/path-field.js');
  const world = await worldFixture();
  return { world, landIndex: buildLandIndex(world, { at: () => false }), pathWidths: pathWidths(world) };
}

test('rychlá cesta dává na 50 buňkách stejné trsy jako plná kontrola (E111)', async () => {
  const { GRASS_RINGS, cellObstacles, OPEN_BLOCK } = await import('../src/world/grass.js');
  const manager = await fixtureManager();
  // Smetanovy sady, louka u Klabavy, trávník na Lochotíně, okraj lesa u Klabavy, Borský park.
  const places = [
    [-264, 254],
    [12096, -1004],
    [-934, -2305],
    [12221, -1107],
    [-1090, 1160],
  ];
  let open = 0,
    checked = 0,
    clumps = 0;
  for (let n = 0; n < 50; n++) {
    const [x, z] = places[n % places.length];
    const cx = Math.floor(x / 16) + ((n * 7) % 5) - 2,
      cz = Math.floor(z / 16) + ((n * 3) % 5) - 2;
    const obstacles = cellObstacles(manager, cx * 16, cz * 16);
    for (let b = 0; b < 16; b += OPEN_BLOCK)
      for (let a = 0; a < 16; a += OPEN_BLOCK) {
        const area = obstacles.area(cx * 16 + a, cz * 16 + b, cx * 16 + a + OPEN_BLOCK, cz * 16 + b + OPEN_BLOCK);
        if (area === undefined) checked++;
        else open++;
      }
    for (const ring of [GRASS_RINGS.far, GRASS_RINGS.near]) {
      const fast = grassPatch(manager, cx, cz, () => null, { ring });
      assert.deepEqual(
        fast,
        grassPatch(manager, cx, cz, () => null, { ring, fast: false }),
        `buňka ${cx}, ${cz}`,
      );
      clumps += fast.length / 4;
    }
  }
  assert.ok(open > 100 && checked > 100, `rychlých čtverců ${open}, kontrolovaných ${checked}`);
  assert.ok(clumps > 5000, `trsů ${clumps}`);
});

test('rychlá cesta nepustí silnici, budovu ani okraj plochy do 1 m (E111)', async () => {
  const { cellObstacles, openCellArea } = await import('../src/world/grass.js');
  const manager = await fixtureManager();
  const w = manager.world;
  // Louka u Klabavy je otevřená celá.
  assert.equal(w.l.cls[openCellArea(manager, 12096, -1008)], LC.MEADOW);
  // Buňka s budovou, buňka přes silnici.
  const building = 0,
    bx = w.bMinX[building],
    bz = w.bMinZ[building];
  assert.equal(openCellArea(manager, bx - 8, bz - 8), undefined);
  const p = w.rOff[13277];
  assert.equal(openCellArea(manager, w.rpx[p] - 8, w.rpz[p] - 8), undefined);
  // Čtverec, jehož hranice je 0,9 m od budovy, rychlý není.
  const obstacles = cellObstacles(manager, bx - 24, bz - 8, 24);
  assert.equal(obstacles.area(bx - 5, bz, bx - 0.9, bz + 4), undefined);
});

test('blízký prstenec má hustotu podle plochy v mezích ±10 % (E111)', async () => {
  const { GRASS_RINGS } = await import('../src/world/grass.js');
  const near = GRASS_RINGS.near;
  assert.equal(near.side, 24);
  for (const [cls, expected] of [
    [LC.MEADOW, 1],
    [LC.GRASS, 0.8],
    [LC.PARK, 0.6],
  ]) {
    const w = {
      l: { cls: [cls] },
      chunkIndex: () => 0,
      landContains: () => true,
      buildingAt: () => -1,
      isWater: () => false,
      heightAt: () => 5,
      onCarriageway: () => false,
    };
    let count = 0;
    for (let c = 0; c < 4; c++)
      count += grassPatch({ world: w, landIndex: { polys: [[0]] } }, c, 3, () => null, { ring: near }).length / 4;
    const share = count / (4 * 24 * 24);
    assert.ok(Math.abs(share - expected) <= expected * 0.1, `${cls}: ${share}`);
    // Nejvýš asi 2,25 trsu na m² (louka).
    assert.ok(count / (4 * 256) <= 2.25 * 1.1);
  }
});

test('blízký prstenec se na okraji plynule ředí v pásu 4 m (E111)', async () => {
  const { ringFade, RING_BAND } = await import('../src/world/grass.js');
  const edge = 20,
    band = RING_BAND[1];
  assert.equal(band, 4);
  // Podíl viditelných trsů (rovnoměrné pořadí ředění) podle vzdálenosti od kamery.
  const visible = (distance) => {
    let sum = 0;
    for (let k = 0; k < 1000; k++) sum += ringFade(distance, edge, band, (k + 0.5) / 1000);
    return sum / 1000;
  };
  assert.equal(visible(edge - band - 1.01), 1, 'uvnitř prstence všechny');
  assert.equal(visible(edge), 0, 'na okraji žádný');
  let previous = 1;
  for (let d = edge - band - 1; d <= edge; d += 0.25) {
    const share = visible(d);
    assert.ok(share <= previous + 1e-9, `klesá v ${d}`);
    // Žádný skok: na 0,25 m ubude nejvýš 10 % trsů.
    assert.ok(previous - share <= 0.1, `skok v ${d}: ${previous} → ${share}`);
    previous = share;
  }
});

test('tři tvary trsu, barva paty podle země a sklon terénu (E111)', async () => {
  const { bladePositions, clumpColor, GRASS_RINGS, GRASS_SHAPES, MAX_SCALE } = await import('../src/world/grass.js');
  const tallest = (shape) => Math.max(...bladePositions(shape).filter((_, k) => k % 3 === 1));
  assert.equal(bladePositions(0).length, 6 * 9, 'nízký trs má 6 stébel');
  assert.equal(bladePositions(1).length, 4 * 9, 'dnešní trs má 4 stébla');
  assert.equal(bladePositions(2).length, 3 * 9, 'vyšší trs má 3 stébla');
  assert.ok(tallest(0) * MAX_SCALE <= 0.18 + 1e-9);
  assert.ok(tallest(2) * MAX_SCALE <= 0.45 + 1e-9 && tallest(2) * MAX_SCALE > 0.4);
  assert.ok(GRASS_SHAPES.every((shape, k) => Math.abs(tallest(k) - shape.height) < 1e-9));
  // Barva paty: louka bez ortofota má odstín plochy na zemi (#869d54, tmavší a méně žlutá od E148), ortofoto ji posune.
  const meadow = clumpColor(LC.MEADOW, null, 0.5);
  const ground = [0x86, 0x9d, 0x54].map((v) => (v / 255) ** 2.2);
  meadow.forEach((v, k) => assert.ok(Math.abs(v - ground[k]) < 0.01, `složka ${k}`));
  const darker = clumpColor(LC.MEADOW, [60, 80, 40], 0.5);
  assert.ok(darker[1] < meadow[1]);
  assert.ok(clumpColor(LC.MEADOW, null, 0)[1] < clumpColor(LC.MEADOW, null, 1)[1], 'odstín podle trsu');
  // Trsy nesou barvu, kód a sklon; na svahu se normála skloní proti stoupání.
  const w = {
    l: { cls: [LC.MEADOW] },
    chunkIndex: () => 0,
    landContains: () => true,
    buildingAt: () => -1,
    isWater: () => false,
    heightAt: (x) => 0.5 * x,
    onCarriageway: () => false,
  };
  const rows = grassPatch({ world: w, landIndex: { polys: [[0]] } }, 0, 0, () => null, { ring: GRASS_RINGS.near });
  assert.equal(rows.looks.length, (rows.length / 4) * 6);
  const shapes = new Set();
  for (let k = 0; k < rows.looks.length; k += 6) {
    const code = rows.looks[k + 3];
    assert.ok(code >= 4 && code < 7, 'blízký prstenec');
    shapes.add(Math.floor(code - 4));
    assert.ok(Math.abs(rows.looks[k + 4] + 0.5 / Math.hypot(0.5, 1)) < 1e-9, 'sklon ve směru x');
    assert.ok(Math.abs(rows.looks[k + 5]) < 1e-9);
  }
  assert.deepEqual([...shapes].sort(), [0, 1, 2]);
});

test('?trava=puvodni a ?obraz=puvodni vrátí původní trávu (E111)', async () => {
  const { grassOriginal } = await import('../src/world/grass.js');
  assert.equal(grassOriginal(), false);
  assert.equal(grassOriginal('puvodni'), true);
  assert.equal(grassOriginal(null, true), true);
  assert.equal(grassOriginal('1'), false);
});

test('E146 – ve výkopu a hromadě hlíny pracovních míst tráva neroste, jinde se nic nemění', async () => {
  const { GRASS_RINGS, inGrassHole } = await import('../src/world/grass.js');
  const { ROADWORKS_SITES, roadworksLayout } = await import('../src/game/roadworks-sites.js');
  const { roadworksGrassHoles } = await import('../src/world/roadworks-view.js');
  const manager = await fixtureManager();
  const w = manager.world;
  const layouts = ROADWORKS_SITES.map((site) => roadworksLayout(site, w));
  const holes = roadworksGrassHoles(layouts);
  let removed = 0,
    kept = 0;
  try {
    for (const layout of layouts) {
      const pit = layout.pieces.find((piece) => piece.druh === 'vykop');
      const cx = Math.floor(pit.x / 16),
        cz = Math.floor(pit.z / 16);
      for (const ring of [GRASS_RINGS.far, GRASS_RINGS.near]) {
        w.grassHoles = undefined;
        const before = grassPatch(manager, cx, cz, () => null, { ring });
        w.grassHoles = holes;
        const after = grassPatch(manager, cx, cz, () => null, { ring });
        assert.deepEqual(
          after,
          grassPatch(manager, cx, cz, () => null, { ring, fast: false }),
          layout.site.id,
        );
        for (let k = 0; k < after.length; k += 4) assert.equal(inGrassHole(holes, after[k], after[k + 2]), false);
        // Trsy mimo díry zůstanou stejné a ve stejném pořadí.
        const outside = [];
        for (let k = 0; k < before.length; k += 4)
          if (!inGrassHole(holes, before[k], before[k + 2])) outside.push(...before.slice(k, k + 4));
          else removed++;
        assert.deepEqual([...after], outside, layout.site.id);
        kept += after.length / 4;
      }
    }
  } finally {
    w.grassHoles = undefined;
  }
  assert.ok(removed > 20, `odstraněno ${removed} trsů`);
  assert.ok(kept > removed, `zůstalo ${kept} trsů`);
});

test('trs zblízka zhoustne na víc stébel bez dalších trojúhelníků (E148)', async () => {
  const { BLADES_PER_TUFT, TUFT_SCATTER, TUFT_WIDTH, bladePositions, tuftBlade, tuftSpread } =
    await import('../src/world/grass.js');
  for (const shape of [0, 1, 2]) {
    const positions = bladePositions(shape),
      spread = tuftSpread(positions);
    assert.equal(spread.length / 4, positions.length / 3, 'každý vrchol má svůj údaj');
    for (let t = 0; t < positions.length / 9; t++) {
      const foot = (corner, axis) => positions[t * 9 + corner * 3 + axis],
        move = (corner, axis) => spread[t * 12 + corner * 4 + 1 + axis];
      const width = Math.hypot(foot(1, 0) - foot(0, 0), foot(1, 2) - foot(0, 2));
      const wide = Math.hypot(
        foot(1, 0) + move(1, 0) - foot(0, 0) - move(0, 0),
        foot(1, 2) + move(1, 1) - foot(0, 2) - move(0, 1),
      );
      assert.ok(Math.abs(wide / width - TUFT_WIDTH) < 1e-9);
      // Špička zůstane uprostřed mezi patami a trs se rozestoupí nejvýš o TUFT_SCATTER.
      assert.ok(Math.abs(move(2, 0) - (move(0, 0) + move(1, 0)) / 2) < 1e-9);
      assert.ok(Math.hypot(move(2, 0), move(2, 1)) <= TUFT_SCATTER);
    }
  }
  // Napříč trsem u země je střídavě BLADES_PER_TUFT stébel a mezery mezi nimi.
  const crossings = (rise) => {
    let count = 0,
      inside = false;
    for (let side = -1; side <= 1; side += 0.002) {
      const now = tuftBlade(side, rise, 0.37);
      if (now && !inside) count++;
      inside = now;
    }
    return count;
  };
  assert.ok(crossings(0.1) >= BLADES_PER_TUFT - 1 && crossings(0.1) <= BLADES_PER_TUFT);
  assert.ok(crossings(0.6) < crossings(0.1), 'krajní stébla jsou kratší');
  // V dálce výkroj mizí a trojúhelník je znovu jedno plné stéblo.
  for (let side = -1; side <= 1; side += 0.05) assert.equal(tuftBlade(side, 0.95, 0.37, 0), true);
});
