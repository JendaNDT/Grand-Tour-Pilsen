// Rozměry sdíleného kola, se kterými počítá posazení jezdce (E144): čísla v soustavě kola
// (y nahoru, z dopředu, metry, počátek na zemi pod středem kola). Model kola v bike-model.js je staví
// z týchž čísel; tady jsou bez three.js, aby šly použít v čistých funkcích kostry.

/** Počátek jezdce E137 (bod na zemi mezi chodidly) v soustavě kola [x, y, z]. */
export const RIDER_ORIGIN = Object.freeze([0, 0.105, -0.29]);
/** Úchopy řídítek (y, z); kotník je 6 cm nad osou pedálu na klice dlouhé 0,14 m se středem (0,31; −0,08). */
export const GRIP_Y = 1.17,
  GRIP_Z = 0.39,
  ANKLE_Y = 0.37,
  CRANK_Z = -0.08,
  CRANK_ARM = 0.14;
/** Předklon hrudníku a natočení hlavy jezdce E137 (rad). */
export const CHEST_TILT = 0.58,
  HEAD_TILT = -0.45;
/** Konce sedlové trubky (y, z): střed šlapání a vrchol pod sedlem; sedlo se vysouvá podél ní. */
export const SEAT_BOTTOM = Object.freeze([0.31, -0.08]),
  SEAT_TOP = Object.freeze([0.92, -0.29]);
const tube = Math.hypot(SEAT_TOP[0] - SEAT_BOTTOM[0], SEAT_TOP[1] - SEAT_BOTTOM[1]);
/** Jednotkový směr vysunutí sedla (y, z). */
export const SEAT_TUBE = Object.freeze([(SEAT_TOP[0] - SEAT_BOTTOM[0]) / tube, (SEAT_TOP[1] - SEAT_BOTTOM[1]) / tube]);

/** Sedlo: střed (y, z) a rozměr [šířka, výška, hloubka] v klidu (E137); výška horní plochy sedla. */
export const SADDLE = Object.freeze({
  center: Object.freeze([0.927, -0.29]),
  size: Object.freeze([0.18, 0.053, 0.245]),
});
export const SADDLE_TOP = SADDLE.center[0] + SADDLE.size[1] / 2;
/** Meze posunu sedla podél sedlové trubky (m) u rámu podle jezdce: zasunutí a délka sedlovky. */
export const SADDLE_MIN = -0.15,
  SADDLE_MAX = 0.2;
/** Osa řízení (y, z) a trubka představce v soustavě řízení: od vidlice k řídítkům. */
export const STEERING = Object.freeze([0.86, 0.4]),
  STEM = Object.freeze([Object.freeze([-0.04, 0.16]), Object.freeze([0.31, -0.01])]);

const along = (p, s) => [p[0] + s * SEAT_TUBE[0], p[1] + s * SEAT_TUBE[1]];
// Průsečík přímky a→b s přímkou c→d v rovině y–z.
function meet(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]],
    q = [d[0] - c[0], d[1] - c[1]];
  const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / (r[0] * q[1] - r[1] * q[0]);
  return [a[0] + t * r[0], a[1] + t * r[1]];
}

/** Střed horní plochy sedla [y, z] při posunu saddle podél sedlové trubky. */
export function saddleTop(saddle = 0) {
  const [y, z] = along(SADDLE.center, saddle);
  return [y + SADDLE.size[1] / 2, z];
}

/**
 * Rám kola jako data (y, z v soustavě kola): trubky { from, to, radius, shade } a kvádry
 * { size, center, shade } v pořadí, v jakém je model skládá. saddle = posun sedla podél sedlové trubky (m).
 * fitted = rám podle jezdce (E144): kladný posun vysune sedlovku, záporný zkrátí sedlovou trubku i zadní
 * vzpěry (sedlo sedí na trubce) a spodní a horní trubka dosáhnou na představec. Bez fitted je to rám
 * E137 (sedlovka jen při kladném posunu).
 */
export function bikeFrame(saddle = 0, fitted = false) {
  const back = [0.33, -0.56],
    upper = [0.55, -0.195],
    stem = STEM.map(([y, z]) => [STEERING[0] + y, STEERING[1] + z]);
  const seat = fitted ? along(SEAT_TOP, Math.min(0, saddle)) : [...SEAT_TOP];
  const tubes = [
    { from: back, to: [...SEAT_BOTTOM], radius: 0.021, shade: 'enamel' },
    { from: back, to: seat, radius: 0.022, shade: 'enamel' },
    { from: [...SEAT_BOTTOM], to: seat, radius: 0.024, shade: 'enamel' },
    {
      from: [...SEAT_BOTTOM],
      to: fitted ? meet(SEAT_BOTTOM, STEERING, ...stem) : [...STEERING],
      radius: 0.048,
      shade: 'enamel',
    },
    { from: upper, to: fitted ? meet(upper, [0.75, 0.39], ...stem) : [0.75, 0.39], radius: 0.031, shade: 'enamel' },
  ];
  // vysunutá sedlovka; při zasunutí sedla bez rámu podle jezdce (nejvýš o 1 cm) zmizí trubka v sedle
  const post = along(SEAT_TOP, saddle);
  if (saddle > 0.003) tubes.push({ from: seat, to: post, radius: 0.014, shade: 'steel' });
  const boxes = [
    { size: [...SADDLE.size], center: along(SADDLE.center, saddle), shade: 'black' },
    { size: [0.09, 0.13, 0.31], center: [0.47, 0.02], shade: 'black' },
    { size: [0.16, 0.038, 0.26], center: [0.69, -0.56], shade: 'steel' },
    { size: [0.061, 0.03, 0.028], center: [0.72, -0.7], shade: 'red' },
  ];
  return { tubes, boxes };
}
