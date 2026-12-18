// Pošťák a pošťačka (E147, krok 6) jako čisté funkce: kdy chodí, kolik jich smí být mezi chodci,
// podoba podle dne, kde smí chodit, hledání domu u chodníku a doručování. Napojení na chodce je
// v entities/post-walker.js (stejně jako policisté v entities/police-walkers.js a dělníci
// v entities/roadworks-crew.js).
import { weekday } from './clock.js';
import { SQUARE_CENTER } from './roadworks-sites.js';
import { POSTA_VARIANTS } from '../entities/character-mh.js';

/** Pošťák chodí v pondělí až pátek 8:00–12:00 (hodiny herního dne). */
export const POST_HOURS = Object.freeze([8, 12]);
/** Nejvýš jeden pošťák nebo pošťačka najednou, ve všech předvolbách. */
export const POST_CAP = 1;
/** Po zmizení přijde další nejdřív za POST_PAUSE sekund herního času (2 minuty). */
export const POST_PAUSE = 120;
/** Vzniká a mizí jako chodec 30–170 m od hráče, nikdy blíž než POST_SQUARE_GAP od středu náměstí. */
export const POST_SPAWN = Object.freeze([30, 170]);
export const POST_SQUARE_GAP = 150;
/** Zastaví se po 30–60 m chůze u domu nejvýš HOUSE_REACH od chodníku a doručuje 4–6 s. */
export const DELIVERY_EVERY = Object.freeze([30, 60]);
export const DELIVERY_TIME = Object.freeze([4, 6]);
export const HOUSE_REACH = 6;
/** Krok hledání domu kolmo k chodníku (m) a přesnost zdi po zpřesnění (m). */
const HOUSE_STEP = 0.25,
  WALL_PRECISION = 0.01;

/**
 * Režim pošťáka podle adresy: 'vypnuto' s ?postak=0, 'vzdy' s ?postak=vzdy (kdykoli), jinak
 * 'zapnuto'. get(jméno) vrací hodnotu parametru (nebo null).
 */
export function postMode(get) {
  const value = get('postak');
  if (value === '0') return 'vypnuto';
  return value === 'vzdy' ? 'vzdy' : 'zapnuto';
}

/** Chodí pošťák v den day (dny od 1. 1. 1970) v hodinu hour? Režim 'vzdy' vždy, 'vypnuto' nikdy. */
export function postHours(day, hour, mode = 'zapnuto') {
  if (mode === 'vypnuto') return false;
  if (mode === 'vzdy') return true;
  return weekday(day) < 5 && hour >= POST_HOURS[0] && hour < POST_HOURS[1];
}

/**
 * Kolik pošťáků smí být mezi target chodci: nejvýš POST_CAP a s policisty (police) a dělníky (crew)
 * nejvýš polovina chodců. Policisté a dělníci mají přednost.
 */
export function postQuota(target, police = 0, crew = 0) {
  const left = Math.floor(Math.max(0, target) / 2) - Math.max(0, police) - Math.max(0, crew);
  return Math.max(0, Math.min(POST_CAP, left));
}

/** Smí po zmizení posledního pošťáka (v čase goneAt, s herního času) přijít další v čase now? */
export function postReady(now, goneAt = -Infinity) {
  return now - goneAt >= POST_PAUSE;
}

/**
 * Podoba pošťáka (varianta 0–23) pro den day: stejný den dá stejného pošťáka, sousední dny se liší
 * (krok 7 je nesoudělný s 24) a za 24 dní se vystřídají všechny podoby.
 */
export function postVariant(day) {
  const v = (Math.trunc(day) * 7) % POSTA_VARIANTS;
  return v < 0 ? v + POSTA_VARIANTS : v;
}

/** Je bod (x, z) dost daleko od středu náměstí Republiky? */
export function awayFromSquare(x, z) {
  return Math.hypot(x - SQUARE_CENTER.x, z - SQUARE_CENTER.z) >= POST_SQUARE_GAP;
}

/** Vzdálenost chůze do příštího zastavení z čísla r (0–1, náhoda simulace). */
export function nextDelivery(r) {
  return DELIVERY_EVERY[0] + (DELIVERY_EVERY[1] - DELIVERY_EVERY[0]) * r;
}

/** Délka doručování z čísla r (0–1, náhoda simulace). */
export function deliveryTime(r) {
  return DELIVERY_TIME[0] + (DELIVERY_TIME[1] - DELIVERY_TIME[0]) * r;
}

/**
 * Dům u chodníku: z bodu chodníku (x, z) se jde kolmo od vozovky ve směru (nx, nz) po HOUSE_STEP
 * a v každém bodě se ptá world.buildingAt. První bod v domě do reach metrů dá dům; zeď se pak zpřesní
 * půlením na WALL_PRECISION. Když bod chodníku leží v domě (podloubí) nebo dům do reach není, null.
 * Vrací { building, distance (m od chodníku ke zdi), x, z (bod na zdi), nx, nz }.
 */
export function houseBeside(world, x, z, nx, nz, reach = HOUSE_REACH) {
  const l = Math.hypot(nx, nz);
  if (!(l > 0) || world.buildingAt(x, z) >= 0) return null;
  const ux = nx / l,
    uz = nz / l;
  for (let t = HOUSE_STEP; t <= reach + 1e-9; t += HOUSE_STEP) {
    const building = world.buildingAt(x + ux * t, z + uz * t);
    if (building < 0) continue;
    let lo = t - HOUSE_STEP,
      hi = t;
    while (hi - lo > WALL_PRECISION) {
      const mid = (lo + hi) / 2;
      if (world.buildingAt(x + ux * mid, z + uz * mid) >= 0) hi = mid;
      else lo = mid;
    }
    return { building, distance: lo, x: x + ux * lo, z: z + uz * lo, nx: ux, nz: uz };
  }
  return null;
}

/**
 * Kde pošťák u domu stojí: gap metrů před zdí (dlaň natažené ruky je u zdi), čelem k domu (yaw jako
 * u sítí postav, vpřed je (sin yaw, cos yaw)). house = houseBeside().
 */
export function deliveryStand(house, gap) {
  return { x: house.x - house.nx * gap, z: house.z - house.nz * gap, yaw: Math.atan2(house.nx, house.nz) };
}
