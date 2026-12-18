// Pošťák a pošťačka (E147, krok 6): čistá pravidla (doba, počty, pauza, podoba podle dne, náměstí,
// dům u chodníku), póza doručování a simulace chodců s pošťákem na skutečné mapě.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { QUALITY, applyQualityProfile } from '../src/config.js';
import {
  MH_MODEL_URL,
  POSTA_VARIANTS,
  mhModelParts,
  mhSkeleton,
  placePiece,
  podobaPostaka,
} from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import { PROFESSION_MODEL_URL, bagBox, withPostBags } from '../src/entities/character-profession.js';
import {
  DELIVERY,
  PART_NAMES,
  boneFrames,
  deliveryFit,
  palmPoint,
  pointOn,
  poseTuning,
} from '../src/entities/character-skeleton.js';
import { DELIVERY_STEPS, JOINT_LIMITS, characterPose, deliveryWeights } from '../src/entities/character-pose.js';
import { installCharacterModel, installProfessionModel, postDeliveryFit } from '../src/entities/models.js';
import { PedManager } from '../src/entities/player.js';
import { weekday } from '../src/game/clock.js';
import { SQUARE_CENTER } from '../src/game/roadworks-sites.js';
import {
  DELIVERY_EVERY,
  DELIVERY_TIME,
  HOUSE_REACH,
  POST_HOURS,
  POST_PAUSE,
  POST_SQUARE_GAP,
  awayFromSquare,
  deliveryStand,
  deliveryTime,
  houseBeside,
  nextDelivery,
  postHours,
  postMode,
  postQuota,
  postReady,
  postVariant,
} from '../src/game/post-round.js';
import { worldFixture } from './helpers/world-fixture.js';

const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
const posta = withPostBags(mh, rb);
const MONDAY = 4; // 5. 1. 1970
const SATURDAY = MONDAY + 5;
const bone = (name) => PART_NAMES.indexOf(name);

test('doba: pondělí až pátek 8:00–12:00, ?postak=vzdy kdykoli, ?postak=0 nikdy', () => {
  assert.equal(weekday(MONDAY), 0);
  assert.deepEqual(POST_HOURS, [8, 12]);
  for (let d = 0; d < 7; d++) {
    const day = MONDAY + d;
    assert.equal(postHours(day, 10), d < 5, `den ${d}`);
    assert.equal(postHours(day, 23, 'vzdy'), true);
    assert.equal(postHours(day, 10, 'vypnuto'), false);
  }
  assert.equal(postHours(MONDAY, 7.99), false);
  assert.equal(postHours(MONDAY, 8), true);
  assert.equal(postHours(MONDAY, 11.99), true);
  assert.equal(postHours(MONDAY, 12), false);
  // otisk simulace se měří v 7:30: pošťák tehdy nechodí
  assert.equal(postHours(MONDAY, 7.5), false);
  const params = (value) => (name) => (name === 'postak' ? value : null);
  assert.equal(postMode(params(null)), 'zapnuto');
  assert.equal(postMode(params('0')), 'vypnuto');
  assert.equal(postMode(params('vzdy')), 'vzdy');
  assert.equal(postMode(params('1')), 'zapnuto');
});

test('počet: nejvýš jeden a s policisty a dělníky nejvýš polovina chodců, jinak nepřijde', () => {
  for (const target of [0, 1, 2, 3, 10, 20, 32])
    for (let police = 0; police <= 8; police++)
      for (let crew = 0; crew <= 6; crew++) {
        const quota = postQuota(target, police, crew);
        assert.ok(quota === 0 || quota === 1);
        if (quota) assert.ok(police + crew + quota <= Math.floor(target / 2), `${target} ${police} ${crew}`);
        else assert.ok(police + crew + 1 > Math.floor(target / 2), `${target} ${police} ${crew}`);
      }
  assert.equal(postQuota(32, 0, 0), 1, 'nejvýš jeden i v nejvyšší předvolbě');
  assert.equal(postQuota(10, 2, 3), 0, 'strop plný');
});

