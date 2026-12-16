// Scéna zatčení (E145, krok 10): čistý stavový automat a simulace s Game._updateWanted, skutečnými chodci
// a mapou. Prohlížečové zkoušky jsou v tests/e2e/arrest-scene.spec.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { applyQualityProfile } from '../src/config.js';
import { MH_MODEL_URL, mhModelParts } from '../src/entities/character-mh.js';
import { CHARACTER_MODEL_URL, characterModelParts } from '../src/entities/character-model.js';
import { PROFESSION_MODEL_URL, PROFESSION_ROLES } from '../src/entities/character-profession.js';
import { installCharacterModel, installProfessionModel, policeTunings } from '../src/entities/models.js';
import { PedManager } from '../src/entities/player.js';
import { Game } from '../src/game/game.js';
import { ARREST_SECONDS } from '../src/game/police-stations.js';
import { warmArrestPoses } from '../src/game/professions.js';
import {
  AT_GOAL,
  ArrestScene,
  CAR_STOPPED,
  DOOR_GAP,
  FADE_TIME,
  HANDS_TIME,
  PATROL_WAIT,
  SCENE_MAX,
  SCENE_WAIT,
  STOP_GAP,
  arrestMode,
  carSidePoint,
  darkStart,
  footStop,
  newArrest,
  officerDoors,
  stepArrest,
} from '../src/game/arrest-scene.js';
import { worldFixture } from './helpers/world-fixture.js';

const DT = 1 / 60;
const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const mh = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const e137 = characterModelParts(readFileSync('public/' + CHARACTER_MODEL_URL));
/** Volné místo u náměstí: 20 × 8 m bez budov a překážek (ověřeno na skutečné mapě). */
const OPEN = [-142.5, -80];

/** Události pro stepArrest: výchozí stojící hlídka u hráče a rostoucí doba zatýkání. */
const event = (over = {}) => ({
  bust: 0.1,
  previous: 0,
  carNear: true,
  carSpeed: 0,
  carAlive: true,
  officerAt: false,
  officerHome: false,
  officerDown: false,
  skip: false,
  ...over,
});

test('režim z adresy: ?zatykani=puvodni vypne scénu', () => {
  assert.equal(
    arrestMode((name) => (name === 'zatykani' ? 'puvodni' : null)),
    'puvodni',
  );
  assert.equal(
    arrestMode(() => null),
    'scena',
  );
  assert.equal(
    arrestMode(() => 'cokoli'),
    'scena',
  );
});

test('policista vystoupí ze stojící hlídky hned, z jedoucí až po zastavení', () => {
  const s = newArrest();
  assert.deepEqual(stepArrest(s, event(), DT), ['vystup']);
  assert.equal(s.state, 'bezi');
  assert.ok(s.hold, 'hlídka na policistu čeká');
  const moving = newArrest();
  assert.deepEqual(stepArrest(moving, event({ carSpeed: 3 }), DT), []);
  assert.equal(moving.state, 'vystupuje');
  assert.deepEqual(stepArrest(moving, event({ bust: 0.2, previous: 0.1, carSpeed: CAR_STOPPED + 0.1 }), DT), []);
  assert.deepEqual(stepArrest(moving, event({ bust: 0.3, previous: 0.2, carSpeed: CAR_STOPPED - 0.1 }), DT), [
    'vystup',
  ]);
  // hlídka odjela nebo hráč utekl dřív, než zastavila: nic
  const gone = newArrest();
  stepArrest(gone, event({ carSpeed: 5 }), DT);
  stepArrest(gone, event({ bust: 0, previous: 0.1, carSpeed: 5 }), DT);
  assert.equal(gone.state, 'klid');
  // bez rostoucí doby zatýkání policista nevystoupí
  assert.deepEqual(stepArrest(newArrest(), event({ bust: 0, previous: 0 }), DT), []);
});

