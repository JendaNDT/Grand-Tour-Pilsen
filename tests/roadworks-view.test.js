// Pracovní místa (E146, krok 3): vykreslení vybavení, dosah podle předvolby a přírůstek volání.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { PROFILES } from '../src/game/graphics-quality.js';
import { ROADWORKS_SITES, roadworksLayout, roadworksMode } from '../src/game/roadworks-sites.js';
import {
  ROADWORKS_FAR,
  TABULE,
  ZABRANA,
  roadworksPieceId,
  roadworksPropTriangles,
} from '../src/world/roadworks-props.js';
import {
  ROADWORKS_DRAW,
  ROADWORKS_HYSTERESIS,
  RoadworksView,
  roadworksDrawDistance,
  roadworksGrassHoles,
  roadworksLightsOn,
  roadworksShadows,
  siteDetail,
  siteGeometry,
  sitePlacements,
} from '../src/world/roadworks-view.js';
import { inGrassHole } from '../src/world/grass.js';
import { worldFixture } from './helpers/world-fixture.js';

const references = JSON.parse(readFileSync(new URL('../tools/reference-views.json', import.meta.url))).views;
const params = (query) => new URLSearchParams(query);

/** Atlas značek potřebuje plátno; v Node stačí napodobené. */
function fakeCanvas(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => context }) },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
}

/** Vykreslovací volání, která přidá vybavení: síť (a stín v každé kaskádě) a viditelné štíty tabulí. */
function extraCalls(view, quality) {
  const solid = view.mesh.visible ? 1 + (view.mesh.castShadow ? PROFILES[quality].shadowCascades : 0) : 0;
  return solid + view.stats.faces;
}

async function setup(t) {
  fakeCanvas(t);
  const world = await worldFixture();
  const layouts = ROADWORKS_SITES.map((site) => roadworksLayout(site, world));
  return { world, layouts };
}

test('E146 – dosah, stíny a světla podle předvolby a přepínače', () => {
  assert.deepEqual(ROADWORKS_DRAW, { ultra: 200, high: 200, medium: 150, low: 100 });
  assert.equal(roadworksDrawDistance('medium'), 150);
  assert.equal(roadworksDrawDistance('neznama'), 100);
  assert.deepEqual(
    ['ultra', 'high', 'medium', 'low'].map((q) => roadworksShadows(q)),
    [true, true, false, false],
  );
  assert.equal(roadworksLightsOn('high', params('')), true);
  assert.equal(roadworksLightsOn('medium', null), true);
  assert.equal(roadworksLightsOn('low', params('')), false);
  assert.equal(roadworksLightsOn('ultra', params('svetla-prace=0')), false);
  assert.equal(
    roadworksMode((name) => params('prace=0').get(name)),
    'vypnuto',
  );
  assert.equal(
    roadworksMode((name) => params('prace=vzdy').get(name)),
    'vzdy',
  );
  assert.equal(
    roadworksMode((name) => params('').get(name)),
    'zapnuto',
  );
  // Podoba: plná do 60 m, zjednodušená do dosahu; hystereze drží předchozí podobu 5 m navíc.
  assert.equal(siteDetail(10, 200), 'full');
  assert.equal(siteDetail(ROADWORKS_FAR + 1, 200), 'far');
  assert.equal(siteDetail(ROADWORKS_FAR + 1, 200, 'full'), 'full');
  assert.equal(siteDetail(ROADWORKS_FAR + ROADWORKS_HYSTERESIS + 1, 200, 'full'), 'far');
  assert.equal(siteDetail(201, 200), null);
  assert.equal(siteDetail(201, 200, 'far'), 'far');
  assert.equal(siteDetail(206, 200, 'far'), null);
  assert.equal(siteDetail(120, 100), null);
});

