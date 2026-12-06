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
