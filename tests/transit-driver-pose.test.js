// Póza řidiče MHD vsedě (E147, krok 3): obě postavy řidičů (ridic, ridicka) v kabinách všech vozů z modelu
// MHD. Pánev sedí na sedáku, chodidla stojí na podlaze, dlaně drží volant nebo páku a pult, nic není pod
// podlahou ani nad stropem kabiny a klouby zůstávají v mezích fyzikální postavy.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PROFESSION_MODEL_URL, PROFESSION_ROLES, professionSkeleton } from '../src/entities/character-profession.js';
import { mhModelParts } from '../src/entities/character-mh.js';
import { carModelParts } from '../src/entities/car-model.js';
import { TRANSIT_MODEL_URL, transitCabs } from '../src/entities/transit-model.js';
import {
  DRIVE,
  PART_NAMES,
  boneFrames,
  driveFit,
  palmPoint,
  pointOn,
  poseTuning,
} from '../src/entities/character-skeleton.js';
import { DOOR_GLANCE_TIME, JOINT_LIMITS, characterPose, doorGlance } from '../src/entities/character-pose.js';
import { apply } from '../src/util/ik.js';

const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const mhd = carModelParts(readFileSync('public/' + TRANSIT_MODEL_URL));
const DRIVERS = PROFESSION_ROLES.ridic.map((id) => [id, professionSkeleton(rb, id)]);
const CABS = ['tram-predni', 'tram-zadni', 'tatra', 'bus', 'trolejbus'].flatMap((name) =>
  transitCabs(mhd, name).map((cab) => [name, cab]),
);
const DEG = 180 / Math.PI;
const bone = (name) => PART_NAMES.indexOf(name);

// Póza řidiče ze hry (characterPose) a převod bodů postavy do souřadnic vozu.
function seated(kostra, cab, dvere = 0) {
  const fit = driveFit(kostra, cab);
  const pose = characterPose({ rizeni: fit, dvere, time: 3.7, speed: 0 }, true, poseTuning(kostra));
  const frames = boneFrames(kostra, pose);
  const end = cab.konec;
  const world = (p) => [end * p[0] + fit.offset[0], p[1] + fit.offset[1], end * p[2] + fit.offset[2]];
  const at = (name, p) => world(pointOn(kostra, frames, bone(name), p));
  // rohy kvádru dílu v pohybu
  const corners = (name, ys = [-1, 1]) => {
    const { stred, kvadr } = kostra.dily[name];
    const out = [];
    for (const x of [-1, 1])
      for (const y of ys)
        for (const z of [-1, 1])
          out.push(
            at(name, [stred[0] + (x * kvadr[0]) / 2, stred[1] + (y * kvadr[1]) / 2, stred[2] + (z * kvadr[2]) / 2]),
          );
    return out;
  };
  return { fit, pose, frames, at, corners };
}

test('obě postavy řidičů mají kabinu v každém voze s kabinou', () => {
  assert.deepEqual(
    DRIVERS.map(([id]) => id),
    ['ridic', 'ridicka'],
  );
  assert.deepEqual(
    CABS.map(([name]) => name),
    ['tram-predni', 'tram-zadni', 'tatra', 'bus', 'trolejbus'],
  );
});

test('póza řízení drží meze kloubů a nemá NaN', () => {
  for (const [id, kostra] of DRIVERS)
    for (const [name, cab] of CABS)
      for (const dvere of [0, 0.5, 1]) {
        const { pose, fit } = seated(kostra, cab, dvere);
        assert.ok(fit.offset.every(Number.isFinite), `${id} ${name}`);
        for (const [joint, angles] of Object.entries(pose.joints)) {
          assert.ok(angles.every(Number.isFinite), `${id} ${name} ${joint}`);
          const range = JOINT_LIMITS[joint];
          if (!range) continue;
          ['x', 'y', 'z'].forEach((axis, k) =>
            assert.ok(
              angles[k] >= range[axis][0] - 1e-9 && angles[k] <= range[axis][1] + 1e-9,
              `${id} ${name} ${joint}.${axis} ${(angles[k] * DEG).toFixed(1)}°`,
            ),
          );
        }
        assert.ok(Object.values(pose.root).every(Number.isFinite), `${id} ${name}`);
      }
});