test('E146 – díly stojí na terénu, světla na krajních zábranách a štít tabule 0,4 m nad zemí', async (t) => {
  const { world, layouts } = await setup(t);
  for (const layout of layouts) {
    const placements = sitePlacements(world, layout);
    const lights = placements.filter((item) => item.druh === 'svetlo');
    assert.equal(lights.length, 2, layout.site.id);
    for (const light of lights) {
      const barrier = placements.find((item) => item.piece === light.piece && item.druh === 'zabrana');
      assert.ok(Math.abs(light.y - barrier.y - ZABRANA.horni) < 1e-9);
      assert.ok(barrier.piece.natoceni, 'světlo jen na krajní zábraně');
    }
    assert.equal(placements.filter((item) => item.druh === 'tabule').length, layout.sign ? 1 : 0);
    const geometry = siteGeometry(world, layout, 'full', placements);
    // Výkop a hlína kopírují terén, ostatní díly stojí na nejnižším bodě půdorysu.
    for (const range of geometry.ranges) {
      const item = placements[range.index];
      let lowest = Infinity;
      for (let v = range.start; v < range.start + range.count; v++) {
        const x = geometry.p[3 * v],
          y = geometry.p[3 * v + 1],
          z = geometry.p[3 * v + 2];
        const ground = world.heightAt(x, z);
        if (item.conform) assert.ok(y - ground > -0.07 && y - ground < 0.51, `${layout.site.id} ${item.druh}`);
        lowest = Math.min(lowest, y);
        assert.equal(geometry.g[v], item.glow ? 1 : 0);
      }
      if (!item.conform && item.druh !== 'svetlo') {
        assert.ok(Math.abs(lowest - item.y) < 0.03, `${layout.site.id} ${item.druh} stojí na zemi`);
        assert.ok(item.y <= world.heightAt(item.x, item.z) + 1e-9);
        assert.ok(item.y > world.heightAt(item.x, item.z) - 0.3);
      }
    }
    // Normály zůstanou po otočení jednotkové.
    for (let i = 0; i < geometry.n.length; i += 3)
      assert.ok(Math.abs(Math.hypot(geometry.n[i], geometry.n[i + 1], geometry.n[i + 2]) - 1) < 1e-4);
  }
});

test('E146 – u místa nejvýš 6 nebo 4 volání a 5 000 trojúhelníků, mimo dosah nic', async (t) => {
  const { world, layouts } = await setup(t);
  const largest = layouts.findIndex((layout) => layout.site.id === 'lochotin');
  for (const quality of ['ultra', 'high', 'medium', 'low']) {
    const scene = new THREE.Scene();
    const view = new RoadworksView(scene, world, layouts, { params: params(''), quality });
    const { x, z } = layouts[largest].site;
    const y = world.heightAt(x, z);
    // U místa: kamera chodce 12 m od středu.
    view.update({ x: x + 12, y: y + 1.7, z }, quality);
    assert.equal(view.stats.sites, 1, quality);
    assert.equal(view.detail[largest], 'full');
    assert.ok(view.mesh.visible);
    assert.equal(view.mesh.castShadow, roadworksShadows(quality));
    const calls = extraCalls(view, quality);
    assert.ok(calls <= (roadworksShadows(quality) ? 6 : 4), `${quality}: ${calls} volání`);
    // Trojúhelníky všech průchodů: hlavní obraz, stíny v každé kaskádě, štít tabule.
    const passes = 1 + (view.mesh.castShadow ? PROFILES[quality].shadowCascades : 0);
    const triangles = view.stats.triangles * passes + view.stats.faces * TABULE.stitTrojuhelniku;
    assert.ok(triangles <= 5000, `${quality}: ${triangles} trojúhelníků`);
    // Rozložení velkého místa u silnice: výkop, hlína, 6 zábran, 6 kuželů, tabule a 2 světla. Od kroku 6
    // má síť i místa pro lopaty tří dělníků (v rozpočtu i ve chvíli, kdy je všichni drží v rukou).
    const expected =
      ['vykop', 'hlina', 'tabule'].reduce((sum, kind) => sum + roadworksPropTriangles(kind), 0) -
      TABULE.stitTrojuhelniku +
      6 * roadworksPropTriangles('zabrana') +
      6 * roadworksPropTriangles('kuzel') +
      2 * roadworksPropTriangles('svetlo') +
      3 * roadworksPropTriangles('lopata');
    assert.equal(view.stats.triangles, expected);
    assert.equal(view.stats.faces, 1);
    // Ve 110 m zjednodušená podoba (nízká předvolba už nekreslí ani s rezervou 5 m).
    view.update({ x: x + 110, y: y + 1.7, z }, quality);
    if (quality === 'low') assert.equal(view.stats.sites, 0);
    else {
      assert.equal(view.detail[largest], 'far');
      assert.ok(view.stats.triangles * 2 <= expected);
    }
    // Mimo dosah: žádné volání ani trojúhelník.
    view.update({ x: x + 400, y: y + 1.7, z }, quality);
    assert.equal(view.stats.sites, 0);
    assert.equal(view.mesh.visible, false);
    assert.equal(extraCalls(view, quality), 0);
    assert.equal(view.stats.triangles, 0);
    view.dispose();
  }
});

