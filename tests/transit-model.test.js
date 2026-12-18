import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Matrix4, Raycaster, Vector3 } from 'three/webgpu';
import { parseGlb } from '../src/util/glb.js';
import { carModelParts } from '../src/entities/car-model.js';
import {
  TRANSIT_DETAIL_FAR,
  TRANSIT_DETAIL_NEAR,
  TRANSIT_MODEL_URL,
  TRANSIT_PARTS,
  TRANSIT_PIECES,
  TRANSIT_SLOTS,
  TRANSIT_SLOT_LOOK,
  composeTransit,
  interiorFloor,
  seatLift,
  standingLift,
  transitCabs,
  transitLevelFor,
  transitTriangles,
  validTransitModel,
} from '../src/entities/transit-model.js';
import { QUALITY, applyQualityProfile } from '../src/config.js';
import {
  BUS_SECTION,
  TATRA_SECTIONS,
  TRAM_SECTIONS,
  TROLLEY_SECTION,
  cabinEyeLift,
  installTransitModel,
  makeSorBus,
  makeTatraCar,
  makeTramJoint,
  makeTramSection,
  makeTrolleybus,
  setModelDoors,
  setTransitDrivers,
  setTransitLevel,
  transitDriversOn,
  transitDriversWanted,
  transitModelActive,
  updateTransitLevel,
} from '../src/entities/transit-models.js';
import { SURFACE } from '../src/world/material-table.js';
import { loadAll } from '../src/data.js';

applyQualityProfile('high');
const raw = readFileSync('public/' + TRANSIT_MODEL_URL);
const model = carModelParts(raw);

// Článek nebo vůz ve hře: jméno v modelu, výroba skupiny, článek z tram-cabin.js a počet křídel u dveří.
const VEHICLES = [
  ['tram-predni', (i) => makeTramSection(TRAM_SECTIONS[0], i), TRAM_SECTIONS[0], 2],
  ['tram-stredni', (i) => makeTramSection(TRAM_SECTIONS[1], i), TRAM_SECTIONS[1], 2],
  ['tram-zadni', (i) => makeTramSection(TRAM_SECTIONS[2], i), TRAM_SECTIONS[2], 2],
  ['tatra', (i) => makeTatraCar(i), TATRA_SECTIONS[0], 4],
  ['bus', (i) => makeSorBus(i), BUS_SECTION, 2],
  ['trolejbus', (i) => makeTrolleybus(i), TROLLEY_SECTION, 2],
];