test('pauza: po zmizení přijde další nejdřív za 2 minuty herního času', () => {
  assert.equal(POST_PAUSE, 120);
  assert.equal(postReady(0), true, 'na začátku hry hned');
  assert.equal(postReady(1000, 900), false);
  assert.equal(postReady(1019.9, 900), false);
  assert.equal(postReady(1020, 900), true);
});

test('podoba podle dne: varianta 0–23, stejný den stejný pošťák, za 24 dní všechny', () => {
  const seen = new Set();
  for (let day = 20000; day < 20000 + POSTA_VARIANTS; day++) {
    const v = postVariant(day);
    assert.ok(Number.isInteger(v) && v >= 0 && v < POSTA_VARIANTS, `${day}`);
    assert.equal(postVariant(day), v);
    assert.notEqual(postVariant(day + 1), v, 'sousední dny se liší');
    seen.add(v);
  }
  assert.equal(seen.size, POSTA_VARIANTS);
  assert.ok(postVariant(-5) >= 0 && postVariant(-5) < POSTA_VARIANTS);
});

test('kde chodí: ne blíž než 150 m od středu náměstí; zastavení po 30–60 m, doručování 4–6 s', () => {
  assert.deepEqual(SQUARE_CENTER, { x: 0, z: 40 });
  assert.equal(POST_SQUARE_GAP, 150);
  assert.equal(awayFromSquare(0, 40 + 149.9), false);
  assert.equal(awayFromSquare(150, 40), true);
  assert.equal(awayFromSquare(-200, -200), true);
  for (const r of [0, 0.3, 0.999]) {
    assert.ok(nextDelivery(r) >= DELIVERY_EVERY[0] && nextDelivery(r) <= DELIVERY_EVERY[1]);
    assert.ok(deliveryTime(r) >= DELIVERY_TIME[0] && deliveryTime(r) <= DELIVERY_TIME[1]);
  }
  assert.deepEqual(DELIVERY_EVERY, [30, 60]);
  assert.deepEqual(DELIVERY_TIME, [4, 6]);
});

test('dům u chodníku: jen do 6 m kolmo od vozovky, zeď s přesností 1 cm, stání čelem k domu', () => {
  // dům je obdélník x ≥ wall (od chodníku na x = 0 ve směru +x)
  const worldWith = (wall, extra = () => false) => ({
    buildingAt: (x, z) => ((x >= wall && Math.abs(z) < 20) || extra(x, z) ? 7 : -1),
  });
  const near = houseBeside(worldWith(3.37), 0, 0, 1, 0);
  assert.equal(near.building, 7);
  assert.ok(Math.abs(near.distance - 3.37) <= 0.011, near.distance);
  assert.ok(Math.abs(near.x - 3.37) <= 0.011 && near.z === 0);
  assert.ok(houseBeside(worldWith(5.95), 0, 0, 1, 0));
  assert.equal(houseBeside(worldWith(HOUSE_REACH + 0.3), 0, 0, 1, 0), null, 'dál než 6 m není dům u chodníku');
  assert.equal(houseBeside(worldWith(3), 0, 0, -1, 0), null, 'na straně vozovky se nehledá');
  assert.equal(houseBeside(worldWith(-1), 0, 0, 1, 0), null, 'chodník v domě (podloubí)');
  // nenormalizovaný směr
  assert.ok(Math.abs(houseBeside(worldWith(2), 0, 0, 3, 0).distance - 2) <= 0.011);
  const stand = deliveryStand(near, 0.5);
  assert.ok(Math.abs(stand.x - (near.x - 0.5)) < 1e-9 && stand.z === 0);
  assert.ok(Math.abs(stand.yaw - Math.PI / 2) < 1e-9, 'čelem k domu (+x)');
});

/** Úhly paže z fitu jako klouby pózy a body postavy (dlaň, rameno) v póze characterPose. */
function deliveryPoints(kostra, fit, t, w = 1) {
  const pose = characterPose({ speed: 0, time: 2.3, dorucovani: { fit, t, w } }, true, poseTuning(kostra));
  const frames = boneFrames(kostra, pose);
  const side = fit.strana;
  return {
    pose,
    palm: pointOn(kostra, frames, bone('predlokti' + side), palmPoint(kostra, side)),
    shoulder: frames[bone('paze' + side)].origin,
  };
}

