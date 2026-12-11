import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Vector3 } from 'three/webgpu';
import { parseGlb } from '../src/util/glb.js';
import {
  CAR_DETAIL_FAR,
  CAR_DETAIL_NEAR,
  CAR_MODEL_URL,
  CAR_PANELS,
  CAR_PIECES,
  CAR_SLOTS,
  CAR_SLOT_LOOK,
  carLevelFor,
  carModelParts,
  carTriangles,
  composeCar,
  validCarModel,
} from '../src/entities/car-model.js';
import { QUALITY, applyQualityProfile } from '../src/config.js';
import { CAR_TYPES, carModelActive, installCarModel, makeCarMesh, setCarLevel } from '../src/entities/models.js';
import { dentCar, onGlassBreak, restorePanels } from '../src/entities/damage.js';
import { WRECK, advanceWreck, carWreckPhase, charLevel, wreckPhase } from '../src/entities/wreck.js';
import { loadAll } from '../src/data.js';

// Světelný kužel před autem kreslí texturu na plátno prohlížeče; v Node ho vynecháme.
const highQuality = () => {
  applyQualityProfile('high');
  QUALITY.carLights = false;
};
highQuality();
const raw = readFileSync('public/' + CAR_MODEL_URL);
const model = carModelParts(raw);
const TYPES = ['hatch', 'sedan', 'kombi', 'suv', 'van', 'sport', 'pickup', 'taxi', 'police'];

const point = (mesh, i) => [mesh.position[3 * i], mesh.position[3 * i + 1], mesh.position[3 * i + 2]];
function center(mesh, { start, count }) {
  const sum = [0, 0, 0];
  for (let i = start; i < start + count; i++) point(mesh, i).forEach((v, c) => (sum[c] += v / count));
  return sum;
}

test('model aut obsahuje všechny sítě se skupinou a dílem jako celými čísly', () => {
  assert.deepEqual([...model.keys()].sort(), [...CAR_PIECES].sort());
  assert.ok(validCarModel(model));
  const uv = parseGlb(raw).json.accessors.filter((a) => a.type === 'VEC2');
  assert.ok(uv.length === CAR_PIECES.length && uv.every((a) => a.componentType === 5123));
  // každá skupina má barvu a povrch v mezích
  for (const name of CAR_SLOTS) {
    const look = CAR_SLOT_LOOK[name];
    assert.ok(
      look.color.every((c) => c >= 0 && c <= 1),
      name,
    );
    assert.ok(look.surface.roughness > 0 && look.surface.roughness <= 1, name);
  }
});

test('neúplný nebo poškozený model aut hra odmítne', () => {
  assert.equal(validCarModel(null), false);
  assert.equal(validCarModel(new Map()), false);
  const missing = new Map(model);
  missing.delete('van-lehka-kolo');
  assert.equal(validCarModel(missing), false);
  const piece = model.get('sport-plna');
  const badSlot = new Map(model);
  badSlot.set('sport-plna', { ...piece, slot: piece.slot.map((s, i) => (i === 3 ? CAR_SLOTS.length : s)) });
  assert.equal(validCarModel(badSlot), false);
  // trojúhelník přes dva díly by se při odpadnutí dílu roztrhl
  const mixed = new Map(model);
  const index = piece.index.slice();
  const other = piece.part.findIndex((p) => p !== piece.part[index[0]]);
  index[1] = other;
  mixed.set('sport-plna', { ...piece, index });
  assert.equal(validCarModel(mixed), false);
  const nan = new Map(model);
  const position = piece.position.slice();
  position[7] = NaN;
  nan.set('sport-plna', { ...piece, position });
  assert.equal(validCarModel(nan), false);
});

