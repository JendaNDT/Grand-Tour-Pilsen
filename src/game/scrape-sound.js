// Skřípění a drhnutí plechu (E143): hlasitost smyček podle rychlosti dření. Čisté funkce bez Web Audio.
import { SCRAPE } from '../physics/scrape.js';

// full: rychlost dření v m/s s plnou hlasitostí (43 km/h), base: hlasitost těsně nad SCRAPE.min,
// attack a release: náběh a doznění v sekundách, floor: pod touto hlasitostí smyčka zmizí,
// hub a hubFull: od jaké rychlosti náboj bez kola drhne a kdy naplno.
export const SCRAPE_SOUND = Object.freeze({
  full: 12,
  base: 0.2,
  attack: 0.04,
  release: 0.25,
  floor: 0.003,
  hub: 0.6,
  hubFull: 15,
});

/** Hlasitost dření 0–1 podle rychlosti po povrchu v m/s. Pomalejší než SCRAPE.min je ticho. */
export function scrapeLevel(speed) {
  if (!(speed > SCRAPE.min)) return 0;
  const k = Math.min(1, (speed - SCRAPE.min) / (SCRAPE_SOUND.full - SCRAPE.min));
  return SCRAPE_SOUND.base + (1 - SCRAPE_SOUND.base) * k;
}

/** Drhnutí náboje bez kola 0–1 podle rychlosti auta; dva a více nábojů zní plnou silou, jeden na 80 %. */
export function hubLevel(speed, hubs) {
  if (!(hubs > 0) || !(speed > SCRAPE_SOUND.hub)) return 0;
  const k = Math.min(1, (speed - SCRAPE_SOUND.hub) / (SCRAPE_SOUND.hubFull - SCRAPE_SOUND.hub));
  return (SCRAPE_SOUND.base + (1 - SCRAPE_SOUND.base) * k) * (hubs > 1 ? 1 : 0.8);
}

/** Počet upadlých kol z bitové masky (E141). */
export function lostCount(mask) {
  let count = 0;
  for (let m = mask | 0; m; m &= m - 1) count++;
  return count;
}

/** Obálka hlasitosti: k vyšší hodnotě dorazí za SCRAPE_SOUND.attack s, z plné do ticha klesne za release s. */
export function scrapeEnvelope(current, target, dt) {
  if (target > current) return Math.min(target, current + dt / SCRAPE_SOUND.attack);
  return Math.max(target, current - dt / SCRAPE_SOUND.release);
}

/**
 * Zapíše hlášení dření do zvukového zdroje auta (car.scrapeSound.scrape nebo .grind). Mezi dvěma
 * aktualizacemi zvuku platí nejsilnější hlášení a jeho bod dotyku.
 */
export function recordScrape(car, kind, level, x, y, z) {
  if (!(level > 0)) return;
  const sounds = (car.scrapeSound ??= {});
  const source = (sounds[kind] ??= { x, y, z, level: 0, env: 0 });
  if (level < source.level) return;
  source.level = level;
  source.x = x;
  source.y = y;
  source.z = z;
}

/**
 * Posune obálky zdrojů auta o dt a vrátí ty, které jsou slyšet. Hlášení se po přečtení vynulují:
 * bez nového dotyku smyčka za SCRAPE_SOUND.release dozní a zdroj zmizí.
 */
export function advanceScrapes(car, dt, out = []) {
  const sounds = car.scrapeSound;
  if (!sounds) return out;
  for (const kind in sounds) {
    const source = sounds[kind];
    source.env = scrapeEnvelope(source.env, source.level, dt);
    source.level = 0;
    if (source.env > SCRAPE_SOUND.floor) out.push(kind);
    else delete sounds[kind];
  }
  return out;
}
