// Dření karoserie (E143): jak rychle se auto otírá o překážku a jestli skřípe, nebo drhne.
// Čisté funkce bez Jolt. Fyzika je volá při trvajícím dotyku auta.

// min: nejmenší rychlost po povrchu v m/s, ground: od jaké svislé složky normály je plocha zem,
// upright: od jaké svislé složky osy auta stojí auto na kolech.
export const SCRAPE = Object.freeze({ min: 1, ground: 0.7, upright: 0.5 });

/** Rychlost po povrchu v m/s: relativní rychlost (dx, dy, dz) bez složky do normály (nx, ny, nz). */
export function tangentialSpeed(dx, dy, dz, nx, ny, nz) {
  const along = dx * nx + dy * ny + dz * nz;
  return Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
}

/** Svislá složka osy auta nahoru z čtveřice natočení (1 na kolech, 0 na boku, −1 na střeše). */
export function uprightness(qx, qz) {
  return 1 - 2 * (qx * qx + qz * qz);
}

/**
 * Druh dření: 'scrape' (bok o zeď, svodidlo, zábradlí, jiné auto nebo MHD), 'grind' (převrácené
 * nebo na boku ležící auto klouže po zemi), null (auto na kolech dosedne spodkem na zem nebo na
 * obrubník, to se neozvučí). stationary: druhé těleso je statická překážka, normalY: svislá složka
 * normály dotyku, up: výsledek uprightness().
 */
export function scrapeKind(stationary, normalY, up) {
  if (!stationary || Math.abs(normalY) < SCRAPE.ground) return 'scrape';
  return up > SCRAPE.upright ? null : 'grind';
}