test('každý typ vozu se složí v obou úrovních s díly poškození na správných místech', () => {
  for (const type of TYPES) {
    const t = CAR_TYPES[type];
    const full = composeCar(model, type, 'plna'),
      light = composeCar(model, type, 'lehka');
    assert.ok(carTriangles(full) <= 3600 && carTriangles(light) <= 1500, type);
    assert.ok(carTriangles(light) < carTriangles(full) * 0.5, type);
    for (const [level, car] of [
      ['plna', full],
      ['lehka', light],
    ]) {
      const label = `${type} ${level}`;
      const bodyCount = car.body.position.length / 3,
        detailCount = car.detail.position.length / 3;
      // plech je bílý, barvu mu dává lak vozu
      assert.ok(
        car.body.color.every((c) => c === 1),
        label,
      );
      assert.deepEqual(Object.keys(car.panels).sort(), Object.keys(CAR_PANELS).sort());
      for (const [name, range] of Object.entries(car.panels)) {
        assert.equal(range.batch, 'body');
        assert.equal(range.attached.batch, 'detail');
        // E141: korba pickupu víko kufru nemá
        if (type === 'pickup' && name === 'trunk') {
          assert.equal(range.count, 0, label);
          continue;
        }
        assert.ok(range.count > 0 && range.start + range.count <= bodyCount, `${label} ${name}`);
        assert.ok(range.attached.start + range.attached.count <= detailCount, `${label} ${name}`);
        // žádný trojúhelník nespojuje díl se zbytkem vozu
        const { index } = car.body;
        for (let k = 0; k < index.length; k += 3) {
          const inside = [0, 1, 2].map((c) => index[k + c] >= range.start && index[k + c] < range.start + range.count);
          assert.ok(
            inside.every((v) => v === inside[0]),
            `${label} ${name}`,
          );
        }
      }
      const [lx] = center(car.body, car.panels.leftDoor),
        [rx] = center(car.body, car.panels.rightDoor);
      assert.ok(lx < -0.6 && rx > 0.6, label);
      const hood = center(car.body, car.panels.hood);
      assert.ok(hood[2] > t.len / 2 - t.hood - 0.3 && hood[1] > 0.6, label);
      assert.ok(center(car.body, car.panels.frontBumper)[2] > t.len / 2 - 0.5, label);
      assert.ok(center(car.body, car.panels.rearBumper)[2] < -t.len / 2 + 0.5, label);
      // E141: víko vzadu, zrcátka po stranách v přední části kabiny
      if (type !== 'pickup') assert.ok(center(car.body, car.panels.trunk)[2] < -t.len / 2 + 1.3, label);
      const [mlx, mly] = center(car.body, car.panels.leftMirror),
        [mrx] = center(car.body, car.panels.rightMirror);
      assert.ok(mlx < -0.7 && mrx > 0.7 && mly > 0.8, label);
      if (level === 'plna') {
        for (const name of ['hood', 'leftDoor', 'rightDoor', 'frontBumper', 'rearBumper'])
          assert.ok(car.panels[name].attached.count > 0, `${label} ${name} má vybavení`);
      }
      // směrovky: nejdřív strana −x, potom +x, na každé straně vpředu i vzadu
      const [left, right] = car.hazards.sides;
      assert.ok(left > 0 && right > 0 && left + right === car.hazards.position.length / 3, label);
      for (const [from, to, sign] of [
        [0, left, -1],
        [left, left + right, 1],
      ]) {
        let front = false,
          rear = false;
        for (let i = from; i < to; i++) {
          const [x, , z] = point(car.hazards, i);
          assert.ok(x * sign > 0, label);
          front ||= z > t.len / 2 - 0.6;
          rear ||= z < -t.len / 2 + 0.6;
        }
        assert.ok(front && rear, label);
      }
      // čočky: přední světla vpředu, koncová a couvací vzadu, obě strany
      for (const [lens, sign] of [
        [1, 1],
        [2, -1],
        [3, -1],
      ]) {
        const sides = new Set();
        for (let i = 0; i < detailCount; i++) {
          if (car.detail.lens[i] !== lens) continue;
          const [x, , z] = point(car.detail, i);
          assert.ok(z * sign > t.len / 2 - 0.7, `${label} čočka ${lens}`);
          sides.add(Math.sign(x));
        }
        assert.ok(sides.has(1) && sides.has(-1), `${label} čočka ${lens}`);
      }
      assert.equal(Boolean(car.bar), type === 'police', label);
      const taxi = Math.fround(CAR_SLOT_LOOK.taxi.color[0]);
      const hasTaxi = car.detail.color.some((c, i) => i % 3 === 0 && c === taxi);
      assert.equal(hasTaxi, type === 'taxi', label);
    }
  }
});

