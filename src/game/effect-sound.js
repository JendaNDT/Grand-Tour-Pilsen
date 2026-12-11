// Výběr nahrávky pro jednorázový zvuk (náraz, sklo, klakson…). Čisté funkce bez Web Audio.
// Úseky v balíku `efekty` mají `druh` (crash, metal, glass, stone, body, fall, splash, horn,
// door) a u nárazů také `sila` (slaby, stredni, silny).

// Zvuky MHD jsou v balíku `mhd`, zvuky ničení aut a MHD (E142) v balíku `niceni`, ostatní v balíku `efekty`.
export const TRANSIT_KINDS = new Set(['open', 'close', 'bell', 'horn-mhd', 'hiss']);
// okno: rozbité okno auta, svetlo: rozbité světlo, praskani: prasklé sklo MHD, dil: dopad odpadlého
// dílu (slabý a silný), vzplanuti: vrak začne hořet, plech: promáčknutí článku MHD (E143, tři síly).
export const DESTRUCTION_KINDS = new Set(['okno', 'svetlo', 'praskani', 'dil', 'vzplanuti', 'plech']);
export const RECORDED_KINDS = new Set([
  'crash',
  'metal',
  'glass',
  'stone',
  'body',
  'fall',
  'splash',
  'horn',
  'door',
  ...TRANSIT_KINDS,
  ...DESTRUCTION_KINDS,
]);
// Hlasitost těchto zvuků roste se silou.
const SCALED_KINDS = new Set(['crash', 'metal', 'glass', 'stone', 'okno', 'praskani', 'dil', 'plech']);

// Smyčky s místem v balíku `niceni`: oheň vraku (E142), skřípění a drhnutí plechu (E143).
export const DESTRUCTION_LOOPS = new Set(['fire', 'scrape', 'grind']);

/** Balík, ve kterém je jednorázový zvuk daného druhu. */
export function effectPack(kind) {
  return TRANSIT_KINDS.has(kind) ? 'mhd' : DESTRUCTION_KINDS.has(kind) ? 'niceni' : 'efekty';
}
const TIERS = ['slaby', 'stredni', 'silny'];

// Síla 0–1 (power / 18 v GameAudio.crash) na stupeň nahrávky.
export function strengthTier(strength) {
  const value = Number.isFinite(strength) ? strength : 0.5;
  return value < 0.3 ? 'slaby' : value < 0.65 ? 'stredni' : 'silny';
}

// Seznam úseků daného druhu a stupně. Chybí-li stupeň, vezme nejbližší dostupný.
// profile: typ vozu MHD (tram, trolleybus, bus). Úseky jiného profilu se vynechají,
// úseky bez profilu platí pro všechny. Když pro profil nic není, vezmou se všechny.
export function effectVariants(index, kind, strength, profile) {
  let all = Object.entries(index?.jednorazove ?? {})
    .filter(([, entry]) => entry.druh === kind)
    .map(([name, entry]) => ({ name, ...entry }));
  if (profile) {
    const own = all.filter((entry) => !entry.profil || entry.profil === profile);
    if (own.length) all = own;
  }
  if (!all.some((entry) => entry.sila)) return all;
  const wanted = TIERS.indexOf(strengthTier(strength));
  for (let step = 0; step < TIERS.length; step++)
    for (const tier of [TIERS[wanted - step], TIERS[wanted + step]]) {
      const found = all.filter((entry) => entry.sila === tier);
      if (tier && found.length) return found;
    }
  return all;
}

// Varianta se střídá podle pořadí přehrání (bez náhody prohlížeče kvůli opakovatelné simulaci).
// Výška tónu se mění o ±4 %, hlasitost u nárazů roste se sílou.
export function pickEffect(index, kind, strength, counter, profile) {
  const variants = effectVariants(index, kind, strength, profile);
  if (!variants.length) return null;
  const n = Math.max(0, Math.floor(counter));
  const entry = variants[(n * 7 + Math.floor(n / variants.length)) % variants.length];
  const wobble = (((n * 0.618034) % 1) - 0.5) * 0.08;
  const s = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0.5));
  const scaled = SCALED_KINDS.has(kind);
  return {
    name: entry.name,
    zacatek: entry.zacatek,
    konec: entry.konec,
    rate: 1 + wobble,
    gain: scaled ? 0.45 + 0.55 * s : 1,
  };
}