const triangles = (geometry) => (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
function groupTriangles(group) {
  let sum = 0;
  for (const child of group.children) sum += triangles(child.geometry) * (child.isInstancedMesh ? child.count : 1);
  return sum;
}
// Druhy dětí skupiny (pořadí nehraje roli): počet volání kreslení a materiály.
const describe = (group) =>
  group.children
    .map(
      (child) =>
        (child.isInstancedMesh ? 'dvere' : child.material.transparent ? 'okna' : 'jine') + ':' + child.material.type,
    )
    .sort();
const shellOf = (group) => group.children.find((c) => !c.isInstancedMesh && c.material.type !== 'MeshBasicMaterial');
// Bez řidičů (E147, ?ridici=0) vypadají vozy jako v E146; starší testy tak běží beze změny.
const DRIVERS_DEFAULT = transitDriversOn();
function withModel(fn, drivers = false) {
  setTransitDrivers(drivers);
  assert.equal(installTransitModel(model), true);
  try {
    return fn();
  } finally {
    installTransitModel(null);
    setTransitDrivers(DRIVERS_DEFAULT);
    applyQualityProfile('high');
  }
}

test('model MHD obsahuje všechny sítě se skupinou a dílem jako celými čísly', () => {
  assert.deepEqual([...model.keys()].sort(), [...TRANSIT_PIECES].sort());
  assert.ok(validTransitModel(model));
  const uv = parseGlb(raw).json.accessors.filter((a) => a.type === 'VEC2');
  assert.ok(uv.length === TRANSIT_PIECES.length && uv.every((a) => a.componentType === 5123));
  for (const name of TRANSIT_SLOTS) {
    const look = TRANSIT_SLOT_LOOK[name];
    assert.ok(
      look.color.every((c) => c >= 0 && c <= 1),
      name,
    );
    assert.ok(look.surface.roughness > 0 && look.surface.roughness <= 1, name);
    // Podle drsnosti skla svítí v noci kabina; žádná jiná skupina ji nemá.
    assert.equal(
      Math.round(look.surface.roughness * 255) === Math.round(SURFACE.glass.roughness * 255),
      name === 'sklo',
    );
  }
});

test('neúplný nebo poškozený model MHD hra odmítne', () => {
  assert.equal(validTransitModel(null), false);
  assert.equal(validTransitModel(new Map()), false);
  const missing = new Map(model);
  missing.delete('bus-interier');
  assert.equal(validTransitModel(missing), false);
  const piece = model.get('tatra-plna');
  const badPart = new Map(model);
  badPart.set('tatra-plna', { ...piece, part: piece.part.map((p, i) => (i === 3 ? 6 : p)) });
  assert.equal(validTransitModel(badPart), false);
  const nan = new Map(model);
  const position = piece.position.slice();
  position[4] = NaN;
  nan.set('tatra-plna', { ...piece, position });
  assert.equal(validTransitModel(nan), false);
  assert.equal(installTransitModel(missing), false);
  assert.equal(transitModelActive(), false);
});

test('model nese stanoviště řidiče s body pro sedák, ruce a nohy jen u vozů s kabinou', () => {
  assert.deepEqual(TRANSIT_PARTS.slice(-3), ['kabina-sklo', 'stanoviste', 'kabina']);
  const expected = {
    'tram-predni': [[1, true, 'paka']],
    'tram-stredni': [],
    'tram-zadni': [[-1, false, 'paka']],
    tatra: [[1, true, 'paka']],
    bus: [[1, true, 'volant']],
    trolejbus: [[1, true, 'volant']],
  };
  for (const [name, cabs] of Object.entries(expected)) {
    const got = transitCabs(model, name).map((cab) => [cab.konec, cab.ridic, cab.ovladac]);
    assert.deepEqual(got, cabs, name);
    for (const cab of transitCabs(model, name)) {
      // Sedák je nad podlahou kabiny a pod stropem, chodidla na podlaze.
      assert.ok(cab.sedak[1] > cab.podlaha + 0.4 && cab.sedak[1] < cab.strop - 1, name);
      for (const foot of cab.nohy) assert.ok(Math.abs(foot[1] - cab.podlaha) < 0.01, name);
    }
  }
  // Úchopy volantu leží na věnci.
  const [bus] = transitCabs(model, 'bus');
  for (const hand of bus.ruce)
    assert.ok(Math.abs(Math.hypot(...hand.map((c, i) => c - bus.volant[i])) - bus.polomer) < 0.005);
});

test('poškozené body stanoviště hra nepoužije a model jinak přijme', () => {
  const piece = model.get('bus-plna');
  const [cab] = piece.extras.stanoviste;
  const broken = (change) => {
    const copy = new Map(model);
    copy.set('bus-plna', { ...piece, extras: { stanoviste: [{ ...cab, ...change }] } });
    return copy;
  };
  assert.deepEqual(transitCabs(broken({ konec: 2 }), 'bus'), []);
  assert.deepEqual(transitCabs(broken({ sedak: [0, 'x', 1] }), 'bus'), []);
  assert.deepEqual(transitCabs(broken({ ruce: [cab.ruce[0]] }), 'bus'), []);
  assert.deepEqual(transitCabs(broken({ ovladac: 'volant', polomer: undefined }), 'bus'), []);
  assert.deepEqual(transitCabs(broken({ ovladac: 'joystick' }), 'bus'), []);
  const without = new Map(model);
  without.set('bus-plna', { ...piece, extras: undefined });
  assert.deepEqual(transitCabs(without, 'bus'), []);
  assert.deepEqual(transitCabs(null, 'bus'), []);
  assert.ok(validTransitModel(broken({ konec: 2 })));
});

// Trojúhelníky karoserie, světel, oken a křídla v E146 (mhd.glb z 5a67946) pro vnějšek plné a lehké úrovně
// a pro svezení.
const E146 = {
  'tram-predni/plna': [2204, 112, 0, 58],
  'tram-predni/lehka': [708, 46, 0, 16],
  'tram-predni/interier': [3128, 132, 52, 58],
  'tram-stredni/plna': [1586, 0, 0, 58],
  'tram-stredni/lehka': [556, 0, 0, 16],
  'tram-stredni/interier': [2790, 20, 72, 58],
  'tram-zadni/plna': [2154, 124, 0, 58],
  'tram-zadni/lehka': [708, 46, 0, 16],
  'tram-zadni/interier': [3078, 144, 52, 58],
  'tatra/plna': [3924, 110, 0, 64],
  'tatra/lehka': [1506, 42, 0, 12],
  'tatra/interier': [5536, 130, 86, 64],
  'bus/plna': [3647, 244, 0, 106],
  'bus/lehka': [1084, 80, 0, 24],
  'bus/interier': [4782, 264, 80, 106],
  'trolejbus/plna': [4043, 206, 0, 78],
  'trolejbus/lehka': [1303, 93, 0, 18],
  'trolejbus/interier': [5173, 226, 74, 78],
};
// Rozdíly karoserie bez řidičů proti E146 (protokol E147): Tatra má v plné úrovni výřez čela pod sklem
// (+26). Při svezení je vnější sklo kabiny celé v karoserii (v E146 jeho část ve vnějším skle chyběla):
// zevnitř je vidět jen jeho rub, který se nekreslí. Autobus a trolejbus mají navíc posunutou přepážku.
const E147_SHELL = {
  'tatra/plna': 26,
  'tatra/interier': 26,
  'tram-predni/interier': 20,
  'tram-zadni/interier': 20,
  'bus/interier': 10,
  'trolejbus/interier': 10,
};
const tri = (part) => (part ? part.index.length / 3 : 0);
const CAB_VEHICLES = ['tram-predni', 'tram-zadni', 'tatra', 'bus', 'trolejbus'];

test('bez řidičů skládá model vozy jako v E146: stejné sítě a počty trojúhelníků', () => {
  for (const [key, [shell, lamps, panes, leaf]] of Object.entries(E146)) {
    const [name, level] = key.split('/');
    const inside = level === 'interier';
    const parts = composeTransit(model, name, inside ? 'plna' : level, inside, false);
    assert.deepEqual(
      [tri(parts.shell), tri(parts.lamps), tri(parts.panes), tri(parts.leaf)],
      [shell + (E147_SHELL[key] ?? 0), lamps, panes, leaf],
      key,
    );
    assert.equal(parts.cabGlass, null, key);
    // Stanoviště ani vnitřek kabiny se bez řidičů nekreslí. Uvnitř je díl kabina celá stěna kabiny
    // tramvaje a Tatry (v E146 byla v dílu interiér), zvenku se díl kabina nekreslí.
    const cab = [TRANSIT_PARTS.indexOf('stanoviste'), ...(inside ? [] : [TRANSIT_PARTS.indexOf('kabina')])];
    assert.ok(!parts.shell.part.some((p) => cab.includes(p)), key);
  }
});

test('řidiči přidají stanoviště a průhledné sklo kabiny jen v plné úrovni a jen vozům s kabinou', () => {
  const GLASS = TRANSIT_PARTS.indexOf('kabina-sklo');
  for (const [name, , { doors }, leaves] of VEHICLES) {
    const count = doors.length * leaves;
    const before = composeTransit(model, name, 'plna', false, false);
    const after = composeTransit(model, name, 'plna', false, true);
    // Lehká úroveň je s řidiči i bez nich stejná.
    assert.deepEqual(composeTransit(model, name, 'lehka', false, true), composeTransit(model, name, 'lehka'), name);
    if (!CAB_VEHICLES.includes(name)) {
      assert.deepEqual(after, before, name);
      continue;
    }
    // Sklo kabiny je celé ve zvláštní síti a je to sklo; v karoserii žádné nezůstalo.
    const glass = before.shell.part.filter((p) => p === GLASS).length;
    assert.equal(after.cabGlass.position.length / 3, glass, name);
    assert.ok(after.cabGlass.glass.every((g) => g === 1) && after.cabGlass.part.every((p) => p === GLASS), name);
    assert.ok(!after.shell.part.includes(GLASS), name);
    // Přírůstek na vůz: stanoviště a vnitřek kabiny nejvýš 300 trojúhelníků (jedna kabina na článek).
    const added = transitTriangles(after, count) - transitTriangles(before, count);
    assert.ok(added > 60 && added <= 300, `${name} +${added}`);
    // Při svezení přibude stanoviště; okno ve stěně kabiny tramvaje a Tatry je mezi průhlednými okny.
    const ride = composeTransit(model, name, 'plna', true, true);
    const rideBefore = composeTransit(model, name, 'plna', true, false);
    assert.equal(ride.cabGlass, null, name);
    const wall = name === 'bus' || name === 'trolejbus' ? 0 : 10;
    assert.equal(tri(ride.panes) - tri(rideBefore.panes), wall, name);
    assert.ok(transitTriangles(ride, count) - transitTriangles(rideBefore, count) <= 300, name);
    assert.ok(ride.shell.part.includes(TRANSIT_PARTS.indexOf('stanoviste')), name);
    assert.ok(!ride.shell.part.includes(TRANSIT_PARTS.indexOf('kabina')), name);
  }
});

test('s řidiči má vůz s kabinou jedno volání kreslení navíc: sklo kabiny, v lehké úrovni skryté', () => {
  const off = withModel(() => VEHICLES.map(([, make]) => [make(false), make(true)]));
  withModel(() => {
    assert.equal(transitDriversOn(), true);
    for (const [v, [name, make]] of VEHICLES.entries()) {
      const outside = make(false),
        inside = make(true);
      const extra = CAB_VEHICLES.includes(name) ? ['okna:MeshStandardNodeMaterial'] : [];
      assert.deepEqual(describe(outside), [...describe(off[v][0]), ...extra].sort(), name);
      assert.deepEqual(describe(inside), describe(off[v][1]), name);
      const { cabGlass } = outside.userData.transitModel;
      assert.equal(cabGlass?.visible ?? false, extra.length > 0, name);
      if (!cabGlass) continue;
      assert.equal(cabGlass.material.opacity, 0.35);
      assert.equal(cabGlass.material.depthWrite, false);
      assert.equal(cabGlass.castShadow, false);
      // Daleko patří sklo zpět do (lehké) karoserie a zvláštní síť se skryje; blízko se zase ukáže.
      assert.equal(setTransitLevel(outside, 'lehka'), true);
      assert.equal(cabGlass.visible, false, name);
      assert.equal(setTransitLevel(outside, 'plna'), true);
      assert.equal(cabGlass.visible, true, name);
    }
    // Nízká předvolba: lehký vůz má sklo kabiny v karoserii.
    applyQualityProfile('low');
    const bus = makeSorBus();
    assert.equal(bus.userData.transitModel.cabGlass.visible, false);
  }, true);
});

test('čelním sklem kabiny je vidět stanoviště, ne skrz celý vůz', () => {
  withModel(() => {
    for (const [name, make, section] of VEHICLES) {
      if (!CAB_VEHICLES.includes(name)) continue;
      const group = make(false);
      group.updateMatrixWorld(true);
      const [cab] = transitCabs(model, name);
      const end = cab.konec,
        half = section.length / 2;
      // Paprsek od čela ve výšce očí řidiče: nejdřív průhledné sklo kabiny, pak neprůhledné stanoviště
      // nebo stěna kabiny do 3 m.
      const start = new Vector3(cab.sedak[0], cab.sedak[1] + 0.65, end * (half + 1));
      const hits = new Raycaster(start, new Vector3(0, 0, -end), 0, 5).intersectObject(group);
      assert.ok(hits.length >= 2, name);
      assert.equal(hits[0].object, group.userData.transitModel.cabGlass, name);
      const solid = hits.find((hit) => !hit.object.material.transparent);
      assert.ok(solid && solid.distance < 1 + 3, `${name} ${solid?.distance}`);
    }
  }, true);
});

test('při svezení v tramvaji a Tatře je oknem ve stěně kabiny vidět na stanoviště', () => {
  // Paprsky od cestujícího středem okna ve stěně kabiny: rovně a šikmo dolů ke stanovišti.
  const look = (drivers) =>
    withModel(() => {
      const result = {};
      for (const [name, make] of VEHICLES) {
        if (!['tram-predni', 'tatra'].includes(name)) continue;
        const group = make(true);
        group.updateMatrixWorld(true);
        // Střed okna ve stěně kabiny z modelu.
        const piece = model.get(`${name}-interier`);
        const center = new Vector3();
        let n = 0;
        for (let i = 0; i < piece.part.length; i++) {
          if (piece.part[i] !== TRANSIT_PARTS.indexOf('kabina-sklo')) continue;
          center.x += piece.position[i * 3];
          center.y += piece.position[i * 3 + 1];
          center.z += piece.position[i * 3 + 2];
          n++;
        }
        center.divideScalar(n);
        const start = center.clone().setZ(center.z - 0.5);
        const cast = (dir) => new Raycaster(start, dir.normalize(), 0, 3).intersectObject(group);
        // šikmo dolů na střed sedáku řidiče: paprsek zasáhne sedák nebo opěradlo
        const [cab] = transitCabs(model, name);
        const seat = new Vector3(...cab.sedak);
        const onSeat = (p) =>
          Math.abs(p.x - seat.x) < 0.3 &&
          p.y > seat.y - 0.1 &&
          p.y < seat.y + 0.85 &&
          p.z > cab.zada - 0.15 &&
          p.z < seat.z + 0.25;
        const from = center.clone().setZ(center.z - 0.05);
        const straight = cast(new Vector3(0, 0, 1)),
          down = new Raycaster(from, seat.clone().sub(from).normalize(), 0, 3).intersectObject(group);
        const opaque = (hits) => hits.find((hit) => !hit.object.material.transparent)?.distance ?? Infinity;
        const seen = down.find((hit) => !hit.object.material.transparent)?.point;
        result[name] = {
          glass: straight[0],
          straight: opaque(straight),
          down: opaque(down),
          seat: !!seen && onSeat(seen),
        };
      }
      return result;
    }, drivers);
  for (const [name, { glass, straight, down, seat }] of Object.entries(look(true))) {
    // nejdřív průhledné sklo okna, za ním otvor ve stěně a dveřích; šikmo dolů je vidět sedačka řidiče
    assert.ok(glass.object.material.transparent && glass.object.material.opacity < 0.15, name);
    assert.ok(Math.abs(glass.distance - 0.5) < 0.02, name);
    assert.ok(straight > 0.5 + 0.3, `${name} ${straight}`);
    assert.ok(down > 0.3 && seat, `${name} ${down}`);
  }
  // Bez řidičů (E146) okno zakrývá celá stěna kabiny se sklem.
  for (const [name, { straight }] of Object.entries(look(false))) assert.ok(Math.abs(straight - 0.5) < 0.02, name);
});

test('řidiči se vypnou s ?ridici=0 a s ?profese=0 i bez modelu postav', () => {
  const get = (params) => (name) => new URLSearchParams(params).get(name);
  assert.equal(transitDriversWanted(get('')), true);
  assert.equal(transitDriversWanted(get('ridici=0')), false);
  assert.equal(transitDriversWanted(get('profese=0')), false);
  assert.equal(transitDriversWanted(get('modely=0')), false);
  assert.equal(transitDriversWanted(get('postava=stylizovana')), false);
  assert.equal(transitDriversWanted(get('ridici=1&profese=ukazka')), true);
});

test('vozy z modelu se vejdou do rozpočtu: lehké nejvýš jako vozy z kódu, s interiérem do 9 000', () => {
  for (const [name, make, { doors }, leaves] of VEHICLES) {
    const count = doors.length * leaves;
    const full = transitTriangles(composeTransit(model, name, 'plna'), count);
    const light = transitTriangles(composeTransit(model, name, 'lehka'), count);
    const inside = transitTriangles(composeTransit(model, name, 'plna', true), count);
    assert.ok(full <= (name.startsWith('tram-') ? 3500 : 5000), `${name} plná ${full}`);
    assert.ok(light <= groupTriangles(make(false)), `${name} lehká ${light}`);
    assert.ok(light < full * 0.5, name);
    assert.ok(inside <= 9000 && inside > full, `${name} interiér ${inside}`);
  }
});

test('karoserie svítí jen ve světlech: světlomety vpředu, koncová světla vzadu, displeje uvnitř', () => {
  const glow = (mesh) => {
    const points = [];
    for (let i = 0; mesh && i < mesh.color.length; i += 3)
      if (mesh.color[i] >= 0.9) points.push(mesh.position.slice(i, i + 3));
    return points;
  };
  for (const [name] of VEHICLES) {
    for (const level of ['plna', 'lehka']) {
      const parts = composeTransit(model, name, level);
      // Vnějšek karoserie nemá barvu, která by v transitMaterial svítila.
      assert.equal(glow(parts.shell).length, 0, `${name} ${level}`);
      assert.ok(parts.shell.surface.some((v, i) => i % 2 === 0 && v === Math.round(SURFACE.glass.roughness * 255)));
      const lamps = glow(parts.lamps);
      const front = ['tram-predni', 'tatra', 'bus', 'trolejbus'].includes(name);
      const rear = ['tram-zadni', 'tatra', 'bus', 'trolejbus'].includes(name);
      assert.equal(lamps.length > 0, front || rear, `${name} ${level}`);
      if (front) assert.ok(lamps.some(([x, , z]) => z > 3 && x > 0.4) && lamps.some(([x, , z]) => z > 3 && x < -0.4));
      if (rear) assert.ok(lamps.some(([x, , z]) => z < -3 && x > 0.4) && lamps.some(([x, , z]) => z < -3 && x < -0.4));
    }
    // Uvnitř svítí stropní pásy a displeje u dveří.
    const inside = composeTransit(model, name, 'plna', true);
    assert.ok(
      glow(inside.lamps).some(([, y]) => y > 2.4),
      name,
    );
    assert.ok(glow(inside.shell).length > 0, name);
  }
});

test('článek z modelu má stejné části, cedule a dveře jako vůz z kódu a kreslí se stejným počtem volání', () => {
  const plain = VEHICLES.map(([, make]) => [false, true].map((interior) => make(interior)));
  withModel(() => {
    assert.ok(transitModelActive());
    for (const [v, [name, make, { doors }, leaves]] of VEHICLES.entries()) {
      for (const [k, interior] of [false, true].entries()) {
        const group = make(interior),
          code = plain[v][k];
        const label = `${name} ${interior ? 'uvnitř' : 'zvenku'}`;
        assert.equal(group.userData.transitModel.name, name, label);
        assert.deepEqual(describe(group), describe(code), label);
        assert.deepEqual(group.userData.sign, code.userData.sign, label);
        const { mesh, centers } = group.userData.doors;
        assert.deepEqual(centers, doors, label);
        assert.equal(mesh.count, doors.length * leaves, label);
        assert.equal(mesh.material, code.userData.doors.mesh.material, label);
        assert.equal(shellOf(group).material, shellOf(code).material, label);
        assert.equal(group.children[0].castShadow, true, label);
        // Vozy stejného typu sdílejí geometrii.
        assert.equal(make(interior).children[0].geometry, group.children[0].geometry, label);
      }
    }
  });
});

test('zavřená a otevřená křídla z modelu sedí v otvoru dveří jako dnes', () => {
  withModel(() => {
    const matrix = new Matrix4(),
      point = new Vector3();
    for (const [name, make, { doors }, leaves] of VEHICLES) {
      const group = make(false);
      const { mesh } = group.userData.doors;
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox;
      if (leaves === 2) {
        // Vnější líc křídla leží 2,1 cm vně boku, šířka je polovina otvoru bez spáry.
        const halfWidth = name === 'bus' || name === 'trolejbus' ? 1.275 : 1.25;
        assert.ok(Math.abs(box.min.x + halfWidth + 0.021) < 0.005, name);
      } else assert.ok(box.max.y <= 1.005 && box.min.y >= -0.005, 'skládací křídlo Tatry má jednotkovou výšku');
      for (const fraction of [0, 1]) {
        setModelDoors(group, fraction);
        for (const [d, z] of doors.entries()) {
          for (let leaf = 0; leaf < leaves; leaf++) {
            mesh.getMatrixAt(d * leaves + leaf, matrix);
            point.setFromMatrixPosition(matrix);
            assert.ok(Math.abs(point.z - z) < (fraction ? 1.3 : 0.7), `${name} ${z} ${fraction}`);
          }
        }
      }
    }
  });
});

test('souprava přepíná úrovně podrobnosti s odstupem, uvnitř zůstává plná a nízká předvolba lehká', () => {
  assert.equal(transitLevelFor('lehka', 10 ** 2), 'plna');
  assert.equal(transitLevelFor('plna', (TRANSIT_DETAIL_FAR + 1) ** 2), 'lehka');
  const between = ((TRANSIT_DETAIL_NEAR + TRANSIT_DETAIL_FAR) / 2) ** 2;
  assert.equal(transitLevelFor('plna', between), 'plna');
  assert.equal(transitLevelFor('lehka', between), 'lehka');
  assert.equal(transitLevelFor('plna', 1, true), 'lehka');
  withModel(() => {
    const tram = TRAM_SECTIONS.map((section) => makeTramSection(section));
    assert.ok(tram.every((mesh) => mesh.userData.transitModel.level === 'plna'));
    updateTransitLevel(tram, (TRANSIT_DETAIL_FAR + 5) ** 2);
    assert.ok(tram.every((mesh) => mesh.userData.transitModel.level === 'lehka'));
    const light = composeTransit(model, 'tram-predni', 'lehka');
    assert.equal(tram[0].children[0].geometry.index.count, light.shell.index.length);
    assert.equal(tram[0].userData.doors.mesh.geometry.index.count, light.leaf.index.length);
    assert.equal(setTransitLevel(tram[0], 'lehka'), false, 'už je lehký');
    updateTransitLevel(tram, 5 ** 2);
    assert.equal(tram[2].userData.transitModel.level, 'plna');
    // Při svezení zůstává interiér plný.
    const inside = makeTatraCar(true);
    updateTransitLevel([inside], 400 ** 2);
    assert.equal(inside.userData.transitModel.level, 'plna');
    applyQualityProfile('low');
    assert.equal(QUALITY.name, 'low');
    const bus = makeSorBus();
    assert.equal(bus.userData.transitModel.level, 'lehka');
    updateTransitLevel([bus], 1);
    assert.equal(bus.userData.transitModel.level, 'lehka');
    assert.equal(makeSorBus(true).userData.transitModel.level, 'plna');
  });
  // Bez modelu zůstanou vozy z kódu.
  const plain = makeSorBus();
  assert.equal(plain.userData.transitModel, undefined);
  assert.equal(setTransitLevel(plain, 'lehka'), false);
});

test('okny vozu z modelu je při svezení vidět ven ze sedadla i dovnitř z ulice (s řidiči i bez nich)', () => {
  for (const drivers of [false, true])
    withModel(() => {
      for (const [name, make] of VEHICLES) {
        const group = make(true);
        group.updateMatrixWorld(true);
        // Uprostřed okna nad opěradlem sedadla (u Tatry jako dnešní zkouška pilotního vozu).
        const [y, z] =
          name === 'tatra'
            ? [1.93, 4.7]
            : name.startsWith('tram-')
              ? [1.8, name === 'tram-stredni' ? 2.5 : 0.2]
              : [1.8, 1.2];
        for (const side of [-1, 1]) {
          for (const outside of [false, true]) {
            const start = new Vector3(side * (outside ? 1.6 : 0.81), y, z);
            const ray = new Raycaster(start, new Vector3(side * (outside ? -1 : 1), 0, 0), 0, 0.75);
            const hits = ray.intersectObject(group);
            assert.ok(hits.length > 0, `${name} ${side} ${outside}`);
            assert.ok(
              hits.every((hit) => hit.object.material.transparent && hit.object.material.opacity < 0.15),
              `${name} ${side} ${outside}`,
            );
          }
        }
      }
    }, drivers);
});

test('pohled ve voze z modelu sleduje sníženou podlahu Tatry a vyšší sedadla nad koly autobusu', () => {
  assert.equal(interiorFloor('tatra', 5), 0.82);
  assert.equal(interiorFloor('tatra', 0), 0.45);
  assert.equal(interiorFloor('tatra', -1.1), 0.635);
  assert.equal(interiorFloor('bus', 2), 0.34);
  assert.equal(standingLift('tatra', 6), 0);
  assert.ok(Math.abs(standingLift('tatra', 0.3) - (0.45 - 0.82)) < 1e-9);
  assert.equal(standingLift('tram-predni', 0), 0);
  // Po schodech kamera stoupá plynule.
  let previous = standingLift('tatra', -3);
  for (let z = -3; z <= 3; z += 0.01) {
    const lift = standingLift('tatra', z);
    assert.ok(Math.abs(lift - previous) < 0.03, z);
    previous = lift;
  }
  const wheels = { bus: [3.3, -2.6], trolejbus: [3.3, -2.59] };
  for (const [name, make, { seats }] of VEHICLES) {
    assert.ok(seats.length >= 8, name);
    for (const seat of seats) {
      const raised = (wheels[name] ?? []).some((axle) => Math.abs(seat.z - axle) < 0.78);
      const lift = seatLift(model, name, seat);
      assert.ok(Math.abs(lift - (raised ? 1.1 - 0.81 : 0)) < 0.01, `${name} ${seat.x} ${seat.z} ${lift}`);
    }
    withModel(() => {
      const group = make(true);
      const seat = seats.find((s) => (wheels[name] ?? []).some((axle) => Math.abs(s.z - axle) < 0.78)) ?? seats[0];
      assert.ok(Math.abs(cabinEyeLift(group, seat, true) - seatLift(model, name, seat)) < 1e-9, name);
      assert.equal(cabinEyeLift(group, { x: 0, z: 0 }, false), standingLift(name, 0));
    });
    assert.equal(cabinEyeLift(make(true), seats[0], true), 0, 'vůz z kódu');
  }
});

test('měch mezi články z modelu navazuje na jejich podlahu', () => {
  const floorTop = (mesh) => {
    const position = mesh.geometry.getAttribute('position'),
      normal = mesh.geometry.getAttribute('normal');
    let top = -Infinity;
    for (let i = 0; i < position.count; i++)
      if (normal.getY(i) > 0.99 && position.getY(i) < 0) top = Math.max(top, position.getY(i));
    return top + 1.75;
  };
  assert.ok(Math.abs(floorTop(makeTramJoint(true)) - 0.475) < 0.002, 'měch vozu z kódu');
  withModel(() => {
    assert.ok(Math.abs(floorTop(makeTramJoint(true)) - 0.357) < 0.002, 'měch vozu z modelu');
    assert.notEqual(makeTramJoint(false).geometry, makeTramJoint(true).geometry);
  });
});

function mockFiles(t, change = (url, bytes) => bytes) {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return new Response(change(url, await readFile('public' + url)));
  });
  return urls;
}