test('E146 – referenční pohledy rozpočtu nekreslí žádné vybavení', async (t) => {
  const { world, layouts } = await setup(t);
  const scene = new THREE.Scene();
  for (const quality of ['ultra', 'high', 'medium', 'low']) {
    const view = new RoadworksView(scene, world, layouts, { params: params(''), quality });
    for (const reference of references) {
      const [x, y, z] = reference.camera;
      view.update({ x, y, z }, quality);
      assert.equal(extraCalls(view, quality), 0, `${reference.id} (${quality})`);
    }
    view.dispose();
  }
  // Otisk simulace a dav na náměstí: do 150 m od náměstí žádné místo nedosáhne.
  const view = new RoadworksView(scene, world, layouts, { quality: 'ultra' });
  view.update({ x: 0, y: 320, z: 40 }, 'ultra');
  assert.equal(view.stats.sites, 0);
});

test('E146 – předvolba za běhu přepne stíny i světla a síť se staví jen při změně', async (t) => {
  const { world, layouts } = await setup(t);
  const scene = new THREE.Scene();
  const view = new RoadworksView(scene, world, layouts, { params: params(''), quality: 'high' });
  const { x, z } = layouts[0].site;
  const camera = { x: x + 20, y: world.heightAt(x, z) + 2, z };
  assert.equal(view.update(camera, 'high'), true);
  assert.equal(view.update(camera, 'high'), false);
  assert.equal(view.stats.rebuilds, 1);
  view.update(camera, 'medium');
  assert.equal(view.mesh.castShadow, false);
  assert.equal(view.lights, true);
  view.update(camera, 'low');
  assert.deepEqual([view.mesh.castShadow, view.lights], [false, false]);
  view.update(camera, 'ultra');
  assert.equal(view.mesh.castShadow, true);
  assert.equal(view.lights, true);
  // Síť obsahuje atribut záře pro výstražná světla.
  assert.ok(view.mesh.geometry.getAttribute('roadworksGlow'));
  assert.ok(view.mesh.geometry.boundingSphere.radius > 0);
  // Dočasné sítě pro přípravu programů se zase uklidí.
  const before = scene.children.length;
  const warm = view.warmupMeshes(new THREE.PerspectiveCamera());
  assert.equal(scene.children.length, before + 2);
  view.removeWarmup(warm);
  assert.equal(scene.children.length, before);
  view.dispose();
  assert.ok(!scene.children.includes(view.mesh));
});

test('E146 – tráva neroste ve výkopu ani v hromadě hlíny', async (t) => {
  const { layouts } = await setup(t);
  const holes = roadworksGrassHoles(layouts);
  assert.equal(holes.length, 2 * layouts.length);
  for (const layout of layouts)
    for (const piece of layout.pieces.filter((p) => p.druh === 'vykop' || p.druh === 'hlina')) {
      const tx = Math.sin(piece.yaw),
        tz = Math.cos(piece.yaw);
      // rohy dílu leží v díře, bod metr za okrajem ne
      for (const [u, v] of [
        [-1, -1],
        [1, 1],
        [-1, 1],
        [1, -1],
      ]) {
        const a = (u * piece.la) / 2,
          o = (v * piece.lo) / 2;
        assert.ok(inGrassHole(holes, piece.x + tx * a - tz * o, piece.z + tz * a + tx * o));
        const box = holes.find((hole) => hole.x === piece.x && hole.z === piece.z).box;
        const px = piece.x + tx * a - tz * o,
          pz = piece.z + tz * a + tx * o;
        assert.ok(px >= box[0] && px <= box[2] && pz >= box[1] && pz <= box[3]);
      }
      assert.equal(inGrassHole(holes, piece.x - tz * (piece.lo / 2 + 1), piece.z + tx * (piece.lo / 2 + 1)), false);
    }
});