test('policista u hráče ukáže stůj, scéna čeká nejvýš 2 s a celá trvá nejvýš 4 s', () => {
  // arrival = kdy policista doběhne k hráči od začátku scény (5 s: nedoběhne vůbec)
  for (const arrival of [0, 0.5, 1.9, 5]) {
    const s = newArrest();
    let bust = 0,
      t = 0,
      sceneStart = null,
      bustedAt = null,
      endAt = null;
    const fades = [];
    while (t < 12 && endAt === null) {
      const previous = bust;
      // po zatčení Game._endPursuit vynuluje dobu zatýkání
      bust = bustedAt === null ? bust + DT : 0;
      const officerAt = sceneStart !== null && t - sceneStart >= arrival;
      const actions = stepArrest(s, event({ bust, previous, officerAt }), DT);
      t += DT;
      if (s.state === 'zatceni' && sceneStart === null) sceneStart = t;
      if (actions.includes('zatkni')) bustedAt = t;
      if (sceneStart !== null) fades.push(s.fade);
      if (bustedAt !== null && s.state === 'klid') endAt = t;
      if (s.state === 'u hrace') assert.ok(s.stuj >= 0 && s.stuj <= 1);
    }
    assert.ok(sceneStart !== null && bustedAt !== null && endAt !== null, `příchod ${arrival}`);
    assert.ok(Math.abs(sceneStart - ARREST_SECONDS) < 3 * DT, `scéna začne po ${ARREST_SECONDS} s`);
    const wait = Math.min(arrival, SCENE_WAIT);
    const expected = Math.min(wait + HANDS_TIME, SCENE_MAX - 2 * FADE_TIME) + FADE_TIME;
    assert.ok(
      Math.abs(bustedAt - sceneStart - expected) < 3 * DT,
      `příchod ${arrival}: zatčení po ${bustedAt - sceneStart}`,
    );
    assert.ok(endAt - sceneStart <= SCENE_MAX + 3 * DT, `příchod ${arrival}: scéna ${endAt - sceneStart} s`);
    assert.equal(Math.max(...fades), 1);
    assert.equal(s.fade, 0);
    assert.equal(s.lock, false);
  }
  assert.equal(darkStart(null), Infinity);
  assert.equal(darkStart(0), HANDS_TIME);
  assert.equal(darkStart(2), SCENE_MAX - 2 * FADE_TIME);
});

test('ve scéně je zamčené ovládání, ruce jdou nahoru a přeskočení zatkne hned', () => {
  const s = newArrest();
  stepArrest(s, event({ officerAt: true }), DT);
  stepArrest(s, event({ bust: 1, previous: 0.9, officerAt: true }), DT);
  assert.equal(s.state, 'u hrace');
  for (let i = 0; i < 30; i++) stepArrest(s, event({ bust: 1 + i * DT, previous: 1, officerAt: true }), DT);
  assert.equal(s.stuj, 1);
  stepArrest(s, event({ bust: ARREST_SECONDS + 0.01, previous: ARREST_SECONDS, officerAt: true }), DT);
  assert.equal(s.state, 'zatceni');
  assert.equal(s.lock, true);
  for (let i = 0; i < 40; i++) stepArrest(s, event({ bust: 2.3, previous: 2.3, officerAt: true }), DT);
  assert.equal(s.hands, 1);
  assert.deepEqual(stepArrest(s, event({ bust: 2.3, previous: 2.3, officerAt: true, skip: true }), DT), ['zatkni']);
  assert.equal(s.lock, false);
  assert.equal(s.hands, 0);
  assert.equal(s.fade, 1);
  // přeskočení během rozjasnění skončí scénu hned
  stepArrest(s, event({ bust: 0, previous: 0, skip: true }), DT);
  assert.equal(s.state, 'klid');
  assert.equal(s.fade, 0);
});

