import assert from 'node:assert/strict';
import test from 'node:test';
import { SCRAPE, scrapeKind, tangentialSpeed, uprightness } from '../src/physics/scrape.js';
import { loadJolt } from '../src/physics/jolt.js';
import { layers, PhysicsWorld } from '../src/physics/world.js';
import {
  advanceScrapes,
  hubLevel,
  lostCount,
  recordScrape,
  SCRAPE_SOUND,
  scrapeEnvelope,
  scrapeLevel,
} from '../src/game/scrape-sound.js';
import { PLACE_KINDS, placeLayers, placeMix } from '../src/game/ambience.js';
import { DESTRUCTION_LOOPS, strengthTier } from '../src/game/effect-sound.js';
import { loopGroup } from '../src/game/sound-mix.js';
import { effectRange } from '../src/game/sound-design.js';
import { transitDentStrength } from '../src/entities/transit-damage.js';
import { readFileSync } from 'node:fs';

test('dření: rychlost po povrchu nepočítá složku do překážky', () => {
  // Auto jede podél zdi (osa z) 8 m/s a tlačí do ní (osa x) 2 m/s.
  assert.equal(tangentialSpeed(2, 0, 8, 1, 0, 0), 8);
  // Čelní náraz nemá žádnou složku po povrchu.
  assert.equal(tangentialSpeed(5, 0, 0, -1, 0, 0), 0);
  assert.ok(Math.abs(tangentialSpeed(3, 4, 0, 0, 0, 1) - 5) < 1e-12);
});

test('dření: bok o zeď skřípe, převrácené auto po zemi drhne, dosednutí na kolech mlčí', () => {
  const up = uprightness(0, 0);
  const roof = uprightness(1, 0);
  const side = uprightness(Math.SQRT1_2, 0);
  assert.equal(up, 1);
  assert.equal(roof, -1);
  assert.ok(Math.abs(side) < 1e-12);
  // Zeď, svodidlo nebo jiné auto: normála vodorovná.
  assert.equal(scrapeKind(true, 0.1, up), 'scrape');
  assert.equal(scrapeKind(false, 0.9, up), 'scrape');
  // Zem: auto na kolech nedrhne (obrubník, hrbol), na boku a na střeše ano.
  assert.equal(scrapeKind(true, 0.95, up), null);
  assert.equal(scrapeKind(true, -0.95, up), null);
  assert.equal(scrapeKind(true, 0.95, side), 'grind');
  assert.equal(scrapeKind(true, 0.95, roof), 'grind');
  assert.equal(scrapeKind(true, SCRAPE.ground - 0.01, roof), 'scrape');
});

// Statická zem, zeď podél osy z na x = 3 a kvádr velikosti auta na vrstvě aut.
async function scene(position, rotation, velocity) {
  const physics = new PhysicsWorld(await loadJolt());
  const { Jolt, bodies } = physics;
  const statics = [
    [40, 0.5, 40, 0, -0.5, 0],
    [0.5, 2, 40, 3.5, 2, 0],
  ];
  for (const [hx, hy, hz, x, y, z] of statics) {
    const half = new Jolt.Vec3(hx, hy, hz),
      pos = new Jolt.RVec3(x, y, z),
      rot = new Jolt.Quat(0, 0, 0, 1);
    const settings = new Jolt.BodyCreationSettings(
      new Jolt.BoxShape(half),
      pos,
      rot,
      Jolt.EMotionType_Static,
      layers.STATIC,
    );
    bodies.CreateAndAddBody(settings, Jolt.EActivation_DontActivate);
    for (const value of [settings, half, pos, rot]) Jolt.destroy(value);
  }
  const half = new Jolt.Vec3(0.9, 0.7, 2.2),
    pos = new Jolt.RVec3(...position),
    rot = new Jolt.Quat(...rotation);
  const settings = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(half),
    pos,
    rot,
    Jolt.EMotionType_Dynamic,
    layers.VEHICLE,
  );
  const car = bodies.CreateAndAddBody(settings, Jolt.EActivation_Activate);
  for (const value of [settings, half, pos, rot]) Jolt.destroy(value);
  const v = new Jolt.Vec3(...velocity);
  bodies.SetLinearVelocity(car, v);
  Jolt.destroy(v);
  const events = [];
  physics.onScrape = (body, kind, speed, x, y, z) => events.push({ kind, speed, x, y, z });
  for (let i = 0; i < 30; i++) physics.engine.Step(1 / 60, 1);
  physics.dispose();
  return events;
}

