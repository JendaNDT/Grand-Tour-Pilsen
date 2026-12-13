import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { waitForGame } from './ready.js';

// E144, krok 8: pózy realistických postav podle proporcí typů (od kroku 11 výchozí hra, předtím
// ?postava=realisticka). Hrdina na kole (sedlo podle výšky, ruce na řídítkách, nohy na pedálech), s krabicí
// pizzy a ve vodě, pád chodce, chodci s telefonem a s rukama v bok a cestující taxi. Snímky jdou do výstupu testu; s proměnnou
// NAHLEDY_POSTAV=<adresář> (např. data-raw/kandidat/nahledy) i tam jako poza-*.jpg.

const NAHLEDY = process.env.NAHLEDY_POSTAV;
// Doba stání se semínkem 0, kdy má chodec s telefonem plnou váhu telefonu a rukou v bok (idleActivity).
const IDLE_PHONE = 9,
  IDLE_AKIMBO = 24;

async function start(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(gameUrl('/?debug&adapt=0&quality=high&view=350&date=2026-06-10&hour=11'));
  await waitForGame(page);
  await page.locator('#btn-play').click();
  await page.evaluate(() => {
    __freeze(true);
    __step(1 / 60);
    __game.peds.timer = Infinity;
  });
  return errors;
}

/** Snímek z kamery cam na bod target (souřadnice světa); JPEG jako v dokumentaci. */
async function shot(page, name, cam, target) {
  await page.evaluate(
    async ({ cam, target }) => {
      __view(...cam, ...target);
      for (let i = 0; i < 4; i++) {
        __game.render();
        await new Promise(requestAnimationFrame);
      }
      __view(...cam, ...target);
      await __game.renderer.backend.device?.queue.onSubmittedWorkDone();
    },
    { cam, target },
  );
  const path = NAHLEDY ? `${NAHLEDY}/poza-${name}.jpg` : test.info().outputPath(`poza-${name}.jpg`);
  await page.screenshot({ path, type: 'jpeg', quality: 82 });
}

/** Pohled z boku na bod (x, y, z) natočený o yaw, ze vzdálenosti d a výšky h. */
const side = ({ x, y, z, yaw }, d = 2.6, h = 1.1, ty = 0.9) => [
  [x + Math.cos(yaw) * d + Math.sin(yaw) * 0.6, y + h, z - Math.sin(yaw) * d + Math.cos(yaw) * 0.6],
  [x, y + ty, z],
];
const front = ({ x, y, z, yaw }, d = 2.4, h = 1.4, ty = 1.1) => [
  [x + Math.sin(yaw) * d + Math.cos(yaw) * 0.5, y + h, z + Math.cos(yaw) * d - Math.sin(yaw) * 0.5],
  [x, y + ty, z],
];

