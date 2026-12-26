import test from 'node:test';
import assert from 'node:assert/strict';
import { treeType, treeSeason, treeModel, foliageBacklight } from '../src/world/tree-models.js';
import {
  foliageEffectsAllowed,
  getFoliageEffects,
  setFoliageEffects,
  treeInstanceTint,
} from '../src/world/vegetation.js';
import { leafEdge } from '../src/world/leaf-pattern.js';
import { readFileSync } from 'node:fs';

test('olistění z OSM má přednost a chybějící druh odpovídá ploše', () => {
  assert.equal(treeType(1, 'forest', 0), 0);
  assert.equal(treeType(2, 'garden', 0), 1);
  assert.equal(treeType(undefined, 'garden', 0.8), 3);
  assert.equal(treeType(undefined, 'scrub', 0.8), 2);
  assert.equal(treeType(undefined, 'forest', 0.1), 1);
  assert.equal(treeType(undefined, 'forest', 0.9), 0);
  const map = JSON.parse(readFileSync(new URL('../public/data/tree-types.json', import.meta.url)));
  assert.ok(map.trees.length > 6000 && map.land.length > 50);
});
test('čtyři období se mění podle kalendáře a opadavé modely zachovávají větve', () => {
  for (const [month, expected] of [
    [1, 3],
    [3, 0],
    [7, 1],
    [10, 2],
    [12, 3],
  ]) {
    assert.equal(treeSeason(Date.UTC(2026, month - 1, 15) / 86400000), expected);
  }
  for (let type = 0; type < 4; type++) {
    const model = treeModel(type),
      leaf = model.attributes.foliage,
      shell = model.attributes.crownShell;
    assert.ok(leaf.count > 0 && leaf.count / 3 <= 230);
    const woody = Array.from(leaf.array).filter((x) => !x).length;
    assert.ok(woody > 0 && woody < leaf.count);
    assert.equal(leaf.count, model.attributes.position.count);
    assert.equal(shell.count, leaf.count);
    for (let k = 0; k < leaf.count; k++) {
      const s = shell.getX(k);
      assert.ok(s >= 0 && s <= 1, 'crownShell leží v rozsahu 0 až 1');
      if (!leaf.getX(k)) assert.equal(s, 0, 'dřevo nemá okrajovou průsvitnost');
    }
    model.dispose();
  }
});
test('koruny mají oblé normály mířící od středu, kmen zůstává beze změny', () => {
  const model = treeModel(0);
  const { position, normal, foliage } = model.attributes;
  let outward = 0,
    leaves = 0;
  for (let k = 0; k < position.count; k++) {
    if (!foliage.getX(k)) continue;
    leaves++;
    const length = Math.hypot(normal.getX(k), normal.getY(k), normal.getZ(k));
    assert.ok(Math.abs(length - 1) < 1e-4, 'normála má jednotkovou délku');
    // listy leží nad kmenem, normála od středu koruny míří ven z modelu
    const outwardDot =
      normal.getX(k) * position.getX(k) + normal.getY(k) * (position.getY(k) - 5) + normal.getZ(k) * position.getZ(k);
    if (outwardDot > 0) outward++;
  }
  assert.ok(outward / leaves > 0.8, 'většina normál koruny míří ven');
  model.dispose();
});

test('hladké trsy (?stromy=puvodni a nízká předvolba) sdílejí ve společném vrcholu normálu', () => {
  // Olistěná koruna (E148) má každou plošku samostatnou, společné vrcholy proto zůstaly jen hladkým trsům.
  const model = treeModel(0, false);
  const { position, normal, foliage } = model.attributes;
  const byPoint = new Map();
  let shared = 0,
    smooth = 0;
  for (let k = 0; k < position.count; k++) {
    if (!foliage.getX(k)) continue;
    const key = [position.getX(k), position.getY(k), position.getZ(k)].map((v) => v.toFixed(4)).join();
    const n = [normal.getX(k), normal.getY(k), normal.getZ(k)];
    if (byPoint.has(key)) {
      shared++;
      const m = byPoint.get(key);
      if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0.9) smooth++;
    } else byPoint.set(key, n);
  }
  assert.ok(shared > 0 && smooth / shared > 0.9, 'sdílené vrcholy mají téměř stejnou normálu');
  model.dispose();
});

