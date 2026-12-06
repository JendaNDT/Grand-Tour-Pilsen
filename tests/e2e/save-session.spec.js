import { expect, test } from '@playwright/test';
import { openPause, waitForGame } from './ready.js';
import { gameUrl } from './game-url.js';

const key = 'plzen-naplno-v1';
const url = () => gameUrl('/?debug&adapt=0&quality=low&view=250');

async function seed(page, record) {
  await page.goto('/data/sound-places.json');
  await page.evaluate(([k, s]) => localStorage.setItem(k, JSON.stringify(s)), [key, record]);
}

test('vadné pole památek zachová peníze a umožní otevřít nabídku', async ({ page }) => {
  await seed(page, { v: 2, money: 950, found: {} });
  await page.goto(url());
  await waitForGame(page);
  expect(await page.evaluate(() => __game.money)).toBe(950);
  expect(await page.evaluate(() => __game.jobs.landmarks.some((l) => l.found))).toBe(false);
});

test('potvrzený nový začátek přežije odchod ze stránky i druhé obnovení', async ({ page }) => {
  await seed(page, { v: 2, money: 2713, found: ['Synagoga'] });
  await page.goto(url());
  await waitForGame(page);
  await page.evaluate(() => {
    __game.jobs.checkTimer = Infinity;
  });
  await openPause(page);
  await page.locator('#btn-save').click();
  const reset = page.locator('#btn-reset');
  const confirmation = page.getByRole('dialog', { name: 'Začít od začátku?' });
  await reset.click();
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText('Smaže se celý uložený postup');
  await page.keyboard.press('Escape');
  await expect(confirmation).toBeHidden();
  await expect(reset).toBeFocused();
  expect(await page.evaluate(() => __game.money)).toBe(2713);
  await reset.click();
  await Promise.all([
    page.waitForEvent('domcontentloaded'),
    confirmation.getByRole('button', { name: 'Smazat postup' }).click(),
  ]);
  await waitForGame(page);
  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#btn-play')).toHaveText('Hrát');
  expect(
    await page.evaluate(() => [__game.money, __game.garage.owned, __game.jobs.landmarks.filter((l) => l.found).length]),
  ).toEqual([500, null, 0]);
});

test('odchod z druhé karty zachová poslední výdělek', async ({ page, context }) => {
  await page.goto(url());
  await waitForGame(page);
  const other = await context.newPage();
  await other.goto(url());
  await other.waitForFunction(
    () => window.__ready || document.getElementById('loadtext')?.textContent.includes('jiné kartě'),
  );
  expect(await page.evaluate(() => __game.commitAccount({ money: 1150 }))).toBe(true);
  await other.goto('about:blank');
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).money, key)).toBe(1150);
});

for (const fallback of [false, true]) {
  test(
    'předání mezi kartami načte nejnovější stav přes ' + (fallback ? 'IndexedDB' : 'Web Locks'),
    async ({ context, page }) => {
      if (fallback) await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
      await page.goto(url());
      await waitForGame(page);
      const other = await context.newPage();
      await other.goto(url());
      await expect(other.locator('#btn-transfer')).toBeVisible();
      expect(await page.evaluate(() => __game.commitAccount({ money: 1150 }))).toBe(true);
      await other.locator('#btn-transfer').click();
      await waitForGame(other);
      expect(await other.evaluate(() => __game.money)).toBe(1150);
      await expect(page.locator('#btn-transfer')).toBeVisible();
      await openPause(other);
      await other.locator('#btn-save').click();
      await other.locator('#btn-reset').click();
      await other
        .getByRole('dialog', { name: 'Začít od začátku?' })
        .getByRole('button', { name: 'Smazat postup' })
        .click();
      await waitForGame(page);
      expect(await page.evaluate(() => __game.money)).toBe(500);
      await other.close();
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
    },
  );
}

test('pouhé otevření nabídky zachová záznam novější verze', async ({ page }) => {
  const record = { v: 3, money: 999, custom: 'novější verze' };
  await seed(page, record);
  await page.goto(url());
  await waitForGame(page);
  await page.goto('/data/sound-places.json');
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key)).toEqual(record);
});

test('chyba při smazání zachová postup a dovolí reset zopakovat', async ({ page }) => {
  await seed(page, { v: 2, money: 2713 });
  await page.goto(url());
  await waitForGame(page);
  await page.evaluate(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      Storage.prototype.removeItem = remove;
      throw new Error('Zkušební chyba při mazání');
    };
  });
  await page.evaluate(() => {
    __game.jobs.checkTimer = Infinity;
  });
  await openPause(page);
  await page.locator('#btn-save').click();
  const reset = page.locator('#btn-reset');
  const accept = page.getByRole('dialog', { name: 'Začít od začátku?' }).getByRole('button', { name: 'Smazat postup' });
  await reset.click();
  await accept.click();
  const error = page.getByRole('dialog', { name: 'Postup se nepodařilo smazat' });
  await expect(error).toBeVisible();
  await expect(error.getByRole('button')).toHaveCount(1);
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).money, key)).toBe(2713);
  await error.getByRole('button', { name: 'Rozumím' }).click();
  await expect(reset).toBeFocused();
  await reset.click();
  await Promise.all([page.waitForEvent('domcontentloaded'), accept.click()]);
  await waitForGame(page);
  expect(await page.evaluate(() => __game.money)).toBe(500);
});

test('po nečekaném zavření spojení IndexedDB stará karta nesmí zapsat', async ({ context, page }) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined });
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args);
      request.addEventListener('success', () => {
        window.testConnection = request.result;
      });
      return request;
    };
  });
  await page.goto(url());
  await waitForGame(page);
  expect(await page.evaluate(() => __game.commitAccount({ money: 1150 }))).toBe(true);
  const result = await page.evaluate((k) => {
    testConnection.close();
    testConnection.dispatchEvent(new Event('close'));
    return [__game.commitAccount({ money: 500 }), JSON.parse(localStorage.getItem(k)).money];
  }, key);
  expect(result).toEqual([false, 1150]);
});

test('odchod ze hry uloží postup a odstraní fyzikální těla okolního provozu', async ({ page }) => {
  await page.goto(url());
  await waitForGame(page);
  await page.getByRole('button', { name: 'Hrát', exact: true }).click();
  const before = await page.evaluate(() => {
    window.__freeze(true);
    const game = window.__game;
    game.update(1 / 60);
    const traffic = game.trafficBodies;
    const bodies = () => game.physics.system.GetNumBodies();
    game.money = 2345;
    addEventListener('pagehide', () => {
      sessionStorage.setItem('test-konec-provozu', JSON.stringify([bodies(), traffic.owners.size]));
    });
    return { bodies: bodies(), traffic: traffic.dynamic.size + traffic.active.size };
  });
  expect(before.traffic).toBeGreaterThan(0);
  await page.goto('/data/sound-places.json');
  const after = await page.evaluate(
    (k) => ({
      measured: JSON.parse(sessionStorage.getItem('test-konec-provozu')),
      money: JSON.parse(localStorage.getItem(k)).money,
    }),
    key,
  );
  expect(after.measured).toEqual([before.bodies - before.traffic, 0]);
  expect(after.money).toBe(2345);
});