test(
  'E144 – hrdina s krabicí pizzy a na kole: sedlo podle výšky, ruce a nohy na kole',
  { tag: '@webgpu' },
  async ({ page }) => {
    const errors = await start(page);
    const pizza = await page.evaluate(() => {
      const g = __game,
        p = g.player;
      g.jobs._carryPizza();
      g.update(1 / 60);
      const box = g.jobs.box;
      return { x: p.x, y: p.y, z: p.z, yaw: p.yaw, mh: p.mesh.userData.geo.mh, box: box.position.toArray() };
    });
    expect(pizza.mh).toBe(true);
    // krabice je před břichem hrdiny (ne v pase E137 27 cm před tělem)
    expect(pizza.box[2]).toBeGreaterThan(0.3);
    await shot(page, 'pizza', ...side(pizza, 2.2, 1.2, 1.0));

    const ride = await page.evaluate(() => {
      const g = __game,
        p = g.player,
        bikes = g.bikes;
      g.jobs.box.removeFromParent();
      bikes.mount({ x: p.x, y: p.y, z: p.z, yaw: p.yaw });
      for (let i = 0; i < 25; i++) bikes.step(1 / 60, { moveX: 0, moveY: 1, handbrake: false });
      const model = bikes.visual,
        geo = p.mesh.userData.geo,
        k = geo.kostra.body;
      p.mesh.updateMatrixWorld(true);
      model.updateMatrixWorld(true);
      const V = p.mesh.position.constructor,
        bones = new Map(p.mesh.skeleton.bones.map((bone) => [bone.name, bone]));
      // bod tabulky kostry na kosti v soustavě kola
      const onBike = (bone, point, joint) =>
        model.worldToLocal(bones.get(bone).localToWorld(new V(...k[point].map((c, i) => c - k[joint][i]))));
      let wrist = 0,
        ankle = 0;
      for (const s of [1, -1]) {
        const w = onBike('predlokti' + s, 'zapesti' + s, 'loket' + s);
        wrist = Math.max(wrist, Math.hypot(w.y - 1.17, w.z - 0.39));
        const a = onBike('lytko' + s, 'kotnik' + s, 'koleno' + s);
        const pedal = [0.37 + s * 0.14 * Math.cos(bikes.crank), -0.08 + s * 0.14 * Math.sin(bikes.crank)];
        ankle = Math.max(ankle, Math.hypot(a.y - pedal[0], a.z - pedal[1]));
      }
      // spodek kvádru pánve jezdce nad horní plochou sedla (model.userData.seat od fitBikeSaddle)
      const pelvis = geo.kostra.dily.panev,
        bottom = model.worldToLocal(
          bones
            .get('panev')
            .localToWorld(
              new V(
                pelvis.stred[0] - k.panev[0],
                pelvis.stred[1] - pelvis.kvadr[1] / 2 - k.panev[1],
                pelvis.stred[2] - k.panev[2],
              ),
            ),
        );
      return {
        mode: g.mode,
        wrist,
        ankle,
        saddle: geo.tuning.ride.saddle,
        frame: geo.tuning.ride.frame,
        seatTop: model.userData.seat[0],
        pelvisAboveSeat: bottom.y - model.userData.seat[0],
        pelvisBehindSeat: bottom.z - model.userData.seat[1],
        x: model.position.x,
        y: model.position.y,
        z: model.position.z,
        yaw: p.yaw,
      };
    });
    expect(ride.mode).toBe('bike');
    expect(ride.wrist).toBeLessThanOrEqual(0.02);
    expect(ride.ankle).toBeLessThanOrEqual(0.03);
    // hrdina sedí spodkem pánve na sedle (do 3 cm nad ním); sedlo je u jeho délky nohou skoro
    // ve výšce E137 (posun podél sedlové trubky do ±5 cm)
    expect(ride.frame).toBe('mh');
    expect(Math.abs(ride.saddle)).toBeLessThan(0.05);
    expect(ride.seatTop).toBeGreaterThan(0.9);
    expect(ride.pelvisAboveSeat).toBeGreaterThanOrEqual(0);
    expect(ride.pelvisAboveSeat).toBeLessThanOrEqual(0.03);
    expect(Math.abs(ride.pelvisBehindSeat)).toBeLessThan(0.1);
    await shot(page, 'kolo', ...side(ride, 2.6, 1.2, 0.95));
    expect(errors).toEqual([]);
  },
);

test('E144 – hrdina ve vodě: hlava nad hladinou při šlapání vody i plavání', { tag: '@webgpu' }, async ({ page }) => {
  const errors = await start(page);
  const states = [];
  for (const [name, dz, frames] of [
    ['voda', 0, 300],
    ['plavani', 1, 90],
  ]) {
    const state = await page.evaluate(
      ({ dz, frames, first }) => {
        const { player: p, colliders, world, chunks } = __game;
        if (first) {
          for (let i = 0; i < 5; i++) chunks.update(201, 495, 350, 100);
          for (let i = 0; i < 25; i++) colliders.update(201, 495);
          p.place(201, 495, world.heightAt(201, 495));
        }
        for (let i = 0; i < frames; i++) p.update(1 / 60, 0, dz, 0, false);
        p.mesh.updateMatrixWorld(true);
        const geo = p.mesh.userData.geo,
          k = geo.kostra.body,
          head = p.mesh.skeleton.bones.find((bone) => bone.name === 'hlava');
        const V = p.mesh.position.constructor;
        const eye = head.localToWorld(new V(0, k.oko1[1] - k.krk[1], k.oko1[2] - k.krk[2]));
        const level = p.water.level;
        return { swimming: p.swimming, eyes: eye.y - level, x: p.x, y: level, z: p.z, yaw: p.yaw, mh: geo.mh };
      },
      { dz, frames, first: states.length === 0 },
    );
    states.push(state);
    expect(state.mh).toBe(true);
    expect(state.swimming).toBe(true);
    expect(state.eyes).toBeGreaterThan(0.03);
    await shot(page, name, ...front(state, 2.6, 0.9, 0.1));
  }
  expect(errors).toEqual([]);
});

