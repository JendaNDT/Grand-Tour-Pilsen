// Pneumatiky a odpory jízdy (E148): čisté funkce bez Jolt, zkouší je tests/tires.test.js.
import { clamp } from '../util/math.js';

const mix = (from, to, share) => from + (to - from) * share;

// Prokluz, při kterém má křivka přilnavosti Jolt vrchol: poměrný podélný a boční úhel v radiánech.
export const PEAK_FRICTION = 1.2;
const PEAK_SLIP = 0.06;
const PEAK_ANGLE = (3 * Math.PI) / 180;
// Pod touto rychlostí je prokluz samý šum, auto má jen stát nebo se rozjet.
const LOW_SPEED = 1.5;
const FULL_SPEED = 4.5;
const LOAD_SENSITIVITY = 0.12;
const AIR_DENSITY = 1.2;

/**
 * Přilnavost kola v podélném směru (out[0]) a zbylý podíl v bočním (out[1]), když má jen jednu celkovou
 * mez. Křivky Jolt počítají každý směr zvlášť.
 *
 * - Valící se kolo: tah nebo brzda smí využít celý vrchol křivky a do strany zbude zbytek kružnice
 *   přilnavosti. used je využitý podíl podélné síly z minulého kroku (0–1). Podélná mez nezávisí na
 *   prokluzu, jinak by kolo v pevném kroku fyziky střídavě drželo a klouzalo.
 * - Klouzající (zablokované nebo protáčející se) kolo: tření míří proti skluzu, do strany skoro nedrží.
 *
 * curve je podélná přilnavost z křivky Jolt, strength 0–1 síla vazby mezi směry.
 */
export function tireGrip(curve, slip, angle, used, speed, strength, out) {
  const x = Math.abs(slip);
  const y = Math.abs(angle);
  const sliding = clamp((x - PEAK_SLIP * 1.5) / 0.16, 0, 1);
  const weight = strength * clamp((speed - LOW_SPEED) / (FULL_SPEED - LOW_SPEED), 0, 1);
  const skew = Math.tan(Math.min(y, 1.5));
  const length = Math.hypot(x, skew) || 1;
  const along = mix(driveReserve(y), x / length, sliding);
  const aside = mix(Math.sqrt(1 - Math.min(0.98, used * used)), skew / length, sliding);
  out[0] = (x < PEAK_SLIP ? PEAK_FRICTION : curve) * mix(1, along, weight);
  out[1] = mix(1, aside, weight);
  return out;
}

/** Zatíženější kolo přenese víc síly, ale o něco méně, než kolik na něj přibylo váhy. load 1 = klid. */
export function loadGrip(load) {
  return clamp(1 - LOAD_SENSITIVITY * (load - 1), 0.82, 1.08);
}

/** Zpomalení odporem vzduchu v m/s²; dragArea je součin odporu a čelní plochy v m². */
export function airDrag(speed, dragArea, mass) {
  return (0.5 * AIR_DENSITY * dragArea * speed * speed) / mass;
}

/**
 * Povrch pod koly: roll = valivý odpor (podíl váhy), bump = výška nerovností v metrech, wave = jejich
 * základní délka v metrech. Přilnavost dává dál game.tireSurface.
 */
export const GROUND = Object.freeze({
  asfalt: Object.freeze({ roll: 0.013, bump: 0, wave: 1 }),
  dlazba: Object.freeze({ roll: 0.017, bump: 0.004, wave: 0.9 }),
  kostky: Object.freeze({ roll: 0.021, bump: 0.008, wave: 0.7 }),
  sterk: Object.freeze({ roll: 0.045, bump: 0.013, wave: 1.7 }),
  hlina: Object.freeze({ roll: 0.055, bump: 0.018, wave: 2.1 }),
  trava: Object.freeze({ roll: 0.085, bump: 0.026, wave: 2.9 }),
});

/** Zpomalení valivým odporem v m/s²; do klidu plynule zmizí, aby auto na místě necukalo. */
export function rollingDrag(speed, roll) {
  return 9.81 * roll * clamp(Math.abs(speed) / 0.8, 0, 1);
}

/** Výška nerovnosti pod kolem v metrech. Závisí jen na místě, takže se jízda dá zopakovat. */
export function groundBump(x, z, { bump, wave }) {
  if (!bump) return 0;
  const k = (2 * Math.PI) / wave;
  const wide = Math.sin(k * (0.83 * x + 0.56 * z)) * Math.sin(k * (0.47 * x - 0.88 * z) + 1.7);
  const narrow = Math.sin(k * 2.3 * (0.31 * x + 0.95 * z) + 0.6) * Math.sin(k * 2.7 * (0.93 * x - 0.36 * z));
  return bump * (0.7 * wide + 0.3 * narrow);
}

/**
 * Regulace prokluzu hnacích kol: podíl plynu, který kola na zem přenesou. need je síla, kterou by motor
 * na plný plyn dal na obvod hnacích kol, hold síla, kterou udrží jejich pneumatiky (obojí v newtonech).
 * Kolům, která se už protáčejí (slip), ubere ještě víc.
 */
export function tractionShare(need, hold, slip = 0) {
  const spinning = clamp(1 - (slip - 0.12) / 0.4, 0.3, 1);
  return Math.max(0.08, Math.min(1, hold / Math.max(1, need)) * spinning);
}

/** Jaká část přilnavosti zbude na plyn, když kolo drží v zatáčce boční úhel angle. */
export function driveReserve(angle) {
  return 1 / Math.hypot(1, angle / PEAK_ANGLE);
}

/**
 * Stabilizace (ESP): úhlové zrychlení, které vrací příď do směru jízdy. slide je úhel mezi směrem jízdy
 * a přídí, rate rychlost stáčení. Do úhlu free nezasahuje, nejvýš přidá limit rad/s².
 */
export function stabilityTurn(slide, rate, free, limit) {
  const excess = Math.abs(slide) - free;
  if (excess <= 0) return 0;
  const away = Math.sign(slide) * rate < 0 ? -rate * 3 : 0;
  return clamp(Math.sign(slide) * excess * 14 + away, -limit, limit);
}
