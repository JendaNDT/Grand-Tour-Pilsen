import { expect, test } from '@playwright/test';
import { waitForGame } from './ready.js';
import { gameUrl } from './game-url.js';

// E106: jemná maska s vyraženými cestami a počasí na chodnících. Snímky se čtou z cílové textury
// vykreslení (stejně jako tests/e2e/structure-photo.js), ne z plátna stránky.

// Na zkušebním úseku Koterovské po E110 vede samostatná pěšina za travnatým pásem.
const slovanskaSidewalk = [747.71, 1090.54];

async function sidewalkSpot(page) {
  const y = await page.evaluate(([x, z]) => window.__game.world.sidewalkY(x, z), slovanskaSidewalk);
  expect(Number.isFinite(y), 'vyvýšený chodník na Slovanské').toBe(true);
  return [slovanskaSidewalk[0], y, slovanskaSidewalk[1]];
}

async function openGame(page, quality, extra = '') {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (/(shader.*error|error.*shader|validation error|invalid shader module)/i.test(msg.text()))
      errors.push(msg.text());
  });
  await page.setViewportSize({ width: 480, height: 320 });
  // Pevná expozice: automatická by vyrovnala jas zasněženého i suchého obrazu.
  await page.goto(
    gameUrl(`/?debug&adapt=0&exposure=0&quality=${quality}&view=350&date=2026-06-17&hour=11&seed=1729${extra}`),
  );
  await waitForGame(page);
  return errors;
}

/** Postaví okolí bodu, umístí kameru a vrátí jas (0–255) obdélníků obrazu [x0, y0, x1, y1] v podílech. */
function renderRegions(page, { focus, camera, target, regions, setup }) {
  return page.evaluate(
    async ({ focus, camera, target, regions, setup }) => {
      const g = window.__game;
      window.__freeze(true);
      // Postava stojí stranou, aby nezakryla zkoumané místo.
      g.player.place(focus[0] + 30, focus[1] + 30);
      for (let i = 0; i < 4000 && (g.chunks.update(...focus, 400, 40, camera[1]) || g.chunks.pending); i++)
        await new Promise((resolve) => setTimeout(resolve, 0));
      if (setup === 'snow' || setup === 'rain') {
        // Počasí se nastaví přímo; hodiny stojí, takže ho nic nepřepíše.
        g.weather.update = () => {};
        Object.assign(g.weather, setup === 'snow' ? { snow: 1, wet: 0 } : { snow: 0, wet: 1 });
      }
      if (setup === 'clear') {
        g.weather.update = () => {};
        Object.assign(g.weather, { snow: 0, wet: 0 });
      }
      g.updateWeather();
      // Měří se jen povrch: členitý stín olistěné koruny (E148) by se počítal jako jeho kresba.
      if (setup === 'clear') for (const { shadow } of [g.env.sun, ...(g.env.csm?.lights ?? [])]) shadow.intensity = 0;
      window.__view(...camera, ...target);
      const renderer = g.renderer,
        { width, height } = renderer.domElement;
      const Target = g.postfx.scenePass.renderTarget.constructor;
      const output = new Target(width, height);
      renderer.setRenderTarget(output);
      g.render();
      const pixels = await renderer.readRenderTargetPixelsAsync(output, 0, 0, width, height);
      renderer.setRenderTarget(null);
      output.dispose();
      return regions.map(([x0, y0, x1, y1]) => {
        const values = [];
        for (let y = Math.floor(y0 * height); y < y1 * height; y++)
          for (let x = Math.floor(x0 * width); x < x1 * width; x++) {
            const k = 4 * (y * width + x);
            values.push(0.2126 * pixels[k] + 0.7152 * pixels[k + 1] + 0.0722 * pixels[k + 2]);
          }
        const mean = values.reduce((a, b) => a + b, 0) / values.length;
        const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
        return { mean, variance };
      });
    },
    { focus, camera, target, regions, setup },
  );
}

