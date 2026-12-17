// Zapnutí pracovních míst při startu hry (E146). S ?prace=0 nevznikne nic: žádné rozložení, vybavení,
// díry v trávě, překážky ani tělesa, takže hra je stejná jako v E145.
import { RoadworksBodies, roadworksFixtures } from '../physics/roadworks-bodies.js';
import { RoadworksView, roadworksGrassHoles } from '../world/roadworks-view.js';
import { ROADWORKS_SITES, roadworksLayout, roadworksMode } from './roadworks-sites.js';

/**
 * Nastaví game.roadworksMode, roadworksLayouts, roadworksView a roadworksBodies. params jsou parametry
 * adresy (get), quality název předvolby. Vrací tělesa pro TileColliders (null s ?prace=0).
 */
export function initRoadworks(game, physics, params, quality) {
  game.roadworksMode = roadworksMode((name) => params.get(name));
  game.roadworksLayouts =
    game.roadworksMode === 'vypnuto' ? [] : ROADWORKS_SITES.map((site) => roadworksLayout(site, game.world));
  game.roadworksView = null;
  game.roadworksBodies = null;
  if (!game.roadworksLayouts.length) return null;
  game.world.grassHoles = roadworksGrassHoles(game.roadworksLayouts);
  game.roadworksView = new RoadworksView(game.scene, game.world, game.roadworksLayouts, { params, quality });
  // Kužely, zábrany a tabule jsou tělesa jako dočasné uzavírky.
  const { fixtures, obstacles } = roadworksFixtures(game.world, game.roadworksLayouts, game.roadworksView.placements);
  game.roadworksBodies = new RoadworksBodies(physics, game.world, fixtures, obstacles);
  return game.roadworksBodies;
}
