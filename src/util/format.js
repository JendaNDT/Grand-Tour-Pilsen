// Společné formátování vzdáleností a časů v českém zápisu.

/** Vzdálenost v kilometrech s nejvýš jedním desetinným místem („1,5 km“). */
export function formatKilometres(metres) {
  return (metres / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' km';
}

/** Vzdálenost: do kilometru v metrech, dál v kilometrech. Pro nekonečno nebo NaN prázdný text. */
export function formatDistance(metres) {
  if (!Number.isFinite(metres)) return '';
  return metres < 1000 ? Math.round(metres) + ' m' : formatKilometres(metres);
}

/** Zbývající čas jako „m:ss“ (záporný čas je 0:00, zlomek se zaokrouhlí nahoru). */
export function formatMinutesSeconds(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
