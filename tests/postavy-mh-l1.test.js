// Úroveň L1 realistických chodců (E144, oprava po kroku 8). Hra kreslí všechny chodce na L1 i zblízka,
// takže L1 musí ukazovat látku a boty tam, kde je ukazuje L0 (náhledy z Blenderu). Na snímku kroku 8
// prosvítala kůže švem rukávu ženského obleku a kotník ponožkou shoes06. Příčina byla v datech: kopie
// vrcholu na švu UV se navázaly na tělo každá zvlášť a na typech se rozešly (kusy.sjednot_vazbu_svu),
// a boty L1 se neodsouvaly nad širší kotník těla L1 (sestav.py urovne).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { MH_MODEL_URL, composeMh, mhModelParts, placePiece, podobaChodce } from '../src/entities/character-mh.js';
import { CHARACTER_SLOTS } from '../src/entities/character-model.js';

const model = mhModelParts(readFileSync('public/' + MH_MODEL_URL));
const grey = Array.from({ length: CHARACTER_SLOTS.length }, () => [0.5, 0.5, 0.5]);
// referenční těla vazby (REFERENCE v tools/postavy_mh/kusy.py): na nich kopie vrcholu leží v jednom bodě
const REFERENCE = { muz: 'M2', zena: 'Z2' };

test('švy kusů L0 a L1: kopie vrcholu na švu UV leží na každém typu v jednom bodě', () => {
  const typy = model.extras.typy;
  let checked = 0;
  for (const [name, kus] of Object.entries(model.extras.kusy)) {
    if (!['obleceni', 'boty'].includes(kus.druh)) continue;
    const types = Object.keys(typy).filter((t) => t !== 'hrdina' && typy[t].pohlavi === kus.pohlavi);
    for (const level of ['L0', 'L1']) {
      const mesh = `kus-${name}-${level}`;
      const ref = placePiece(model, REFERENCE[kus.pohlavi], mesh).position;
      // skupiny vrcholů se stejnou polohou na referenčním těle (do 0,01 mm)
      const groups = new Map();
      for (let i = 0; i < ref.length / 3; i++) {
        const key = [0, 1, 2].map((k) => Math.round(ref[3 * i + k] * 1e5)).join(',');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
      }
      const seams = [...groups.values()].filter((g) => g.length > 1);
      assert.ok(seams.length > 0, `${mesh}: žádný šev`);
      for (const typ of types) {
        const p = placePiece(model, typ, mesh).position;
        let worst = 0;
        for (const [a, ...rest] of seams)
          for (const b of rest)
            worst = Math.max(
              worst,
              Math.hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2]),
            );
        assert.ok(worst < 1e-4, `${mesh} na ${typ}: šev rozevřený o ${(worst * 1000).toFixed(1)} mm`);
        checked++;
      }
    }
  }
  assert.ok(checked >= 100, `zkontrolováno ${checked} kombinací kusu, úrovně a typu`);
});

// Druh vrstvy části složené postavy: 1 kůže, 2 oblečení a boty, 3 vlasy, oči a doplňky.
function layerOf(name) {
  if (name.startsWith('telo-')) return 1;
  if (/^kus-(oci|long|short|bob|braid|ponytail|ksiltovka|batoh)/.test(name)) return 3;
  return 2;
}

/**
 * První viditelná vrstva (líc, jako materiál FrontSide) v pravidelné mřížce vodorovných paprsků
 * z azimutu az: Map(buňka → [hloubka, vrstva, výška bodu]). Mřížka je v souřadnicích pohledu, takže
 * L0 a L1 téže podoby se porovnávají paprsek po paprsku.
 */
function firstLayers(c, az, step) {
  const P = c.position,
    I = c.index;
  const layer = new Uint8Array(P.length / 3);
  for (const [name, [first, count]] of Object.entries(c.ranges)) layer.fill(layerOf(name), first, first + count);
  const d = [-Math.sin(az), 0, -Math.cos(az)],
    right = [Math.cos(az), 0, -Math.sin(az)];
  const n = P.length / 3,
    pr = new Float64Array(n),
    pd = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    pr[i] = P[3 * i] * right[0] + P[3 * i + 2] * right[2];
    pd[i] = P[3 * i] * d[0] + P[3 * i + 2] * d[2];
  }
  const out = new Map();
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t],
      b = I[t + 1],
      e = I[t + 2];
    const ya = P[3 * a + 1],
      yb = P[3 * b + 1],
      ye = P[3 * e + 1];
    const area = (pr[b] - pr[a]) * (ye - ya) - (pr[e] - pr[a]) * (yb - ya);
    // líc míří proti paprsku: v soustavě (vpravo, nahoru) je obíhá proti směru hodinových ručiček
    if (area <= 1e-14) continue;
    const x0 = Math.ceil(Math.min(pr[a], pr[b], pr[e]) / step),
      x1 = Math.floor(Math.max(pr[a], pr[b], pr[e]) / step);
    const y0 = Math.ceil(Math.min(ya, yb, ye) / step),
      y1 = Math.floor(Math.max(ya, yb, ye) / step);
    for (let yy = y0; yy <= y1; yy++)
      for (let xx = x0; xx <= x1; xx++) {
        const r = xx * step,
          y = yy * step;
        const w1 = ((r - pr[a]) * (ye - ya) - (pr[e] - pr[a]) * (y - ya)) / area,
          w2 = ((pr[b] - pr[a]) * (y - ya) - (r - pr[a]) * (yb - ya)) / area;
        if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
        const depth = pd[a] + w1 * (pd[b] - pd[a]) + w2 * (pd[e] - pd[a]),
          key = yy * 4096 + xx;
        const old = out.get(key);
        if (!old || depth < old[0]) out.set(key, [depth, layer[a], y]);
      }
  }
  return out;
}

// Meze podle měření po opravě (8 azimutů, krok 6 mm): kůže místo látky nejvýš 0,52 % paprsků (Z5
// female_casualsuit01, lemy rukávů a nohavic L1 končí jinde než L0), u kotníku nejvýš 94 paprsků (Z6 a shoes06).
// Před opravou: ženský oblek 1,05–1,23 % a u kotníku 465–625 paprsků.
test('L1 ukazuje látku a boty tam, kde je ukazuje L0, u všech 40 podob chodců', () => {
  const step = 0.006,
    azimuths = 8;
  for (let v = 0; v < 40; v++) {
    const podoba = podobaChodce(v);
    const c0 = composeMh(model, podoba, 'L0', grey),
      c1 = composeMh(model, podoba, 'L1', grey);
    let rays = 0,
      skin = 0,
      ankle = 0;
    for (let k = 0; k < azimuths; k++) {
      const az = (2 * Math.PI * k) / azimuths + 0.07;
      const A = firstLayers(c0, az, step),
        B = firstLayers(c1, az, step);
      for (const [key, a] of A) {
        const b = B.get(key);
        if (!b) continue;
        rays++;
        // L0 vidí látku nebo boty, L1 na stejném paprsku kůži
        if (a[1] === 2 && b[1] === 1) {
          skin++;
          if (b[2] < 0.3) ankle++;
        }
      }
    }
    const share = skin / rays;
    assert.ok(share < 0.006, `${v} ${podoba.typ} ${podoba.obleceni}: kůže místo látky ${(share * 100).toFixed(2)} %`);
    assert.ok(ankle <= 100, `${v} ${podoba.typ} ${podoba.boty}: kůže místo bot u kotníku ${ankle} paprsků`);
  }
});
