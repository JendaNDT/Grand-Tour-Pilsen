import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { CROWD, crowdCost, openCrowdGame, placeCrowd } from './crowd.js';

// E144, krok 10: rozpočet vykreslování davu na náměstí Republiky. Reference tests/budgets-e144.json
// drží volání a trojúhelníky, které přidají postavy E137 (?postava=stylizovana, do kroku 10 výchozí hra)
// ve stejném davu: hrdina a chodci předvolby 3–95 m před kamerou, všechny průchody snímku (stíny i hlavní
// obraz). Realistické postavy (od kroku 11 výchozí) s úrovněmi podrobnosti nesmí v žádné předvolbě přidat
// víc. Obnovení reference (měří postavy E137): UPDATE_BUDGETS=1.

const budgetFile = new URL('../budgets-e144.json', import.meta.url);

for (const quality of ['ultra', 'high', 'medium', 'low']) {
  test(
    `E144 – dav realistických postav v předvolbě ${quality} se vejde do rozpočtu E137`,
    { tag: '@webgpu' },
    async ({ page }) => {
      test.setTimeout(600_000);
      const update = process.env.UPDATE_BUDGETS === '1';
      await page.setViewportSize({ width: 1280, height: 720 });
      const { errors } = await openCrowdGame(page, quality, update ? '&postava=stylizovana' : '');
      if (!update)
        await page.waitForFunction(
          () => __game.player.mesh.material.userData.atlas?.value.name === 'postavy-atlas',
          null,
          { timeout: 60_000 },
        );
      await placeCrowd(page, { count: CROWD[quality] });
      const cost = await crowdCost(page);
      const info = await page.evaluate(() => ({
        hero: __game.player.mesh.geometry.index.count / 3,
        levels: __game.characterLod.stats.levels,
        peds: __game.peds.peds.length,
      }));
      console.log(quality, JSON.stringify({ ...cost, ...info }));
      expect(info.peds).toBe(CROWD[quality]);
      expect(cost.calls).toBeGreaterThan(0);
      expect(cost.triangles).toBeGreaterThan(0);
      expect(errors).toEqual([]);
      const all = JSON.parse(await readFile(budgetFile, 'utf8').catch(() => '{}'));
      if (update) {
        await writeFile(
          budgetFile,
          JSON.stringify({ ...all, [quality]: { calls: cost.calls, triangles: cost.triangles } }, null, 2) + '\n',
        );
        return;
      }
      const reference = all[quality];
      expect(reference?.calls, 'chybí reference').toBeGreaterThan(0);
      expect(cost.calls, 'volání proti E137').toBeLessThanOrEqual(reference.calls);
      expect(cost.triangles, 'trojúhelníky proti E137').toBeLessThanOrEqual(reference.triangles);
      // nízká: hrdina nejvýš L1 (≤ 2 400 trojúhelníků) a nikdo na L0
      if (quality === 'low') {
        expect(info.hero).toBeLessThanOrEqual(2400);
        expect(info.levels.L0).toBe(0);
      } else expect(info.levels.L0).toBeGreaterThan(0);
    },
  );
}