/** Vzdálenost bodu p od schránky brašny (0 uvnitř) v osách schránky. */
function outsideBag(bag, p) {
  const d = [p[0] - bag.stred[0], p[1] - bag.stred[1], p[2] - bag.stred[2]];
  const along = Math.abs(d[0] * bag.podel[0] + d[2] * bag.podel[2]) - bag.delka;
  const out = Math.abs(d[0] * bag.ven[0] + d[2] * bag.ven[2]) - bag.hloubka;
  const bottom = 2 * bag.stred[1] - bag.horni;
  const up = Math.max(p[1] - bag.horni, bottom - p[1]);
  return Math.hypot(Math.max(0, along), Math.max(0, out), Math.max(0, up));
}

test('póza doručování: dlaň v brašně ± 5 cm, pak natažená paže s dopisem ve výšce 1,0–1,3 m', () => {
  const checked = new Set();
  for (let v = 0; v < POSTA_VARIANTS; v++) {
    const podoba = podobaPostaka(v);
    if (checked.has(podoba.typ)) continue;
    checked.add(podoba.typ);
    const kostra = mhSkeleton(posta, podoba.typ);
    const bag = bagBox(placePiece(posta, podoba.typ, `kus-${podoba.doplnek}-L0`).position);
    // brašna visí na levém boku (strana 1) a k zádům
    assert.ok(bag.stred[0] > 0.05 && bag.stred[2] < 0, podoba.typ);
    const fit = deliveryFit(kostra, bag);
    assert.equal(fit.strana, DELIVERY.strana);
    // úhly fitu leží v mezích kloubů (póza nespoléhá na oříznutí)
    for (const { paze, predlokti } of [fit.brasna, fit.podani]) {
      const arm = JOINT_LIMITS['paze' + fit.strana],
        elbow = JOINT_LIMITS['predlokti' + fit.strana];
      assert.ok(paze[0] >= arm.x[0] && paze[0] <= arm.x[1], podoba.typ);
      assert.ok(paze[1] >= arm.y[0] && paze[1] <= arm.y[1], podoba.typ);
      assert.ok(paze[2] + 0.07 + 0.2 >= arm.z[0] && paze[2] + 0.07 + 0.2 <= arm.z[1], podoba.typ);
      assert.ok(predlokti - 0.12 >= elbow.x[0] && predlokti - 0.12 <= elbow.x[1], podoba.typ);
    }
    // dlaň v brašně, když ruka v brašně je naplno
    const inBag = deliveryPoints(kostra, fit, (DELIVERY_STEPS.brasna[1] + DELIVERY_STEPS.brasna[2]) / 2);
    assert.ok(
      outsideBag(bag, inBag.palm) <= 0.05,
      `${podoba.typ}: dlaň ${outsideBag(bag, inBag.palm).toFixed(3)} m od brašny`,
    );
    // podání: dlaň před tělem ve výšce 1,0–1,3 m, paže skoro natažená
    const out = deliveryPoints(kostra, fit, (DELIVERY_STEPS.podani[1] + DELIVERY_STEPS.podani[2]) / 2);
    assert.ok(out.palm[1] >= 1.0 && out.palm[1] <= 1.3, `${podoba.typ}: výška ${out.palm[1].toFixed(3)}`);
    assert.ok(out.palm[2] >= out.shoulder[2] + 0.3, `${podoba.typ}: před tělem ${out.palm[2].toFixed(3)}`);
    const elbow = -out.pose.joints['predlokti' + fit.strana][0];
    assert.ok(elbow <= (35 * Math.PI) / 180, `${podoba.typ}: loket ohnutý o ${((elbow * 180) / Math.PI).toFixed(0)}°`);
    // celé doručování bez NaN a v mezích kloubů; mimo doručování póza jako v klidu
    for (let t = 0; t <= 1.0001; t += 0.02) {
      const { pose } = deliveryPoints(kostra, fit, t);
      for (const [name, angles] of Object.entries(pose.joints)) {
        const range = JOINT_LIMITS[name];
        assert.ok(angles.every(Number.isFinite), `${podoba.typ} ${t} ${name}`);
        if (range)
          for (const [k, axis] of ['x', 'y', 'z'].entries())
            assert.ok(angles[k] >= range[axis][0] - 1e-9 && angles[k] <= range[axis][1] + 1e-9);
      }
    }
    const rest = characterPose({ speed: 0, time: 2.3 }, true, poseTuning(kostra));
    assert.deepEqual(deliveryPoints(kostra, fit, 1).pose.joints, rest.joints);
    assert.deepEqual(deliveryPoints(kostra, fit, 0.6, 0).pose.joints, rest.joints);
  }
  assert.equal(checked.size, 12, 'všechny typy těla pošťáků');
  // váhy: nejdřív brašna, pak podání, na začátku a na konci nic
  assert.deepEqual(deliveryWeights(0), { brasna: 0, podani: 0 });
  assert.deepEqual(deliveryWeights(1), { brasna: 0, podani: 0 });
  assert.equal(deliveryWeights(0.3).brasna, 1);
  assert.equal(deliveryWeights(0.7).podani, 1);
  assert.equal(deliveryWeights(0.3).podani, 0);
  assert.equal(deliveryWeights(0.7).brasna, 0);
});

