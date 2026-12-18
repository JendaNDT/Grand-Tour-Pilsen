// Pózy s lopatou (E146, krok 5): kopání a opírání o lopatu u všech pěti dělníků. Pravá dlaň drží
// rukojeť, levá násadu; lopata se počítá z dlaní (shovelPlacement), takže ruce nikdy nesjedou z násady.
// Meze kloubů jsou meze fyzikální postavy (JOINT_LIMITS v character-pose.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PROFESSION_MODEL_URL, PROFESSION_ROLES, professionSkeleton } from '../src/entities/character-profession.js';
import { mhModelParts } from '../src/entities/character-mh.js';
import {
  DIG_CYCLE,
  DIG_KEYS,
  PART_NAMES,
  SHOVEL,
  boneFrames,
  palmPoint,
  pointOn,
  poseTuning,
  shovelPlacement,
} from '../src/entities/character-skeleton.js';
import { JOINT_LIMITS, characterPose, chosenActivity, digFrame } from '../src/entities/character-pose.js';
import { LOPATA } from '../src/world/roadworks-props.js';

const rb = mhModelParts(readFileSync('public/' + PROFESSION_MODEL_URL));
const DELNICI = PROFESSION_ROLES.delnik.map((id) => [id, professionSkeleton(rb, id)]);
const DEG = 180 / Math.PI;
const STAND = { speed: 0, time: 0.4, seed: 7, grounded: true };
const TIMES = Array.from({ length: 161 }, (_, i) => (i * DIG_CYCLE) / 160);

const palms = (kostra, pose, tuning) => {
  const frames = boneFrames(kostra, pose, tuning);
  const palm = (side) => pointOn(kostra, frames, PART_NAMES.indexOf('predlokti' + side), palmPoint(kostra, side));
  return { right: palm(-1), left: palm(1), frames };
};
// vzdálenost bodu od násady (úsečka od rukojeti po konec násady)
const fromShaft = (p, { origin, osa }) => {
  const d = p.map((v, k) => v - origin[k]);
  const t = Math.min(Math.max(d[0] * osa[0] + d[1] * osa[1] + d[2] * osa[2], -LOPATA.horni), LOPATA.delka);
  return Math.hypot(...d.map((v, k) => v - t * osa[k]));
};
const tipY = ({ origin, osa }) => origin[1] + SHOVEL.spicka * osa[1];
const dig = (time) => ({ ...STAND, kopani: 1, digTime: time });
const lean = { ...STAND, opirani: 1 };

test('lopata v pózách má rozměry modelu lopaty', () => {
  assert.equal(SHOVEL.leva, -LOPATA.leva);
  assert.ok(Math.abs(SHOVEL.spicka + LOPATA.spicka) < 1e-9, `${SHOVEL.spicka} × ${LOPATA.spicka}`);
  // klíčové pózy pokrývají cyklus od začátku a jdou po sobě
  assert.equal(DIG_KEYS[0].u, 0);
  for (let i = 1; i < DIG_KEYS.length; i++) assert.ok(DIG_KEYS[i].u > DIG_KEYS[i - 1].u && DIG_KEYS[i].u < 1);
});

test('pózy s lopatou drží meze kloubů a klíčové pózy je nepřekračují', () => {
  for (const [id, kostra] of DELNICI) {
    const tuning = poseTuning(kostra),
      { kopani, opirani } = tuning.shovel;
    for (const key of [...kopani, opirani]) {
      for (const [name, angles] of Object.entries(key.joints)) {
        const range = JOINT_LIMITS[name];
        if (!range) continue;
        ['x', 'y', 'z'].forEach((axis, k) =>
          assert.ok(
            angles[k] >= range[axis][0] - 1e-9 && angles[k] <= range[axis][1] + 1e-9,
            `${id} ${key.u ?? 'opirani'} ${name}.${axis} ${(angles[k] * DEG).toFixed(1)}°`,
          ),
        );
      }
    }
    // v čase klíčové pózy vrátí characterPose právě její úhly (meze nic neořízly)
    for (const key of kopani) {
      const pose = characterPose(dig(key.u * DIG_CYCLE), true, tuning);
      for (const [name, angles] of Object.entries(key.joints))
        angles.forEach((v, k) => assert.ok(Math.abs(pose.joints[name][k] - v) < 1e-6, `${id} ${key.u} ${name}`));
    }
    for (const time of TIMES) {
      const pose = characterPose(dig(time), true, tuning);
      for (const [name, angles] of Object.entries(pose.joints)) {
        const range = JOINT_LIMITS[name];
        if (range) ['x', 'y', 'z'].forEach((axis, k) => assert.ok(angles[k] >= range[axis][0] - 1e-9));
        if (range) ['x', 'y', 'z'].forEach((axis, k) => assert.ok(angles[k] <= range[axis][1] + 1e-9));
      }
    }
  }
});

