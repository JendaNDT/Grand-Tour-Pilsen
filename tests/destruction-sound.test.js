import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Mesh, MeshBasicMaterial, Quaternion, Scene, Vector3 } from 'three/webgpu';
import {
  fireLevel,
  GLASS_GAP,
  glassAllowed,
  glassStrength,
  LANDING,
  landingSpeed,
  landingStrength,
} from '../src/game/destruction-sound.js';
import { DESTRUCTION_KINDS, effectPack, pickEffect, RECORDED_KINDS, strengthTier } from '../src/game/effect-sound.js';
import { effectRange } from '../src/game/sound-design.js';
import { loopGroup } from '../src/game/sound-mix.js';
import { PLACE_KINDS, placeLayers } from '../src/game/ambience.js';
import { advanceWreck, WRECK } from '../src/entities/wreck.js';
import { loadJolt } from '../src/physics/jolt.js';
import { layers, PhysicsWorld } from '../src/physics/world.js';
import { DebrisBudget } from '../src/physics/debris.js';
import { CarFragments } from '../src/physics/car-fragments.js';
import { readFileSync } from 'node:fs';

const index = JSON.parse(readFileSync('public/audio/auta/index.json', 'utf8'));

test('zvuky ničení: balík niceni má všechny druhy, smyčku ohně a ověřené zdroje', () => {
  const pack = index.niceni;
  assert.equal(pack.soubor, 'niceni.mp3');
  const kinds = new Set(Object.values(pack.jednorazove).map((clip) => clip.druh));
  assert.deepEqual([...kinds].sort(), [...DESTRUCTION_KINDS].sort());
  for (const kind of DESTRUCTION_KINDS) {
    assert.ok(RECORDED_KINDS.has(kind), kind);
    assert.equal(effectPack(kind), 'niceni');
    assert.ok(effectRange[kind] > 0, kind);
  }
  assert.equal(effectPack('crash'), 'efekty');
  assert.equal(effectPack('bell'), 'mhd');
  // Dopad dílu má slabou i silnou variantu, oheň je smyčka pro zvuk s místem.
  const sily = new Set(
    Object.values(pack.jednorazove)
      .filter((c) => c.druh === 'dil')
      .map((c) => c.sila),
  );
  assert.deepEqual([...sily].sort(), ['silny', 'slaby']);
  assert.equal(PLACE_KINDS.fire, 'ohen');
  assert.equal(placeLayers(pack, 'fire').length, 1);
  assert.equal(loopGroup('fire'), 'efekty');
  // E143 přidala nahrávky CC BY 4.0. Ty musí mít autora a odkaz pro uvedení původu.
  for (const clip of [...Object.values(pack.jednorazove), ...Object.values(pack.vrstvy)]) {
    const source = index.zdroje[clip.zdroj];
    assert.ok(['CC0 1.0', 'CC BY 4.0'].includes(source?.licence), `zdroj ${clip.zdroj}`);
    if (source.licence !== 'CC0 1.0') assert.ok(source.autor && source.odkaz, `zdroj ${clip.zdroj}`);
  }
});

test('skřípění plechu: balík niceni má smyčky skřípění a drhnutí a promáčknutí ve třech silách', () => {
  const pack = index.niceni;
  const loops = Object.values(pack.vrstvy).map((layer) => layer.druh);
  assert.deepEqual(loops.sort(), ['drhnuti', 'ohen', 'skripani']);
  for (const layer of Object.values(pack.vrstvy)) assert.ok(layer.konec - layer.zacatek >= 2, layer.druh);
  const sily = Object.values(pack.jednorazove)
    .filter((c) => c.druh === 'plech')
    .map((c) => c.sila);
  assert.deepEqual([...new Set(sily)].sort(), ['silny', 'slaby', 'stredni']);
  assert.equal(effectPack('plech'), 'niceni');
  // Slabé promáčknutí vybere slabou nahrávku, silné silnou, a silné zní hlasitěji.
  const weak = pickEffect(pack, 'plech', 0.1, 0),
    strong = pickEffect(pack, 'plech', 0.9, 0);
  assert.match(weak.name, /^plech-slaby/);
  assert.match(strong.name, /^plech-silny/);
  assert.ok(strong.gain > weak.gain);
});

test('zvuky ničení: rozbití všech oken najednou zahraje jeden zvuk, síla roste s počtem střepů', () => {
  let last = -Infinity,
    played = 0;
  // Deset tabulí v jednom okamžiku (vzplanutí) a další za 0,1 s.
  for (const now of [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5.1]) {
    if (glassAllowed(last, now)) {
      played++;
      last = now;
    }
  }
  assert.equal(played, 1);
  assert.equal(glassAllowed(5, 5 + GLASS_GAP), true);
  assert.equal(glassStrength(6), 0.4);
  assert.equal(glassStrength(24), 1);
  assert.ok(glassStrength(15) > 0.4 && glassStrength(15) < 1);
  assert.equal(glassStrength(undefined), 0.4);
});

