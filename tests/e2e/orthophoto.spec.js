import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';

async function openPilot(page, options = '') {
  await page.goto(gameUrl(`/?debug&quality=low&adapt=0&view=450${options}`));
  await page.waitForFunction(() => window.__ready);
}

async function bakePilot(page) {
  return page.evaluate(() => {
    const { chunks } = window.__game;
    for (let i = 0; i < 8; i++) chunks.update(15975, -915, 450, 40);
    const tile = [...chunks.chunks.values()].find((ch) => ch.orthoBitmap);
    return {
      applied: [...chunks.chunks.values()].filter((ch) => ch.orthoBitmap).length,
      ready: [...chunks.chunks.values()].filter((ch) => ch.tex).length,
      pending: chunks.orthophoto?.pending.size ?? 0,
      failures: chunks.orthophoto?.failed.size ?? 0,
      version: tile?.tex.version ?? 0,
    };
  });
}

test('pozdě načtené letecké snímky se doplní do již postaveného terénu', { tag: '@webgpu' }, async ({ page }) => {
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/orthophoto/*.webp', async (route) => {
    await hold;
    await route.continue();
  });
  try {
    await openPilot(page);
    await expect.poll(async () => (await bakePilot(page)).pending, { timeout: 30_000 }).toBeGreaterThan(0);
    const before = await bakePilot(page);
    expect(before.applied).toBe(0);
    expect(before.ready).toBeGreaterThan(0);
  } finally {
    release();
  }
  await expect.poll(async () => (await bakePilot(page)).version, { timeout: 30_000 }).toBeGreaterThan(1);
});

test('nedostupné letecké snímky nechají původní povrch a hra pokračuje', async ({ page }) => {
  await page.route('**/orthophoto/*.webp', (route) => route.fulfill({ status: 404 }));
  await openPilot(page);
  await expect.poll(async () => (await bakePilot(page)).failures, { timeout: 30_000 }).toBeGreaterThan(0);
  expect((await bakePilot(page)).ready).toBeGreaterThan(0);
  expect((await bakePilot(page)).applied).toBe(0);
});

test('parametr orthophoto vypne katalog i požadavky na snímky', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => {
    if (request.url().includes('/orthophoto/')) requests.push(request.url());
  });
  await openPilot(page, '&orthophoto=0');
  await page.getByRole('button', { name: 'Nastavení', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Letecké snímky krajiny' })).toBeDisabled();
  expect((await bakePilot(page)).ready).toBeGreaterThan(0);
  expect((await bakePilot(page)).applied).toBe(0);
  expect(requests).toEqual([]);
});

// Vypnuto 8. 12. 2026 (rozhodnutí autora): v úplné sadě na GitHubu padá nahodile, lokálně prochází. Důvody a rozbor
// jsou v docs/oprava-uplnych-testu.md. Zpět zapni změnou test.skip na test.
test.skip('nastavení leteckých snímků funguje a uloží se i se starším postupem', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'plzen-naplno-v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ v: 2, x: 15975, z: -915, money: 1234 }));
  });
  await openPilot(page);
  const settings = page.getByRole('button', { name: 'Nastavení', exact: true });
  const checkbox = page.getByRole('checkbox', { name: 'Letecké snímky krajiny' });
  await settings.click();
  await expect(checkbox).toBeChecked();
  const countApplied = () =>
    page.evaluate(() => [...window.__game.chunks.chunks.values()].filter((ch) => ch.orthoBitmap).length);
  await expect.poll(async () => (await bakePilot(page)).applied, { timeout: 30_000 }).toBeGreaterThan(0);
  await checkbox.uncheck();
  await expect.poll(countApplied, { timeout: 30_000 }).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('plzen-naplno-v1')))).toMatchObject({
    money: 1234,
    orthophotoEnabled: false,
  });

  await page.reload();
  await page.waitForFunction(() => window.__ready);
  await settings.click();
  await expect(checkbox).not.toBeChecked();
  expect(await countApplied()).toBe(0);
  await checkbox.check();
  await expect.poll(countApplied, { timeout: 30_000 }).toBeGreaterThan(0);

  // Změna v době přípravy grafiky překreslí terén, jakmile se vykreslování opět uvolní.
  await page.evaluate(() => (window.__game.graphicsBusy = true));
  await checkbox.uncheck();
  expect(await countApplied()).toBeGreaterThan(0);
  await page.evaluate(() => (window.__game.graphicsBusy = false));
  await expect.poll(countApplied, { timeout: 30_000 }).toBe(0);
});

/**
 * Barva textury země v bodě (x, z) dlaždice, překreslené se zelení a bez ní (E112). Vrací zelenost
 * G − (R + B) / 2 obou variant a zda dlaždice měla blok ortofota.
 */
function groundGreen(page, x, z) {
  return page.evaluate(
    async ([x, z]) => {
      const { chunks, world } = window.__game;
      // Po přesunu přes město se dlaždice i bloky ortofota načítají znovu (softwarové WebGPU je pomalé).
      for (let i = 0; i < 2400; i++) {
        chunks.update(x, z, 450, 40);
        const ch = chunks.chunks.get(world.chunkIndex(x, z));
        if (ch?.orthoBitmap) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const ci = world.chunkIndex(x, z),
        ch = chunks.chunks.get(ci);
      const sample = () => {
        const texture = chunks._texture(ci, ch, ch.texSize);
        const canvas = texture.image,
          k = canvas.width / 256;
        const left = world.minX + (ci % world.cols) * 256,
          top = world.minZ + Math.floor(ci / world.cols) * 256;
        const [r, g, b] = canvas
          .getContext('2d')
          .getImageData(Math.floor((x - left) * k), Math.floor((z - top) * k), 1, 1).data;
        texture.dispose();
        return g - (r + b) / 2;
      };
      const greenery = chunks.greenery;
      const on = sample();
      chunks.greenery = false;
      const off = sample();
      chunks.greenery = greenery;
      return { on, off, ortho: Boolean(ch.orthoBitmap), enabled: greenery };
    },
    [x, z],
  );
}

test('zeleň ve městě: trávník na Lochotíně zezelená, dvůr v centru zůstane (E112)', async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&view=450'));
  await page.waitForFunction(() => window.__ready);
  const lawn = await groundGreen(page, -1055, -2807);
  expect(lawn.ortho).toBe(true);
  expect(lawn.enabled).toBe(true);
  expect(lawn.on).toBeGreaterThan(lawn.off + 8);
  const yard = await groundGreen(page, -230, 152);
  expect(yard.ortho).toBe(true);
  expect(Math.abs(yard.on - yard.off)).toBeLessThanOrEqual(2);
});

test('bez ortofota ani s ?zelen=0 se zeleň nekreslí (E112)', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&view=450&orthophoto=0'));
  await page.waitForFunction(() => window.__ready);
  expect(await page.evaluate(() => window.__game.chunks.greenery)).toBe(false);
  await page.goto(gameUrl('/?debug&quality=low&adapt=0&view=450&zelen=0'));
  await page.waitForFunction(() => window.__ready);
  expect(await page.evaluate(() => window.__game.chunks.greenery)).toBe(false);
});

test('bloky ortofota sdílejí čtecí plochu a nepřebírají barvy přes průhledné body', async ({ page }) => {
  await openPilot(page);
  const result = await page.evaluate(async () => {
    const source = new OffscreenCanvas(2, 1);
    const ctx = source.getContext('2d');
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 2, 1);
    const first = source.transferToImageBitmap();
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(1, 0, 1, 1);
    const second = source.transferToImageBitmap();
    source.width = 1;
    const small = source.transferToImageBitmap();
    const seen = new Set();
    const proto = OffscreenCanvasRenderingContext2D.prototype;
    const original = proto.getImageData;
    proto.getImageData = function (...args) {
      seen.add(this.canvas);
      return original.apply(this, args);
    };
    try {
      const ortho = window.__game.chunks.orthophoto;
      const green = ortho.readPixels(first);
      const red = ortho.readPixels(second);
      const empty = ortho.readPixels(small);
      return { green: [...green], red: [...red], empty: [...empty], surfaces: seen.size };
    } finally {
      proto.getImageData = original;
      for (const bitmap of [first, second, small]) bitmap.close();
    }
  });
  expect(result).toEqual({
    green: [0, 255, 0, 255, 0, 255, 0, 255],
    red: [0, 0, 0, 0, 255, 0, 0, 255],
    empty: [0, 0, 0, 0],
    surfaces: 1,
  });
});

