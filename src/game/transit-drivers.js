// Řidiči MHD (E147, krok 4): čistá pravidla. Kdo řídí který spoj, kteří řidiči jsou vidět a na jaké
// úrovni podrobnosti. Napojení na vozy je v entities/transit-drivers.js.

/** Postavy řidičů (profese z Rocketboxu, PROFESSION_ROLES.ridic). */
export const DRIVER_IDS = Object.freeze(['ridic', 'ridicka']);
/** Nejvýš tolik řidičů najednou podle předvolby; v nízké předvolbě jen řidič vozu, ve kterém hráč jede. */
export const DRIVER_CAPS = Object.freeze({ ultra: 8, high: 8, medium: 4, low: 0 });
/** Úroveň postavy podle vzdálenosti od kamery (m): L1 do 30 m, L2 do 75 m, dál se řidič nekreslí. */
export const DRIVER_DISTANCE = Object.freeze({ l1: 30, l2: 75 });

/**
 * Postava řidiče spoje: podle čísla spoje (trip.id), takže stejný spoj má vždy stejnou postavu.
 * Číslo se rozptýlí, aby po sobě jdoucí spoje jedné linky neměly pravidelné střídání.
 */
export function driverProfession(tripId, ids = DRIVER_IDS) {
  const text = String(tripId ?? '');
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return ids[(h >>> 0) % ids.length];
}

/** Úroveň řidiče: při svezení L0, jinak podle vzdálenosti od kamery L1 nebo L2, dál než 75 m null. */
export function driverLevel(distance, riding = false) {
  if (riding) return 'L0';
  if (!(distance < DRIVER_DISTANCE.l2)) return null;
  return distance < DRIVER_DISTANCE.l1 ? 'L1' : 'L2';
}

// Pomocná pole řazení (znovu používaná, herní smyčka nealokuje).
const order = [];
const distances = [];
const byDistance = (a, b) => distances[a] - distances[b] || a - b;

/**
 * Kteří řidiči jsou vidět a na jaké úrovni. candidates: pole { distance (od kamery k prvnímu článku),
 * full (první článek má úroveň 'plna'), riding (hráč ve voze jede), manual (vůz řídí hráč na směně) }.
 * Do out zapíše úroveň ('L0' | 'L1' | 'L2') nebo null a vrátí ho. Vůz, ve kterém hráč jede, má řidiče
 * vždy (i v nízké předvolbě); ostatní jen v plné úrovni, do stropu předvolby a nejbližší mají přednost.
 * Vůz, který řídí hráč, řidiče nemá.
 */
export function chooseDrivers(candidates, quality = 'high', out = []) {
  out.length = candidates.length;
  let cap = DRIVER_CAPS[quality] ?? DRIVER_CAPS.high;
  order.length = 0;
  distances.length = candidates.length;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    distances[i] = c.distance;
    out[i] = null;
    if (c.manual) continue;
    if (c.riding) {
      out[i] = 'L0';
      if (cap > 0) cap--;
    } else if (c.full) order.push(i);
  }
  order.sort(byDistance);
  for (const i of order) {
    const level = driverLevel(candidates[i].distance);
    if (!level || cap <= 0) continue;
    out[i] = level;
    cap--;
  }
  return out;
}
