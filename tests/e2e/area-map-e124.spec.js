import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

test(
  'E124 – rychlý přesun funguje na objevené památky i do vzdáleného Dobříva, blokuje neobjevené a pátrání a přežije uložení',
  { tag: '@zaklad' },
  async ({ page }) => {
    await page.goto(gameUrl('/?debug&quality=low&adapt=0&date=2026-11-09&hour=10'));
    await waitForGame(page);
    await page.getByRole('button', { name: 'Hrát', exact: true }).click();

    const setup = await page.evaluate(() => {
      __freeze(true);
      const g = __game;
      for (const lm of g.jobs.landmarks) lm.found = false;
      const dobriv = g.jobs.landmarks.find((l) => l.name.includes('Dobřív'));
      if (dobriv) dobriv.found = true;
      g.toggleMap(true);
      return {
        startX: g.player.x,
        startZ: g.player.z,
        startNow: g.clock.now,
        dobrivName: dobriv.name,
        dobrivX: dobriv.x,
        dobrivZ: dobriv.z,
      };
    });

    // Neobjevená památka nenabízí Přenést se sem a vysvětlí důvod.
    const search = page.getByRole('searchbox');
    await search.fill('Velka synagoga');
    await page.locator('#bigmap-results button', { hasText: 'Velká synagoga' }).click();
    await expect(page.locator('#map-travel')).toBeHidden();
    await expect(page.locator('#map-travel-note')).toHaveText('Pro rychlý přesun místo nejdřív objev.');

    // Aktivita při policejním pátrání je zablokovaná s jasnou hláškou.
    await page.evaluate(() => {
      __game.wanted = 1;
      __game.pursuitOffence = { reason: 'Krádež auta', serious: false };
    });
    await page.locator('#bigmap-categories button[data-category="activities"]').click();
    await page.locator('#bigmap-results button', { hasText: 'Bowling U Papírny' }).click();
    await expect(page.locator('#map-travel')).toBeHidden();
    await expect(page.locator('#map-travel-note')).toHaveText('Během policejního pátrání se nelze rychle přesunout.');

    await page.locator('#bigmap-canvas').focus();
    await page.keyboard.press('t');
    await expect(page.locator('#bigmap')).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Rychlý přesun' })).toBeHidden();

    // Po skončení pátrání se tlačítko odemkne; při aktivní zakázce si vyžádá potvrzení.
    await page.evaluate(() => {
      __game.wanted = 0;
      __game.pursuitOffence = null;
      __game.jobs.job = { type: 'taxi' };
      __game.areaMap.render();
    });
    await expect(page.locator('#map-travel')).toBeVisible();
    await search.focus();
    await page.keyboard.press('t');
    await expect(search).toHaveValue('t');
    await expect(page.getByRole('dialog', { name: 'Rychlý přesun' })).toBeHidden();
    await search.fill('');
    await page.locator('#map-travel').click();
    const dialog = page.getByRole('dialog', { name: 'Rychlý přesun' });
    await expect(dialog).toContainText('ukončí');
    await dialog.getByRole('button', { name: 'Zrušit' }).click();
    await expect(page.locator('#bigmap')).toBeVisible();
    const afterCancel = await page.evaluate(() => ({ x: __game.player.x, z: __game.player.z }));
    expect(Math.hypot(afterCancel.x - setup.startX, afterCancel.z - setup.startZ)).toBeLessThan(2);

    // Dálkový přesun přes ~20 km do objeveného Dobříva připraví terén a postaví hráče na zem.
    await page.evaluate(() => {
      __game.jobs.job = null;
    });
    await search.fill(setup.dobrivName);
    await expect(page.locator('#bigmap-results button').first()).toContainText(setup.dobrivName);
    await search.press('Enter');
    await expect(page.locator('#bigmap-canvas')).toBeFocused();
    await expect(page.locator('#map-travel')).toBeVisible();
    await page.keyboard.press('t');
    await expect(page.locator('#bigmap')).toBeHidden({ timeout: 30_000 });

    const landed = await page.evaluate(
      ({ dx, dz }) => {
        const g = __game;
        const p = g.player;
        const ground = g.world.groundY(p.x, p.z, p.y + 1);
        return {
          dist: Math.hypot(p.x - dx, p.z - dz),
          water: g.world.isWater(p.x, p.z),
          building: g.world.buildingAt(p.x, p.z),
          heightDiff: Math.abs(p.y - ground),
          now: g.clock.now,
          mode: g.mode,
          x: p.x,
          z: p.z,
        };
      },
      { dx: setup.dobrivX, dz: setup.dobrivZ },
    );
    expect(landed.mode).toBe('foot');
    expect(landed.dist).toBeLessThan(80);
    expect(landed.water).toBe(false);
    expect(landed.building).toBe(-1);
    expect(landed.heightDiff).toBeLessThan(2);
    expect(Math.abs(landed.now - setup.startNow)).toBeLessThan(2);

    // Nová poloha v Dobřívě přežije obnovení stránky.
    await page.reload();
    await waitForGame(page);
    await page.getByRole('button', { name: 'Pokračovat', exact: true }).click();
    const reloadedDist = await page.evaluate(({ dx, dz }) => Math.hypot(__game.player.x - dx, __game.player.z - dz), {
      dx: setup.dobrivX,
      dz: setup.dobrivZ,
    });
    expect(reloadedDist).toBeLessThan(80);
  },
);