test('útěk: policista se vrátí do hlídky, ta čeká nejvýš 4 s; po srážce se zatýká jako dřív', () => {
  const s = newArrest();
  stepArrest(s, event(), DT);
  stepArrest(s, event({ bust: 0, previous: 0.1 }), DT);
  assert.equal(s.state, 'navrat');
  assert.deepEqual(stepArrest(s, event({ bust: 0, previous: 0, officerHome: true }), DT), ['nastup']);
  assert.equal(s.state, 'klid');
  assert.equal(s.hold, false);
  // hlídka čeká 4 s a odjede, policista zůstane jako chodec
  const late = newArrest();
  stepArrest(late, event(), DT);
  let t = 0,
    actions = [];
  while (!actions.length && t < 10) {
    actions = stepArrest(late, event({ bust: 0, previous: 0 }), DT);
    t += DT;
    if (late.state === 'navrat') assert.equal(late.hold, late.time <= PATROL_WAIT);
  }
  assert.deepEqual(actions, ['pesky']);
  assert.ok(t > PATROL_WAIT && t < PATROL_WAIT + 3 * DT);
  // vrak hlídky: hned
  const wreck = newArrest();
  stepArrest(wreck, event(), DT);
  stepArrest(wreck, event({ bust: 0, previous: 0.1 }), DT);
  assert.deepEqual(stepArrest(wreck, event({ bust: 0, previous: 0, carAlive: false }), DT), ['pesky']);
  // hráč se vrátí: policista znovu běží k němu
  const back = newArrest();
  stepArrest(back, event(), DT);
  stepArrest(back, event({ bust: 0, previous: 0.1 }), DT);
  stepArrest(back, event({ bust: 0.05, previous: 0 }), DT);
  assert.equal(back.state, 'bezi');
  // srážka policisty při běhu: bez policisty, po 2,2 s zatčení hned
  const hit = newArrest();
  stepArrest(hit, event(), DT);
  stepArrest(hit, event({ bust: 1, previous: 0.9, officerDown: true }), DT);
  assert.equal(hit.state, 'klid');
  assert.equal(hit.hold, false);
  assert.deepEqual(stepArrest(hit, event({ bust: 2, previous: 1.9 }), DT), []);
  assert.deepEqual(stepArrest(hit, event({ bust: ARREST_SECONDS + 0.01, previous: 2 }), DT), ['zatkni']);
  // srážka ve scéně: zatčení hned a bez ztmavení
  const scene = newArrest();
  stepArrest(scene, event({ officerAt: true }), DT);
  stepArrest(scene, event({ bust: ARREST_SECONDS + 0.01, previous: 2, officerAt: true }), DT);
  assert.equal(scene.state, 'zatceni');
  assert.deepEqual(stepArrest(scene, event({ bust: 2.3, previous: 2.3, officerDown: true }), DT), ['zatkni']);
  assert.equal(scene.state, 'klid');
  assert.equal(scene.fade, 0);
});

test('místa u auta: dveře řidiče vlevo, policista vystoupí 1 m od boku, u pěšího se zastaví 1,2 m od něj', () => {
  // auto jede na sever (yaw π): vlevo je západ (−x)
  const car = { x: 10, z: 20, yaw: Math.PI, type: { len: 4.7, wid: 1.8 } };
  const left = carSidePoint(car, 1, 0, 0.5);
  assert.ok(Math.abs(left.x - (10 - 1.4)) < 1e-9 && Math.abs(left.z - 20) < 1e-9);
  const [door, right, back] = officerDoors(car);
  assert.ok(Math.abs(door.x - (10 - 0.9 - DOOR_GAP)) < 1e-9);
  assert.ok(door.z < 20, 'u předních dveří');
  assert.ok(Math.abs(right.x - (10 + 0.9 + DOOR_GAP)) < 1e-9);
  assert.ok(Math.abs(back.x - 10) < 1e-9 && back.z > 22);
  const stop = footStop({ x: 0, z: 0 }, { x: 5, z: 0 }, car);
  assert.deepEqual(stop, { x: STOP_GAP, z: 0 });
  const same = footStop({ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: -3 });
  assert.ok(Math.abs(Math.hypot(same.x, same.z) - STOP_GAP) < 1e-9 && same.z < 0);
});

