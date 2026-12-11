// Skupiny hlasitosti a vyvážení zvuků (E100). Čisté funkce bez Web Audio.

export const GROUPS = ['vozidla', 'efekty', 'prostredi', 'hlaseni', 'rozhrani'];

// Cílová hlasitost typických situací v dB vůči vlastnímu autu zevnitř při 50 km/h (měří
// tools/zvuky/zaznam_mixu.mjs). Vychází ze skutečných hlasitostí v dB(A): v autě asi 65 dB,
// projíždějící auto v 6 m asi 70 dB, tramvaj v 8 m asi 72 dB, vzdálené město 50–55 dB.
// Náraz a klakson jsou ve skutečnosti mnohem hlasitější, ve hře jsou ztlumené kvůli poslechu.
// Hlášení musí být srozumitelné nad motorem, odměna nesmí přehlušit provoz.
export const MIX_TARGETS = {
  'projizdejici-auto': 4,
  tramvaj: 4,
  naraz: 8,
  klakson: 8,
  hlaseni: 6,
  mesto: -13,
  odmena: 0,
};

// Základní zesílení skupin po vyvážení. Hráč je násobí svým nastavením 0–1.
// Podle výchozího měření E100: hlášení o 9 dB nad cílem, efekty o 2 dB, město o 2 dB.
export const GROUP_BASE = { vozidla: 1, efekty: 0.8, prostredi: 0.8, hlaseni: 0.355, rozhrani: 1 };

// Doladění jednotlivých nahraných zvuků uvnitř skupiny podle výchozího měření E100:
// projíždějící auto bylo o 6,7 dB pod cílem, tramvaj o 4,6 dB pod ním, klakson po úpravě
// skupiny efektů o 2,6 dB nad ním.
export const VOICE_TRIM = { ciziAuto: 2.15, mhd: 1.7, klakson: 0.75 };

// Kolikrát hlasitěji je třeba zvuk pustit, když se přesune z jedné skupiny do druhé, aby při výchozích
// posuvnících zněl stejně jako dřív.
export function regroupGain(from, to, base = GROUP_BASE) {
  return (base[from] ?? 1) / (base[to] ?? 1);
}

// Start a vypnutí motoru patří do skupiny Vozidla (dřív zněly přes Efekty s hlasitostí 0,9),
// policejní siréna do skupiny Efekty (dřív zněla přes Vozidla s hlasitostí 0,32).
export const ENGINE_CLIP_GAIN = 0.9 * regroupGain('efekty', 'vozidla');
export const SIREN_GAIN = 0.32 * regroupGain('vozidla', 'efekty');

// Doladění jednorázového zvuku uvnitř skupiny: klakson osobních aut i MHD je ztlumený.
export function effectTrim(kind) {
  return kind === 'horn' || kind === 'horn-mhd' ? VOICE_TRIM.klakson : 1;
}

function clamp01(value) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
}

// Uložené hlasitosti: chybějící nebo poškozené hodnoty jsou 100 %.
export function normalizeVolumes(saved) {
  return Object.fromEntries(GROUPS.map((group) => [group, clamp01(Number(saved?.[group] ?? 1))]));
}

export function groupGain(group, volumes, base = GROUP_BASE) {
  return (base[group] ?? 1) * normalizeVolumes(volumes)[group];
}

// Do které skupiny patří jednorázový zvuk a smyčka s místem.
export function effectGroup(kind) {
  if (kind === 'speech') return 'hlaseni';
  return kind === 'engine' ? 'vozidla' : 'efekty';
}

export function loopGroup(kind) {
  // Oheň vraku, skřípění a drhnutí plechu patří k ničení, řídí je posuvník Efekty.
  if (kind === 'fire' || kind === 'scrape' || kind === 'grind') return 'efekty';
  return kind === 'water' || kind === 'weir' || kind === 'forge' ? 'prostredi' : 'vozidla';
}