test('olistěné koruny mají stejně trojúhelníků jako hladké a svítí měkce jako jeden objem (E148)', () => {
  for (const type of [0, 2, 3]) {
    const leafy = treeModel(type),
      plain = treeModel(type, false);
    assert.equal(leafy.attributes.position.count, plain.attributes.position.count);
    const { position, normal, foliage, leafPattern } = leafy.attributes;
    const points = [];
    for (let k = 0; k < position.count; k++) {
      if (!foliage.getX(k)) {
        assert.deepEqual([leafPattern.getX(k), leafPattern.getY(k)], [0, 0], 'dřevo vzor listí nemá');
        continue;
      }
      // Rohy plošky mají podíly (1, 0), (0, 1) a (0, 0): všechny leží na okraji větvičky.
      assert.equal(leafEdge(leafPattern.getZ(k), leafPattern.getW(k)), 1);
      points.push([
        position.getX(k),
        position.getY(k),
        position.getZ(k),
        normal.getX(k),
        normal.getY(k),
        normal.getZ(k),
      ]);
    }
    // Hrany mezi sousedními větvičkami nesmí prozradit skoky ve stínování.
    let near = 0,
      soft = 0;
    for (let a = 0; a < points.length; a++)
      for (let b = a + 1; b < points.length; b++) {
        const [p, q] = [points[a], points[b]];
        if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 0.35) continue;
        near++;
        if (p[3] * q[3] + p[4] * q[4] + p[5] * q[5] > 0.7) soft++;
      }
    assert.ok(near > 50 && soft / near > 0.85, `typ ${type}: ${soft}/${near}`);
    // Větvičky přečnívají přes původní obrys, koruna ale nenaroste o víc než třetinu.
    leafy.computeBoundingBox();
    plain.computeBoundingBox();
    const width = (geo) => geo.boundingBox.max.x - geo.boundingBox.min.x;
    assert.ok(width(leafy) > width(plain) * 1.05 && width(leafy) < width(plain) * 1.35);
    leafy.dispose();
    plain.dispose();
  }
});

test('větev jehličnanu se třepí na konci, u kmene zůstává plná (E148)', () => {
  const model = treeModel(1);
  const { foliage, leafPattern } = model.attributes;
  for (let k = 0; k < foliage.count; k += 3) {
    if (!foliage.getX(k)) continue;
    const edges = [0, 1, 2].map((i) => leafEdge(leafPattern.getZ(k + i), leafPattern.getW(k + i)));
    assert.ok(Math.abs(edges[0]) < 1e-6 && edges[1] === 1 && edges[2] === 1, String(edges));
  }
  model.dispose();
});

test('jehličnan má správnou orientaci všech větvových ploch a stupňovitá patra', () => {
  const model = treeModel(1);
  const { position, normal, foliage } = model.attributes;
  let foliageTris = 0;
  let outwardTris = 0;
  for (let i = 0; i < position.count; i += 3) {
    if (!foliage.getX(i)) continue;
    foliageTris++;
    const ax = position.getX(i),
      ay = position.getY(i),
      az = position.getZ(i);
    const bx = position.getX(i + 1) - ax,
      by = position.getY(i + 1) - ay,
      bz = position.getZ(i + 1) - az;
    const cx = position.getX(i + 2) - ax,
      cy = position.getY(i + 2) - ay,
      cz = position.getZ(i + 2) - az;
    const fx = by * cz - bz * cy,
      fy = bz * cx - bx * cz,
      fz = bx * cy - by * cx;
    const nx = normal.getX(i) + normal.getX(i + 1) + normal.getX(i + 2);
    const ny = normal.getY(i) + normal.getY(i + 1) + normal.getY(i + 2);
    const nz = normal.getZ(i) + normal.getZ(i + 1) + normal.getZ(i + 2);
    if (fx * nx + fy * ny + fz * nz > 0) outwardTris++;
  }
  assert.ok(foliageTris >= 100, 'jehličnan má bohatší stupňovitá patra větví');
  assert.equal(outwardTris, foliageTris, 'všechny plochy jehličnanu míří ven');
  model.dispose();
});

test('prosvítání listoví funguje jen ve dne proti slunci a roste k okraji koruny', () => {
  assert.equal(foliageBacklight(1, 0.3, 1, 1), 0);
  assert.equal(foliageBacklight(1, -0.05, 0, 1), 0);
  assert.equal(foliageBacklight(-0.5, 0.3, 0, 1), 0);
  assert.equal(foliageBacklight(0.9, 0.3, 0, 0), 0);
  const inner = foliageBacklight(0.9, 0.25, 0, 0.3);
  const outer = foliageBacklight(0.9, 0.25, 0, 0.9);
  assert.ok(inner > 0 && outer > inner * 2.5, 'vnější okraj koruny prosvítá výrazněji než střed');
});

test('přepínač efektů listoví a odstíny jednotlivých stromů fungují spolehlivě', () => {
  assert.equal(foliageEffectsAllowed(new URLSearchParams('')), true);
  assert.equal(foliageEffectsAllowed(new URLSearchParams('stromy=puvodni')), false);
  setFoliageEffects(false);
  assert.equal(getFoliageEffects(), false);
  setFoliageEffects(true);
  assert.equal(getFoliageEffects(), true);
  const a = treeInstanceTint(0.12);
  const b = treeInstanceTint(0.79);
  for (const c of [...a, ...b]) assert.ok(c > 0.5 && c < 1.5, 'odstín zůstává v přirozených mezích');
  assert.notDeepEqual(a, b, 'různé stromy mají jemně odlišný odstín');
});
