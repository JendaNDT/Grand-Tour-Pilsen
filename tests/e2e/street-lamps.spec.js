import { test, expect } from '@playwright/test';
import { gameUrl } from './game-url.js';

for (const mapped of [true, false]) {
  test(
    'U Prodejny má volný označník ' + (mapped ? 's mapovanými sloupy' : 'i bez mapovaných sloupů'),
    async ({ page }) => {
      if (!mapped) await page.route('**/data/lamp-survey.json', (route) => route.abort());
      await page.goto(gameUrl('/?debug&quality=low&view=300&hour=22'));
      await page.waitForFunction(() => window.__ready);
      const result = await page.evaluate(() => {
        const w = __game.world,
          s = w.transitStops.signs.find((stop) => stop.code === '53220/2');
        const ci = w.chunkIndex(s.x, s.z),
          lamps = [];
        for (let row = -1; row <= 1; row++)
          for (let col = -1; col <= 1; col++) {
            lamps.push(...w.lampsInTile(ci + row * w.cols + col));
          }
        const tile = __game.chunks.chunks.get(w.chunkIndex(0, 0));
        const batch = tile?.lamps?.poles?.children?.[0];
        const span = batch?.geometry?.getAttribute('aSpan');
        let westFacing = 0,
          eastFacing = 0,
          wallCount = 0,
          mismatches = 0;
        if (span && tile?.lamps?.entries) {
          for (let i = 0; i < tile.lamps.entries.length; i++) {
            const l = tile.lamps.entries[i];
            const sx = span.getX(i),
              sz = span.getY(i),
              headT = span.getZ(i),
              lift = span.getW(i);
            const ex = (l.endX ?? l.lightX) - l.x,
              ez = (l.endZ ?? l.lightZ) - l.z;
            if (Math.hypot(sx - ex, sz - ez) > 1e-3) mismatches++;
            if (Math.hypot(l.x + sx * headT - l.lightX, l.z + sz * headT - l.lightZ) > 1e-3) mismatches++;
            const isPole = !l.mount || l.mount === 'pole';
            if (isPole ? lift !== 0 : lift <= 0) mismatches++;
            if (l.mount === 'wall') wallCount++;
            if (isPole && sx < -0.5) westFacing++;
            if (isPole && sx > 0.5) eastFacing++;
          }
        }
        const koterovskaTile = w.chunkIndex(816, 688);
        const wireCount = w.lampsInTile(koterovskaTile).filter((l) => l.mount === 'wire').length;
        const wallSample = tile?.lamps?.entries?.find((l) => l.mount === 'wall');
        const wallHasBody = wallSample ? __game.lampBodies.bodies.has(wallSample.id) : false;
        return {
          fixedTransforms: [tile?.lamps?.poles, batch, tile?.lamps?.pools].every((o) => o?.matrixAutoUpdate === false),
          imported: w.lampSurvey.size > 0,
          plzenMappedOnly: !w.lampSurveyPlzen || lamps.every((l) => !l.id.includes('.')),
          distance: Math.min(
            ...lamps.filter((l) => !l.mount || l.mount === 'pole').map((l) => Math.hypot(l.x - s.x, l.z - s.z)),
          ),
          inRoad: lamps
            .filter((l) => !l.mount || l.mount === 'pole')
            .some((l) => w.insideOtherCarriageway(-1, l.x, l.z, 0)),
          westFacing,
          eastFacing,
          wallCount,
          wireCount,
          wallHasBody,
          mismatches,
        };
      });
      expect(result.fixedTransforms).toBe(true);
      expect(result.imported).toBe(mapped);
      expect(result.plzenMappedOnly).toBe(true);
      expect(result.distance).toBeGreaterThanOrEqual(1.5);
      expect(result.distance).toBeLessThan(100);
      expect(result.inRoad).toBe(false);
      expect(result.mismatches).toBe(0);
      expect(result.westFacing).toBeGreaterThan(0);
      expect(result.eastFacing).toBeGreaterThan(0);
      if (mapped) {
        expect(result.wallCount).toBeGreaterThan(0);
        expect(result.wireCount).toBeGreaterThan(0);
        expect(result.wallHasBody).toBe(false);
      }
    },
  );
}

test('pod mosty zůstanou zaměřené lampy celé pod deskou', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=low&view=300&hour=22'));
  await page.waitForFunction(() => window.__ready);
  const lamps = await page.evaluate(() => {
    const g = window.__game,
      w = g.world;
    const pole = (x, z) => {
      const tile = w.chunkIndex(x, z);
      const found = w.lampsInTile(tile).find((l) => Math.hypot(x - l.x, z - l.z) < 0.25);
      if (!found) return null;
      const { height, y, lightX, lightZ } = found;
      const level = Math.min(w.deckAt(x, z, Infinity, 0), w.deckAt(lightX, lightZ, Infinity, 0));
      g.colliders.update(x, z);
      while (g.lampBodies.pending.size) g.lampBodies.step(g.clock.now);
      const body = g.lampBodies.bodies.get(found.id);
      return {
        height,
        gap: level - 0.94 - (y + height + (0.14 * height) / 6.2),
        collisionHeight: body && 2 * (body.GetPosition().GetY() - y),
      };
    };
    // Skutečné zaměřené sloupy pod severním koncem mostu Generála Pattona a pod mostem Milénia.
    return [pole(-187.01, -455.98), pole(360.86, 688.38)];
  });
  for (const lamp of lamps) {
    expect(lamp).not.toBeNull();
    expect(lamp.height).toBeGreaterThanOrEqual(4.5);
    expect(lamp.gap).toBeGreaterThan(0.08);
    expect(lamp.collisionHeight).toBeCloseTo(lamp.height, 4);
  }
});

