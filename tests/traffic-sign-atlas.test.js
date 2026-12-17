import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrafficMeshes, trafficFragment } from '../src/world/traffic-meshes.js';
import { trafficFurniture } from '../src/world/traffic-furniture.js';

function entries(signs = [], heads = [], posts = []) {
  const fixtures = (items, type) =>
    items.map((item, i) => ({
      ...item,
      x: i * 4,
      z: 0,
      tx: 0,
      tz: 1,
      breakableId: type + '/' + i,
    }));
  return { signs: fixtures(signs, 'sign'), heads: fixtures(heads, 'signal'), posts: fixtures(posts, 'post') };
}

function worldWith(tiles) {
  const visuals = new Set();
  return {
    groundY: () => 0,
    traffic: { chunks: new Map(tiles.entries()), light: () => 'green' },
    breakables: { damaged: new Map(), attach: (v) => visuals.add(v), detach: (v) => visuals.delete(v), visuals },
  };
}

function canvasForTest(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const labels = [];
  const noop = () => {};
  const context = {
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    fill: noop,
    // Tabule A15 pracovních míst (E146) kreslí piktogram čarami.
    stroke: noop,
    save: noop,
    restore: noop,
    translate: noop,
    fillText: (text) => labels.push(text),
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: (tag) => {
        assert.equal(tag, 'canvas');
        return { getContext: () => context };
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  return labels;
}

test('značky dlaždice sdílejí atlas a vlastní číslice má i uvolněný štít', (t) => {
  const labels = canvasForTest(t);
  const a = entries([{ kind: 'stop' }, { kind: 'speed', speed: 30 }, { kind: 'yield' }, { kind: 'speed', speed: 30 }]);
  const b = entries([
    { kind: 'speed', speed: 110 },
    { kind: 'speed', speed: 30 },
  ]);
  const world = worldWith([a, b]);
  const first = buildTrafficMeshes(world, a);
  const second = buildTrafficMeshes(world, b);
  const [faces, poles] = first.group.children;
  const [other] = second.group.children;
  assert.equal(first.group.children.length, 2);
  assert.equal(faces.count, 4);
  assert.equal(faces.material, other.material);
  assert.deepEqual(labels, ['STOP', '30', '110']);
  const offsets = faces.geometry.getAttribute('signOffset');
  const at = (attr, i) => [attr.getX(i), attr.getY(i)];
  assert.ok(offsets.isInstancedBufferAttribute);
  assert.equal(new Set([0, 1, 2].map((i) => at(offsets, i).join(','))).size, 3);
  assert.deepEqual(at(offsets, 1), at(offsets, 3));
  assert.deepEqual(at(offsets, 1), at(other.geometry.attributes.signOffset, 1));
  assert.notDeepEqual(at(offsets, 1), at(other.geometry.attributes.signOffset, 0));
  const fixture = trafficFurniture(world, b.signs[0], 'sign');
  const fragment = trafficFragment(world, fixture, 'panel');
  assert.equal(fragment.material, faces.material);
  for (let i = 0; i < 4; i++)
    assert.deepEqual(at(fragment.geometry.attributes.signOffset, i), at(other.geometry.attributes.signOffset, 0));
  const disposed = [];
  for (const [name, resource] of Object.entries({
    faces,
    poles,
    geometry: faces.geometry,
    other,
    sharedPole: poles.geometry,
    material: faces.material,
    texture: faces.material.map,
    fragment: fragment.geometry,
  })) {
    const record = () => disposed.push(name);
    resource.addEventListener('dispose', record);
    t.after(() => resource.removeEventListener('dispose', record));
  }
  first.dispose();
  assert.deepEqual(disposed.sort(), ['faces', 'geometry', 'poles']);
  assert.equal(world.breakables.visuals.size, 2);
  second.dispose();
  assert.equal(world.breakables.visuals.size, 0);
});

test('dlaždice bez značek nepotřebuje atlas a uvolní jen své sloupky a světla', (t) => {
  for (const [tile, counts] of [
    [entries(), []],
    [entries([], [], [{}]), [1]],
    [entries([], [{ kind: 'pedestrian' }, { kind: 'signal' }]), [4, 5]],
  ]) {
    const world = worldWith([tile]);
    const built = buildTrafficMeshes(world, tile);
    assert.deepEqual(
      built.group.children.map((mesh) => mesh.count),
      counts,
    );
    const released = [];
    for (const mesh of built.group.children) {
      mesh.instanceMatrix.addEventListener('dispose', () => released.push(mesh.count));
      const shared = mesh.geometry;
      const unexpected = () => assert.fail('Geometrie se sdílí mezi dlaždicemi.');
      shared.addEventListener('dispose', unexpected);
      t.after(() => shared.removeEventListener('dispose', unexpected));
    }
    built.dispose();
    assert.deepEqual(released, counts);
    assert.equal(world.breakables.visuals.size, 0);
  }
});