test('E106 – jemná maska s vyraženou pěšinou ve Smetanových sadech @webgpu', async ({ page }) => {
  // Od E109 má dlaždice s mapou vzdáleností cesty z ní a razítko v masce platí jen s ?pesiny=0.
  const errors = await openGame(page, 'high', '&pesiny=0');
  // Pěšina 390 vede ve Smetanových sadech skoro přesně k severu mezi body (-234, 276) a (-233, 263).
  const mask = await page.evaluate(async () => {
    const g = window.__game,
      w = g.world;
    window.__freeze(true);
    g.player.place(-203.5, 299.5);
    for (let i = 0; i < 4000 && (g.chunks.update(-233.5, 269.5, 400, 40, 10) || g.chunks.pending); i++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    const ci = w.chunkIndex(-233.5, 269.5),
      tile = g.chunks.chunks.get(ci);
    const texture = tile.terrainMat.terrainClasses,
      { width, data } = texture.image;
    const x0 = tile.cx - 128,
      z0 = tile.cz - 128;
    const code = (x, z) => data[Math.floor(((z - z0) * width) / 256) * width + Math.floor(((x - x0) * width) / 256)];
    return { width, path: code(-233.5, 269.5), lawn: [code(-238, 269.5), code(-229, 269.5)] };
  });
  expect(mask.width).toBe(512);
  expect(mask.path).toBe(0);
  expect(mask.lawn).toContain(1);
  // Pohled shora: pěšina svisle uprostřed, trávník po stranách. Na pěšině není fotografie trávy.
  const y = await page.evaluate(() => window.__game.world.heightAt(-233.5, 269.5));
  const [path, left, right] = await renderRegions(page, {
    focus: [-233.5, 269.5],
    camera: [-233.5, y + 3.2, 269.5],
    target: [-233.5, y, 269.51],
    regions: [
      [0.46, 0.3, 0.54, 0.7],
      [0.08, 0.3, 0.2, 0.7],
      [0.8, 0.3, 0.92, 0.7],
    ],
    setup: 'clear',
  });
  const lawn = Math.min(left.variance, right.variance);
  expect(path.variance).toBeLessThan(lawn);
  expect(errors).toEqual([]);
});

test('E106 – chodník zasněží a zmokne spolu se silnicí @webgpu', async ({ page }) => {
  const errors = await openGame(page, 'medium');
  const [x, y, z] = await sidewalkSpot(page);
  const view = (setup) =>
    renderRegions(page, {
      focus: [x, z],
      camera: [x, y + 2.4, z],
      target: [x, y, z + 0.01],
      regions: [[0.4, 0.4, 0.6, 0.6]],
      setup,
    }).then(([region]) => region.mean);
  const clear = await view('clear'),
    snow = await view('snow'),
    rain = await view('rain');
  console.log(`Jas chodníku: jasno ${clear.toFixed(1)}, sníh ${snow.toFixed(1)}, déšť ${rain.toFixed(1)}`);
  expect(snow).toBeGreaterThan(clear * 1.15);
  // Před E106 se jas chodníku nezměnil ani o desetinu bodu. Mokro ztmaví barvu o 22 %, v obraze
  // po převodu na obrazovku a s odleskem oblohy zbude zhruba 7 % (protokol E106).
  expect(rain).toBeLessThan(clear * 0.95);
  expect(errors).toEqual([]);
});

test('E107 – dlažba chodníku a náměstí je vidět blízko i ve 20–40 m @webgpu', async ({ page }) => {
  test.setTimeout(test.info().timeout * 2);
  // Chodník shora a náměstí v šikmém pohledu do dálky.
  const measure = async (extra) => {
    const errors = await openGame(page, 'high', extra);
    const [x, y, z] = await sidewalkSpot(page);
    const [walk] = await renderRegions(page, {
      focus: [x, z],
      camera: [x, y + 2.4, z],
      target: [x, y, z + 0.01],
      regions: [[0.4, 0.4, 0.6, 0.6]],
      setup: 'clear',
    });
    const square = await page.evaluate(() => window.__game.world.heightAt(-5, 50));
    const [far] = await renderRegions(page, {
      focus: [-5, 50],
      camera: [-20, square + 1.7, 80],
      target: [10, square, 20],
      regions: [[0.2, 0.56, 0.8, 0.64]],
      setup: 'clear',
    });
    expect(errors).toEqual([]);
    return { walk: walk.variance, far: far.variance };
  };
  const paved = await measure(''),
    plain = await measure('&dlazba=0');
  console.log(
    `Rozptyl jasu: chodník ${paved.walk.toFixed(1)} / ${plain.walk.toFixed(1)}, náměstí ${paved.far.toFixed(1)} / ${plain.far.toFixed(1)}`,
  );
  expect(paved.walk).toBeGreaterThan(plain.walk * 1.5);
  expect(paved.far).toBeGreaterThan(plain.far * 1.5);
});