test('noční světelné louže lamp leží nad chodníkem, ne pod ním', async ({ page }) => {
  // Chodníky se staví od střední kvality. Na tomto místě stojí zaměřené sloupy na chodníku, který
  // je o 7 až 12 cm výš než terén.
  const spot = [-1500.8, -2904.7];
  await page.goto(gameUrl('/?debug&quality=medium&view=350&hour=22'));
  await page.waitForFunction(() => window.__ready);
  await page.evaluate(([x, z]) => {
    window.__freeze(true);
    window.__game.player.place(x + 30, z + 30);
  }, spot);
  await page.waitForFunction(([x, z]) => {
    const g = window.__game;
    g.chunks.update(x, z, 350, 40, g.world.heightAt(x, z));
    // Výšky louží nad chodníky se dopočítávají po částech, zkouška čeká na všechny.
    const tiles = [...g.chunks.chunks.values()];
    return (
      Boolean(g.chunks.chunks.get(g.world.chunkIndex(x, z))?.lamps?.pools) && tiles.every((t) => !t.lamps?.poolsPending)
    );
  }, spot);
  const result = await page.evaluate(() => {
    const g = window.__game,
      w = g.world;
    const lampTiles = [...g.chunks.chunks.values()].filter((tile) => tile.lamps?.pools);
    let vertices = 0,
      onSidewalk = 0,
      belowSidewalk = 0,
      belowGround = 0,
      worst = Infinity;
    for (const tile of lampTiles) {
      const position = tile.lamps.pools.geometry.getAttribute('position');
      const lamps = tile.lamps.entries;
      for (let i = 0; i < lamps.length; i++) {
        const lamp = lamps[i];
        // Každá lampa má 4 × 4 uzly sítě.
        for (let k = 0; k < 16; k++) {
          const at = i * 16 + k;
          const x = position.getX(at),
            y = position.getY(at),
            z = position.getZ(at);
          const ground = w.groundY(x, z, lamp.y + 1);
          const walk = w.sidewalkY(x, z);
          vertices++;
          if (Number.isFinite(walk) && walk > ground) onSidewalk++;
          if (Number.isFinite(walk) && y < walk + 0.1) belowSidewalk++;
          if (y < ground + 0.1) belowGround++;
          worst = Math.min(worst, y - Math.max(ground, Number.isFinite(walk) ? walk : -Infinity));
        }
      }
    }
    return { tiles: lampTiles.length, vertices, onSidewalk, belowSidewalk, belowGround, worst };
  });
  console.log(`Louže lamp: ${JSON.stringify(result)}`);
  expect(result.tiles).toBeGreaterThan(0);
  expect(result.vertices).toBeGreaterThan(100);
  // Bez chodníků ve výběru by zkouška nic neověřila.
  expect(result.onSidewalk).toBeGreaterThan(0);
  expect(result.belowSidewalk).toBe(0);
  expect(result.belowGround).toBe(0);
  expect(result.worst).toBeGreaterThanOrEqual(0.1);
});

test('světelná louže lampy pod mostem leží na zemi, ne na mostovce nad ní', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=low&view=300&hour=22'));
  await page.waitForFunction(() => window.__ready);
  // Zaměřený sloup pod severním koncem mostu Generála Pattona (stejný jako v zkoušce výše).
  await page.evaluate(() => {
    window.__freeze(true);
    window.__game.player.place(-187, -456);
  });
  await page.waitForFunction(() => {
    const g = window.__game;
    g.chunks.update(-187, -456, 300, 40, g.world.heightAt(-187, -456));
    const tile = g.chunks.chunks.get(g.world.chunkIndex(-187, -456));
    return Boolean(tile?.lamps?.pools) && !tile.lamps.poolsPending;
  });
  const result = await page.evaluate(() => {
    const g = window.__game,
      w = g.world;
    const tile = g.chunks.chunks.get(w.chunkIndex(-187, -456));
    const index = tile.lamps.entries.findIndex((l) => Math.hypot(-187.01 - l.x, -455.98 - l.z) < 0.25);
    if (index < 0) return null;
    const lamp = tile.lamps.entries[index];
    const position = tile.lamps.pools.geometry.getAttribute('position');
    const deck = w.deckAt(lamp.x, lamp.z, Infinity, 0);
    let top = -Infinity,
      bottom = Infinity;
    for (let k = 0; k < 16; k++) {
      top = Math.max(top, position.getY(index * 16 + k));
      bottom = Math.min(bottom, position.getY(index * 16 + k));
    }
    return { footY: lamp.y, deck, top, bottom };
  });
  expect(result).not.toBeNull();
  // Mostovka je nad lampou výš než metr, louže tedy musí zůstat u paty sloupu.
  expect(result.deck).toBeGreaterThan(result.footY + 1.5);
  expect(result.bottom).toBeGreaterThanOrEqual(result.footY - 0.5);
  expect(result.top).toBeLessThan(result.footY + 1);
  expect(result.top).toBeLessThan(result.deck - 0.5);
});

test('za chodu hry se výšky louží nad chodníky dopočítají samy po částech', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=medium&view=350&hour=22'));
  await page.waitForFunction(() => window.__ready);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  // Postava stojí v okolí, kde jsou zaměřené lampy na chodnících; hra běží a dlaždice se staví po snímcích.
  await page.evaluate(() => window.__game.player.place(-1500.8, -2904.7));
  await page.waitForFunction(
    () => {
      const tiles = [...window.__game.chunks.chunks.values()].filter((tile) => tile.lamps);
      return tiles.length >= 4 && tiles.every((tile) => !tile.lamps.poolsPending);
    },
    null,
    { timeout: 240_000 },
  );
});
