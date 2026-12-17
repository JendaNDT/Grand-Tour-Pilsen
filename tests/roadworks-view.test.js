// Pracovní místa (E146, krok 3): vykreslení vybavení, dosah podle předvolby a přírůstek volání.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { PROFILES } from '../src/game/graphics-quality.js';
import { ROADWORKS_SITES, roadworksLayout, roadworksMode } from '../src/game/roadworks-sites.js';
import { ROADWORKS_FAR, TABULE, ZABRANA, roadworksPropTriangles } from '../src/world/roadworks-props.js';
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
    // Rozložení velkého místa u silnice: výkop, hlína, 6 zábran, 6 kuželů, tabule a 2 světla.
    const expected =
      ['vykop', 'hlina', 'tabule'].reduce((sum, kind) => sum + roadworksPropTriangles(kind), 0) -
      TABULE.stitTrojuhelniku +
      6 * roadworksPropTriangles('zabrana') +
      6 * roadworksPropTriangles('kuzel') +
      2 * roadworksPropTriangles('svetlo');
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
  view.update(camera, 'ultra');
  assert.equal(view.mesh.castShadow, true);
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
