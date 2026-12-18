// Dělníci na pracovních místech (E146, krok 6) jako čisté funkce: pracovní doba, počty podle předvolby,
// výběr míst s celými skupinami, střídání činností a návrat na místo. Napojení na chodce je
// v entities/roadworks-crew.js (stejně jako policisté v entities/police-walkers.js).
import { weekday } from './clock.js';
import { PROFESSION_ROLES } from '../entities/character-profession.js';
import { localYaw, sitePoint } from './roadworks-sites.js';

/** Pracovní doba: pondělí až pátek 7:00–15:30 (hodiny herního dne). */
export const WORK_HOURS = Object.freeze([7, 15.5]);
/** Nejvýš dělníků podle předvolby grafiky. */
export const CREW_CAP = Object.freeze({ ultra: 6, high: 6, medium: 4, low: 2 });
/** Dělníci přijdou k místu do CREW_RADIUS od hráče a odejdou až za CREW_KEEP; nikdy blíž než CREW_NEAR. */
export const CREW_RADIUS = 170,
  CREW_KEEP = 200,
  CREW_NEAR = 30;
/** Jedna činnost trvá 25–45 s. */
export const ACTIVITY_TIME = Object.freeze([25, 45]);
/** Činnosti dělníků: kopání, opírání o lopatu a dvě činnosti čekajících chodců. */
export const ACTIVITIES = Object.freeze(['kopani', 'opirani', 'rozhled', 'bok']);
/** Kdo nekope, má jednu z těchto činností (opírání nejvýš jeden). */
export const REST_ACTIVITIES = Object.freeze(['opirani', 'rozhled', 'bok']);
/** Po útěku před autem je dělník zpět na místě do RETURN_TIME s od konce útěku. */
export const RETURN_TIME = 10;
/** Chůze na místo (m/s): krokem, z větší dálky (přes 3 m) svižně. */
export const WORKER_WALK = 1.2,
  WORKER_HURRY = 2.2;

/** Pracuje se v den day (dny od 1. 1. 1970) v hodinu hour? Režim 'vzdy' vždy, 'vypnuto' nikdy. */
export function workHours(day, hour, mode = 'zapnuto') {
  if (mode === 'vypnuto') return false;
  if (mode === 'vzdy') return true;
  return weekday(day) < 5 && hour >= WORK_HOURS[0] && hour < WORK_HOURS[1];
}

/** Nejvýš dělníků pro předvolbu (neznámá předvolba jako nízká). */
export function crewCap(quality) {
  return CREW_CAP[quality] ?? CREW_CAP.low;
}

/**
 * Kolik dělníků smí být mezi target chodci: nejvýš strop předvolby a s policisty (police = počet
 * policistů, které hra chce) nejvýš polovina chodců. Policisté mají přednost (pravidla E145 se nemění).
 */
export function crewQuota(target, police, quality) {
  return Math.max(0, Math.min(crewCap(quality), Math.floor(Math.max(0, target) / 2) - Math.max(0, police)));
}

/** Kolik dělníků má místo (podle počtu míst dělníků v rozložení). */
export function crewSize(layout) {
  return layout.crew.length;
}

/**
 * Místa, kde budou dělníci, pro hráče v (px, pz): nejbližší místa do radius, každé s celou skupinou.
 * Místo, jehož skupina se do zbývajícího počtu nevejde, se přeskočí (vzdálenější menší se vejít může).
 * Vrací indexy do layouts, bližší první.
 */
export function crewSites(px, pz, layouts, quota, radius = CREW_RADIUS) {
  const near = layouts
    .map((layout, index) => ({ index, d2: (layout.site.x - px) ** 2 + (layout.site.z - pz) ** 2 }))
    .filter((entry) => entry.d2 <= radius * radius)
    .sort((a, b) => a.d2 - b.d2);
  const out = [];
  let left = quota;
  for (const { index } of near) {
    const size = crewSize(layouts[index]);
    if (size > left) continue;
    out.push(index);
    left -= size;
  }
  return out;
}

/** Profese dělníka číslo slot na místě číslo index (5 modelů se střídá po místech). */
export function crewProfession(index, slot) {
  const roles = PROFESSION_ROLES.delnik;
  return roles[(index * 2 + slot) % roles.length];
}