/** Hra se skutečnými chodci, mapou a Game._updateWanted; hlídka je jednoduchý objekt pohybovaný testem. */
async function arrestGame({ mode = 'foot', car: carOver = {}, scene = 'scena' } = {}) {
  const world = await worldFixture();
  installCharacterModel(e137, mh, 'realisticka');
  assert.ok(installProfessionModel(rb));
  applyQualityProfile('high');
  const [x, z] = OPEN;
  const player = { x, z, vx: 0, vz: 0, yaw: 0, handsUp: 0 };
  const game = {
    mode,
    world,
    focus: player,
    player,
    wanted: 1,
    bust: 0,
    cool: 0,
    clock: { hour: 23, now: 0, day: 0 },
    trafficRhythm: { pedestrianWeight: () => 0.5 },
    transit: {
      vehicles: [],
      timetable: { stops: [] },
      obstacles: [],
      exitPoint: (v, out) => Object.assign(out, v.door),
    },
    falls: { active: new Map(), enabled: false, start() {}, finish() {} },
    hud: { toast() {} },
    busted: [],
    _busted() {
      this.busted.push(this.time);
      this._endPursuit();
    },
    _endPursuit() {
      this.wanted = 0;
      this.bust = 0;
    },
    time: 0,
  };
  game.peds = new PedManager({ add() {}, remove() {} }, world, game);
  const police = {
    id: 7,
    mode: 'police',
    x: x + 8,
    z,
    y: 0,
    vx: 0,
    vz: 0,
    // čelem k hráči na západě: dveře řidiče jsou na jižní straně
    yaw: -Math.PI / 2,
    health: 100,
    type: { len: 4.7, wid: 1.8 },
    ...carOver,
  };
  game.vehicles = { cars: [police] };
  game.arrest = new ArrestScene(game, scene);
  const cam = { x: x - 5, z, fx: 1, fz: 0 };
  const step = (dt = DT) => {
    game.time += dt;
    Game.prototype._updateWanted.call(game, dt);
    game.peds.update(dt, game.focus, cam, []);
  };
  return { game, police, step };
}

test('pěšky: policista vystoupí u levých dveří, doběhne do 3 s, zvedne se stůj a zatčení přijde do 4 s', async () => {
  const { game, police, step } = await arrestGame();
  // chodci se rozběhnou bez hlídky, pak hlídka zastaví u hráče
  const cars = game.vehicles.cars.splice(0);
  for (let i = 0; i < 30; i++) step();
  game.vehicles.cars.push(...cars);
  game.time = 0;
  const start = performance.now();
  step();
  const spawnMs = performance.now() - start;
  const officer = game.arrest.officer;
  assert.ok(officer, 'policista vystoupil hned po začátku zatýkání');
  assert.ok(spawnMs < 50, `vznik policisty ${spawnMs.toFixed(1)} ms`);
  assert.ok(PROFESSION_ROLES.policie.includes(officer.police));
  assert.ok(game.peds.peds.includes(officer));
  assert.ok(police.arrestHold, 'hlídka stojí');
  const door = officerDoors(police)[0];
  assert.ok(Math.hypot(officer.x - door.x, officer.z - door.z) < 0.2);
  let reached = null,
    sceneAt = null;
  while (game.time < 10 && !game.busted.length) {
    step();
    const d = Math.hypot(officer.x - game.player.x, officer.z - game.player.z);
    if (reached === null && Math.abs(d - STOP_GAP) < AT_GOAL) reached = game.time;
    if (sceneAt === null && game.arrest.state === 'zatceni') {
      sceneAt = game.time;
      assert.equal(game.arrest.locked, true);
    }
  }
  assert.ok(reached !== null && reached < 3, `doběhl za ${reached} s`);
  assert.ok(Math.abs(sceneAt - ARREST_SECONDS) < 3 * DT);
  assert.equal(game.busted.length, 1);
  assert.ok(game.busted[0] - sceneAt <= SCENE_MAX, `zatčení ${game.busted[0] - sceneAt} s po začátku scény`);
  assert.equal(game.peds.peds.includes(officer), false, 'policista po zatčení zmizel');
  assert.equal(police.arrestHold, false);
  assert.equal(game.player.handsUp, 0);
  for (let i = 0; i < 30; i++) step();
  assert.equal(game.arrest.state, 'klid');
  assert.equal(game.arrest.locked, false);
});