test('úroveň podrobnosti se přepíná s odstupem, aby auto na hranici nepřeskakovalo', () => {
  assert.equal(carLevelFor('lehka', 10 ** 2), 'plna');
  assert.equal(carLevelFor('plna', (CAR_DETAIL_FAR + 1) ** 2), 'lehka');
  const between = ((CAR_DETAIL_NEAR + CAR_DETAIL_FAR) / 2) ** 2;
  assert.equal(carLevelFor('plna', between), 'plna');
  assert.equal(carLevelFor('lehka', between), 'lehka');
  assert.equal(carLevelFor('plna', 1, true), 'lehka', 'nízká předvolba');
});

test('auto z modelu přepíná úrovně, promáčkne se a odpadlé dveře vezmou i své vybavení', () => {
  assert.equal(installCarModel(model), true);
  assert.ok(carModelActive());
  try {
    const mesh = makeCarMesh('kombi', 0x335577);
    const { body, detail } = mesh.userData.batches;
    assert.deepEqual(mesh.userData.carModel, { typeId: 'kombi', level: 'plna' });
    const full = composeCar(model, 'kombi', 'plna');
    assert.equal(body.geometry.index.count, full.body.index.length);
    assert.equal(detail.geometry.getAttribute('aLens').count, full.detail.lens.length);
    assert.equal(mesh.userData.indicators[0].geometry.drawRange.count, full.hazards.sides[0]);
    assert.equal(mesh.userData.wheels.geometry.index.count, full.wheel.index.length);
    assert.equal(makeCarMesh('kombi', 0x112233).userData.batches.body.geometry, body.geometry, 'sdílená geometrie');

    assert.equal(setCarLevel(mesh, 'lehka'), true);
    assert.equal(mesh.userData.carModel.level, 'lehka');
    assert.equal(body.geometry.index.count, composeCar(model, 'kombi', 'lehka').body.index.length);
    assert.equal(setCarLevel(mesh, 'lehka'), false, 'už je lehký');
    assert.equal(setCarLevel(mesh, 'plna'), true);

    // promáčknutý vůz zůstane na své úrovni, dokud se neopraví
    const car = { mesh, damage: {}, vx: 0, vy: 0, vz: 0 };
    const original = { body: body.geometry, detail: detail.geometry };
    const side = new Vector3(-0.9, 0.7, 0.2),
      inward = new Vector3(1, 0, 0);
    // E141: boční náraz ve 112 km/h utrhne kromě dveří i levé zrcátko, dveře se hledají mezi kusy.
    const torn = [];
    dentCar(car, 31, side, inward, (_, piece, localCenter) => torn.push({ piece, localCenter }));
    assert.equal(car.damage.leftDoor, 1);
    assert.equal(car.damage.leftMirror, 1);
    assert.equal(torn.length, 2);
    assert.equal(setCarLevel(mesh, 'lehka'), false);
    const { leftDoor } = mesh.userData.panels;
    const zeroed = (geometry, { start, count }) =>
      geometry.attributes.position.array.slice(start * 3, (start + count) * 3).every((v) => v === 0);
    assert.ok(zeroed(body.geometry, leftDoor), 'plech dveří zmizel z vozu');
    assert.ok(zeroed(detail.geometry, leftDoor.attached), 'vybavení dveří zmizelo z vozu');
    const spawned = torn.find(
      ({ piece }) => piece.geometry.index.count / 3 === countTriangles(full.body.index, leftDoor),
    );
    assert.ok(spawned, 'utržené dveře');
    assert.ok(spawned.localCenter.x < -0.6);
    const trim = spawned.piece.children[0];
    assert.equal(trim.material, detail.material);
    assert.equal(trim.geometry.index.count / 3, countTriangles(full.detail.index, leftDoor.attached));
    assert.ok(trim.geometry.index.array.every((k) => k < leftDoor.attached.count));
    // promáčknutí neposune žádný vrchol o víc než čtvrt metru a normály zůstanou konečné
    const after = detail.geometry.attributes,
      before = original.detail.attributes.position;
    const a = new Vector3(),
      b = new Vector3();
    let moved = 0,
      gone = 0;
    for (let i = 0; i < before.count; i++) {
      // E141: rozsypané okno dveří a vybavení utrženého zrcátka leží v nule
      if (b.fromBufferAttribute(after.position, i).lengthSq() === 0) {
        gone++;
        continue;
      }
      const d = a.fromBufferAttribute(before, i).distanceTo(b);
      if (d > 1e-6 && !(i >= leftDoor.attached.start && i < leftDoor.attached.start + leftDoor.attached.count)) {
        moved++;
        assert.ok(d <= 0.250001);
      }
    }
    assert.ok(moved > 20, 'sklo a světla se promáčknou s plechem');
    assert.ok(car.brokenGlass.size > 0 && gone > leftDoor.attached.count, 'okno utržených dveří se rozsypalo');
    assert.ok(after.normal.array.every(Number.isFinite));
    // další náraz zepředu nevrátí odpadlé dveře zpět
    dentCar(car, 12, new Vector3(0, 0.6, 2.3), new Vector3(0, 0, -1));
    assert.ok(zeroed(body.geometry, leftDoor) && zeroed(detail.geometry, leftDoor.attached));
    restorePanels(car, {});
    assert.equal(body.geometry, original.body);
    assert.equal(detail.geometry, original.detail);
    assert.equal(setCarLevel(mesh, 'lehka'), true, 'opravený vůz se zase přepíná');
  } finally {
    installCarModel(null);
  }
});

