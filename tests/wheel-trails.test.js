import assert from 'node:assert/strict';
import test from 'node:test';
import { puddleAt } from '../src/world/puddles.js';
import { wheelTrail } from '../src/fx/wheel-trails.js';
import { RC } from '../src/config.js';

test('prach vzniká na suché polní cestě a v trávě, odstřik na mokré rovině uvnitř kaluže', () => {
  const road = { road: 0, dist: 0 },
    world = {
      r: { cls: [RC.TRACK], w: [6] },
      heightAt: () => 2,
      isSoft: () => true,
      isWater: () => false,
      nearestRoad: () => road,
    };
  assert.equal(wheelTrail(world, 6, 0, 2, 0), 'dust');
  assert.equal(wheelTrail(world, 6, 0, 2, 1), null);
  world.r.cls[0] = RC.PRIMARY;
  assert.ok(puddleAt(6, 0, 1) > 0.5);
  assert.equal(wheelTrail(world, 6, 0, 2, 1), 'spray');
  assert.equal(wheelTrail(world, 6, 0, 2, 0), null);
  assert.equal(wheelTrail(world, -6, 0, 2, 1), null);
  world.heightAt = (x) => 2 + x * 0.2;
  assert.equal(wheelTrail(world, 6, 0, 2, 1), null);
  world.nearestRoad = () => null;
  assert.equal(wheelTrail(world, 6, 0, 2, 0), 'dust');
  world.isWater = () => true;
  assert.equal(wheelTrail(world, 6, 0, 2, 0), null);
});

test('kolo ve smyku kouří jen na suché pevné vozovce (E148)', () => {
  const world = {
    r: { cls: [RC.PRIMARY], w: [6] },
    heightAt: () => 2,
    isSoft: () => false,
    isWater: () => false,
    nearestRoad: () => ({ road: 0, dist: 0 }),
  };
  assert.equal(wheelTrail(world, -6, 0, 2, 0, {}, true), 'tireSmoke');
  assert.equal(wheelTrail(world, -6, 0, 2, 0, {}, false), null, 'bez smyku se nekouří');
  assert.equal(wheelTrail(world, -6, 0, 2, 1, {}, true), null, 'na mokru guma nekouří');
  world.r.cls[0] = RC.TRACK;
  assert.equal(wheelTrail(world, -6, 0, 2, 0, {}, true), 'dust', 'na polní cestě se práší');
});