test('hra načte model MHD, ?mhd=puvodni ho vynechá a podvržený soubor odmítne', async (t) => {
  const urls = mockFiles(t);
  const city = await loadAll(() => {}, undefined, { canopy: false });
  assert.ok(validTransitModel(city.transitModel));
  assert.ok(urls.some((url) => url.endsWith(TRANSIT_MODEL_URL)));

  for (const search of ['?mhd=puvodni', '?modely=0', '?obraz=puvodni']) {
    globalThis.location = { search };
    t.after(() => delete globalThis.location);
    urls.length = 0;
    const plain = await loadAll(() => {}, undefined, { canopy: false });
    assert.equal(plain.transitModel, undefined, search);
    assert.ok(!urls.some((url) => url.endsWith(TRANSIT_MODEL_URL)), search);
    delete globalThis.location;
  }

  t.mock.restoreAll();
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  mockFiles(t, (url, bytes) => {
    if (!url.endsWith(TRANSIT_MODEL_URL)) return bytes;
    const copy = new Uint8Array(bytes);
    copy[copy.length - 5] ^= 1;
    return copy;
  });
  const tampered = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(tampered.transitModel, undefined);
  assert.ok(warnings.some((message) => message.includes(TRANSIT_MODEL_URL) && message.includes('otisk')));
});
