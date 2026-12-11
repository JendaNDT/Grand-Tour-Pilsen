// Zvuky ničení (E142): kdy a jak silně zazní rozbité okno, dopad odpadlého dílu a oheň vraku.
// Čisté funkce bez Web Audio, nahrávky jsou v balíku `niceni`.
import { WRECK } from '../entities/wreck.js';

// Rozbití všech oken najednou (vzplanutí, silný náraz) zahraje jeden zvuk skla, ne deset.
export const GLASS_GAP = 0.25;

export function glassAllowed(last, now, gap = GLASS_GAP) {
  return !(now - last < gap);
}

/** Síla zvuku rozbitého okna 0,4–1 podle počtu střepů, které hra vysype (6 až 24). */
export function glassStrength(count) {
  const n = Number.isFinite(count) ? count : 6;
  return Math.min(1, Math.max(0.4, 0.4 + ((n - 6) / 18) * 0.6));
}

// Dopad úlomku: padá aspoň 1,5 m/s a svislá rychlost se v jednom kroku prudce změní (náraz o zem).
// Volný pád ubere za krok 1/60 s jen 0,16 m/s, za snímek při 30 FPS 0,33 m/s. Každý díl zazní nejvýš
// třikrát (dopad a dva odskoky), mezi zvuky je aspoň čtvrt sekundy.
export const LANDING = Object.freeze({ min: 1.5, jump: 1.5, gap: 0.25, max: 3, small: 0.5 });

/** Rychlost dopadu v m/s, nebo 0, když úlomek nedopadl. */
export function landingSpeed(previousVy, vy) {
  if (!(previousVy < -LANDING.min) || !(vy - previousVy >= LANDING.jump)) return 0;
  return -previousVy;
}

/**
 * Síla zvuku dopadu 0–1. Malý díl (zrcátko, menší než 0,5 m) zní slabě, velký (nárazník, kapota,
 * dveře, kolo) silně; pomalý dopad velkého dílu zní jako malý.
 */
export function landingStrength(speed, size) {
  const k = Math.min(1, Math.max(0, speed) / 5);
  return size < LANDING.small ? 0.04 + 0.24 * k : 0.35 + 0.65 * k;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Hlasitost ohně vraku 0–1 podle sekund od zničení (wreck.js): při kouři je ticho, oheň se za 2 s
 * rozhoří, posledních 10 s hoření slábne na 40 % a při doutnání tichne do nuly.
 */
export function fireLevel(burn) {
  const t = burn - WRECK.smoke;
  if (!(t >= 0)) return 0;
  if (t < WRECK.fire) return Math.min(1, 0.4 + (0.6 * t) / 2) * (1 - 0.6 * smooth(WRECK.fire - 10, WRECK.fire, t));
  const left = 1 - (t - WRECK.fire) / WRECK.smoulder;
  return left > 0 ? 0.4 * left : 0;
}
