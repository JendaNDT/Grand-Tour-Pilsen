// Vrak (E141): auto se zdravím 0 % nejdřív hustě kouří, po 8 s začne hořet, hoří 45 s a karoserie
// přitom zčerná, pak minutu doutná. Nevybuchne: požár po nehodě je vzácný (asi jedna nehoda z tisíce)
// a auta při něm obvykle jen shoří.
import { breakAllGlass } from './damage.js';

export const WRECK = Object.freeze({ smoke: 8, fire: 45, smoulder: 60 });

/** Fáze vraku podle sekund od zničení: 'smoke', 'fire', 'smoulder' nebo 'cold'. */
export function wreckPhase(burn) {
  if (burn < WRECK.smoke) return 'smoke';
  if (burn < WRECK.smoke + WRECK.fire) return 'fire';
  if (burn < WRECK.smoke + WRECK.fire + WRECK.smoulder) return 'smoulder';
  return 'cold';
}

/** Jak moc je karoserie ohořelá (0 až 1): roste po celou dobu hoření. */
export function charLevel(burn) {
  return Math.min(1, Math.max(0, (burn - WRECK.smoke) / WRECK.fire));
}

/** Sekundy od zničení odpovídající uložené ohořelosti (obnovení uložené hry). */
export function burnForChar(level) {
  return level > 0 ? WRECK.smoke + level * WRECK.fire : 0;
}

/** Fáze vraku daného auta, nebo null, když auto není vrak. */
export function carWreckPhase(car) {
  return (car.health ?? 100) > 0 || car.burn === undefined ? null : wreckPhase(car.burn);
}

/**
 * Posune vrak o dt sekund. Auto pod vodou nehoří. Vrak z uložené hry naváže podle ohořelosti.
 * Vrátí true v kroku, kdy auto začne hořet: oheň rozbije všechna okna a hra hráče upozorní.
 */
export function advanceWreck(car, dt) {
  if ((car.health ?? 100) > 0 || car.floodTime) return false;
  const start = car.burn ?? burnForChar(car.damage?.burn ?? 0);
  car.burn = start + dt;
  const level = charLevel(car.burn);
  if (level > 0) {
    car.damage ??= {};
    car.damage.burn = Math.max(car.damage.burn ?? 0, level);
  }
  const ignited = start < WRECK.smoke && car.burn >= WRECK.smoke;
  if (ignited) breakAllGlass(car);
  return ignited;
}
