import assert from 'node:assert/strict';
import test from 'node:test';
import { RC } from '../src/config.js';
import { GROUND } from '../src/physics/tires.js';
import { wheelGround } from '../src/game/wheel-ground.js';
import { ROAD_SURFACE } from '../src/world/road-surfaces.js';

const world = (cls, surface, dist = 0, soft = true) => ({
  r: { cls: [cls], w: [6] },
  roadSurface: () => surface,
  isSoft: () => soft,
  nearestRoad: () => ({ road: 0, dist }),
});

test('povrch pod koly odpovídá mapě a každý má svoje jízdní vlastnosti', () => {
  assert.equal(wheelGround(world(RC.PRIMARY, 0), 900, 900), 'asfalt');
  assert.equal(wheelGround(world(RC.RESIDENTIAL, ROAD_SURFACE.kostky), 900, 900), 'kostky');
  assert.equal(wheelGround(world(RC.TRACK, 0), 900, 900), 'sterk');
  assert.equal(wheelGround(world(RC.PRIMARY, 0, 20), 900, 900), 'trava');
  assert.equal(wheelGround(world(RC.PRIMARY, 0, 20, false), 900, 900), 'dlazba');
  assert.equal(wheelGround(world(RC.PRIMARY, 0), 0, 40), 'dlazba', 'náměstí Republiky');
  for (const code of Object.values(ROAD_SURFACE))
    assert.ok(GROUND[wheelGround(world(RC.PRIMARY, code), 900, 900)], 'povrch ' + code);
});
