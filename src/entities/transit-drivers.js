// Řidiči MHD ve vozech (E147, krok 4): napojení pravidel z game/transit-drivers.js na TransitManager.
// Řidič je postava profese (ridic, ridicka) posazená na stanoviště prvního článku čelem vpřed (driveFit).
// Je to dítě sítě článku, takže jede s vozem, nepočítá se do chodců, nevrhá stín a náraz ho nepohne.
// Bez modelu profesí, bez modelu MHD a s ?ridici=0 nejsou řidiči žádní.
import { chooseDrivers, driverProfession, DRIVER_IDS } from '../game/transit-drivers.js';
import { QUALITY } from '../config.js';
import { doorGlance } from './character-pose.js';
import { driveFit } from './character-skeleton.js';
import {
  makeProfessionMesh,
  poseCharacter,
  professionSkeletonOf,
  professionsActive,
  releaseCharacterMesh,
  setCharacterLevel,
} from './models.js';
import { transitCabs } from './transit-model.js';
import { installedTransitModel, transitDriversOn } from './transit-models.js';

/** Vozy, které mají kabinu s řidičem (první článek soupravy). */
export const DRIVER_VEHICLES = Object.freeze(['tram-predni', 'tatra', 'bus', 'trolejbus']);

// Posazení postavy id do kabiny vozu name: driveFit trvá 3–30 ms, proto se počítá jednou a pamatuje.
// Klíčem je model MHD (po výměně modelu se počítá znovu).
const fitCache = new WeakMap();

function cabOf(model, name) {
  return transitCabs(model, name).find((cab) => cab.ridic) ?? null;
}

/** Je posazení postavy id ve voze name už spočítané? */
export function driverFitReady(id, name) {
  const model = installedTransitModel();
  return !!model && (fitCache.get(model)?.has(`${id}/${name}`) ?? false);
}

/**
 * Posazení řidiče id ve voze name (driveFit), nebo null, když vůz nemá kabinu s řidičem, chybí model
 * MHD nebo profesí. Spočítá se při prvním volání.
 */
export function driverFit(id, name) {
  const model = installedTransitModel();
  const kostra = professionSkeletonOf(id);
  if (!model || !kostra) return null;
  let fits = fitCache.get(model);
  if (!fits) fitCache.set(model, (fits = new Map()));
  const key = `${id}/${name}`;
  if (!fits.has(key)) {
    const cab = cabOf(model, name);
    fits.set(key, cab ? driveFit(kostra, cab) : null);
  }
  return fits.get(key);
}

/**
 * Spočítá posazení obou řidičů ve všech vozech po jednom v dalších úlohách (defer), aby žádný snímek
 * nečekal. Vrací počet posazení, která se budou počítat.
 */
export function warmDriverFits(defer = (next) => setTimeout(next, 0)) {
  if (!transitDriversOn() || !installedTransitModel() || !professionsActive()) return 0;
  const jobs = DRIVER_IDS.flatMap((id) => DRIVER_VEHICLES.map((name) => [id, name]));
  let i = 0;
  const next = () => {
    if (i >= jobs.length) return;
    driverFit(...jobs[i++]);
    defer(next);
  };
  defer(next);
  return jobs.length;
}

export class TransitDrivers {
  constructor(manager) {
    this.m = manager;
    /** Řidiči podle vozu: { mesh, id, name, fit, level, glance }. */
    this.drivers = new Map();
    this.pool = new Map(DRIVER_IDS.map((id) => [id, []]));
    this.list = [];
    this.candidates = [];
    this.levels = [];
    this.seen = new Set();
    /** Měření pro ladění a testy: počet řidičů a počty po úrovních. */
    this.stats = { count: 0, L0: 0, L1: 0, L2: 0 };
  }