/** Simulace chodců s pošťákem: den, hodina, předvolba, hráč a kamera; vrací měření. */
async function simulate({
  quality = 'high',
  day = MONDAY,
  hour = 10,
  mode,
  player = { x: 900, z: 600 },
  seconds = 240,
  models = true,
  cars,
  step,
  setup,
}) {
  const world = await worldFixture();
  installCharacterModel(e137, mh, 'realisticka');
  assert.equal(installProfessionModel(models ? rb : null), models);
  applyQualityProfile(quality);
  const game = {
    clock: { hour, now: 0, day },
    roadworksLayouts: [],
    postMode: mode,
    trafficRhythm: { pedestrianWeight: () => 1 },
    transit: { vehicles: [], timetable: { stops: [] }, obstacles: [] },
    falls: { active: new Map(), enabled: false, start() {}, finish() {} },
  };
  const manager = new PedManager({ add() {}, remove() {} }, world, game);
  setup?.(manager, game);
  const cam = { x: player.x, z: player.z - 5, fx: 0, fz: 1 };
  const dt = 1 / 20;
  const r = { maxPosts: 0, maxShare: 0, maxPeds: 0, firstSeen: null, minSquare: Infinity, stops: [], seen: [] };
  let lastStop = null;
  for (let k = 0; k < seconds / dt; k++) {
    const t = k * dt;
    game.clock.now += dt;
    step?.(t, game, manager, player, cam);
    manager.update(dt, player, cam, cars?.(t, manager) ?? []);
    const posts = manager.peds.filter((p) => p.postman);
    const others = manager.peds.filter((p) => p.police || p.worker);
    r.maxPosts = Math.max(r.maxPosts, posts.length);
    r.maxShare = Math.max(r.maxShare, posts.length + others.length);
    r.maxPeds = Math.max(r.maxPeds, manager.peds.length);
    for (const p of posts) {
      if (r.firstSeen === null) r.firstSeen = t;
      if (!r.seen.includes(p)) r.seen.push(p);
      r.minSquare = Math.min(r.minSquare, Math.hypot(p.x - SQUARE_CENTER.x, p.z - SQUARE_CENTER.z));
      const stop = p.postman.stop;
      if (stop && stop !== lastStop) r.stops.push({ stop, p, t });
      lastStop = stop;
    }
  }
  Object.assign(r, { manager, world, game });
  return r;
}