test('řidič sedí pánví na sedáku a chodidly na podlaze, kolena ohnutá kolem pravého úhlu', () => {
  for (const [id, kostra] of DRIVERS)
    for (const [name, cab] of CABS) {
      const { pose, at } = seated(kostra, cab);
      const label = `${id} ${name}`;
      // střed spodku kvádru pánve na sedáku ± 2 cm
      const { stred, kvadr } = kostra.dily.panev;
      const contact = at('panev', [stred[0], stred[1] - kvadr[1] / 2, stred[2]]);
      contact.forEach((v, k) =>
        assert.ok(Math.abs(v - cab.sedak[k]) <= 0.02, `${label} pánev ${k} ${v - cab.sedak[k]}`),
      );
      for (const side of [1, -1]) {
        const ankle = at('lytko' + side, kostra.body['kotnik' + side]);
        assert.ok(Math.abs(ankle[1] - cab.podlaha - kostra.body['kotnik' + side][1]) < 0.01, `${label} kotník ${side}`);
        // chodidla před sedákem, nejvýš 6 cm od bodu nohou z modelu
        const foot = cab.nohy[side > 0 ? 0 : 1];
        assert.ok(Math.hypot(ankle[0] - foot[0], ankle[2] - foot[2]) < 0.06, `${label} chodidlo ${side}`);
        // úhel v koleni (mezi stehnem a lýtkem) 85–105°, tedy ohnutí kloubu 75–95°
        const knee = 180 - pose.joints['lytko' + side][0] * DEG;
        assert.ok(knee >= 85 && knee <= 105, `${label} úhel v koleni ${knee.toFixed(0)}°`);
        // stehno míří dopředu a mírně dolů (koleno níž než kyčel, nejvýš o 15 cm)
        const hip = at('stehno' + side, kostra.body['kycel' + side]),
          kneePoint = at('lytko' + side, kostra.body['koleno' + side]);
        assert.ok(cab.konec * (kneePoint[2] - hip[2]) > 0.3, label);
        assert.ok(hip[1] - kneePoint[1] > 0 && hip[1] - kneePoint[1] < 0.15, `${label} stehno ${side}`);
      }
      // trup opřený, předklon nejvýš 10°
      const trunk = (pose.root.x + pose.joints.hrudnik[0]) * DEG;
      assert.ok(trunk >= -15 && trunk <= 10, `${label} trup ${trunk.toFixed(1)}°`);
      assert.ok(Math.abs(DRIVE.panev + DRIVE.hrudnik) * DEG <= 10);
    }
});

test('dlaně drží volant, nebo páku a pult, do 3 cm a lokty zůstávají dole', () => {
  for (const [id, kostra] of DRIVERS)
    for (const [name, cab] of CABS) {
      const { at } = seated(kostra, cab);
      for (const side of [1, -1]) {
        const label = `${id} ${name} ${side}`;
        const palm = at('predlokti' + side, palmPoint(kostra, side));
        // levá ruka (strana 1) drží levý úchop (model je ukládá z pohledu řidiče: levý, pravý)
        const grip = cab.ruce[side > 0 ? 0 : 1];
        const miss = Math.hypot(...palm.map((v, k) => v - grip[k]));
        assert.ok(miss <= 0.03, `${label} dlaň ${(miss * 100).toFixed(1)} cm`);
        const shoulder = at('hrudnik', kostra.body['rameno' + side]),
          elbow = at('paze' + side, kostra.body['loket' + side]);
        assert.ok(elbow[1] < shoulder[1] - 0.12, `${label} loket`);
        // u volantu jsou lokty pod úchopy
        if (cab.ovladac === 'volant') assert.ok(elbow[1] < palm[1], `${label} loket pod rukou`);
      }
    }
});

test('nic není pod podlahou ani nad stropem kabiny a kolena jsou pod pultem nebo volantem', () => {
  for (const [id, kostra] of DRIVERS)
    for (const [name, cab] of CABS) {
      const { corners, at } = seated(kostra, cab);
      const label = `${id} ${name}`;
      for (const part of PART_NAMES)
        for (const c of corners(part)) {
          assert.ok(c[1] >= cab.podlaha - 0.02, `${label} ${part} pod podlahou ${c[1]}`);
          assert.ok(c[1] <= cab.strop - 0.1, `${label} ${part} u stropu ${c[1]}`);
        }
      const top = at('hlava', kostra.body.temeno);
      assert.ok(top[1] < cab.strop - 0.3, `${label} temeno`);
      // kolena (konec kvádru stehna u kolena) pod nejnižším úchopem: pult a volant jsou nad nimi
      const knees = Math.max(...[1, -1].flatMap((side) => corners('stehno' + side, [-1]).map((c) => c[1])));
      const low = Math.min(...cab.ruce.map((r) => r[1]));
      assert.ok(knees < low - 0.05, `${label} kolena ${knees.toFixed(2)} pult ${low.toFixed(2)}`);
    }
});

test('v zastávce řidič otočí hlavu ke dveřím o 25–40° za 0,6 s a po zavření zpět', () => {
  assert.equal(DOOR_GLANCE_TIME, 0.6);
  let glance = 0;
  for (let t = 0; t < 0.3 - 1e-9; t += 0.1) glance = doorGlance(glance, true, 0.1);
  assert.ok(Math.abs(glance - 0.5) < 1e-9);
  for (let t = 0; t < 0.5; t += 0.1) glance = doorGlance(glance, true, 0.1);
  assert.equal(glance, 1);
  glance = doorGlance(glance, false, 0.6);
  assert.equal(glance, 0);
  assert.equal(doorGlance(NaN, true, 0.06), 0.1);
  for (const [id, kostra] of DRIVERS)
    for (const [name, cab] of CABS) {
      const label = `${id} ${name}`;
      for (const [dvere, lo, hi] of [
        [0, -1, 5],
        [1, 25, 40],
      ]) {
        const { frames, fit } = seated(kostra, cab, dvere);
        // směr pohledu hlavy ve voze: dveře jsou na straně −x vozu
        const look = apply(frames[bone('hlava')].rotation, [0, 0, 1]).map((v, k) => (k === 1 ? v : v * cab.konec));
        const toDoors = Math.atan2(-look[0], cab.konec * look[2]) * DEG;
        assert.ok(toDoors >= lo && toDoors <= hi, `${label} ${dvere} ${toDoors.toFixed(1)}°`);
        assert.ok(Math.abs(Math.asin(look[1]) * DEG) < 8, `${label} hlava vodorovně`);
        assert.equal(fit.yaw, cab.konec > 0 ? 0 : Math.PI);
      }
    }
});