test('obě ruce jsou v celém cyklu kopání i při opírání do 3 cm od násady', () => {
  for (const [id, kostra] of DELNICI) {
    const tuning = poseTuning(kostra);
    let worst = 0;
    for (const time of TIMES) {
      const pose = characterPose(dig(time), true, tuning),
        shovel = shovelPlacement(kostra, pose, tuning),
        { right, left } = palms(kostra, pose, tuning);
      worst = Math.max(worst, fromShaft(right, shovel), fromShaft(left, shovel));
      // levá dlaň leží na násadě zhruba 0,45 m pod rukojetí (pravou dlaní)
      const along = Math.hypot(...left.map((v, k) => v - right[k]));
      assert.ok(Math.abs(along - SHOVEL.leva) < 0.06, `${id} ${time.toFixed(2)} s: levá ${along.toFixed(3)} m`);
    }
    assert.ok(worst < 0.03, `${id} kopání: ${(worst * 100).toFixed(1)} cm`);
    const pose = characterPose(lean, true, tuning),
      shovel = shovelPlacement(kostra, pose, tuning),
      { right, left } = palms(kostra, pose, tuning);
    for (const palm of [right, left]) {
      assert.ok(fromShaft(palm, shovel) < 0.03, `${id} opírání: ${(fromShaft(palm, shovel) * 100).toFixed(1)} cm`);
      // dlaně leží na rukojeti: nejvýš 5 cm pod jejím koncem
      assert.ok(shovel.origin[1] - palm[1] < 0.05 && palm[1] - shovel.origin[1] < LOPATA.horni + 0.01, id);
    }
  }
});

test('list se při zabodnutí dotkne země a nikdy není pod zemí víc než 5 cm', () => {
  for (const [id, kostra] of DELNICI) {
    const tuning = poseTuning(kostra);
    const stab = tuning.shovel.kopani.find((key) => key.zem);
    const at = (time) => shovelPlacement(kostra, characterPose(dig(time), true, tuning), tuning);
    const touch = tipY(at(stab.u * DIG_CYCLE));
    assert.ok(Math.abs(touch) <= 0.03, `${id} zabodnutí: špička ${(touch * 100).toFixed(1)} cm`);
    const lowest = Math.min(...TIMES.map((time) => tipY(at(time))));
    assert.ok(lowest >= -0.05, `${id}: nejníž ${(lowest * 100).toFixed(1)} cm`);
    // list se zabodne šikmo: násada 15–45° od svislice
    const tilt = Math.acos(-at(stab.u * DIG_CYCLE).osa[1]) * DEG;
    assert.ok(tilt > 15 && tilt < 45, `${id} sklon při zabodnutí ${tilt.toFixed(0)}°`);
  }
});

