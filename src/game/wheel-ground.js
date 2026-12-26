// Povrch pod koly hráčova auta pro fyziku jízdy (E148): klíč do GROUND v src/physics/tires.js.
import { pathSurfaceCode } from '../world/path-field.js';
import { ROAD_SURFACE } from '../world/road-surfaces.js';
import { onSquarePaving } from '../world/start-area.js';

const KEYS = new Map([
  [ROAD_SURFACE.asfalt, 'asfalt'],
  [ROAD_SURFACE.beton, 'asfalt'],
  [ROAD_SURFACE.drevo, 'dlazba'],
  [ROAD_SURFACE.dlazba, 'dlazba'],
  [ROAD_SURFACE.kostky, 'kostky'],
  [ROAD_SURFACE.sterk, 'sterk'],
  [ROAD_SURFACE.zpevneny, 'sterk'],
  [ROAD_SURFACE.nezpevneny, 'hlina'],
  [ROAD_SURFACE.hlina, 'hlina'],
  [ROAD_SURFACE.pisek, 'hlina'],
  [ROAD_SURFACE.trava, 'trava'],
]);

/** Dlažba náměstí, povrch silnice nebo cesty z OpenStreetMap, jinak tráva nebo zpevněná plocha. */
export function wheelGround(world, x, z, out = {}) {
  if (onSquarePaving(x, z)) return 'dlazba';
  const near = world.nearestRoad(x, z, 14, 99, 0, out);
  if (near && near.dist <= world.r.w[near.road] / 2 + 0.5)
    return KEYS.get(pathSurfaceCode(world, near.road)) ?? 'asfalt';
  return world.isSoft(x, z) ? 'trava' : 'dlazba';
}