test('dření v Jolt: auto podél zdi skřípe, stání a čelní náraz ne, převrácené auto po zemi drhne', async () => {
  // Kvádr stojí na zemi těsně u zdi, jede podél ní 8 m/s a mírně do ní.
  const along = await scene([2.1, 0.7, 0], [0, 0, 0, 1], [0.5, 0, 8]);
  assert.ok(along.length > 10, `hlášení ${along.length}`);
  assert.ok(
    along.every((e) => e.kind === 'scrape'),
    'jen skřípění',
  );
  assert.ok(along.every((e) => Math.abs(e.x - 3) < 0.2 && e.y > 0 && e.y < 1.5));
  assert.ok(Math.max(...along.map((e) => e.speed)) > 6);

  // Stojí u zdi bez pohybu, nebo jede po zemi na kolech: žádné dření.
  assert.deepEqual(await scene([2.1, 0.7, 0], [0, 0, 0, 1], [0, 0, 0]), []);
  assert.deepEqual(await scene([-10, 0.7, 0], [0, 0, 0, 1], [0, 0, 8]), []);

  // Čelní náraz do zdi: rychlost je kolmo na zeď, po povrchu skoro žádná.
  const front = await scene([0, 0.7, 0], [0, Math.SQRT1_2, 0, Math.SQRT1_2], [6, 0, 0]);
  assert.equal(front.filter((e) => e.kind === 'scrape').length, 0);

  // Na střeše klouže po zemi: drhne.
  const roof = await scene([-10, 0.7, 0], [0, 0, 1, 0], [0, 0, 8]);
  assert.ok(roof.length > 10, `hlášení ${roof.length}`);
  assert.ok(roof.every((e) => e.kind === 'grind' && e.y < 0.2));
});

test('skřípění: hlasitost roste s rychlostí dření, pod 1 m/s je ticho', () => {
  assert.equal(scrapeLevel(0.9), 0);
  assert.equal(scrapeLevel(Number.NaN), 0);
  assert.ok(Math.abs(scrapeLevel(1.01) - SCRAPE_SOUND.base) < 0.01);
  assert.ok(scrapeLevel(4) < scrapeLevel(8));
  assert.equal(scrapeLevel(SCRAPE_SOUND.full), 1);
  assert.equal(scrapeLevel(40), 1);
});

test('drhnutí náboje: jen bez kola a v jízdě, dva náboje hlasitěji než jeden', () => {
  assert.equal(lostCount(0), 0);
  assert.equal(lostCount(0b0101), 2);
  assert.equal(lostCount(0b1111), 4);
  assert.equal(hubLevel(10, 0), 0);
  assert.equal(hubLevel(0.3, 1), 0);
  assert.ok(hubLevel(5, 1) > 0 && hubLevel(5, 1) < hubLevel(5, 2));
  assert.ok(hubLevel(14, 1) > hubLevel(3, 1));
  assert.equal(hubLevel(30, 2), 1);
});

test('skřípění: rychlý náběh, doznění do čtvrt sekundy a zmizení zdroje bez dotyku', () => {
  const car = {};
  recordScrape(car, 'scrape', 0.5, 1, 2, 3);
  recordScrape(car, 'scrape', 0.9, 4, 5, 6);
  recordScrape(car, 'scrape', 0.2, 7, 8, 9);
  // Platí nejsilnější hlášení a jeho bod dotyku.
  assert.deepEqual({ level: car.scrapeSound.scrape.level, x: car.scrapeSound.scrape.x }, { level: 0.9, x: 4 });
  recordScrape(car, 'grind', 0, 0, 0, 0);
  assert.equal(car.scrapeSound.grind, undefined);
  // Aktualizace zvuku po 75 ms: náběh hned na plnou úroveň.
  assert.deepEqual(advanceScrapes(car, 0.075), ['scrape']);
  assert.equal(car.scrapeSound.scrape.env, 0.9);
  // Dotyk skončil: za 0,25 s doznělo a zdroj zmizel.
  let time = 0;
  while (car.scrapeSound.scrape) {
    advanceScrapes(car, 0.075);
    time += 0.075;
    assert.ok(time < 0.31, `doznívá ${time} s`);
  }
  assert.ok(time >= 0.15, `doznělo příliš rychle (${time} s)`);
  assert.deepEqual(advanceScrapes(car, 0.075), []);
  // Obálka nepřekročí cíl ani při velkém kroku.
  assert.equal(scrapeEnvelope(0, 0.4, 1), 0.4);
  assert.equal(scrapeEnvelope(1, 0, 10), 0);
  assert.ok(scrapeEnvelope(1, 0, 0.075) > 0.6);
});

test('skřípění a drhnutí: smyčky z balíku ničení ve skupině Efekty, výš při rychlejším dření', () => {
  const index = JSON.parse(readFileSync('public/audio/auta/index.json', 'utf8')).niceni;
  for (const [kind, druh] of [
    ['scrape', 'skripani'],
    ['grind', 'drhnuti'],
  ]) {
    assert.equal(PLACE_KINDS[kind], druh);
    assert.ok(DESTRUCTION_LOOPS.has(kind));
    assert.equal(placeLayers(index, kind).length, 1);
    assert.equal(loopGroup(kind), 'efekty');
    assert.ok(effectRange[kind] >= 50, kind);
    const [slow] = placeMix(kind, [{}], 0.2, 1);
    const [fast] = placeMix(kind, [{}], 1, 1);
    assert.ok(fast.gain > slow.gain && fast.rate > slow.rate, kind);
    assert.equal(placeMix(kind, [{}], 0, 1)[0].gain, 0);
  }
});

test('promáčknutí MHD: síla zvuku podle hloubky, slabý, střední a silný náraz', () => {
  assert.equal(transitDentStrength(2.5), 0);
  assert.equal(strengthTier(transitDentStrength(4)), 'slaby');
  assert.equal(strengthTier(transitDentStrength(10)), 'stredni');
  assert.equal(strengthTier(transitDentStrength(16)), 'silny');
  assert.equal(transitDentStrength(40), 1);
});