test('vzdálené auto se při nárazu i po obnovení uložené hry přepne na plný model', () => {
  assert.equal(installCarModel(model), true);
  try {
    const mesh = makeCarMesh('sedan', 0x335577);
    const car = { mesh, damage: {} };
    assert.equal(setCarLevel(mesh, 'lehka'), true);
    dentCar(car, 20, new Vector3(0, 0.6, 2.4), new Vector3(0, 0, -1));
    assert.ok(car.damage.frontBumper > 0);
    assert.equal(mesh.userData.carModel.level, 'plna');
    assert.equal(
      mesh.userData.batches.body.userData.undamaged.index.count,
      composeCar(model, 'sedan', 'plna').body.index.length,
    );
    restorePanels(car, {});
    assert.equal(setCarLevel(mesh, 'lehka'), true);
    // uložené poškození (garáž) obnoví plný model s promáčklou kapotou
    restorePanels(car, { hood: 0.6 });
    assert.equal(mesh.userData.carModel.level, 'plna');
    assert.equal(car.damage.hood, 0.6);
    restorePanels(car, {});
    // nízká předvolba zůstane u lehkého modelu i po nárazu
    applyQualityProfile('low');
    const low = makeCarMesh('sedan', 0x335577);
    dentCar({ mesh: low, damage: {} }, 20, new Vector3(0, 0.6, 2.4), new Vector3(0, 0, -1));
    assert.equal(low.userData.carModel.level, 'lehka');
  } finally {
    highQuality();
    installCarModel(null);
  }
});

function countTriangles(index, { start, count }) {
  let n = 0;
  for (let k = 0; k < index.length; k += 3) if (index[k] >= start && index[k] < start + count) n++;
  return n;
}

