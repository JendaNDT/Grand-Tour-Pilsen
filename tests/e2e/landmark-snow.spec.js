import { expect, test } from '@playwright/test';
import { waitForGame } from './ready.js';
import { gameUrl } from './game-url.js';

// E131: sníh leží i na střechách a římsách památek a jejich textury se po návratu nenačítají znovu.
// Obraz se čte z cílové textury vykreslení (stejně jako tests/e2e/ground-detail.spec.js).

const LANDMARKS = [{ name: 'Katedrála sv. Bartoloměje', focus: [9, 42] }, { name: 'Historická věznice Bory' }];

async function openGame(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (/(shader.*error|error.*shader|validation error|invalid shader module)/i.test(msg.text()))
      errors.push(msg.text());
  });
  await page.setViewportSize({ width: 480, height: 320 });
  // Pevná expozice a poledne, aby jas závisel jen na sněhu.
  await page.goto(gameUrl('/?debug&adapt=0&exposure=0&quality=medium&view=350&date=2027-01-15&hour=11&seed=1729'));
  await waitForGame(page);
  return errors;
}

/**
 * Postaví okolí památky, podívá se na ni kolmo shora a vrátí střední jas jejích pixelů při sněhu 0 a 1.
 * Vykreslí se jen sama památka a světla (okolní zasněžená země by zkoušku zkreslila); pixely památky
 * se poznají podle rozdílu proti stejnému pohledu bez ní.
 */
function roofBrightness(page, { name, focus }) {
  return page.evaluate(
    async ({ name, focus }) => {
      const g = window.__game;
      window.__freeze(true);
      const [fx, fz] = focus ?? [g.world.bory.cx, g.world.bory.cz];
      g.player.place(fx + 40, fz + 40);
      let mesh = null;
      for (let i = 0; i < 4000 && !mesh?.material.map.image?.naturalWidth; i++) {
        g.chunks.update(fx, fz, 400, 40, g.player.y);
        await new Promise((resolve) => setTimeout(resolve, 0));
        mesh = g.scene.getObjectByName(name);
      }
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      const cx = (box.min.x + box.max.x) / 2,
        cz = (box.min.z + box.max.z) / 2;
      const reach = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
      const { width, height } = g.renderer.domElement;
      const Target = g.postfx.scenePass.renderTarget.constructor;
      g.weather.update = () => {};
      // Skryje vše kromě památky, jejích potomků a světel.
      const hidden = [];
      for (let node = mesh; node.parent; node = node.parent)
        for (const sibling of node.parent.children)
          if (sibling !== node && !sibling.isLight && sibling.visible) {
            sibling.visible = false;
            hidden.push(sibling);
          }
      const frame = async (snow, withMesh) => {
        Object.assign(g.weather, { snow, wet: 0 });
        g.updateWeather();
        mesh.visible = withMesh;
        window.__view(cx, box.max.y + reach * 0.9, cz, cx, box.max.y, cz + 0.01);
        const output = new Target(width, height);
        g.renderer.setRenderTarget(output);
        g.render();
        const pixels = await g.renderer.readRenderTargetPixelsAsync(output, 0, 0, width, height);
        g.renderer.setRenderTarget(null);
        output.dispose();
        const luma = new Float64Array(width * height);
        for (let k = 0; k < luma.length; k++)
          luma[k] = 0.2126 * pixels[4 * k] + 0.7152 * pixels[4 * k + 1] + 0.0722 * pixels[4 * k + 2];
        return luma;
      };
      const background = await frame(0, false);
      const clear = await frame(0, true);
      const snow = await frame(1, true);
      mesh.visible = true;
      for (const node of hidden) node.visible = true;
      let covered = 0,
        sumClear = 0,
        sumSnow = 0;
      for (let k = 0; k < clear.length; k++) {
        if (Math.abs(clear[k] - background[k]) < 3 && Math.abs(snow[k] - background[k]) < 3) continue;
        covered++;
        sumClear += clear[k];
        sumSnow += snow[k];
      }
      return { covered, share: covered / clear.length, clear: sumClear / covered, snow: sumSnow / covered };
    },
    { name, focus },
  );
}

for (const landmark of LANDMARKS) {
  test(`E131 – sníh zesvětlí střechy: ${landmark.name} @webgpu`, async ({ page }) => {
    const errors = await openGame(page);
    const { covered, share, clear, snow } = await roofBrightness(page, landmark);
    console.log(
      `${landmark.name}: ${covered} px (${(100 * share).toFixed(0)} % obrazu), jas jasno ${clear.toFixed(1)}, sníh ${snow.toFixed(1)}`,
    );
    // Zkouška musí opravdu vidět památku, ne prázdné pozadí.
    expect(share).toBeGreaterThan(0.03);
    expect(snow).toBeGreaterThan(clear * 1.15);
    expect(errors).toEqual([]);
  });
}

test('E131 – textura památky se po návratu do dlaždice znovu nenačítá', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=low&view=340&adapt=0'));
  await page.waitForFunction(() => window.__ready);
  await page.evaluate(() => {
    window.__freeze(true);
    window.__game.player.place(9, 42);
  });
  const visit = () =>
    page.waitForFunction(() => {
      const g = window.__game;
      g.chunks.update(9, 42, 340, 40, g.player.y);
      return g.scene.getObjectByName('Katedrála sv. Bartoloměje')?.material.map.image?.naturalWidth > 0;
    });
  await visit();
  await page.evaluate(() => {
    const g = window.__game;
    const map = g.scene.getObjectByName('Katedrála sv. Bartoloměje').material.map;
    window.__katedralaMap = map;
    window.__katedralaDisposed = 0;
    map.addEventListener('dispose', () => window.__katedralaDisposed++);
    g.chunks.update(-1200, -2600, 340, 0);
  });
  await visit();
  const result = await page.evaluate(() => {
    const mesh = window.__game.scene.getObjectByName('Katedrála sv. Bartoloměje');
    return {
      same: mesh.material.map === window.__katedralaMap,
      disposed: window.__katedralaDisposed,
      loaded: mesh.material.map.image.naturalWidth > 0,
    };
  });
  // Textura přežije odchod z dlaždice (krátká lhůta ve sdílené paměti) a po návratu je tatáž.
  expect(result).toEqual({ same: true, disposed: 0, loaded: true });
});