test('pěšky: ruce nahoru a pózy stůj a ruce nahoru jsou spočítané dopředu', async () => {
  const { game, step } = await arrestGame();
  let maxHands = 0,
    maxStuj = 0;
  while (game.time < 10 && !game.busted.length) {
    step();
    maxHands = Math.max(maxHands, game.player.handsUp);
    maxStuj = Math.max(maxStuj, game.arrest.officer?.stuj ?? 0);
  }
  assert.equal(maxHands, 1);
  assert.equal(maxStuj, 1);
  // předvýpočet póz: hrdina a tři policisté, každý v samostatné úloze
  const queue = [];
  const hero = { player: { mesh: { userData: { geo: { tuning: policeTunings()[0] } } } } };
  assert.equal(
    warmArrestPoses(hero, (next) => queue.push(next)),
    4,
  );
  let tasks = 0;
  while (queue.length) {
    const ms = mainThreadMs(queue.shift());
    assert.ok(ms < 50, `úloha ${tasks + 1} trvala ${ms.toFixed(1)} ms, povoleno je nejvýš 50 ms`);
    tasks++;
  }
  assert.equal(tasks, 5);
});

/**
 * Čas práce hlavního vlákna v ms. Na rozdíl od času na hodinkách ho neprotáhnou souběžné testy
 * v jiných procesech (npm test jich pouští víc naráz). Node bez threadCpuUsage měří čas na hodinkách.
 */
function mainThreadMs(run) {
  if (!process.threadCpuUsage) {
    const start = performance.now();
    run();
    return performance.now() - start;
  }
  const start = process.threadCpuUsage();
  run();
  const { user, system } = process.threadCpuUsage(start);
  return (user + system) / 1000;
}

test('hlídka ještě jede: policista vystoupí do 0,5 s od zastavení', async () => {
  const { game, police, step } = await arrestGame({ car: { x: OPEN[0] + 11, vx: -4 } });
  let stoppedAt = null;
  while (game.time < 6 && !game.arrest.officer) {
    // hlídka jede k hráči 4 m/s a brzdí 2 m/s²: do 9 m od něj se dostane ještě rychlostí 2,8 m/s
    const speed = Math.max(0, -police.vx - 2 * DT);
    police.vx = -speed;
    police.x -= speed * DT;
    if (stoppedAt === null && speed < CAR_STOPPED) stoppedAt = game.time;
    step();
  }
  assert.ok(game.arrest.officer, 'policista vystoupil');
  assert.ok(game.bust > 0.3, 'zatýkání začalo dřív, než hlídka zastavila');
  assert.ok(game.time - stoppedAt <= 0.5, `vystoupil ${game.time - stoppedAt} s po zastavení`);
});

test('útěk: policista doběhne zpět a zmizí v hlídce, ta pak jede dál', async () => {
  const { game, police, step } = await arrestGame();
  for (let i = 0; i < 40; i++) step();
  const officer = game.arrest.officer;
  assert.ok(officer);
  // hráč utekl o 30 m: doba zatýkání klesne na 0
  game.player.x -= 30;
  let gone = null;
  while (game.time < 12 && gone === null) {
    step();
    if (!game.peds.peds.includes(officer)) gone = game.time;
  }
  assert.ok(gone !== null, 'policista nastoupil');
  assert.equal(game.bust, 0);
  assert.equal(police.arrestHold, false, 'hlídka pokračuje');
  assert.equal(game.busted.length, 0);
});

test('útěk: když hlídka odjede, policista zůstane jako chodec', async () => {
  const { game, police, step } = await arrestGame();
  for (let i = 0; i < 40; i++) step();
  const officer = game.arrest.officer;
  game.player.x -= 30;
  // hlídka odjede a zmizí ze hry
  step();
  game.vehicles.cars.length = 0;
  for (let i = 0; i < 30; i++) step();
  assert.equal(game.arrest.officer, null);
  assert.ok(game.peds.peds.includes(officer), 'zůstal mezi chodci');
  assert.equal(officer.police, undefined, 'je z něj běžný chodec');
  assert.ok(officer.edge >= 0 || officer.state === 'flee');
  assert.equal(police.arrestHold, false);
});