test('policejní majáky sedí na rampě z modelu, nízká předvolba začne lehkým modelem', () => {
  assert.equal(installCarModel(model), true);
  try {
    const police = makeCarMesh('police', 0);
    const { bar } = composeCar(model, 'police', 'plna');
    for (const beacon of police.userData.beacons) {
      beacon.geometry.computeBoundingBox();
      const box = beacon.geometry.boundingBox.clone().translate(beacon.position);
      assert.ok(box.min.y <= bar.min[1] + 0.01 && box.max.y >= bar.max[1], 'maják zakryje výšku rampy');
      assert.ok(box.min.z < bar.min[2] && box.max.z > bar.max[2], 'maják zakryje hloubku rampy');
      assert.ok(Math.abs(beacon.position.x) + 0.17 < bar.max[0]);
    }
    applyQualityProfile('low');
    assert.equal(makeCarMesh('hatch', 0x445566).userData.carModel.level, 'lehka');
  } finally {
    highQuality();
    installCarModel(null);
  }
  // bez modelu zůstanou auta z kódu
  assert.ok(!carModelActive());
  const plain = makeCarMesh('hatch', 0x445566);
  assert.equal(plain.userData.carModel, undefined);
  assert.equal(setCarLevel(plain, 'lehka'), false);
  assert.equal(installCarModel(new Map()), false);
});

function mockFiles(t, change = (url, bytes) => bytes) {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return new Response(change(url, await readFile('public' + url)));
  });
  return urls;
}

test('hra načte model aut, ?auta=puvodni ho vynechá a podvržený soubor odmítne', async (t) => {
  const urls = mockFiles(t);
  const city = await loadAll(() => {}, undefined, { canopy: false });
  assert.ok(validCarModel(city.carModel));
  assert.ok(urls.some((url) => url.endsWith(CAR_MODEL_URL)));

  globalThis.location = { search: '?auta=puvodni' };
  t.after(() => delete globalThis.location);
  urls.length = 0;
  const plain = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(plain.carModel, undefined);
  assert.ok(plain.characterModel, 'postavy z Blenderu zůstanou');
  assert.ok(!urls.some((url) => url.endsWith(CAR_MODEL_URL)));
  delete globalThis.location;

  t.mock.restoreAll();
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  mockFiles(t, (url, bytes) => {
    if (!url.endsWith(CAR_MODEL_URL)) return bytes;
    const copy = new Uint8Array(bytes);
    copy[copy.length - 5] ^= 1;
    return copy;
  });
  const tampered = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(tampered.carModel, undefined);
  assert.ok(warnings.some((message) => message.includes(CAR_MODEL_URL) && message.includes('otisk')));
});

test('odklizený díl auta uvolní geometrii plechu i vnořeného vybavení', async () => {
  const { BoxGeometry, Mesh } = await import('three/webgpu');
  const { CarFragments } = await import('../src/physics/car-fragments.js');
  const noop = () => {};
  const physics = {
    debris: { forget: noop },
    bodies: { RemoveBody: noop, DestroyBody: noop },
    Jolt: { RVec3: class {}, Quat: class {}, Vec3: class {} },
  };
  const fragments = new CarFragments(physics, null);
  const panel = new Mesh(new BoxGeometry()),
    trim = new Mesh(new BoxGeometry());
  panel.add(trim);
  const disposed = [];
  for (const part of [panel, trim]) part.geometry.addEventListener('dispose', () => disposed.push(part));
  const body = { GetID: () => 1 };
  fragments.active.set(body, panel);
  fragments.remove(body);
  assert.deepEqual(disposed, [panel, trim]);
});