test('E146 – posunutý díl se kreslí podle tělesa, světlo jde se zábranou a štít s tabulí', async (t) => {
  const { world, layouts } = await setup(t);
  const index = layouts.findIndex((layout) => layout.site.id === 'lochotin');
  const layout = layouts[index];
  const scene = new THREE.Scene();
  const view = new RoadworksView(scene, world, layouts, { params: params(''), quality: 'high' });
  const { x, z } = layout.site;
  const near = { x: x + 12, y: world.heightAt(x, z) + 1.7, z };
  view.update(near, 'high');
  const placements = view.placements[index];
  const position = () => view.mesh.geometry.getAttribute('position').array;
  const rest = Float32Array.from(position());
  const vertices = (k) => {
    const entry = view.active.find((e) => e.index === index);
    const range = entry.geometry.ranges.find((r) => r.index === k);
    return [entry.start + range.start, entry.start + range.start + range.count];
  };
  const cone = placements.findIndex((p) => p.druh === 'kuzel');
  const light = placements.findIndex((p) => p.druh === 'svetlo');
  const barrier = placements[light].parent;
  const sign = placements.findIndex((p) => p.druh === 'tabule');
  assert.equal(placements[barrier].druh, 'zabrana');
  const face = view.faces[index];
  const faceRest = face.position.clone();
  const registry = world.breakables;
  const place = (k, pose) => {
    registry.damage(roadworksPieceId(layout, k), 'moved', 0);
    registry.setPose(roadworksPieceId(layout, k), pose);
  };
  // Kužel leží na boku 3 m východně, zábrana se světlem a tabule ustoupily o 1 m na sever.
  const c = placements[cone];
  place(cone, { x: c.x + 3, y: c.y + 0.19, z: c.z, qx: 0, qy: 0, qz: Math.SQRT1_2, qw: Math.SQRT1_2 });
  for (const k of [barrier, sign]) {
    const item = placements[k];
    place(k, {
      x: item.x,
      y: item.y,
      z: item.z - 1,
      qx: 0,
      qy: Math.sin(item.yaw / 2),
      qz: 0,
      qw: Math.cos(item.yaw / 2),
    });
  }
  const rebuilds = view.stats.rebuilds;
  const moved = new Set([index]);
  assert.equal(view.update(near, 'high', moved), true);
  assert.equal(moved.size, 0, 'množina změn se vyprázdní');
  assert.equal(view.stats.rebuilds, rebuilds, 'síť se znovu neskládá');
  assert.equal(view.stats.refreshes, 1);
  let p = position();
  const [c0, c1] = vertices(cone);
  for (let v = c0; v < c1; v++) {
    assert.ok(p[3 * v] >= c.x + 2.49 && p[3 * v] <= c.x + 3.01, 'kužel leží 3 m východně');
    assert.ok(p[3 * v + 1] >= c.y - 0.01 && p[3 * v + 1] <= c.y + 0.39, 'kužel leží na zemi');
  }
  for (const k of [barrier, light, sign]) {
    const [a, b] = vertices(k);
    for (let v = a; v < b; v++) {
      assert.ok(Math.abs(p[3 * v] - rest[3 * v]) < 1e-3);
      assert.ok(Math.abs(p[3 * v + 1] - rest[3 * v + 1]) < 1e-3);
      assert.ok(Math.abs(p[3 * v + 2] - (rest[3 * v + 2] - 1)) < 1e-3);
    }
  }
  assert.ok(face.position.distanceTo(faceRest.clone().setZ(faceRest.z - 1)) < 1e-6, 'štít jde s tabulí');
  // Ostatní díly stojí.
  const [w0, w1] = vertices(placements.findIndex((pl) => pl.druh === 'vykop'));
  for (let v = 3 * w0; v < 3 * w1; v++) assert.equal(p[v], rest[v]);
  // Odjezd a návrat: nově složená síť drží posunuté díly.
  view.update({ x: x + 400, y: near.y, z }, 'high');
  view.update(near, 'high');
  p = position();
  assert.ok(p[3 * c0] >= c.x + 2.49);
  // Další den ve 4:00 je vše zpátky.
  registry.repairDue(28 * 3600);
  view.update(near, 'high', new Set([index]));
  assert.deepEqual(Array.from(position()), Array.from(rest));
  assert.ok(face.position.distanceTo(faceRest) < 1e-6);
  view.dispose();
});