test('srážka policisty: scéna skončí a zatčení přijde jako dřív po 2,2 s', async () => {
  const { game, step } = await arrestGame();
  for (let i = 0; i < 30; i++) step();
  const officer = game.arrest.officer;
  // auto ho srazilo (contact-events.applyPedHit)
  officer.state = 'down';
  officer.timer = 7;
  officer.vx = officer.vz = 0;
  while (game.time < 6 && !game.busted.length) step();
  assert.ok(Math.abs(game.busted[0] - ARREST_SECONDS) < 3 * DT, `zatčení v ${game.busted[0]} s`);
  assert.equal(game.arrest.officer, null);
  assert.equal(game.arrest.state, 'klid');
});

test('v autě běží policista ke dveřím řidiče, u MHD k předním dveřím, vrtulník se nezatýká', async () => {
  for (const mode of ['car', 'transit']) {
    const { game, step } = await arrestGame({ mode });
    const vehicle = { x: game.player.x, z: game.player.z, yaw: Math.PI / 2, type: { len: 4.2, wid: 1.8 }, v: 0 };
    if (mode === 'car') game.car = vehicle;
    else game.ride = { ...vehicle, door: { x: game.player.x + 1, y: 0, z: game.player.z + 2.6 } };
    game.focus = { ...game.player, vx: 0, vz: 0 };
    let goal = null;
    while (game.time < 3) {
      step();
      goal ??= game.arrest.officer?.arrestGoal;
    }
    const expected =
      mode === 'car' ? carSidePoint(vehicle, 1, 0.35, 0.7) : { x: game.player.x + 1, z: game.player.z + 2.6 };
    assert.ok(goal, mode);
    assert.ok(Math.hypot(goal.x - expected.x, goal.z - expected.z) < 1e-9, mode);
    const officer = game.arrest.officer;
    assert.ok(Math.hypot(officer.x - expected.x, officer.z - expected.z) < AT_GOAL, `${mode}: policista u dveří`);
    assert.equal(game.player.handsUp, 0, `${mode}: ruce zvedá jen pěší hráč`);
  }
  const { game, step } = await arrestGame({ mode: 'heli' });
  while (game.time < 4) step();
  assert.equal(game.bust, 0);
  assert.equal(game.arrest.officer, null);
  assert.equal(game.busted.length, 0);
});

test('?zatykani=puvodni a bez profesí: zatčení hned po 2,2 s bez policisty', async () => {
  const original = await arrestGame({ scene: 'puvodni' });
  while (original.game.time < 4 && !original.game.busted.length) original.step();
  assert.ok(Math.abs(original.game.busted[0] - ARREST_SECONDS) < 3 * DT);
  assert.equal(original.game.peds.peds.filter((p) => p.arrest).length, 0);
  const none = await arrestGame();
  installProfessionModel(null);
  while (none.game.time < 4 && !none.game.busted.length) none.step();
  assert.ok(Math.abs(none.game.busted[0] - ARREST_SECONDS) < 3 * DT);
  assert.equal(none.game.arrest.officer, null);
});

test('zámek ovládání zahodí pohyb a akce, menu nechá a tlačítko ovladače scénu přeskočí', () => {
  const scene = new ArrestScene({ mode: 'foot' }, 'scena');
  const input = {
    moveX: 1,
    moveY: 1,
    runAmount: 1,
    lift: 1,
    down: true,
    handbrake: true,
    pressed: new Set(['action', 'menu', 'map']),
  };
  scene.lockInput(input, { pressed: 1 });
  assert.equal(input.moveX, 1, 'mimo scénu se nic nemění');
  scene.s.state = 'zatceni';
  scene.s.lock = true;
  scene.lockInput(input, { pressed: 0 });
  assert.deepEqual([input.moveX, input.moveY, input.runAmount, input.lift, input.handbrake], [0, 0, 0, 0, false]);
  assert.deepEqual([...input.pressed], ['menu']);
  assert.equal(scene.skipRequested, false);
  scene.lockInput(input, { pressed: 4 });
  assert.equal(scene.skipRequested, true);
  scene.game.mode = 'car';
  scene.lockInput(input, null);
  assert.equal(input.handbrake, true, 'auto drží ruční brzdou');
});