test('kopání: nabrání se záklonem, otočení trupu o 60° k hromadě a návrat', () => {
  const keyAt = (u) => DIG_KEYS.find((key) => key.u === u);
  for (const [id, kostra] of DELNICI) {
    const tuning = poseTuning(kostra);
    const at = (u) => {
      const pose = characterPose(dig(u * DIG_CYCLE), true, tuning);
      return { pose, shovel: shovelPlacement(kostra, pose, tuning), frames: palms(kostra, pose, tuning).frames };
    };
    // nabrání: lopata skoro vodorovně (do 25° od vodorovné), trup se narovná proti zabodnutí
    const lift = at(0.5),
      stab = at(0.2);
    const slope = Math.asin(-lift.shovel.osa[1]) * DEG;
    assert.ok(slope < 25, `${id} nabrání ${slope.toFixed(0)}°`);
    assert.ok(lift.pose.root.x < stab.pose.root.x - 0.15, `${id} záklon při nabrání`);
    // odhoz: hrudník natočený o 60° (± 6°) k hromadě vpravo (strana −x, viz roadworks-sites.js)
    const chest = at(0.7).frames[PART_NAMES.indexOf('hrudnik')].rotation;
    const turn = Math.atan2(chest[0][2], chest[2][2]) * DEG;
    assert.ok(Math.abs(turn + 60) < 6, `${id} otočení trupu ${turn.toFixed(0)}°`);
    assert.ok(keyAt(0.7).root.yaw < 0, 'hromada leží vpravo (−x)');
    // cyklus se uzavře: konec navazuje na začátek
    const first = characterPose(dig(0), true, tuning),
      last = characterPose(dig(DIG_CYCLE - 1e-6), true, tuning);
    for (const name of Object.keys(first.joints))
      first.joints[name].forEach((v, k) => assert.ok(Math.abs(last.joints[name][k] - v) < 1e-3, `${id} ${name}`));
  }
});

test('opírání: lopata svisle, list na zemi 0,35 m před špičkami a rukojeť ve výšce hrudníku', () => {
  for (const [id, kostra] of DELNICI) {
    const tuning = poseTuning(kostra),
      pose = characterPose(lean, true, tuning),
      shovel = shovelPlacement(kostra, pose, tuning);
    assert.deepEqual(shovel.osa, [0, -1, 0]);
    assert.ok(Math.abs(tipY(shovel)) < 1e-9, id);
    const toes = Math.max(kostra.body.kotnik1[2], kostra.body['kotnik-1'][2]) + 0.15;
    assert.ok(Math.abs(shovel.origin[2] - toes - 0.35) < 0.03, `${id} list ${(shovel.origin[2] - toes).toFixed(2)} m`);
    // hrudník = od pasu po krk (lopata je dlouhá 1,456 m, u dělnice sahá rukojeť až ke krku)
    const { pas, krk } = kostra.body;
    assert.ok(shovel.origin[1] > pas[1] && shovel.origin[1] < krk[1], `${id} rukojeť ${shovel.origin[1].toFixed(2)} m`);
    // mírný předklon a váha na jedné noze (pánev nakloněná, jedno koleno pokrčené)
    assert.ok(pose.root.x > 0.05 && pose.root.x < 0.25 && Math.abs(pose.root.z) > 0.02, id);
    assert.notEqual(pose.joints.lytko1[0].toFixed(3), pose.joints['lytko-1'][0].toFixed(3));
  }
});

test('pózy s lopatou nemají u všech pěti dělníků NaN', () => {
  for (const [id, kostra] of DELNICI) {
    const tuning = poseTuning(kostra);
    const states = [
      ...TIMES.map(dig),
      lean,
      { ...STAND, kopani: 0.5, opirani: 0.5, digTime: 1 },
      { ...STAND, kopani: 0.3, speed: 1.2, phase: 2 },
      { ...STAND, kopani: 1, digTime: NaN },
      { ...STAND, kopani: 1, digTime: -7.3 },
      { ...STAND, kopani: 1, time: 1e6 },
      { ...STAND, opirani: 1, grounded: false, vy: -3 },
    ];
    for (const state of states) {
      const pose = characterPose(state, true, tuning),
        shovel = shovelPlacement(kostra, pose, tuning);
      const numbers = [
        ...Object.values(pose.joints).flat(),
        ...Object.values(pose.root),
        ...shovel.origin,
        ...shovel.osa,
        ...shovel.list,
      ];
      assert.ok(numbers.every(Number.isFinite), `${id} ${JSON.stringify(state)}`);
      // vydutá strana listu je kolmo k násadě
      const along = shovel.list.reduce((sum, v, k) => sum + v * shovel.osa[k], 0);
      assert.ok(Math.abs(along) < 1e-9 && Math.abs(Math.hypot(...shovel.list) - 1) < 1e-9, id);
    }
  }
});