test('zvuky ničení: dopad pozná jen prudkou změnu rychlosti při pádu, ne volný pád ani klouzání', () => {
  assert.equal(landingSpeed(-5, -5 - 9.81 / 60), 0); // volný pád
  assert.equal(landingSpeed(-5, -5 - 9.81 / 30), 0); // volný pád při 30 FPS
  assert.equal(landingSpeed(-1, 0), 0); // pomalé dosednutí
  assert.equal(landingSpeed(0, 2), 0); // odraz bez pádu
  assert.equal(landingSpeed(-5, 0.5), 5);
  assert.equal(landingSpeed(-3, -1), 3);
  // Malý díl zní slabě, velký silně, pomalý dopad velkého dílu jako malý.
  assert.equal(strengthTier(landingStrength(6, 0.3)), 'slaby');
  assert.equal(strengthTier(landingStrength(4, 1.7)), 'silny');
  assert.notEqual(strengthTier(landingStrength(1.6, 1.7)), 'silny');
  const variants = (speed, size) => pickEffect(index.niceni, 'dil', landingStrength(speed, size), 0).name;
  assert.match(variants(6, 0.3), /^dil-slaby/);
  assert.match(variants(5, 1.7), /^dil-silny/);
});

test('zvuky ničení: oheň při kouři mlčí, rozhoří se, ke konci slábne a při doutnání utichne', () => {
  assert.equal(fireLevel(undefined), 0);
  assert.equal(fireLevel(0), 0);
  assert.equal(fireLevel(WRECK.smoke - 0.1), 0);
  assert.ok(Math.abs(fireLevel(WRECK.smoke) - 0.4) < 1e-9);
  assert.equal(fireLevel(WRECK.smoke + 2), 1);
  assert.equal(fireLevel(WRECK.smoke + 20), 1);
  // Bez skoku na konci hoření a plynulé utichání při doutnání.
  const end = WRECK.smoke + WRECK.fire;
  assert.ok(Math.abs(fireLevel(end - 1e-6) - fireLevel(end)) < 1e-3);
  assert.ok(Math.abs(fireLevel(end) - 0.4) < 1e-9);
  assert.ok(fireLevel(end + WRECK.smoulder / 2) < fireLevel(end));
  assert.equal(fireLevel(end + WRECK.smoulder), 0);
  assert.equal(fireLevel(end + WRECK.smoulder + 30), 0);
  let previous = 1;
  for (let t = WRECK.smoke + 2; t <= end + WRECK.smoulder; t += 0.5) {
    const level = fireLevel(t);
    assert.ok(level <= previous + 1e-9, `oheň zesílil v ${t} s`);
    previous = level;
  }
});

test('zvuky ničení: obnovený ohořelý vrak znovu nevzplane, nový vrak vzplane jednou', () => {
  // Uložená hra nese jen míru ohoření; obnovené auto pokračuje v hoření bez zvuku vzplanutí.
  const restored = { health: 0, damage: { burn: 0.5 }, mesh: null };
  let ignitions = 0;
  for (let i = 0; i < 600; i++) if (advanceWreck(restored, 1 / 60)) ignitions++;
  assert.equal(ignitions, 0);
  assert.ok(fireLevel(restored.burn) > 0, 'obnovený vrak dál hoří');
  const fresh = { health: 0, damage: {}, mesh: null };
  for (let i = 0; i < 60 * (WRECK.smoke + 2); i++) if (advanceWreck(fresh, 1 / 60)) ignitions++;
  assert.equal(ignitions, 1);
});

test('zvuky ničení: odpadlý nárazník dopadne na zem a zazní nejvýš třikrát', async () => {
  const physics = new PhysicsWorld(await loadJolt());
  const { Jolt, bodies } = physics;
  const half = new Jolt.Vec3(40, 0.5, 40),
    pos = new Jolt.RVec3(0, -0.5, 0),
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
  physics.debris = new DebrisBudget(
    () => 10,
    () => false,
  );
  const fragments = new CarFragments(physics, new Scene());
  const landings = [];
  fragments.onLanding = (mesh, speed, size) => landings.push({ speed, size, y: mesh.position.y });
  try {
    const geometry = new BoxGeometry(1.7, 0.3, 0.25);
    geometry.computeBoundingBox();
    const pose = { position: new Vector3(0, 0, 0), rotation: new Quaternion() };
    fragments.queue(
      { vx: 0, vy: 0, vz: 0 },
      new Mesh(geometry, new MeshBasicMaterial()),
      new Vector3(0, 1.6, 0),
      pose,
      0,
    );
    let time = 0;
    for (let i = 0; i < 240; i++) {
      fragments.step(1, { x: 0, z: 0 }, time);
      physics.engine.Step(1 / 60, 1);
      time += 1 / 60;
    }
    assert.ok(landings.length >= 1 && landings.length <= LANDING.max, `dopadů ${landings.length}`);
    // Z výšky 1,6 m s počátečním vyhozením 1 m/s dopadne asi rychlostí 5,7 m/s.
    assert.ok(landings[0].speed > 4.5 && landings[0].speed < 7, `rychlost ${landings[0].speed}`);
    assert.ok(landings[0].y < 0.6, `výška dopadu ${landings[0].y}`);
    assert.ok(Math.abs(landings[0].size - 1.7) < 0.05);
    assert.equal(strengthTier(landingStrength(landings[0].speed, landings[0].size)), 'silny');
  } finally {
    fragments.dispose();
    physics.dispose();
  }
});
