import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advanceOccluder, CameraOcclusionQuery, findCameraOccluders } from '../src/game/camera-occlusion.js';
import { buildingMethods } from '../src/world/world-buildings.js';

const point = (x, y, z = 5) => ({ x, y, z });
function world() {
  return {
    minX: 0,
    minZ: 0,
    gcols: 1,
    grows: 1,
    bCellStart: [0, 2],
    bCellItems: [0, 1],
    bMinX: [3, 10],
    bMaxX: [8, 15],
    bMinZ: [1, 1],
    bMaxZ: [9, 9],
    bBase: [0, 3],
    bTop: [6, 9],
    b: { bRing: [0, 2, 3], ringStart: [0, 4, 8, 12] },
    bvx: [3, 8, 8, 3, 4, 7, 7, 4, 10, 15, 15, 10],
    bvz: [1, 1, 9, 9, 4, 4, 6, 6, 1, 1, 9, 9],
    _pointInBuilding: buildingMethods._pointInBuilding,
    bridgeGrid: new Map([[0, [0]]]),
    bridgeSeg: [19, 3, 6, 19, 9, 8, 3, 0],
    bridgeRoads: [37],
    bridgeEndWidths: new Map(),
  };
}

test('šikmý pohled protne dva domy v jejich výšce', () => {
  assert.deepEqual([...findCameraOccluders(world(), point(0, 1), point(16, 8)).keys()], ['b:0', 'b:1']);
  assert.equal(findCameraOccluders(world(), point(0, 10), point(16, 30)).size, 0);
  assert.equal(findCameraOccluders(world(), point(5, 1), point(6, 18)).size, 0);
  assert.equal(findCameraOccluders(world(), point(12, 0), point(12, 2)).size, 0);
});

test('mostovka zakrývá hráče pod sebou, pohled nad vozovkou je volný', () => {
  const w = world();
  const hit = findCameraOccluders(w, point(19, 0), point(21, 20)).get('r:37');
  assert.ok(Math.abs(hit.y - 20 / 3) < 0.001);
  assert.equal(findCameraOccluders(w, point(19, 7.5), point(21, 22)).size, 0);
  w.bridgeRoads = [];
  assert.ok(findCameraOccluders(w, point(19, 0), point(21, 20)).has(null));
});

test('kamera drží nejbližší průnik každé mostovky a mezi pohledy sdílí pracovní body', () => {
  const w = world();
  w.bridgeSeg = [14, 8, 4, 6, 12].flatMap((y) => [19, 3, y, 19, 9, y, 3, 0]);
  w.bridgeGrid.set(0, [0, 8, 16, 24, 32, 8]);
  w.bridgeRoads = [37, 37, undefined, undefined, 37];
  w.bridgeRails = [undefined, undefined, 37];
  const query = new CameraOcclusionQuery();
  const start = point(19, 0);
  const end = point(21, 20);
  const hits = query.find(w, start, end);
  assert.deepEqual([...hits.keys()], ['r:37', 'l:37', null]);
  const points = [...hits.values()];
  assert.deepEqual(
    points.map((p) => p.y),
    [8, 4, 6],
  );
  assert.equal(new Set(points).size, 3);

  const snapshot = findCameraOccluders(w, start, end);
  assert.deepEqual(query.find(w, point(19, 21), point(21, 30)), new Map());
  assert.equal(query.find(w, start, point(19, 20)), hits);
  for (const [i, [id, hit]] of [...hits].entries()) {
    assert.equal(hit, points[i]);
    assert.equal(hit.x, 19);
    assert.ok(snapshot.get(id).x > 19);
  }
});

test('po vyčerpání značek kamera znovu najde i již navštívený dům a most', () => {
  const w = world();
  const query = new CameraOcclusionQuery();
  const start = point(0, 0);
  const end = point(21, 7);
  const expected = findCameraOccluders(w, start, end);
  assert.deepEqual([...expected.keys()], ['b:0', 'b:1', 'r:37']);
  assert.deepEqual(query.find(w, start, end), expected);
  query.visit = 65535;
  assert.deepEqual(query.find(w, start, end), expected);
});

test('na hraně střechy se krytí krátce podrží a potom plynule obnoví', () => {
  const state = { hold: 0, amount: 0 };
  advanceOccluder(state, true, 0.1);
  assert.ok(state.amount > 0 && state.amount < 1);
  const faded = state.amount;
  advanceOccluder(state, false, 0.08);
  assert.equal(state.amount, faded);
  advanceOccluder(state, false, 0.1);
  assert.ok(state.amount > 0 && state.amount < faded);
  advanceOccluder(state, false, 0.3);
  assert.equal(state.amount, 0);
});
