// Otočení a inverzní kinematika jako čisté funkce (E144): matice 3 × 3 po řádcích, Eulerovy úhly
// v pořadí 'XYZ' jako u three.js a hledání úhlů kloubů metodou nejmenších čtverců. Modul nepotřebuje
// prohlížeč ani three.js, takže jde testovat v Node.
import { clamp } from './math.js';

/** Matice otočení z Eulerových úhlů [x, y, z] v pořadí 'XYZ' jako u three.js: R = Rx · Ry · Rz. */
export function eulerXYZ([x, y, z]) {
  const a = Math.cos(x),
    b = Math.sin(x),
    c = Math.cos(y),
    d = Math.sin(y),
    e = Math.cos(z),
    f = Math.sin(z);
  return [
    [c * e, -c * f, d],
    [a * f + b * e * d, a * e - b * f * d, -b * c],
    [b * f - a * e * d, b * e + a * f * d, a * c],
  ];
}

/** Eulerovy úhly [x, y, z] v pořadí 'XYZ' z matice otočení (jako Euler.setFromRotationMatrix). */
export function eulerFromMatrix(m) {
  const y = Math.asin(clamp(m[0][2], -1, 1));
  if (Math.abs(m[0][2]) < 0.9999999) return [Math.atan2(-m[1][2], m[2][2]), y, Math.atan2(-m[0][1], m[0][0])];
  return [Math.atan2(m[2][1], m[1][1]), y, 0];
}

export const multiply = (m, n) =>
  m.map((row) => [0, 1, 2].map((j) => row[0] * n[0][j] + row[1] * n[1][j] + row[2] * n[2][j]));
export const apply = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
export const transpose = (m) => [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]);
/** Matice se sloupci a, b, c. */
export const columns = (a, b, c) => [0, 1, 2].map((i) => [a[i], b[i], c[i]]);

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function unit(v) {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

// Řešení soustavy A · x = b (A je n × n) Gaussovou eliminací s výběrem hlavního prvku.
function solveLinear(A, b) {
  const n = b.length,
    M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

const squares = (r) => r.reduce((sum, v) => sum + v * v, 0);

/**
 * Úhly kloubů, pro které je součet čtverců residual(θ) nejmenší (Levenbergova–Marquardtova metoda
 * s číselnou Jacobiho maticí). Každý úhel zůstává v mezích [lower, upper]. Výpočet je deterministický:
 * stejný vstup dá stejný výsledek. Vrací θ.
 */
export function leastSquares(residual, start, lower, upper, iterations = 80) {
  const n = start.length,
    h = 1e-7;
  const bound = (theta) => theta.map((v, i) => clamp(v, lower[i], upper[i]));
  let theta = bound(start),
    r = residual(theta),
    cost = squares(r),
    damping = 1e-3;
  for (let it = 0; it < iterations && cost > 1e-24; it++) {
    const J = [];
    for (let i = 0; i < n; i++) {
      const step = theta.slice();
      step[i] += h;
      const ri = residual(step);
      J.push(ri.map((v, k) => (v - r[k]) / h));
    }
    const JtJ = J.map((a) => J.map((b) => dot2(a, b))),
      Jtr = J.map((a) => -dot2(a, r));
    let improved = false;
    for (let tries = 0; tries < 12 && !improved; tries++) {
      const A = JtJ.map((row, i) => row.map((v, j) => v + (i === j ? damping * (1 + JtJ[i][i]) : 0)));
      const next = bound(theta.map((v, i) => v + solveLinear(A, Jtr)[i]));
      const rn = residual(next),
        cn = squares(rn);
      if (cn < cost) {
        // další krok už nic nezlepší (změna pod 1e-12 relativně), řešení je hotové
        if (cost - cn <= 1e-12 * cost) it = iterations;
        theta = next;
        r = rn;
        cost = cn;
        damping = Math.max(1e-9, damping / 4);
        improved = true;
      } else damping *= 8;
    }
    if (!improved) break;
  }
  return theta;
}
const dot2 = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
