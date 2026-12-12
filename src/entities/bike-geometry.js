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