test('bez kopání a opírání se póza nemění a lopata není vidět', () => {
  const [, kostra] = DELNICI[0],
    tuning = poseTuning(kostra);
  const walk = { speed: 1.3, phase: 1.1, time: 2, seed: 4, grounded: true };
  const base = characterPose(walk, true, tuning);
  assert.equal(base.lopata, null);
  assert.equal(shovelPlacement(kostra, base, tuning), null);
  for (const extra of [{ kopani: 0 }, { opirani: 0 }, { kopani: NaN, opirani: -1 }])
    assert.deepEqual(characterPose({ ...walk, ...extra }, true, tuning), base);
  // váha nad 1 je plná váha
  assert.deepEqual(
    characterPose({ ...walk, kopani: 4, digTime: 1 }, true, tuning),
    characterPose({ ...walk, kopani: 1, digTime: 1 }, true, tuning),
  );
});

test('pózy s lopatou se dají spočítat po částech', () => {
  const [, kostra] = DELNICI[4];
  const copy = structuredClone(kostra); // nezmrazená kopie: vlastní tabulka bez mezipaměti
  const tuning = poseTuning(copy);
  let steps = 1;
  while (!tuning.prepareShovel()) steps++;
  assert.equal(steps, DIG_KEYS.length + 1);
  assert.equal(tuning.prepareShovel(), true);
  const close = (a, b, path) => {
    if (typeof a === 'number') return assert.ok(Math.abs(a - b) < 1e-9, path);
    if (typeof a === 'boolean') return assert.equal(a, b, path);
    assert.deepEqual(Object.keys(a), Object.keys(b), path);
    for (const k of Object.keys(a)) close(a[k], b[k], path + '.' + k);
  };
  close(tuning.shovel, poseTuning(kostra).shovel, 'shovel');
  // digFrame projde klíčové pózy dokola (záporný čas i čas za koncem cyklu)
  const keys = tuning.shovel.kopani;
  close(digFrame(keys, -DIG_CYCLE * 0.8), digFrame(keys, DIG_CYCLE * 0.2), 'záporný čas');
  close(digFrame(keys, DIG_CYCLE * 3.5), digFrame(keys, DIG_CYCLE * 0.5), 'další cyklus');
});

test('činnost dělníka daná zvenku a leknutí s lopatou v rukou', () => {
  const [, kostra] = DELNICI[1],
    tuning = poseTuning(kostra);
  assert.deepEqual(chosenActivity({ cinnost: 'bok', cinnostVaha: 0.4 }), {
    telefon: 0,
    bok: 0.4,
    preslap: 0,
    rozhled: 0,
  });
  assert.deepEqual(chosenActivity({ cinnost: 'tanec' }), { telefon: 0, bok: 0, preslap: 0, rozhled: 0 });
  assert.equal(chosenActivity({ cinnost: 'rozhled', cinnostVaha: NaN }).rozhled, 0);
  // ruce v bok hned (bez čekání na činnost chodce), bez s.cinnost jako dřív
  const still = { ...STAND, waiting: true, idle: 0.2 };
  const akimbo = characterPose({ ...still, cinnost: 'bok' }, true, tuning);
  assert.notDeepEqual(akimbo.joints['paze-1'], characterPose(still, true, tuning).joints['paze-1']);
  assert.deepEqual(
    characterPose({ ...still, cinnost: 'bok', cinnostVaha: 0 }, true, tuning),
    characterPose(still, true, tuning),
  );
  // leknutí z klaksonu při kopání pohne pažemi a lopata jde s dlaněmi
  const calm = characterPose(dig(1), true, tuning),
    startled = characterPose({ ...dig(1), startleTime: 0.12 }, true, tuning);
  assert.ok(startled.joints['predlokti-1'][0] < calm.joints['predlokti-1'][0] - 0.1);
  const shovel = shovelPlacement(kostra, startled, tuning),
    { right, left } = palms(kostra, startled, tuning);
  assert.ok(fromShaft(right, shovel) < 0.03 && fromShaft(left, shovel) < 0.03);
});