test('ve všední den dopoledne chodí jeden pošťák a doručuje jen u domu do 6 m od chodníku', async () => {
  const facing = [];
  const r = await simulate({
    seconds: 300,
    step: (t, game, manager) => {
      const p = manager.post?.walker;
      const stop = p?.postman.stop;
      if (stop?.phase === 'dorucuje' && stop.time > 1)
        facing.push(Math.abs(Math.atan2(Math.sin(p.yaw - stop.stand.yaw), Math.cos(p.yaw - stop.stand.yaw))));
    },
  });
  assert.equal(r.maxPosts, 1);
  assert.ok(r.firstSeen !== null && r.firstSeen < 5, 'přijde hned po startu');
  assert.ok(r.maxPeds <= QUALITY.peds);
  assert.ok(r.maxShare <= Math.floor(QUALITY.peds / 2));
  const post = r.manager.post;
  assert.ok(post.delivered >= 1, `doručil ${post.delivered}×`);
  assert.ok(r.stops.length >= post.delivered);
  for (const { stop } of r.stops) {
    const { house } = stop;
    assert.ok(house.distance <= HOUSE_REACH, `dům ${house.distance.toFixed(2)} m`);
    assert.ok(r.world.buildingAt(house.x + house.nx * 0.05, house.z + house.nz * 0.05) >= 0, 'za zdí je dům');
    assert.equal(r.world.buildingAt(stop.stand.x, stop.stand.z), -1, 'stojí před domem');
    assert.ok(stop.length >= DELIVERY_TIME[0] && stop.length <= DELIVERY_TIME[1]);
  }
  assert.ok(facing.length > 20 && Math.max(...facing) < 0.15, 'doručuje čelem k domu');
  // podoba podle dne
  const p = r.seen[0];
  assert.equal(p.postman.variant, postVariant(MONDAY));
  assert.equal(p.mesh.userData.geo.podoba.variant, postVariant(MONDAY));
  assert.equal(p.mesh.userData.geo.posta, true);
  assert.equal(p.postman.fit, postDeliveryFit(postVariant(MONDAY)));
});

test('v sobotu, ve 13:00, v 7:30 a s ?postak=0 pošťák nechodí, ?postak=vzdy ho ukáže kdykoli', async () => {
  for (const when of [{ day: SATURDAY }, { hour: 13 }, { hour: 7.5 }, { mode: 'vypnuto' }]) {
    const r = await simulate({ ...when, seconds: 30 });
    assert.equal(r.maxPosts, 0, JSON.stringify(when));
  }
  const always = await simulate({ day: SATURDAY + 1, hour: 23, mode: 'vzdy', seconds: 30 });
  assert.equal(always.maxPosts, 1);
  // ve 12:00 přestane chodit: mimo záběr odejde
  // (hráč se pak otočí a vzdálí, aby byl pošťák mimo záběr jako chodci, kteří mizí)
  const noon = await simulate({
    seconds: 60,
    step: (t, game, manager, player, cam) => {
      game.clock.hour = t < 20 ? 11.99 : 12.01;
      const p = manager.post?.walker;
      if (t < 20 || !p) return;
      Object.assign(player, { x: p.x + 120, z: p.z });
      Object.assign(cam, { x: p.x + 125, z: p.z, fx: 1, fz: 0 });
    },
  });
  assert.equal(noon.maxPosts, 1);
  assert.equal(noon.manager.peds.filter((p) => p.postman).length, 0);
});

test('bez profesí a v nízké předvolbě: bez modelu nikdo, jinak také nejvýš jeden', async () => {
  const none = await simulate({ seconds: 30, models: false });
  assert.equal(none.maxPosts, 0);
  assert.equal(none.manager.post, undefined);
  installCharacterModel(null);
  const low = await simulate({ quality: 'low', seconds: 60 });
  assert.equal(low.maxPosts, 1);
  assert.ok(low.maxShare <= Math.floor(QUALITY.peds / 2));
  assert.ok(low.maxPeds <= QUALITY.peds);
});

test('strop plný: když policisté chtějí polovinu chodců, pošťák nepřijde', async () => {
  const r = await simulate({
    seconds: 30,
    setup: (manager) => {
      // policisté (náhrada) zaberou celou polovinu chodců
      manager.police = { wanted: Math.floor(QUALITY.peds / 2), tick: () => 0, forget() {} };
    },
  });
  assert.equal(r.maxPosts, 0);
});