test('E124 – tlačítko Přenést se sem funguje na telefonu (390 × 780) u aktivit', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  try {
    const page = await ctx.newPage();
    await page.goto(gameUrl(baseURL + '/?debug&quality=low&adapt=0&date=2026-11-09&hour=10'));
    await waitForGame(page);
    await page.getByRole('button', { name: 'Hrát', exact: true }).tap();

    await page.evaluate(() => {
      __freeze(true);
      __game.toggleMap(true);
    });
    await page.locator('#bigmap-categories button[data-category="activities"]').tap();
    await page.locator('#bigmap-results button', { hasText: 'Bowling U Papírny' }).tap();
    await expect(page.locator('#map-travel')).toBeVisible();
    const travelBox = await page.locator('#map-travel').boundingBox();
    expect(travelBox.x + travelBox.width).toBeLessThanOrEqual(390);

    await page.locator('#map-travel').tap();
    await expect(page.locator('#bigmap')).toBeHidden({ timeout: 30_000 });
    const dist = await page.evaluate(() => Math.hypot(__game.player.x - 638, __game.player.z - 1217));
    expect(dist).toBeLessThan(20);
  } finally {
    await ctx.close();
  }
});

// Vypnuto 8. 12. 2026 (rozhodnutí autora): jednou selhalo v úplné sadě na GitHubu (hláška po zavření mapy nepřišla do 5 s),
// rozbor je v docs/oprava-uplnych-testu.md. Zpět zapni změnou test.skip na test.
test.skip('E126 – rychlý přesun z pauzové mapy rovnou obnoví živou hru, ptá se u elektrokola a zobrazuje hlášky nad mapou', async ({
  page,
}) => {
  await page.goto(gameUrl('/?debug&quality=low&view=350&adapt=0&date=2026-11-09&hour=10'));
  await waitForGame(page);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();

  await page.evaluate(() => {
    const g = __game;
    for (const lm of g.jobs.landmarks) lm.found = true;
    g.bikes.borrow(g.bikes.stations[0]);
  });

  // Otevřít pauzu přes Esc a z ní 2D mapu.
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu')).toBeVisible();
  await page.locator('#btn-map').click();
  await expect(page.locator('#bigmap')).toBeVisible();

  // Hláška „Nejbližší neobjevená“ při objevení všech památek musí být vidět nad 2D mapou.
  await page.locator('#map-nearest-unfound').click();
  await expect(page.locator('#map-notice')).toBeVisible();
  await expect(page.locator('#map-notice')).toContainText('památek už máš objevených');

  // Rychlý přesun při půjčeném elektrokole si vyžádá potvrzení a po schválení vrátí rovnou do živé hry.
  await page.getByRole('searchbox').fill('Velka synagoga');
  await page.locator('#bigmap-results button', { hasText: 'Velká synagoga' }).click();
  await expect(page.locator('#map-travel')).toBeVisible();
  await page.evaluate(() => {
    // Pomalý prohlížeč může obsloužit další krok až po vypršení krátkého potvrzení.
    const toast = document.querySelector('#toast');
    const observer = new MutationObserver(() => {
      const confirmation = [...toast.children].find((item) => item.textContent.includes('Velká synagoga'));
      if (!confirmation?.getClientRects().length) return;
      window.synagogueNotice = confirmation.textContent;
      observer.disconnect();
    });
    observer.observe(toast, { childList: true });
  });
  await page.locator('#map-travel').click();
  const dialog = page.getByRole('dialog', { name: 'Rychlý přesun' });
  await expect(dialog).toContainText('elektrokole');
  await dialog.getByRole('button', { name: 'Přenést se', exact: true }).click();
  await expect(page.locator('#bigmap')).toBeHidden({ timeout: 30_000 });
  await expect(page.locator('#menu')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.synagogueNotice)).toContain('Přenesl ses k místu: Velká synagoga');
  expect(await page.evaluate(() => [__game.paused, __game.bikes.rental])).toEqual([false, null]);
});
