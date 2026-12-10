import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Vector3 } from 'three/webgpu';
import { parseGlb } from '../src/util/glb.js';
import {
  CHARACTER_MODEL_URL,
  CHARACTER_PIECES,
  CHARACTER_SLOTS,
  FEMALE_HAIR,
  MALE_HAIR,
  PHONE_BONE,
  characterModelParts,
  characterPieces,
  characterTriangles,
  composeCharacter,
  phonePivot,
  validCharacterModel,
} from '../src/entities/character-model.js';
import { ARM_INSET } from '../src/entities/character-shape.js';
import {
  characterModelActive,
  installCharacterModel,
  makeFallenMesh,
  makePedMesh,
  modelLook,
  poseCharacter,
} from '../src/entities/models.js';
import { idleActivity } from '../src/entities/character-pose.js';
import { parts } from '../src/physics/ragdoll.js';
import { loadAll } from '../src/data.js';

const raw = readFileSync('public/' + CHARACTER_MODEL_URL);
const model = characterModelParts(raw);
const BODIES = ['muz', 'zena', 'hrdina'];
const PHONES = ['telefon-muz', 'telefon-zena'];
const partIndex = new Map(parts.map((part, i) => [part.name, i]));

const at = (piece, i) => [piece.position[3 * i], piece.position[3 * i + 1], piece.position[3 * i + 2]];
const placeKey = (p) => p.map((c) => Math.round(c * 1e4)).join(',');