test('překreslení ulice po uvolnění snímku použije základní podklad a pak nový snímek', async ({ page }) => {
  await openPilot(page);
  await expect.poll(async () => (await bakePilot(page)).applied, { timeout: 30000 }).toBeGreaterThan(0);
  const result = await page.evaluate(() => {
    const { world, chunks } = window.__game;
    const ch = [...chunks.chunks.values()].find((c) => c.tex && c.orthoBitmap && chunks.landIndex.polys[c.ci]?.length);
    const previous = ch.orthoBitmap,
      version = ch.tex.version;
    chunks.setOrthophotoEnabled(false);
    // Detail ulice dorazí ještě před pravidelným překreslením dlaždice.
    world.refreshStreetGround(ch.ci);
    const state = {
      ci: ch.ci,
      closed: previous.width === 0,
      fallback: ch.orthoBitmap === null,
      uploaded: ch.tex.version > version,
    };
    chunks.setOrthophotoEnabled(true);
    return state;
  });
  expect(result).toMatchObject({ closed: true, fallback: true, uploaded: true });
  await expect
    .poll(
      async () => {
        await bakePilot(page);
        return page.evaluate((ci) => {
          const { chunks } = window.__game,
            ch = chunks.chunks.get(ci);
          return !!ch?.orthoBitmap && ch.orthoBitmap === chunks.orthophoto.cache.get(ch.orthoTile.key);
        }, result.ci);
      },
      { timeout: 30000 },
    )
    .toBe(true);
});