test('E146 – lopaty dělníků: v síti místa, bez lopaty stažené do bodu, zápis bez nového skládání', async (t) => {
  const { world, layouts } = await setup(t);
  const index = layouts.findIndex((layout) => layout.site.id === 'lochotin');
  const view = new RoadworksView(new THREE.Scene(), world, layouts, { params: params(''), quality: 'high' });
  const { x, z } = layouts[index].site;
  const y = world.heightAt(x, z);
  view.update({ x: x + 12, y: y + 1.7, z }, 'high');
  const entry = view.active.find((e) => e.index === index);
  const per = roadworksPropTriangles('lopata') * 3;
  assert.equal(entry.shovelCount, 3 * per);
  const position = view.mesh.geometry.getAttribute('position');
  const vertex = (v) => [0, 1, 2].map((k) => position.array[v * 3 + k]);
  // bez lopaty: všechny vrcholy v jednom bodě (střed místa), nic se nekreslí
  for (let v = entry.shovelStart; v < entry.shovelStart + entry.shovelCount; v++)
    assert.deepEqual(vertex(v), vertex(entry.shovelStart));
  const rebuilds = view.stats.rebuilds;
  const matrix = new THREE.Matrix4().makeTranslation(x + 1, y + 1.2, z);
  view.setShovel(index, 1, matrix);
  view.setShovel(index, 7, matrix); // neexistující dělník se ignoruje
  assert.equal(view.update({ x: x + 12, y: y + 1.7, z }, 'high'), true);
  assert.equal(view.stats.rebuilds, rebuilds, 'síť se znovu neskládá');
  assert.equal(view.stats.shovelWrites, 1);
  // rukojeť (počátek lopaty) v matici, list 1,456 m pod ní
  const second = Array.from({ length: per }, (_, k) => vertex(entry.shovelStart + per + k));
  const ys = second.map((p) => p[1]);
  assert.ok(Math.max(...ys) <= y + 1.2 + 0.0141 && Math.min(...ys) >= y + 1.2 - 1.4561);
  assert.ok(second.every((p) => Math.abs(p[0] - x - 1) < 0.2 && Math.abs(p[2] - z) < 0.2));
  // stejná matice znovu nic nepřepíše; po přestavbě sítě lopata zůstane
  view.setShovel(index, 1, matrix);
  assert.equal(view.update({ x: x + 12, y: y + 1.7, z }, 'high'), false);
  view.update({ x: x + 100, y: y + 1.7, z }, 'high');
  view.update({ x: x + 12, y: y + 1.7, z }, 'high');
  const again = view.active.find((e) => e.index === index);
  assert.deepEqual(
    Array.from({ length: per }, (_, k) =>
      [0, 1, 2].map((c) => view.mesh.geometry.getAttribute('position').array[(again.shovelStart + per + k) * 3 + c]),
    ),
    second,
  );
  view.setShovel(index, 1, null);
  view.update({ x: x + 12, y: y + 1.7, z }, 'high');
  const pos = view.mesh.geometry.getAttribute('position').array;
  for (let v = again.shovelStart + per; v < again.shovelStart + 2 * per; v++)
    assert.deepEqual(
      [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]],
      [pos[again.shovelStart * 3], pos[again.shovelStart * 3 + 1], pos[again.shovelStart * 3 + 2]],
    );
  view.dispose();
});