function rebuildGlb(change) {
  const glb = parseGlb(raw);
  const json = structuredClone(glb.json);
  change(json);
  const text = new TextEncoder().encode(JSON.stringify(json));
  const head = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  head.set(text);
  const out = new Uint8Array(28 + head.length + glb.bin.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, head.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(head, 20);
  view.setUint32(20 + head.length, glb.bin.length, true);
  view.setUint32(24 + head.length, 0x004e4942, true);
  out.set(glb.bin, 28 + head.length);
  return out;
}

test('GLB postav z Blenderu má 17 sítí s barevnými skupinami, díly a váhami kostí', () => {
  assert.deepEqual([...model.keys()].sort(), [...CHARACTER_PIECES].sort());
  assert.ok(validCharacterModel(model));
  // E137: obličej přidal 85 trojúhelníků, temeno pod vlasy a uši ubraly 48 (1 843 → 1 876, 1 963 → 1 996).
  assert.equal(characterTriangles(model, ['muz']), 1876);
  assert.equal(characterTriangles(model, ['hrdina']), 1996);
  assert.equal(characterTriangles(model, ['telefon-zena']), 12);

  const without = new Map(model);
  without.delete('batoh-zena');
  assert.ok(!validCharacterModel(without));
  for (const [field, value] of [
    ['weightB', 0.7],
    ['part', 11],
    ['slot', CHARACTER_SLOTS.length],
    // kost 11 je od E137 pomocná kost telefonu, první neplatná kost je proto 12
    ['boneA', PHONE_BONE + 1],
  ]) {
    const piece = model.get('muz'),
      copy = { ...piece, [field]: piece[field].slice() };
    copy[field][0] = value;
    assert.ok(!validCharacterModel(new Map(model).set('muz', copy)), field);
  }
  assert.ok(!validCharacterModel(null));

  const moved = rebuildGlb((json) => (json.nodes[0].translation = [0, 1, 0]));
  assert.throws(() => characterModelParts(moved), /transformac/);
});

test('chodec má nejvýš 2 400 trojúhelníků a hlavní postava nejvýš 3 500', () => {
  let most = 0;
  for (let variant = 0; variant < 40; variant++) {
    const look = modelLook(variant);
    most = Math.max(most, characterTriangles(model, characterPieces(look)));
  }
  assert.ok(most <= 2400, `nejvíc ${most}`);
  const hero = characterTriangles(model, characterPieces(modelLook(0, true)));
  assert.ok(hero <= 3500, `hlavní postava ${hero}`);
});

test('každá síť leží v kvádrech fyzikální postavy jako postava z kódu', () => {
  // Telefon visí na vlastní kosti a při pádu je schovaný, proto ho hlídá samostatný test.
  for (const [name, piece] of model)
    for (let i = 0; i < piece.part.length && !PHONES.includes(name); i++) {
      const part = parts[piece.part[i]],
        [w, h, d] = part.size,
        [x, y, z] = at(piece, i);
      assert.ok(Math.abs(x - part.x) <= w / 2 + ARM_INSET + 0.02, `${name} ${part.name} x ${x}`);
      assert.ok(Math.abs(y - part.y) <= h / 2 + 0.09, `${name} ${part.name} y ${y}`);
      assert.ok(Math.abs(z) <= d / 2 + 0.12, `${name} ${part.name} z ${z}`);
    }
});

test('lokty a kolena se ohýbají na ose kloubů fyzikální postavy (do 1 cm)', () => {
  for (const body of BODIES) {
    const piece = model.get(body);
    for (const [child, parent] of [
      ['predlokti1', 'paze1'],
      ['predlokti-1', 'paze-1'],
      ['lytko1', 'stehno1'],
      ['lytko-1', 'stehno-1'],
    ]) {
      const sum = [0, 0, 0];
      let count = 0;
      for (let i = 0; i < piece.part.length; i++) {
        if (piece.boneA[i] !== partIndex.get(child) || piece.boneB[i] !== partIndex.get(parent)) continue;
        if (Math.abs(piece.weightB[i] - 0.5) > 1e-3) continue;
        at(piece, i).forEach((c, k) => (sum[k] += c));
        count++;
      }
      assert.ok(count >= 8, `${body} ${child}: obruč ohybu chybí`);
      const joint = parts[partIndex.get(child)].joint;
      assert.ok(Math.abs(sum[1] / count - joint[1]) <= 0.01, `${body} ${child} výška ${sum[1] / count}`);
      assert.ok(Math.abs(sum[2] / count) <= 0.01, `${body} ${child} hloubka ${sum[2] / count}`);
    }
  }
});

test('váhy spojují jen sousední díly a stejné místo má v síti stejné váhy', () => {
  const thighs = new Set([partIndex.get('stehno1'), partIndex.get('stehno-1')]);
  for (const [name, piece] of model) {
    const weights = new Map();
    for (let i = 0; i < piece.part.length; i++) {
      const a = piece.boneA[i],
        b = piece.boneB[i],
        w = piece.weightB[i];
      if (w > 0) {
        const neighbours = parts[a].parent === b || parts[b].parent === a || (thighs.has(a) && thighs.has(b));
        assert.ok(neighbours, `${name}: ${parts[a].name} + ${parts[b].name}`);
      }
      const key = placeKey(at(piece, i)),
        value = w > 0 ? `${a}/${b}/${w}` : `${a}`;
      if (weights.has(key)) assert.equal(weights.get(key), value, `${name}: šev v ${key}`);
      else weights.set(key, value);
    }
  }
});

test('telefon leží v pravé dlani na vlastní kosti, displejem k tělu', () => {
  for (const name of PHONES) {
    const piece = model.get(name),
      fit = name.slice('telefon-'.length);
    assert.ok(piece.boneA.every((b) => b === PHONE_BONE) && piece.weightB.every((w) => w === 0), name);
    assert.ok(
      piece.part.every((p) => p === partIndex.get('predlokti-1')),
      name,
    );
    assert.deepEqual(new Set(piece.slot), new Set(['telefon', 'displej'].map((s) => CHARACTER_SLOTS.indexOf(s))));
    // displej (2 trojúhelníky) míří k ose těla, tedy do +x u pravé ruky na straně −x
    for (let t = 0; t < piece.index.length; t += 3) {
      const i = piece.index[t];
      if (piece.slot[i] !== CHARACTER_SLOTS.indexOf('displej')) continue;
      assert.ok(piece.normal[3 * i] > 0.99, name + ': displej');
    }
    // střed telefonu leží uvnitř dlaně pravé ruky stejného těla (body ruky s dílem predlokti-1 pod zápěstím)
    const [px, py, pz] = phonePivot(model, fit);
    const hand = model.get(fit);
    let near = Infinity;
    for (let i = 0; i < hand.part.length; i++)
      if (hand.part[i] === partIndex.get('predlokti-1') && hand.position[3 * i + 1] < 0.9)
        near = Math.min(
          near,
          Math.hypot(hand.position[3 * i] - px, hand.position[3 * i + 1] - py, hand.position[3 * i + 2] - pz),
        );
    assert.ok(near < 0.035, `${name}: střed ${near} m od dlaně`);
    assert.ok(px < -0.17 && px > -0.23 && py > 0.7 && py < 0.86, `${name}: střed ${[px, py, pz]}`);
  }
});

test('těla jsou uzavřená až na prvky obličeje a všechny plochy míří ven', () => {
  for (const [name, piece] of model) {
    const id = new Map(),
      edges = new Map();
    const weld = (i) => {
      const key = placeKey(at(piece, i));
      if (!id.has(key)) id.set(key, id.size);
      return id.get(key);
    };
    for (let t = 0; t < piece.index.length; t += 3) {
      const tri = [piece.index[t], piece.index[t + 1], piece.index[t + 2]];
      const [a, b, c] = tri.map((i) => at(piece, i));
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
        v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      assert.ok(Math.hypot(...n) > 1e-9, `${name}: trojúhelník bez plochy`);
      const avg = [0, 1, 2].map((k) => tri.reduce((s, i) => s + piece.normal[3 * i + k], 0));
      assert.ok(n[0] * avg[0] + n[1] * avg[1] + n[2] * avg[2] >= 0, `${name}: plocha otočená dovnitř u ${a}`);
      for (let e = 0; e < 3; e++) {
        const p = weld(tri[e]),
          q = weld(tri[(e + 1) % 3]);
        const key = p < q ? p + '_' + q : q + '_' + p;
        edges.set(key, [...(edges.get(key) ?? []), tri[e]]);
      }
    }
    if (!BODIES.includes(name)) continue;
    const open = [...edges.values()].filter((list) => list.length === 1);
    assert.ok(
      [...edges.values()].every((list) => list.length <= 2),
      `${name}: hrana sdílená víc než dvěma plochami`,
    );
    // E137: obočí, rty a nos leží na tváři bez zadní stěny (okraje jsou zanořené pod kůží) a duhovka je
    // plochá ploška na bělmu. Otevřené hrany proto smí být jen na přední straně obličeje.
    assert.ok(open.length <= 64, `${name}: ${open.length} otevřených hran`);
    for (const [i] of open) {
      const [x, y, z] = at(piece, i);
      assert.ok(
        y > 1.58 && y < 1.74 && z > 0.06 && Math.abs(x) < 0.075,
        `${name}: otevřená hrana mimo obličej (${x}, ${y}, ${z})`,
      );
    }
  }
});

test('skládání postavy obarví skupiny paletou a váhy kostí dají dohromady jedničku', () => {
  const palette = CHARACTER_SLOTS.map((_, i) => [i / 16, 0.5, 1 - i / 16]);
  const names = ['zena', 'vlasy-culik', 'batoh-zena'];
  const c = composeCharacter(model, names, palette, (part) => (part === 2 ? 0.5 : 1));
  const pieces = names.map((name) => model.get(name));
  assert.equal(c.index.length, characterTriangles(model, names) * 3);
  assert.equal(
    c.position.length,
    pieces.reduce((n, p) => n + p.position.length, 0),
  );
  let v = 0;
  for (const piece of pieces)
    for (let i = 0; i < piece.slot.length; i++, v++) {
      const k = piece.part[i] === 2 ? 0.5 : 1;
      assert.ok(Math.abs(c.color[3 * v] - palette[piece.slot[i]][0] * k) < 1e-6);
      assert.ok(Math.abs(c.color[3 * v + 2] - palette[piece.slot[i]][2] * k) < 1e-6);
      assert.ok(Math.abs(c.skinWeight[4 * v] + c.skinWeight[4 * v + 1] - 1) < 1e-6);
      assert.ok(c.skinWeight[4 * v] >= 0.5);
    }
  const first = model.get('zena').position.length / 3;
  assert.equal(c.index[model.get('zena').index.length], model.get('vlasy-culik').index[0] + first);
  assert.throws(() => composeCharacter(model, ['nic'], palette), /chybí/);
});

test('chodci jsou napůl muži a napůl ženy se všemi účesy, batohem i kšiltovkou', () => {
  const looks = Array.from({ length: 40 }, (_, v) => modelLook(v));
  assert.equal(looks.filter((look) => look.body === 'zena').length, 20);
  assert.equal(looks.filter((look) => look.body === 'muz').length, 20);
  assert.deepEqual(new Set(looks.filter((l) => l.body === 'muz').map((l) => l.hair)), new Set(MALE_HAIR));
  assert.deepEqual(new Set(looks.filter((l) => l.body === 'zena').map((l) => l.hair)), new Set(FEMALE_HAIR));
  assert.deepEqual(new Set(looks.map((l) => l.accessory)), new Set([null, 'batoh', 'ksiltovka']));
  for (const look of looks) {
    assert.equal(look.palette.length, CHARACTER_SLOTS.length);
    assert.ok(look.palette.flat().every((c) => c >= 0 && c <= 1));
    for (const name of characterPieces(look)) assert.ok(model.has(name), name);
  }
  const hero = modelLook(0, true);
  assert.deepEqual(characterPieces(hero), ['hrdina', 'vlasy-hrdina']);
  const jacket = hero.palette[CHARACTER_SLOTS.indexOf('vrsek')];
  assert.ok(jacket[0] > 0.8 && jacket[2] < 0.1, 'žlutá bunda');
});

test('s modelem má chodec jednu síť s kostmi a pád ji ohýbá stejnými 11 kostmi', () => {
  assert.equal(installCharacterModel(model), true);
  assert.ok(characterModelActive());
  const walker = makePedMesh(6);
  const geometry = walker.geometry;
  assert.ok(walker.userData.geo.model);
  assert.equal(geometry.index.count, characterTriangles(model, characterPieces(modelLook(6))) * 3);
  // E137: za kostmi dílů je pomocná kost telefonu, mimo použití zmenšená na nulu
  assert.deepEqual(
    walker.skeleton.bones.map((b) => b.name),
    [...parts.map((p) => p.name), 'telefon'],
  );
  assert.equal(walker.skeleton.bones[PHONE_BONE].parent.name, 'predlokti-1');
  assert.equal(walker.skeleton.bones[PHONE_BONE].scale.x, 0);
  assert.equal(makePedMesh(6).geometry, geometry);

  // ohnuté koleno a loket: body na stejném místě se pohnou stejně, síť se v kloubech netrhá
  walker.skeleton.getBoneByName('lytko1').rotation.x = 1.4;
  walker.skeleton.getBoneByName('predlokti-1').rotation.x = -1.6;
  walker.skeleton.getBoneByName('stehno-1').rotation.x = -0.9;
  walker.updateMatrixWorld(true);
  const position = geometry.attributes.position,
    moved = new Map();
  let bent = 0;
  for (let i = 0; i < position.count; i++) {
    const rest = new Vector3().fromBufferAttribute(position, i);
    const p = walker.applyBoneTransform(i, rest.clone());
    if (p.distanceTo(rest) > 0.05) bent++;
    const key = placeKey(rest.toArray());
    if (moved.has(key)) assert.ok(moved.get(key).distanceTo(p) < 1e-5, `trhlina v ${key}`);
    else moved.set(key, p);
  }
  assert.ok(bent > 200, `ohnutých bodů ${bent}`);

  const fall = makeFallenMesh(walker);
  assert.equal(fall.children.length, parts.length);
  const fallPhone = fall.children[partIndex.get('predlokti-1')].children.find((child) => child.isBone);
  assert.equal(fallPhone.scale.x, 0, 'telefon při pádu schovaný');
  fall.children.forEach((bone, i) => {
    assert.ok(bone.isBone);
    assert.deepEqual(bone.position.toArray(), [parts[i].x, parts[i].y, 0]);
  });
  const skinned = fall.children[0].children[0];
  assert.ok(skinned.isSkinnedMesh);
  assert.equal(skinned.geometry, geometry);
  const world = (i) =>
    skinned.applyBoneTransform(i, new Vector3().fromBufferAttribute(position, i)).applyMatrix4(skinned.matrixWorld);
  fall.updateMatrixWorld(true);
  for (const i of [0, 400, 900, position.count - 1]) {
    const rest = new Vector3().fromBufferAttribute(position, i);
    assert.ok(world(i).distanceTo(rest) < 1e-6, 'klidová poloha');
  }
  // posunutá pánev ani hlava neposune síť navíc: body hlavy jdou jen s hlavou
  const head = partIndex.get('hlava');
  fall.children[0].position.x += 0.3;
  fall.children[head].position.y += 0.5;
  fall.updateMatrixWorld(true);
  const skinIndex = geometry.attributes.skinIndex,
    skinWeight = geometry.attributes.skinWeight;
  let checked = 0;
  for (let i = 0; i < position.count && checked < 20; i++)
    if (skinIndex.getX(i) === head && skinWeight.getX(i) === 1) {
      const rest = new Vector3().fromBufferAttribute(position, i);
      assert.ok(world(i).distanceTo(rest.clone().setY(rest.y + 0.5)) < 1e-5, 'bod hlavy');
      checked++;
    }
  assert.equal(checked, 20);

  assert.equal(installCharacterModel(null), false);
  assert.ok(!characterModelActive());
  const plain = makePedMesh(6);
  assert.ok(!plain.userData.geo.model);
  assert.equal(makeFallenMesh(plain).children.length, parts.length);
  assert.equal(installCharacterModel(new Map()), false);
});

test('chodec s telefonem ho při čekání drží před hrudníkem, jinak je telefon schovaný', () => {
  assert.equal(installCharacterModel(model), true);
  const variant = Array.from({ length: 40 }, (_, v) => v).find((v) => modelLook(v).phone);
  const looks = Array.from({ length: 40 }, (_, v) => modelLook(v));
  assert.equal(looks.filter((look) => look.phone).length, 16, 'telefon má 40 % chodců');
  assert.ok(looks.every((look) => characterTriangles(model, characterPieces(look)) <= 2400));
  const walker = makePedMesh(variant),
    geometry = walker.geometry,
    position = geometry.attributes.position,
    skinIndex = geometry.attributes.skinIndex;
  const phoneVertices = [];
  for (let i = 0; i < position.count; i++) if (skinIndex.getX(i) === PHONE_BONE) phoneVertices.push(i);
  assert.equal(phoneVertices.length, 24);
  const placed = () => {
    walker.updateMatrixWorld(true);
    return phoneVertices.map((i) => walker.applyBoneTransform(i, new Vector3().fromBufferAttribute(position, i)));
  };
  const state = { grounded: true, calm: 1, seed: 0, speed: 0, phase: 0, time: 2, waiting: true, phone: true };
  // stojí, ale ještě nečeká dost dlouho: telefon je bod (nulová velikost)
  poseCharacter(walker, { ...state, idle: 0.5 });
  const hidden = placed();
  assert.ok(hidden.every((p) => p.distanceTo(hidden[0]) < 1e-9));
  let idle = 2;
  while (idleActivity(idle, 0, true).telefon < 1) idle += 0.05;
  const pose = poseCharacter(walker, { ...state, idle });
  assert.equal(pose.phone.scale, 1);
  const shown = placed();
  const center = shown.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(shown.length);
  assert.ok(center.y > 1.3 && center.y < 1.5 && center.z > 0.3 && Math.abs(center.x) < 0.1, center.toArray());
  // displej míří nahoru a dozadu k obličeji
  const screen = new Vector3(1, 0, 0).transformDirection(walker.skeleton.bones[PHONE_BONE].matrixWorld);
  assert.ok(screen.y > 0.6 && screen.z < -0.4, screen.toArray());
  // ?animace=puvodni (extras vypnuté) a chodec bez telefonu ho nevytáhnou
  poseCharacter(walker, { ...state, idle, phone: false });
  assert.ok(placed().every((p, _, all) => p.distanceTo(all[0]) < 1e-9));
});

function mockFiles(t, change = (url, bytes) => bytes) {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return new Response(change(url, await readFile('public' + url)));
  });
  return urls;
}

test('hra načte model postav, ?modely=0 ho vynechá a podvržený soubor odmítne', async (t) => {
  const urls = mockFiles(t);
  const city = await loadAll(() => {}, undefined, { canopy: false });
  assert.ok(validCharacterModel(city.characterModel));
  assert.ok(urls.some((url) => url.endsWith(CHARACTER_MODEL_URL)));

  globalThis.location = { search: '?modely=0' };
  t.after(() => delete globalThis.location);
  urls.length = 0;
  const plain = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(plain.characterModel, undefined);
  assert.ok(!urls.some((url) => url.endsWith(CHARACTER_MODEL_URL)));
  delete globalThis.location;

  t.mock.restoreAll();
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  mockFiles(t, (url, bytes) => {
    if (!url.endsWith(CHARACTER_MODEL_URL)) return bytes;
    const copy = new Uint8Array(bytes);
    copy[copy.length - 5] ^= 1;
    return copy;
  });
  const tampered = await loadAll(() => {}, undefined, { canopy: false });
  assert.equal(tampered.characterModel, undefined);
  assert.ok(warnings.some((message) => message.includes(CHARACTER_MODEL_URL) && message.includes('otisk')));
});