test('E144 – pád chodce a chodci s telefonem a s rukama v bok', { tag: '@webgpu' }, async ({ page }) => {
  const errors = await start(page);
  const poses = await page.evaluate(
    ({ phoneIdle, akimboIdle }) => {
      const g = __game,
        p = g.player;
      const fx = Math.sin(p.yaw),
        fz = Math.cos(p.yaw),
        sx = Math.cos(p.yaw),
        sz = -Math.sin(p.yaw);
      // dva chodci s telefonem (podoby 0 a 5) 3 m před hráčem čelem k němu, čekají jako u přechodu
      const peds = [0, 5].map((variant, i) => {
        g.peds.seq = variant;
        const q = g.peds.spawnAt(
          p.x + fx * 3 + sx * (i - 0.5) * 1.2,
          p.z + fz * 3 + sz * (i - 0.5) * 1.2,
          p.yaw + Math.PI,
        );
        Object.assign(q, { state: 'crossWait', edge: -1, timer: 1e9, phase: 0, pose: undefined });
        return q;
      });
      g.update(1 / 60);
      peds[0].idle = phoneIdle;
      peds[1].idle = akimboIdle;
      g.update(1 / 60);
      const phone = peds[0].mesh.skeleton.bones.at(-1);
      return {
        x: (peds[0].x + peds[1].x) / 2,
        y: peds[0].y,
        z: (peds[0].z + peds[1].z) / 2,
        yaw: p.yaw + Math.PI,
        phone: phone.scale.x,
        waiting: peds.map((q) => q.pose.waiting),
        mh: peds.map((q) => q.mesh.userData.geo.mh),
      };
    },
    { phoneIdle: IDLE_PHONE, akimboIdle: IDLE_AKIMBO },
  );
  expect(poses.mh).toEqual([true, true]);
  expect(poses.waiting).toEqual([true, true]);
  expect(poses.phone).toBe(1);
  await shot(page, 'telefon-bok', ...front(poses, 2.4, 1.5, 1.2));

  const fall = await page.evaluate(() => {
    const g = __game,
      p = g.player;
    const ped = g.peds.spawnAt(p.x + 3, p.z + 2, 0);
    g.update(1 / 60);
    g.falls.start(ped, 2.5, 1.5, 0.5);
    const entry = g.falls.active.get(ped);
    let finite = true;
    for (let i = 0; i < 150; i++) {
      g.update(1 / 60);
      for (const limb of entry.mesh.children) finite &&= limb.position.toArray().every(Number.isFinite);
    }
    const pelvis = entry.mesh.children[0].position;
    return {
      children: entry.mesh.children.length,
      finite,
      rest: entry.doll.rest,
      x: pelvis.x,
      y: pelvis.y - 0.3,
      z: pelvis.z,
      yaw: p.yaw,
      lying: pelvis.y - g.world.heightAt(pelvis.x, pelvis.z),
    };
  });
  expect(fall.children).toBe(11);
  expect(fall.finite).toBe(true);
  // chodec leží (pánev nízko nad zemí) a po 2,5 s je v klidu
  expect(fall.lying).toBeLessThan(0.4);
  expect(fall.rest).toBeGreaterThan(0);
  await shot(page, 'pad', ...side(fall, 2.6, 1.6, 0.2));
  expect(errors).toEqual([]);
});

test('E144 – cestující taxi je realistická postava a stojí na zemi', { tag: '@webgpu' }, async ({ page }) => {
  const errors = await start(page);
  const taxi = await page.evaluate(() => {
    const g = __game;
    g._enterCar(g.player.lastCar);
    g.jobs.checkTimer = 100_000;
    const offer = g.jobs.offersForTaxi()[0];
    const failed = g.jobs.start('taxi', offer);
    const passenger = g.jobs.passenger;
    for (let i = 0; i < 5; i++) g.chunks.update(passenger.position.x, passenger.position.z, 350, 100);
    g.update(1 / 60);
    passenger.updateMatrixWorld(true);
    const V = passenger.position.constructor,
      k = passenger.userData.geo.kostra.body;
    const shin = passenger.skeleton.bones.find((bone) => bone.name === 'lytko1');
    const ankle = shin.localToWorld(new V(...k.kotnik1.map((c, i) => c - k.koleno1[i])));
    const { x, y, z } = passenger.position;
    return {
      failed,
      mh: passenger.userData.geo.mh,
      ankle: ankle.y - y,
      ground: y - g.world.groundY(x, z),
      x,
      y,
      z,
      yaw: passenger.rotation.y,
    };
  });
  expect(taxi.failed).toBeNull();
  expect(taxi.mh).toBe(true);
  // kotník typu je 7–8 cm nad zemí, postava stojí na zemi
  expect(taxi.ankle).toBeGreaterThan(0.05);
  expect(taxi.ankle).toBeLessThan(0.1);
  expect(Math.abs(taxi.ground)).toBeLessThan(0.01);
  await shot(page, 'taxi', ...front(taxi, 2.6, 1.5, 1.0));
  expect(errors).toEqual([]);
});
