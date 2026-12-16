// Dav na náměstí Republiky pro zkoušky realistických postav (E144, krok 10): hrdina na volném místě na
// slunci, kamera 4 m za ním a chodci předvolby v řadách před kamerou ve vzdálenostech 3–95 m, aby se
// ukázaly všechny úrovně podrobnosti. Chodci stojí (nevolá se herní krok), úrovně vybírá
// __game.characterLod.update() stejně jako herní smyčka.
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';
import { findSpot } from './hero-light.js';

/** Počet chodců předvoleb (QUALITY.peds v src/game/graphics-quality.js). */
export const CROWD = Object.freeze({ ultra: 32, high: 32, medium: 20, low: 10 });

/** Otevře hru s předvolbou a dotazem, zastaví čas a odstraní chodce ze startu. Vrací chyby a požadavky. */
export async function openCrowdGame(page, quality, query = '') {
  const errors = [],
    requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(gameUrl(`/?debug&adapt=0&quality=${quality}&view=350&date=2026-06-10&hour=10${query}`));
  await waitForGame(page);
  await page.locator('#btn-play').click();
  await page.evaluate(() => {
    __freeze(true);
    __step(1 / 60);
    __game.peds.timer = Infinity;
    while (__game.peds.peds.length) __game.peds.remove(0);
  });
  return { errors, requests };
}

/** Počká na model profesí a jejich atlas (E145); vrací, zda se profese kreslí s atlasem. */
export function professionsReady(page) {
  return page.evaluate(async () => {
    const g = __game;
    if (!(await g.professions.ready)) return false;
    for (let i = 0; i < 600 && !g.characterLod.professionTextured(); i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    return g.characterLod.professionTextured();
  });
}

/**
 * Postaví hrdinu a `count` chodců (CROWD: počet chodců předvolby), nastaví kameru a nechá úrovně
 * ustálit (frames snímků výběru úrovní, každý složí nejvýš jednu geometrii L0). police: [[pořadí, profese]]
 * z crowdPolice (E145), tyto postavy budou policisté ve stejném místě. Vrací místo.
 */
export async function placeCrowd(page, { count, frames = 40, police = [] } = {}) {
  const spot = await findSpot(page, true);
  if (!spot) throw new Error('Na náměstí se nenašlo volné místo na slunci.');
  await page.evaluate(
    async ({ spot, count, frames, police }) => {
      const g = __game,
        p = g.player;
      g.peds.timer = Infinity;
      while (g.peds.peds.length) g.peds.remove(0);
      const professions = new Map(police);
      p.place(spot.x, spot.z);
      p.yaw = spot.yaw;
      p.sync(0);
      const y = g.world.heightAt(spot.x, spot.z);
      // kamera 4 m od hrdiny směrem ke slunci, pohled přes hrdinu do davu
      const fx = -Math.sin(spot.yaw),
        fz = -Math.cos(spot.yaw);
      const cam = [spot.x - fx * 4, y + 1.7, spot.z - fz * 4];
      const n = count;
      for (let i = 0; i < n; i++) {
        const d = 3 + (92 * i) / Math.max(1, n - 1); // od hrdiny
        const side = ((i % 5) - 2) * (0.9 + d * 0.12);
        const x = spot.x + fx * d - fz * side,
          z = spot.z + fz * d + fx * side;
        const yaw = spot.yaw + Math.PI + (i % 7) * 0.4;
        const ped = professions.has(i)
          ? g.peds.spawnProfessionAt(professions.get(i), x, z, yaw)
          : g.peds.spawnAt(x, z, yaw);
        if (!ped) throw new Error('Chybí model profesí.');
        ped.state = 'walk';
        ped.mesh.position.set(x, g.world.walkY(x, z, g.world.heightAt(x, z) + 1), z);
        ped.mesh.rotation.set(0, ped.yaw, 0);
      }
      __view(...cam, spot.x + fx * 20, y + 1.2, spot.z + fz * 20);
      for (let i = 0; i < frames; i++) g.characterLod?.update();
      g.render();
      await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    },
    { spot, count, frames, police },
  );
  return spot;
}

/**
 * Volání a trojúhelníky, které přidají postavy (hrdina a chodci), ve všech průchodech snímku: rozdíl
 * snímku s postavami a bez nich. Vrací { calls, triangles, total }.
 */
export function crowdCost(page) {
  return page.evaluate(async () => {
    const g = __game;
    const meshes = [g.player.mesh, ...g.peds.peds.map((p) => p.mesh)];
    const frame = async () => {
      g.render();
      await g.renderer.backend.device?.queue.onSubmittedWorkDone();
      return __perf.renderStats();
    };
    await frame();
    const withCrowd = await frame();
    for (const mesh of meshes) mesh.visible = false;
    await frame();
    const without = await frame();
    for (const mesh of meshes) mesh.visible = true;
    await frame();
    return {
      calls: withCrowd.calls - without.calls,
      triangles: withCrowd.triangles - without.triangles,
      total: withCrowd,
    };
  });
}