// E141: sklo, světla, víko a zrcátka aut z Blenderu.
test('čelní náraz popraská čelní sklo, rozbije a zhasne přední světla; střepy padají jen při nárazu', () => {
  assert.equal(installCarModel(model), true);
  const shards = [];
  onGlassBreak((car, center, count, lamp) => shards.push({ center, count, lamp }));
  try {
    const car = { mesh: makeCarMesh('sedan', 0x335577), damage: {}, type: CAR_TYPES.sedan };
    const { detail } = car.mesh.userData.batches;
    dentCar(car, 56 / 3.6, new Vector3(0, 0.5, 2.3), new Vector3(0, 0, -1), () => {});
    assert.equal(car.headlightsOut, true, 'obě přední světla zhaslá');
    const lens = detail.geometry.attributes.aLens.array,
      pristine = detail.userData.undamaged.attributes.aLens.array;
    assert.ok(pristine.some((v) => v === 1) && !lens.some((v) => v === 1));
    assert.ok(
      lens.some((v) => v === 2),
      'koncová světla svítí dál',
    );
    // čelní sklo je vrstvené: popraská, ale zůstane
    const crack = detail.geometry.attributes.aCrack.array;
    assert.ok(
      crack.some((v) => v > 0.5),
      'praskliny',
    );
    assert.ok(shards.length >= 2 && shards.every(({ count }) => count > 0));
    // E142: rozbité světlo se hlásí zvlášť, aby znělo jinak než okno
    assert.ok(shards.some(({ lamp }) => lamp === true));
    assert.ok(shards.filter(({ lamp }) => lamp).every(({ count }) => count === 5));
    const glass = detail.userData.undamaged.userData.glass;
    const position = detail.geometry.attributes.position;
    let windscreen = 0;
    for (let i = 0; i < glass.length; i++)
      if (glass[i] && crack[i] > 0 && position.getZ(i) > 0.5 && position.getY(i) > 0.9) windscreen++;
    assert.ok(windscreen > 3, 'čelní sklo je na místě a popraskané');
    // obnovení uložené hry nesype střepy a oprava vrátí světla
    shards.length = 0;
    restorePanels(car, { frontBumper: 1, hood: 0.9 });
    assert.equal(shards.length, 0);
    restorePanels(car, {});
    assert.equal(car.headlightsOut, false);
    assert.equal(detail.geometry.attributes.aLens.array, pristine);
  } finally {
    onGlassBreak(() => {});
    installCarModel(null);
  }
});

test('boční náraz rozsype okno a utrhne zrcátko, zadní náraz utrhne víko i se zadním sklem', () => {
  assert.equal(installCarModel(model), true);
  try {
    const car = { mesh: makeCarMesh('hatch', 0x335577), damage: {}, type: CAR_TYPES.hatch };
    const torn = [];
    dentCar(car, 14, new Vector3(-0.85, 1.05, 0.6), new Vector3(1, 0, 0), (c, piece) => torn.push(piece));
    assert.equal(car.damage.leftMirror, 1, 'zrcátko se ulomí snadno');
    assert.ok(car.damage.leftDoor < 1);
    assert.ok(car.brokenGlass.size >= 1, 'boční okno se rozsypalo');
    assert.ok(!car.damage.rightMirror);
    const glassBefore = car.brokenGlass.size;
    dentCar(car, 16, new Vector3(0, 0.95, -1.95), new Vector3(0, 0, 1), (c, piece) => torn.push(piece));
    dentCar(car, 16, new Vector3(0, 0.95, -1.95), new Vector3(0, 0, 1), (c, piece) => torn.push(piece));
    assert.equal(car.damage.trunk, 1);
    assert.ok(car.brokenGlass.size > glassBefore, 'zadní sklo odletělo s pátými dveřmi');
    assert.ok(torn.length >= 3);
    // uložené víko a zrcátka se obnoví, pickup víko nemá
    restorePanels(car, { trunk: 1, rightMirror: 0.5 });
    assert.equal(car.damage.trunk, 1);
    assert.equal(car.damage.rightMirror, 0.5);
    const pickup = { mesh: makeCarMesh('pickup', 0x335577), damage: {}, type: CAR_TYPES.pickup };
    restorePanels(pickup, { trunk: 1 });
    assert.equal(pickup.damage.trunk, undefined);
    dentCar(pickup, 20, new Vector3(0, 0.8, -2.6), new Vector3(0, 0, 1), () => {});
    assert.equal(pickup.damage.trunk, undefined);
    restorePanels(car, {});
    restorePanels(pickup, {});
  } finally {
    installCarModel(null);
  }
});