test('po zmizení přijde další pošťák nejdřív za 2 minuty, nikdy blíž než 150 m od náměstí', async () => {
  let goneAt = null,
    backAt = null;
  const r = await simulate({
    seconds: 200,
    step: (t, game, manager, player) => {
      // hráč odjede: pošťák zmizí jako chodec dál než 230 m, pak se hráč vrátí
      if (t > 10 && t < 12) player.x = 1400;
      if (t >= 12) player.x = 900;
      const p = manager.post?.walker;
      if (!p && goneAt === null && t > 10) goneAt = game.clock.now;
      if (p && goneAt !== null && backAt === null) backAt = game.clock.now;
    },
  });
  assert.ok(goneAt !== null && backAt !== null, `zmizel ${goneAt}, vrátil se ${backAt}`);
  assert.ok(backAt - goneAt >= POST_PAUSE, `po ${(backAt - goneAt).toFixed(1)} s`);
  assert.ok(backAt - goneAt < POST_PAUSE + 10);
  assert.equal(r.seen.length, 2);
  // hráč na okraji náměstí: pošťák vzniká a chodí jen dál než 150 m od středu
  const square = await simulate({ mode: 'vzdy', seconds: 240, player: { x: 0, z: 230 } });
  assert.ok(square.maxPosts === 1, 'pošťák přišel');
  assert.ok(square.minSquare >= POST_SQUARE_GAP, `${square.minSquare.toFixed(1)} m od náměstí`);
});

test('auto a klakson přeruší doručování, pošťák uskočí a pak jde dál', async () => {
  const log = { flee: 0, startle: 0, walkedAfter: 0, deliveredAfter: 0 };
  let car = null,
    horn = false,
    after = null;
  const r = await simulate({
    seconds: 300,
    step: (t, game, manager, player, cam) => {
      const p = manager.post?.walker;
      if (!p) return;
      // hráč jde za pošťákem (auto ohrožuje chodce jen do 60 m od hráče)
      Object.assign(player, { x: p.x + 15, z: p.z });
      Object.assign(cam, { x: p.x + 20, z: p.z, fx: -1, fz: 0 });
      const stop = p.postman.stop;
      // první doručování přeruší auto, druhé klakson
      if (stop?.phase === 'dorucuje' && stop.time > 1 && !car && manager.post.interrupted === 0) {
        const fx = Math.sin(p.yaw),
          fz = Math.cos(p.yaw);
        car = { x: p.x - fz * 7, z: p.z + fx * 7, y: p.y, vx: fz * 12, vz: -fx * 12, yaw: Math.atan2(fz, -fx) };
      } else if (stop?.phase === 'dorucuje' && stop.time > 1 && manager.post.interrupted === 1 && !horn) {
        horn = true;
        manager.hearHorn({ x: p.x + 5, z: p.z });
      }
      if (car) {
        car.x += car.vx / 20;
        car.z += car.vz / 20;
        if (Math.hypot(car.x - p.x, car.z - p.z) > 30) car = { ...car, vx: 0, vz: 0, x: 1e6 };
      }
      if (p.state === 'flee') log.flee++;
      if (p.startleTime !== undefined) log.startle++;
      if (manager.post.interrupted === 2 && !after) after = { s: p.s, edge: p.edge, delivered: manager.post.delivered };
    },
    cars: () => (car ? [car] : []),
  });
  const post = r.manager.post;
  assert.ok(post.interrupted >= 2, `přerušeno ${post.interrupted}×`);
  assert.ok(log.flee > 0, 'uskočil před autem');
  assert.ok(log.startle > 0, 'lekl se klaksonu');
  const p = post.walker;
  assert.ok(p && after, 'pošťák zůstal mezi chodci');
  assert.equal(p.state, 'walk');
  assert.ok(p.edge !== after.edge || p.s > after.s + 5, 'po přerušení jde dál');
  assert.ok(post.delivered > after.delivered, 'a dál doručuje');
});
