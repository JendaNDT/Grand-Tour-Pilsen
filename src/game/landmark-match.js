// Hledání památky podle místa vybraného na mapě.

/**
 * Najde památku, kterou místo na mapě znamená. Místo označené jako památka se hledá podle jména
 * (a když chybí v seznamu, vrátí se samo). Jiné místo se spáruje, jen když má stejné jméno a leží
 * do 60 m od památky.
 */
export function matchLandmark(place, landmarks = []) {
  if (!place) return null;
  if (place.landmark) return landmarks.find((lm) => lm.name === place.name) ?? place;
  return landmarks.find((lm) => lm.name === place.name && Math.hypot(lm.x - place.x, lm.z - place.z) < 60) ?? null;
}