test('vrak nejdřív kouří, po 8 s hoří a rozbije okna, zčerná a nakonec vychladne; nevybuchne', () => {
  assert.equal(wreckPhase(0), 'smoke');
  assert.equal(wreckPhase(WRECK.smoke + 0.01), 'fire');
  assert.equal(wreckPhase(WRECK.smoke + WRECK.fire + 0.01), 'smoulder');
  assert.equal(wreckPhase(WRECK.smoke + WRECK.fire + WRECK.smoulder + 0.01), 'cold');
  assert.equal(charLevel(WRECK.smoke), 0);
  assert.equal(charLevel(WRECK.smoke + WRECK.fire), 1);
  assert.equal(installCarModel(model), true);
  const shards = [];
  onGlassBreak((car, at, count) => shards.push(count));
  try {
    const car = { mesh: makeCarMesh('sedan', 0x335577), damage: {}, type: CAR_TYPES.sedan, health: 30 };
    assert.equal(advanceWreck(car, 1), false);
    assert.equal(car.burn, undefined, 'zdravé auto nehoří');
    assert.equal(carWreckPhase(car), null);
    car.health = 0;
    let ignitions = 0;
    for (let t = 0; t < WRECK.smoke - 0.5; t += 0.5) ignitions += advanceWreck(car, 0.5);
    assert.equal(ignitions, 0);
    assert.equal(carWreckPhase(car), 'smoke');
    assert.equal(shards.length, 0);
    assert.ok(!car.damage.burn);
    ignitions += advanceWreck(car, 1);
    assert.equal(ignitions, 1, 'hoří od osmé sekundy');
    assert.equal(carWreckPhase(car), 'fire');
    assert.ok(car.brokenGlass.size >= 4 && shards.length === car.brokenGlass.size, 'oheň rozbil všechna okna');
    assert.ok(car.brokenLamps.size >= 4 && car.headlightsOut, 'oheň zničil i světla');
    for (let t = 0; t < WRECK.fire; t += 1) ignitions += advanceWreck(car, 1);
    assert.equal(ignitions, 1, 'auto začne hořet jen jednou');
    assert.equal(car.damage.burn, 1, 'karoserie úplně ohořela');
    assert.equal(carWreckPhase(car), 'smoulder');
    // uložený vrak se obnoví ohořelý a s rozbitými okny, bez střepů a znovu nevzplane
    const count = shards.length;
    const saved = { ...car.damage };
    const again = { mesh: makeCarMesh('sedan', 0x335577), damage: {}, type: CAR_TYPES.sedan, health: 0 };
    restorePanels(again, saved);
    assert.equal(again.damage.burn, 1);
    assert.ok(again.brokenGlass.size === car.brokenGlass.size);
    assert.equal(advanceWreck(again, 1), false);
    assert.equal(carWreckPhase(again), 'smoulder');
    assert.equal(shards.length, count);
    // auto pod vodou nehoří; oprava v garáži (prázdné poškození) vrátí okna
    const sunk = { mesh: makeCarMesh('hatch', 0x335577), damage: {}, type: CAR_TYPES.hatch, health: 0, floodTime: 2 };
    for (let t = 0; t < 20; t++) advanceWreck(sunk, 1);
    assert.equal(sunk.burn, undefined);
    restorePanels(again, {});
    assert.equal(again.brokenGlass, null);
    assert.equal(again.damage.burn, undefined);
  } finally {
    onGlassBreak(() => {});
    installCarModel(null);
  }
});
