// Číselné meze se předávají v pořadí min ≤ max.
export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Překrytí dvou obdélníkových půdorysů na osách prvního z nich. První má směr (tx, tz), polovinu
 * délky `halfLen` a polovinu šířky `halfWidth`; (dx, dz) vede od jeho středu ke středu druhého.
 * Druhý je natočený do směru (fx, fz). `margin` je rezerva v podélném směru prvního.
 */
export function boxesOverlap(dx, dz, tx, tz, halfLen, halfWidth, fx, fz, otherHalfLen, otherHalfWidth, margin = 0) {
  const parallel = Math.abs(fx * tx + fz * tz),
    across = Math.abs(fx * tz - fz * tx);
  return (
    Math.abs(dx * tx + dz * tz) < halfLen + otherHalfLen * parallel + otherHalfWidth * across + margin &&
    Math.abs(dx * tz - dz * tx) < halfWidth + otherHalfLen * across + otherHalfWidth * parallel
  );
}

/** Zaokrouhlí částku (Kč) na nejbližší násobek pěti. */
export function roundToFive(amount) {
  return Math.round(amount / 5) * 5;
}

export function clamp01(value) {
  // Podíl na dolní mezi používá kladnou nulu.
  return clamp(value, 0, 1) + 0;
}

/** Druhá mocnina vzdálenosti bodu (x, z) od úsečky (ax, az)–(bx, bz). */
export function segmentDistance2(x, z, ax, az, bx, bz) {
  const dx = bx - ax,
    dz = bz - az,
    length2 = dx * dx + dz * dz;
  const t = length2 ? clamp(((x - ax) * dx + (z - az) * dz) / length2, 0, 1) : 0;
  return (ax + t * dx - x) ** 2 + (az + t * dz - z) ** 2;
}

/**
 * Druhá mocnina vzdálenosti úsečky (ax, az)–(bx, bz) od obdélníku [x0, x1] × [z0, z1].
 * Úsečka, která obdélník protne nebo v něm leží, má vzdálenost 0.
 */
export function segmentBoxDistance2(ax, az, bx, bz, x0, z0, x1, z1) {
  // Ořez úsečky obdélníkem (Liang–Barsky): zbude-li z ní kus, obdélník protíná.
  let t0 = 0,
    t1 = 1;
  const dx = bx - ax,
    dz = bz - az;
  for (const [p, q] of [
    [-dx, ax - x0],
    [dx, x1 - ax],
    [-dz, az - z0],
    [dz, z1 - az],
  ]) {
    if (p === 0) {
      if (q < 0) {
        t0 = 1;
        t1 = 0;
        break;
      }
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
  }
  if (t0 <= t1) return 0;
  const box2 = (x, z) => Math.max(x0 - x, 0, x - x1) ** 2 + Math.max(z0 - z, 0, z - z1) ** 2;
  return Math.min(
    box2(ax, az),
    box2(bx, bz),
    segmentDistance2(x0, z0, ax, az, bx, bz),
    segmentDistance2(x1, z0, ax, az, bx, bz),
    segmentDistance2(x0, z1, ax, az, bx, bz),
    segmentDistance2(x1, z1, ax, az, bx, bz),
  );
}
