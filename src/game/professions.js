// Profese z Rocketboxu ve hře (E145, krok 7): stažení modelu profesí po startu, instalace a ukázka
// ?profese=ukazka (všechny profese a pošťák s pošťačkou v řadě před hrdinou, jen ladění a kontrola autora).
// S ?profese=0, ?postava=stylizovana|puvodni, ?modely=0 a bez modelu MakeHuman se nic nestahuje.
import { loadProfessionModel } from '../data.js';
import { PROFESSIONS, PROFESSION_ROLES, showcaseLayout } from '../entities/character-profession.js';
import {
  addCharacterMesh,
  characterModelMhActive,
  installProfessionModel,
  makePostaMesh,
  makeProfessionMesh,
  policeTunings,
  poseCharacter,
  professionModeActive,
  professionTuning,
  removeCharacterMesh,
} from '../entities/models.js';
import { warmDriverFits } from '../entities/transit-drivers.js';
import { setTransitDrivers } from '../entities/transit-models.js';

/**
 * Začne stahovat model profesí (nečeká na něj). Stav je v game.professions: mode, state ('vypnuto',
 * 'nacita', 'pripraveno', 'chyba'), showcase (sítě ukázky) a ready (Promise<boolean>).
 */
export function startProfessions(game, { load = loadProfessionModel, mode = professionModeActive() } = {}) {
  const state = { mode, state: 'vypnuto', showcase: [], ready: null };
  game.professions = state;
  if (mode === 'vypnuto' || !characterModelMhActive()) {
    setTransitDrivers(false);
    state.ready = Promise.resolve(false);
    return state.ready;
  }
  state.state = 'nacita';
  state.ready = load().then((model) => {
    const ok = installProfessionModel(model);
    state.state = ok ? 'pripraveno' : 'chyba';
    if (ok && mode === 'ukazka') state.showcase = buildShowcase(game);
    if (ok) warmArrestPoses(game);
    if (ok) warmShovelPoses(game);
    // řidiči MHD (E147): posazení se spočítají dopředu; bez profesí zůstane sklo kabiny neprůhledné
    if (ok) warmDriverFits();
    else setTransitDrivers(false);
    return ok;
  });
  return state.ready;
}

/**
 * Pózy zatčení (E145) hrdiny a policistů se počítají až při prvním čtení (IK, 3–7 ms na postavu).
 * Spočítá je po jedné v dalších úlohách (defer), aby scéna zatčení neztratila snímek. Vrací počet.
 */
export function warmArrestPoses(game, defer = (next) => setTimeout(next, 0)) {
  const tunings = [game.player?.mesh?.userData.geo?.tuning, ...policeTunings()].filter((t) => t && 'arrest' in t);
  let i = 0;
  const next = () => {
    if (i >= tunings.length) return;
    void tunings[i++].arrest;
    defer(next);
  };
  defer(next);
  return tunings.length;
}

/**
 * Pózy s lopatou dělníků (E146) se počítají po kouscích (jedna klíčová póza asi 7 ms) v dalších úlohách,
 * jen když hra má pracovní místa. Dělníci přijdou až s hotovými pózami. Vrací počet dělníků.
 */
export function warmShovelPoses(game, defer = (next) => setTimeout(next, 0)) {
  if (!game.roadworksLayouts?.length) return 0;
  const tunings = PROFESSION_ROLES.delnik.map((id) => professionTuning(id)).filter(Boolean);
  let i = 0;
  const next = () => {
    while (i < tunings.length && tunings[i].prepareShovel()) i++;
    if (i < tunings.length) defer(next);
  };
  defer(next);
  return tunings.length;
}

/** Postaví ukázku: profese podle PROFESSIONS, pak pošťák a pošťačka, 4 m před hrdinou čelem k němu. */
export function buildShowcase(game) {
  const meshes = [...PROFESSIONS.map((id) => makeProfessionMesh(id)), makePostaMesh(0), makePostaMesh(1)].filter(
    Boolean,
  );
  const { x, z, yaw } = game.player;
  const world = game.world;
  showcaseLayout(x, z, yaw, meshes.length).forEach((place, i) => {
    const mesh = meshes[i];
    const y = world.walkY(place.x, place.z, world.heightAt(place.x, place.z) + 1);
    mesh.position.set(place.x, y, place.z);
    mesh.rotation.y = place.yaw;
    poseCharacter(mesh, { speed: 0, phase: 0, time: 0, idle: 0, grounded: true, calm: 1, seed: i });
    game.scene.add(mesh);
    addCharacterMesh(mesh);
  });
  return meshes;
}

/** Odstraní ukázku ze scény a z výběru úrovní. */
export function removeShowcase(game) {
  for (const mesh of game.professions?.showcase ?? []) {
    removeCharacterMesh(mesh);
    mesh.removeFromParent();
    mesh.skeleton.dispose();
  }
  if (game.professions) game.professions.showcase = [];
}