/** Délka činnosti z čísla r (0–1, náhoda simulace). */
export function activityTime(r) {
  return ACTIVITY_TIME[0] + (ACTIVITY_TIME[1] - ACTIVITY_TIME[0]) * r;
}

/** Jsou činnosti skupiny podle pravidel? Aspoň dva: právě jeden kope a nejvýš jeden se opírá. */
export function crewValid(acts) {
  if (acts.some((act) => !ACTIVITIES.includes(act))) return false;
  if (acts.length < 2) return true;
  const count = (name) => acts.filter((act) => act === name).length;
  return count('kopani') === 1 && count('opirani') <= 1;
}

// Činnost odpočinku z čísla r; opírání jen když se neopírá nikdo jiný. Vyloučí činnost avoid.
function restActivity(acts, i, r, avoid = null) {
  const leaning = acts.some((act, k) => k !== i && act === 'opirani');
  const options = REST_ACTIVITIES.filter((act) => act !== avoid && !(leaning && act === 'opirani'));
  return options[Math.min(options.length - 1, Math.floor(r * options.length))];
}

/** Činnosti na začátku: první kope, ostatní odpočívají (nejvýš jeden se opírá). */
export function crewStart(n, r) {
  const acts = [];
  for (let i = 0; i < n; i++) acts.push(i === 0 ? 'kopani' : restActivity(acts, i, (r + i * 0.37) % 1));
  return acts;
}

/**
 * Dělník i skončil činnost (r = číslo 0–1). Kopáč předá kopání jinému (vybere ho r) a sám si odpočine;
 * ostatní vymění odpočinek za jiný. Kopáč stojí na místě kopáče, proto si s nástupcem vymění místa.
 * Jediný dělník střídá všechny činnosti. Vrací { acts, swap: [i, j] nebo null }.
 */
export function rotateCrew(acts, i, r) {
  const n = acts.length,
    next = acts.slice();
  if (n === 1) {
    const options = ACTIVITIES.filter((act) => act !== acts[0]);
    next[0] = options[Math.min(options.length - 1, Math.floor(r * options.length))];
    return { acts: next, swap: null };
  }
  if (acts[i] !== 'kopani') {
    next[i] = restActivity(acts, i, r, acts[i]);
    return { acts: next, swap: null };
  }
  const others = [...Array(n).keys()].filter((k) => k !== i);
  const j = others[Math.min(others.length - 1, Math.floor(r * others.length))];
  next[j] = 'kopani';
  next[i] = restActivity(next, i, (r * 7.31) % 1);
  return { acts: next, swap: [i, j] };
}

/**
 * Kde a jak stojí dělník na místě dělníka spot (z rozložení, roadworksLayout().crew): poloha { x, z }
 * a yaw. Kopáč a kdo se opírá hledí přes výkop k vozovce; kdo se rozhlíží nebo má ruce v bok, hledí
 * podle faceRoad k vozovce, nebo k výkopu.
 */
export function workerStand(layout, spot, activity, faceRoad) {
  const p = sitePoint(layout.site, spot.a, spot.o, layout.frame);
  let yaw = localYaw(layout.frame, spot.natoceni ?? -Math.PI / 2);
  if (!faceRoad && activity !== 'kopani' && activity !== 'opirani') {
    const pit = layout.pieces.find((piece) => piece.druh === 'vykop');
    if (Math.hypot(pit.x - p.x, pit.z - p.z) > 0.3) yaw = Math.atan2(pit.x - p.x, pit.z - p.z);
  }
  return { x: p.x, z: p.z, yaw };
}

/** Rychlost návratu na místo vzdálené distance (m). */
export function returnSpeed(distance) {
  return distance > 3 ? WORKER_HURRY : WORKER_WALK;
}

/** Jak dlouho trvá cesta zpět z distance metrů (s), i s rozběhem svižné chůze. */
export function returnTime(distance) {
  if (distance <= 3) return distance / WORKER_WALK;
  return (distance - 3) / WORKER_HURRY + 3 / WORKER_WALK;
}