  /**
   * Vybere řidiče a nastaví jejich úroveň a pózu. camera = { x, z } (poloha kamery), dt v sekundách.
   * Posazení, které ještě není spočítané, se spočítá nejvýš jedno za snímek.
   */
  update(dt, camera) {
    const game = this.m.game;
    const model = installedTransitModel();
    if (!transitDriversOn() || !model || !professionsActive()) {
      this.clear();
      return;
    }
    const list = this.list,
      candidates = this.candidates;
    list.length = 0;
    let budget = 1;
    for (const v of this.m.vehicles) {
      const state = v.visible ? v.meshes?.[0]?.userData.transitModel : null;
      if (!state || !DRIVER_VEHICLES.includes(state.name)) continue;
      const id = driverProfession(v.event.trip.id);
      if (!driverFitReady(id, state.name)) {
        if (budget <= 0) continue;
        budget--;
      }
      const fit = driverFit(id, state.name);
      if (!fit) continue;
      const mesh = v.meshes[0];
      const index = list.length;
      list.push({ v, id, name: state.name, fit });
      const c = (candidates[index] ??= { distance: 0, full: false, riding: false, manual: false });
      c.distance = Math.hypot(mesh.position.x - camera.x, mesh.position.z - camera.z);
      c.full = state.level === 'plna';
      c.riding = game?.ride === v;
      c.manual = game?.shifts?.active?.vehicle === v;
    }
    candidates.length = list.length;
    chooseDrivers(candidates, QUALITY.name, this.levels);
    const seen = this.seen;
    seen.clear();
    const stats = this.stats;
    stats.count = stats.L0 = stats.L1 = stats.L2 = 0;
    for (let i = 0; i < list.length; i++) {
      const level = this.levels[i];
      if (!level) continue;
      const { v, id, name, fit } = list[i];
      seen.add(v);
      let driver = this.drivers.get(v);
      if (driver && (driver.id !== id || driver.name !== name)) {
        this.release(v);
        driver = null;
      }
      if (!driver) {
        driver = this._seat(v, id, name, fit);
        if (!driver) continue;
      }
      if (driver.level !== level) {
        driver.level = setCharacterLevel(driver.mesh, level) ?? level;
        driver.mesh.castShadow = false;
      }
      const glance = doorGlance(driver.glance, !!v.doorsOpen, dt);
      if (glance !== driver.glance || driver.posed !== true) {
        driver.glance = glance;
        driver.posed = true;
        poseCharacter(driver.mesh, { rizeni: fit, dvere: glance, speed: 0, time: 0 });
      }
      stats.count++;
      stats[driver.level] = (stats[driver.level] ?? 0) + 1;
    }
    for (const v of this.drivers.keys()) if (!seen.has(v)) this.release(v);
  }

  _seat(v, id, name, fit) {
    const mesh = this.pool.get(id)?.pop() ?? makeProfessionMesh(id);
    if (!mesh) return null;
    mesh.position.set(fit.offset[0], fit.offset[1], fit.offset[2]);
    mesh.rotation.set(0, fit.yaw, 0);
    mesh.castShadow = false;
    mesh.name = 'ridic';
    v.meshes[0].add(mesh);
    const driver = { mesh, id, name, fit, level: null, glance: v.doorsOpen ? 1 : 0, posed: false };
    this.drivers.set(v, driver);
    return driver;
  }

  /** Vystoupí řidič vozu v (vůz zmizel nebo už řidiče nemá); síť se vrátí do zásoby. */
  release(v) {
    const driver = this.drivers.get(v);
    if (!driver) return;
    this.drivers.delete(v);
    driver.mesh.removeFromParent();
    releaseCharacterMesh(driver.mesh);
    this.pool.get(driver.id)?.push(driver.mesh);
  }

  /** Odstraní všechny řidiče (přepínač, chybějící model). */
  clear() {
    for (const v of [...this.drivers.keys()]) this.release(v);
    this.stats.count = this.stats.L0 = this.stats.L1 = this.stats.L2 = 0;
  }

  /** Řidič vozu v (síť a stav), nebo null. */
  driverOf(v) {
    return this.drivers.get(v) ?? null;
  }
}
