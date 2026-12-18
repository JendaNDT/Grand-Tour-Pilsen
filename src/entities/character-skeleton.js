// Kostra postavy jako tabulka (E144). Tabulka nese 3D body kloubů v klidové póze a pro 11 dílů
// fyzikální postavy střed a rozměr kvádru. Z ní se čistými funkcemi počítají díly ragdollu
// (physics/ragdoll.js), kosti chodící a padající sítě (entities/models.js) a čísla pro pózy, kolo,
// krabici pizzy, plavání a telefon. Modul nepotřebuje prohlížeč ani three.js.
//
// KOSTRA_E137 obsahuje přesně čísla dnešních postav (model z Blenderu E136 a E137, postava z kódu
// i ?postava=puvodni), takže z ní vychází totéž co dřív. Tabulky typů MakeHuman (od kroku 7 z GLB)
// mají stejný tvar, jen jiná čísla a body mohou mít nenulové z.
//
// Souřadnice postavy: x do strany (strana 1 leží na +x a je to levá strana postavy, strana −1 pravá),
// y nahoru, z dopředu, metry, počátek na zemi mezi chodidly. Bod je pole [x, y, z].
//
// Tvar tabulky:
//   body: { panev, pas, krk, temeno, oko±1, rameno±1, loket±1, zapesti±1, 'dlan-1', kycel±1,
//           koleno±1, kotnik±1 } – body kloubů (±1 = strana, např. 'rameno1' a 'rameno-1');
//   dily: { <jméno dílu>: { stred: [x, y, z], kvadr: [šířka, výška, hloubka] } } pro 11 dílů;
//   pozy (nepovinné): úhly póz naměřené na modelu, viz poseTuning();
//   telefon (nepovinný, tabulky MakeHuman): { stred: střed telefonu v dlani, osy: [displej, délka, šířka] }
//   – jednotkové osy telefonu v klidové póze (displej míří od dlaně, délka ke konečkům prstů);
//   dlan (nepovinná, tabulky profesí E145): normála pravé dlaně v klidové póze, viz palmNormal().
import {
  CHEST_TILT,
  CRANK_ARM,
  CRANK_Z,
  ANKLE_Y,
  GRIP_Y,
  GRIP_Z,
  HEAD_TILT,
  RIDER_ORIGIN,
  SADDLE,
  SADDLE_MAX,
  SADDLE_MIN,
  SADDLE_TOP,
  SEAT_TUBE,
} from './bike-geometry.js';
import {
  apply,
  columns,
  cross,
  eulerFromMatrix,
  eulerXYZ,
  leastSquares,
  multiply,
  sub,
  transpose,
  unit,
} from '../util/ik.js';

// Pevná stavba fyzikální postavy, společná všem kostrám: pořadí dílů (je to i pořadí kostí sítě),
// rodič, bod tabulky, ve kterém je díl připojený k rodiči, meze kloubu ve stupních (kužel
// [normála, rovina, zkrut], nebo závěs [od, do]), hmotnost v kg (celkem 69,2 kg) a barva dílu
// postavy z kódu.
const STAVBA = [
  { name: 'panev', parent: -1, mass: 12, color: 'shirt' },
  { name: 'hrudnik', parent: 0, mass: 21, color: 'shirt', kloub: 'pas', cone: [25, 20, 25] },
  { name: 'hlava', parent: 1, mass: 5, color: 'skin', kloub: 'krk', cone: [45, 35, 60] },
];
for (const side of [1, -1]) {
  const arm = STAVBA.length;
  STAVBA.push(
    { name: 'paze' + side, parent: 1, mass: 2, color: 'shirt', kloub: 'rameno' + side, cone: [85, 90, 70] },
    { name: 'predlokti' + side, parent: arm, mass: 1.6, color: 'shirt', kloub: 'loket' + side, hinge: [-140, 2] },
  );
  const leg = STAVBA.length;
  STAVBA.push(
    { name: 'stehno' + side, parent: 0, mass: 8, color: 'pants', kloub: 'kycel' + side, cone: [60, 40, 35] },
    { name: 'lytko' + side, parent: leg, mass: 4, color: 'pants', kloub: 'koleno' + side, hinge: [-2, 135] },
  );
}

/** Jména 11 dílů fyzikální postavy v pevném pořadí. */
export const PART_NAMES = Object.freeze(STAVBA.map((part) => part.name));

// Díl (kost), se kterým se bod tabulky pohybuje.
const BOD_KOST = { panev: 'panev', pas: 'hrudnik', krk: 'hlava', temeno: 'hlava', 'dlan-1': 'predlokti-1' };
for (const side of [1, -1])
  Object.assign(BOD_KOST, {
    ['oko' + side]: 'hlava',
    ['rameno' + side]: 'paze' + side,
    ['loket' + side]: 'predlokti' + side,
    ['zapesti' + side]: 'predlokti' + side,
    ['kycel' + side]: 'stehno' + side,
    ['koleno' + side]: 'lytko' + side,
    ['kotnik' + side]: 'lytko' + side,
  });

/** Body tabulky kostry a díl (kost), se kterým se každý z nich pohybuje: { bod: díl }. */
export const POINT_BONES = Object.freeze(BOD_KOST);
/** Jména bodů tabulky kostry. */
export const SKELETON_POINTS = Object.freeze(Object.keys(BOD_KOST));

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * Kostra dnešních postav. Klouby a kvádry jsou čísla fyzikální postavy z E18 (ragdoll.js do E143).
 * Ramena, lokty a zápěstí leží na ose kostí (±0,30 m); viditelná paže je u postavy z kódu i modelu
 * kreslená o ARM_INSET (0,07 m) blíž k tělu. Kotník (0,08 m) a zápěstí (0,855 m) dávají délky lýtka
 * 0,36 m a předloktí 0,29 m, se kterými počítala póza na kole. Temeno, středy očí a dlaň (kotva
 * telefonu) jsou změřené na modelu E137 (hrdina měří 1,80 m).
 */
export const KOSTRA_E137 = freeze({
  body: {
    panev: [0, 0.91, 0],
    pas: [0, 1, 0],
    krk: [0, 1.46, 0],
    temeno: [0, 1.8, 0],
    oko1: [0.038, 1.683, 0.093],
    'oko-1': [-0.038, 1.683, 0.093],
    rameno1: [0.3, 1.42, 0],
    'rameno-1': [-0.3, 1.42, 0],
    loket1: [0.3, 1.145, 0],
    'loket-1': [-0.3, 1.145, 0],
    zapesti1: [0.3, 0.855, 0],
    'zapesti-1': [-0.3, 0.855, 0],
    'dlan-1': [-0.205, 0.78, 0.004],
    kycel1: [0.12, 0.84, 0],
    'kycel-1': [-0.12, 0.84, 0],
    koleno1: [0.12, 0.44, 0],
    'koleno-1': [-0.12, 0.44, 0],
    kotnik1: [0.12, 0.08, 0],
    'kotnik-1': [-0.12, 0.08, 0],
  },
  dily: {
    panev: { stred: [0, 0.91, 0], kvadr: [0.4, 0.18, 0.26] },
    hrudnik: { stred: [0, 1.225, 0], kvadr: [0.45, 0.45, 0.26] },
    hlava: { stred: [0, 1.62, 0], kvadr: [0.24, 0.32, 0.24] },
    paze1: { stred: [0.3, 1.29, 0], kvadr: [0.12, 0.29, 0.14] },
    predlokti1: { stred: [0.3, 0.99, 0], kvadr: [0.115, 0.31, 0.13] },
    stehno1: { stred: [0.12, 0.64, 0], kvadr: [0.17, 0.4, 0.19] },
    lytko1: { stred: [0.12, 0.235, 0], kvadr: [0.17, 0.41, 0.19] },
    'paze-1': { stred: [-0.3, 1.29, 0], kvadr: [0.12, 0.29, 0.14] },
    'predlokti-1': { stred: [-0.3, 0.99, 0], kvadr: [0.115, 0.31, 0.13] },
    'stehno-1': { stred: [-0.12, 0.64, 0], kvadr: [0.17, 0.4, 0.19] },
    'lytko-1': { stred: [-0.12, 0.235, 0], kvadr: [0.17, 0.41, 0.19] },
  },
  // Úhly změřené na modelu E137 (rad): natočení kosti telefonu vůči předloktí, aby displej v ruce
  // před hrudníkem mířil k očím, pravá paže s telefonem (přírůstek k póze v klidu) a ruce v bok
  // (paže strany 1 [x, y, z], ohnutí lokte).
  pozy: {
    telefon: [-1.238, -0.946, -1.323],
    telefonRuka: { paze: [-0.8, 0.5, 0.15], predlokti: -1.5 },
    bok: { paze: [0.78, -0.6, 0.43], predlokti: -1.28 },
  },
});

/**
 * Díly fyzikální postavy pro kostru: pole 11 dílů v pořadí PART_NAMES ve tvaru, který čte
 * physics/ragdoll.js: { name, parent, x, y, z (střed kvádru), size, mass, color, joint: [x, y, z]
 * (kloub k rodiči, pánev ho nemá), cone nebo hinge (meze kloubu ve stupních) }.
 */
export function ragdollParts(kostra) {
  return STAVBA.map((s) => {
    const dil = kostra.dily[s.name];
    const [x, y, z] = dil.stred;
    const part = { name: s.name, parent: s.parent, x, y, z, size: [...dil.kvadr], mass: s.mass, color: s.color };
    if (s.kloub) part.joint = [...kostra.body[s.kloub]];
    if (s.cone) part.cone = [...s.cone];
    if (s.hinge) part.hinge = [...s.hinge];
    return part;
  });
}

/**
 * Počátky kostí v klidové póze v pořadí PART_NAMES: pánev v bodě pánve (kořen kostry), ostatní díly
 * v kloubu, kolem kterého se otáčejí.
 */
export function boneJoints(kostra) {
  return STAVBA.map((s) => [...kostra.body[s.kloub ?? 'panev']]);
}

// Pevné části póz z character-pose.js, se kterými počítají IK rukou v bok a telefonu: paže v klidu
// (odklon od těla do strany a pokrčený loket) a předklon hlavy a hrudníku při pohledu do telefonu.
export const ARM_REST = Object.freeze({ odklon: 0.07, loket: -0.12 });
export const PHONE_LEAN = Object.freeze({ hlava: 0.3, hrudnik: 0.05 });
/** Telefon drží postava 0,30 m před očima a 0,18 m pod nimi. */
export const PHONE_TARGET = Object.freeze({ pred: 0.3, pod: 0.18 });
/** Hloubka krabice pizzy (m) a mezera mezi krabicí a břichem u tabulek MakeHuman. */
export const PIZZA_BOX = 0.36,
  PIZZA_GAP = 0.03;

/**
 * Kotva krabice pizzy na postavě při chůzi (střed krabice v souřadnicích postavy): v pase o 4 cm
 * níž a 10 cm vně levé kyčle. U E137 (tabulka s naměřenými pózami) 27 cm před tělem, tedy
 * (0,22; 0,96; 0,27); u tabulek MakeHuman je zadní stěna krabice 3 cm před přední stěnou
 * kvádru pánve nebo hrudníku (kvádry obsahují aspoň 90 % vrcholů dílu, je to tedy břicho).
 */
export function carryAnchor(kostra) {
  const { kycel1, pas } = kostra.body;
  if (kostra.pozy) return [kycel1[0] + 0.1, pas[1] - 0.04, pas[2] + 0.27];
  const front = Math.max(...['panev', 'hrudnik'].map((d) => kostra.dily[d].stred[2] + kostra.dily[d].kvadr[2] / 2));
  return [kycel1[0] + 0.1, pas[1] - 0.04, front + PIZZA_GAP + PIZZA_BOX / 2];
}

// Výška kyčlí, pro kterou platí délka kroku v character-pose.js (strideLength).
const KYCEL_E137 = 0.84;
// Ve vodě je krk při plavání 0,29 m a při šlapání vody 0,16 m nad hladinou (vidět je hlava a ramena).
const KRK_PLAVANI = 0.29,
  KRK_SLAPANI = 0.16;

const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const bothSides = (f) => (f(1) + f(-1)) / 2;
const RAD = Math.PI / 180;

// Meze kloubu ve tvaru póz (rad): { x: [min, max], y, z } z mezí fyzikální postavy (jako JOINT_LIMITS
// v character-pose.js, kde se natočení na meze ořízne).
function limits(name) {
  const s = STAVBA[PART_NAMES.indexOf(name)];
  if (s.hinge) return { x: [s.hinge[0] * RAD, s.hinge[1] * RAD], y: [0, 0], z: [0, 0] };
  const [normal, plane, twist] = s.cone.map((deg) => deg * RAD);
  return { x: [-normal, normal], y: [-twist, twist], z: [-plane, plane] };
}

/**
 * Úhly paže (přírůstek [x, y, z] ramene a ohnutí lokte k póze v klidu), se kterými bod point
 * na předloktí strany side dosáhne cíle target(frames). pose(θ) dá klouby a kořen pózy, ref = úhly E137,
 * ke kterým se řešení drží (lokty do stran a dozadu jako u E137). Nejdřív se hledá kompromis mezi cílem
 * a úhly E137, pak se zpřesní na cíl. Úhly zůstávají v mezích kloubů.
 */
function reachArm(kostra, side, point, target, pose, ref, extra = null) {
  const arm = limits('paze' + side),
    elbow = limits('predlokti' + side),
    rest = [0, 0, side * ARM_REST.odklon, ARM_REST.loket];
  const lower = [arm.x[0], arm.y[0], arm.z[0], elbow.x[0]].map((v, i) => v - rest[i]),
    upper = [arm.x[1], arm.y[1], arm.z[1], elbow.x[1]].map((v, i) => v - rest[i]);
  const forearm = PART_NAMES.indexOf('predlokti' + side);
  const residual = (weight) => (theta) => {
    const frames = boneFrames(kostra, pose(theta));
    const miss = sub(pointOn(kostra, frames, forearm, point), target(frames));
    return [...miss, ...(extra ? extra(frames) : []), ...theta.map((v, i) => weight * (v - ref[i]))];
  };
  const rough = leastSquares(residual(0.05), ref, lower, upper);
  return leastSquares(residual(1e-4), rough, lower, upper);
}

/** Póza s pevnými klouby joints a pažemi strany side podle θ (přírůstky k póze v klidu). */
function armPose(joints, side, theta) {
  return {
    joints: {
      ...joints,
      ['paze' + side]: [theta[0], theta[1], theta[2] + side * ARM_REST.odklon],
      ['predlokti' + side]: [theta[3] + ARM_REST.loket, 0, 0],
    },
    root: {},
  };
}

/**
 * Ruce v bok pro tabulku bez naměřených úhlů: IK dvou článků. Zápěstí strany 1 jde do pasu 2 cm vně
 * boku kvádru pánve a 2 cm před osu pasu, loket do strany a dozadu (k úhlům E137). Vrací úhly ve tvaru
 * KOSTRA_E137.pozy.bok.
 */
export function akimboTarget(kostra) {
  const { panev } = kostra.dily,
    pas = kostra.body.pas;
  return [panev.stred[0] + panev.kvadr[0] / 2 + 0.02, pas[1], pas[2] + 0.02];
}
function akimboFit(kostra) {
  const ref = KOSTRA_E137.pozy.bok,
    target = akimboTarget(kostra);
  const theta = reachArm(
    kostra,
    1,
    kostra.body.zapesti1,
    () => target,
    (t) => armPose({}, 1, t),
    [...ref.paze, ref.predlokti],
  );
  return { paze: theta.slice(0, 3), predlokti: theta[3] };
}

/** Pevné klouby pózy s telefonem (hlava a hrudník skloněné, levá ruka v klidu). */
const PHONE_JOINTS = { hlava: [PHONE_LEAN.hlava, 0, 0], hrudnik: [PHONE_LEAN.hrudnik, 0, 0] };

/** Střed očí v póze a bod, kam patří telefon (0,30 m před očima a 0,18 m pod nimi). */
export function phoneGoal(kostra, frames) {
  const head = PART_NAMES.indexOf('hlava');
  const eyes = [0, 1, 2].map(
    (k) =>
      (pointOn(kostra, frames, head, kostra.body.oko1)[k] + pointOn(kostra, frames, head, kostra.body['oko-1'])[k]) / 2,
  );
  return { eyes, target: [eyes[0], eyes[1] - PHONE_TARGET.pod, eyes[2] + PHONE_TARGET.pred] };
}

/**
 * Telefon pro tabulku s osami telefonu (MakeHuman): IK pravé paže na bod před očima a natočení kosti
 * telefonu vůči předloktí tak, aby displej mířil k očím a horní hrana telefonu od nich. Vrací
 * { ruka: přírůstky pravé paže a lokte ve tvaru pozy.telefonRuka, rotace: [x, y, z] kosti telefonu }.
 */
function phoneFit(kostra) {
  const ref = KOSTRA_E137.pozy.telefonRuka,
    phone = kostra.telefon;
  const pose = (theta) => armPose(PHONE_JOINTS, -1, theta);
  const theta = reachArm(kostra, -1, phone.stred, (frames) => phoneGoal(kostra, frames).target, pose, [
    ...ref.paze,
    ref.predlokti,
  ]);
  const frames = boneFrames(kostra, pose(theta)),
    forearm = frames[PART_NAMES.indexOf('predlokti-1')].rotation;
  const center = pointOn(kostra, frames, PART_NAMES.indexOf('predlokti-1'), phone.stred);
  const view = unit(sub(phoneGoal(kostra, frames).eyes, center));
  const up = unit(
    sub(
      [0, 1, 0],
      view.map((v) => v * view[1]),
    ),
  );
  const wanted = columns(view, up, cross(view, up)),
    rest = columns(...phone.osy);
  return {
    ruka: { paze: theta.slice(0, 3), predlokti: theta[3] },
    rotace: eulerFromMatrix(multiply(multiply(transpose(forearm), wanted), transpose(rest))),
  };
}

// ---- zatčení (E145): ruce nahoru a gesto „stůj“

/**
 * Normála pravé dlaně v klidové póze (kam dlaň hledí, u visící ruky k tělu, tedy na +x): z tabulky
 * profese (dlan), z os telefonu (MakeHuman), jinak k tělu (E137).
 */
export function palmNormal(kostra) {
  return unit(kostra.dlan ?? kostra.telefon?.osy[0] ?? [1, 0, 0]);
}

/** Bod dlaně strany side v klidové póze: pravá je bod tabulky dlan-1, levá jeho zrcadlo podle zápěstí. */
export function palmPoint(kostra, side) {
  const b = kostra.body,
    p = b['dlan-1'];
  if (side < 0) return [...p];
  const right = b['zapesti-1'],
    left = b.zapesti1;
  return [left[0] - (p[0] - right[0]), left[1] + p[1] - right[1], left[2] + p[2] - right[2]];
}

/**
 * Ruce nahoru: dlaň strany 1 nad = 8 cm nad temenem a pred = 3 cm před středem hlavy, loket ohnutý
 * o loket (40°). Ramenní kloub zvedne paži nejvýš asi 70° nad vodorovnou, proto mírně pokrčené lokty
 * znamenají ruce do široka: vzdálenost dlaně od ramene dá ohnutí lokte a z ní vyjde odstup dlaně do strany.
 * Paže je pak nad vodorovnou, předloktí skoro svisle a dlaně hledí dopředu.
 */
export const HANDS_UP = Object.freeze({ nad: 0.08, pred: 0.03, loket: (40 * Math.PI) / 180 });
// Výchozí úhly pro IK rukou nahoře (přírůstky strany 1): paže zvednutá přes upažení se zkrutem.
const HANDS_UP_REF = [-1.2, -0.9, 1.35, -0.6];

/** Cíl dlaně strany 1 při rukou nahoře v souřadnicích postavy. */
export function handsUpTarget(kostra) {
  const { temeno, rameno1 } = kostra.body,
    forearm = PART_NAMES.indexOf('predlokti1');
  // vzdálenost dlaně od ramene při lokti ohnutém o HANDS_UP.loket (nezávisí na natočení ramene)
  const frames = boneFrames(kostra, { joints: { predlokti1: [-HANDS_UP.loket, 0, 0] }, root: {} });
  const reach = distance(
    frames[PART_NAMES.indexOf('paze1')].origin,
    pointOn(kostra, frames, forearm, palmPoint(kostra, 1)),
  );
  const y = temeno[1] + HANDS_UP.nad,
    z = kostra.dily.hlava.stred[2] + HANDS_UP.pred;
  const side = Math.sqrt(Math.max(0, reach ** 2 - (y - rameno1[1]) ** 2 - (z - rameno1[2]) ** 2));
  return [rameno1[0] + side, y, z];
}
function handsUpFit(kostra) {
  const target = handsUpTarget(kostra);
  const theta = reachArm(
    kostra,
    1,
    palmPoint(kostra, 1),
    () => target,
    (t) => armPose({}, 1, t),
    HANDS_UP_REF,
  );
  return { paze: theta.slice(0, 3), predlokti: theta[3] };
}

/**
 * Gesto „stůj“: pravá ruka zvednutá před ramenem dlaní k hráči. Hráč stojí hrac = 1,2 m před policistou
 * (tam ho policista zastaví), cílem pohledu dlaně je jeho hrudník v 72 % výšky temene. Postava nemá
 * zápěstí: dlaň hledí dopředu, jen když paže i předloktí leží v rovině ramen, natažená paže vpřed by
 * dlaň otočila k zemi nebo do strany. IK proto hledá kompromis: dlaň pred = 0,30 m před ramenem,
 * nad = 0,28 m nad ním a vne = 0,14 m vně, s vahou dlan táhne normálu dlaně k hráči. Výsledek: dlaň asi
 * 0,25 m před ramenem ve výšce hlavy, loket ohnutý, normála dlaně do 25° od směru k hráči.
 * Levá ruka u opasku: zápěstí 3 cm pod pasem, 2 cm před přední stěnou kvádru pánve, v 85 % šířky boku.
 */
export const STOP_HAND = Object.freeze({ pred: 0.3, nad: 0.28, vne: 0.14, dlan: 0.3, hrac: 1.2, hrudnik: 0.72 });
const STOP_REF = [-1.2, 0.5, -0.5, -1.3],
  BELT_REF = [-0.2, -0.3, 0.35, -1.4];

/**
 * Cíle gesta „stůj“ v souřadnicích postavy: dlan = pravá dlaň, hrac = hrudník hráče, ke kterému dlaň
 * hledí, opasek = levé zápěstí.
 */
export function stopTargets(kostra) {
  const shoulder = kostra.body['rameno-1'],
    { panev } = kostra.dily,
    pas = kostra.body.pas;
  return {
    dlan: [shoulder[0] - STOP_HAND.vne, shoulder[1] + STOP_HAND.nad, shoulder[2] + STOP_HAND.pred],
    hrac: [0, STOP_HAND.hrudnik * kostra.body.temeno[1], STOP_HAND.hrac],
    opasek: [panev.stred[0] + 0.85 * (panev.kvadr[0] / 2), pas[1] - 0.03, panev.stred[2] + panev.kvadr[2] / 2 + 0.02],
  };
}
function stopFit(kostra) {
  const { dlan, hrac, opasek } = stopTargets(kostra),
    normal = palmNormal(kostra),
    forearm = PART_NAMES.indexOf('predlokti-1'),
    toward = unit(sub(hrac, dlan));
  // normála dlaně se otáčí s předloktím; váha STOP_HAND.dlan ji táhne ke hráči
  const facing = (frames) => sub(apply(frames[forearm].rotation, normal), toward).map((v) => v * STOP_HAND.dlan);
  const right = reachArm(
    kostra,
    -1,
    palmPoint(kostra, -1),
    () => dlan,
    (t) => armPose({}, -1, t),
    STOP_REF,
    facing,
  );
  const left = reachArm(
    kostra,
    1,
    kostra.body.zapesti1,
    () => opasek,
    (t) => armPose({}, 1, t),
    BELT_REF,
  );
  return {
    prava: { paze: right.slice(0, 3), predlokti: right[3] },
    leva: { paze: left.slice(0, 3), predlokti: left[3] },
  };
}

/**
 * Pózy zatčení pro kostru (počítají se až při prvním použití a pak se pamatují): ruceNahoru = paže
 * strany 1 { paze, predlokti } (strana −1 zrcadlově), stuj = { prava, leva } jako přírůstky k póze v klidu.
 */
function arrestFit(kostra) {
  return freeze({ ruceNahoru: handsUpFit(kostra), stuj: stopFit(kostra) });
}

// ---- doručování (E147): pošťák sáhne do brašny a podá dopis

/**
 * Doručování: dlaň sáhne do schránky brašny hloubka = 4 cm pod horní hranu, o posun poloviční délky
 * schránky k její přední části, a pak podá dopis do výšky vyska temene (aspoň 1,0 m a nejvýš 1,3 m)
 * skoro nataženou paží: dlaň je od ramene natazeni délky paže (rameno až dlaň v klidu), k ose těla
 * o dovnitr šířky ramen. Brašna visí na boku strany 1 (levém) natočená k zádům, proto do ní sahá ruka
 * strany STRANA (levá); pravá by musela za záda na druhý bok.
 */
export const DELIVERY = Object.freeze({
  strana: 1,
  hloubka: 0.04,
  posun: 0.6,
  vyska: 0.66,
  rozsah: [1.0, 1.3],
  natazeni: 0.96,
  dovnitr: 0.3,
});
// Výchozí úhly (přírůstky k póze v klidu): ruka dozadu k boku s pokrčeným loktem, podání předpažením.
const BAG_REF = [0.45, 0.1, -0.05, -0.7],
  HAND_OUT_REF = [-1.1, -0.1, -0.15, -0.3];

/** Cíle dlaně při doručování v souřadnicích postavy: brasna = v brašně (bag = bagBox()), podani = dopis. */
export function deliveryTargets(kostra, bag) {
  const side = DELIVERY.strana,
    shoulder = kostra.body['rameno' + side];
  const brasna = [0, 1, 2].map((k) => bag.stred[k] + DELIVERY.posun * bag.delka * bag.podel[k]);
  brasna[1] = bag.horni - DELIVERY.hloubka;
  const y = Math.min(DELIVERY.rozsah[1], Math.max(DELIVERY.rozsah[0], DELIVERY.vyska * kostra.body.temeno[1]));
  const x = shoulder[0] * (1 - DELIVERY.dovnitr),
    reach = DELIVERY.natazeni * distance(shoulder, palmPoint(kostra, side));
  const ahead = Math.sqrt(Math.max(0, reach ** 2 - (y - shoulder[1]) ** 2 - (x - shoulder[0]) ** 2));
  return { brasna, podani: [x, y, shoulder[2] + ahead] };
}

/**
 * Úhly paže strany DELIVERY.strana pro doručování (přírůstky k póze v klidu jako u gesta „stůj“):
 * { strana, brasna: { paze, predlokti }, podani: { paze, predlokti }, cile: deliveryTargets() }.
 */
export function deliveryFit(kostra, bag) {
  const side = DELIVERY.strana,
    cile = deliveryTargets(kostra, bag),
    palm = palmPoint(kostra, side);
  const fit = (target, ref) => {
    const theta = reachArm(
      kostra,
      side,
      palm,
      () => target,
      (t) => armPose({}, side, t),
      ref,
    );
    return { paze: theta.slice(0, 3), predlokti: theta[3] };
  };
  return freeze({ strana: side, brasna: fit(cile.brasna, BAG_REF), podani: fit(cile.podani, HAND_OUT_REF), cile });
}

// ---- lopata (E146): kopání a opírání o lopatu

/**
 * Lopata v póze: rukojeť drží pravá dlaň, levá dlaň leží na násadě leva = 0,45 m pod ní, špička listu
 * je spicka = 1,456 m pod rukojetí. Stejná čísla jako LOPATA ve world/roadworks-props.js (hlídá test).
 */
export const SHOVEL = Object.freeze({ leva: 0.45, spicka: 1.456 });
/** Délka cyklu kopání (s). */
export const DIG_CYCLE = 3.2;

/**
 * Klíčové pózy kopání (u = podíl cyklu, mezi nimi se úhly plynule prolínají) a opírání. Pánev: předklon
 * x, natočení yaw (k hromadě vpravo, tedy k −x: kopáč stojí za výkopem čelem k vozovce a hromada leží
 * vpravo od něj) a náklon z; drep = pokrčení kyčlí a koleno = ohnutí kolen (nohy pánev vyrovnají,
 * aby chodidla zůstala na zemi); hrudnik a hlava jsou úhly kloubů; rukojet = kam patří pravá dlaň
 * [x, y, z] (souřadnice postavy); smer = násada [odklon od svislice dopředu, natočení k +x] (rad);
 * list = směr, kam hledí vydutá strana listu; zem = špička listu má být na zemi (y = 0).
 */
export const DIG_KEYS = freeze([
  // 1. nápřah: list zvednutý nad místem zabodnutí
  {
    u: 0,
    root: { x: 0.32, yaw: 0, z: 0 },
    drep: 0.15,
    koleno: 0.3,
    hrudnik: [0.12, 0, 0],
    hlava: [0.15, 0, 0],
    rukojet: [0.02, 1.27, 0.28],
    smer: [0.62, 0.12],
    list: [0, 0.3, -1],
  },
  // 2. zabodnutí listu šikmo do země před výkopem
  {
    u: 0.2,
    root: { x: 0.36, yaw: 0, z: 0 },
    drep: 0.2,
    koleno: 0.38,
    hrudnik: [0.14, 0, 0],
    hlava: [0.2, 0, 0],
    rukojet: [0.02, 1.13, 0.4],
    smer: [0.5, 0.12],
    list: [0, 0.3, -1],
    zem: true,
  },
  // list zajíždí do země, rukojeť jde k tělu (mezipóza, aby list mezi 2 a 3 nezajel hluboko pod zem)
  {
    u: 0.27,
    root: { x: 0.34, yaw: 0, z: 0 },
    drep: 0.27,
    koleno: 0.5,
    hrudnik: [0.07, 0, 0],
    hlava: [0.18, 0, 0],
    rukojet: [0.02, 1.14, 0.32],
    smer: [0.58, 0.12],
    list: [0, 0.65, -0.6],
    zem: true,
  },
  // 3. páčení: list v zemi, rukojeť dolů a k tělu, kolena pokrčená
  {
    u: 0.34,
    root: { x: 0.32, yaw: 0, z: 0 },
    drep: 0.35,
    koleno: 0.65,
    hrudnik: [0.0, 0, 0],
    hlava: [0.15, 0, 0],
    rukojet: [0.02, 1.15, 0.24],
    smer: [0.66, 0.12],
    list: [0, 1, -0.2],
    zem: true,
  },
  // 4. zvednutí: lopata skoro vodorovně s hlínou
  {
    u: 0.5,
    root: { x: 0.12, yaw: -0.15, z: 0 },
    drep: 0.25,
    koleno: 0.45,
    hrudnik: [-0.05, -0.1, 0],
    hlava: [0.05, -0.1, 0],
    rukojet: [0.02, 1.0, 0.22],
    smer: [1.3, -0.3],
    list: [0, 1, 0],
  },
  // 5. otočení trupu o 60° k hromadě (vpravo, k −x) a odhoz
  {
    u: 0.7,
    root: { x: 0.15, yaw: -0.6, z: 0 },
    drep: 0.15,
    koleno: 0.3,
    hrudnik: [0.02, -0.43, 0],
    hlava: [0.1, -0.25, 0],
    rukojet: [-0.12, 1.05, 0.18],
    smer: [1.2, -1.15],
    list: [-0.6, 0.2, 0.3],
  },
  // 6. návrat k místu zabodnutí
  {
    u: 0.86,
    root: { x: 0.25, yaw: -0.2, z: 0 },
    drep: 0.12,
    koleno: 0.25,
    hrudnik: [0.08, -0.12, 0],
    hlava: [0.12, -0.05, 0],
    rukojet: [0.0, 1.12, 0.26],
    smer: [0.6, -0.1],
    list: [0, 0.5, -1],
  },
]);

/**
 * Opírání o lopatu: lopata svisle, špička listu na zemi před = 0,35 m před špičkami bot, rukojeť ve výšce
 * hrudníku. Obě dlaně leží na rukojeti (levá těsně nad pravou), mírný předklon a váha na levé noze.
 */
export const LEAN_KEY = freeze({
  root: { x: 0.12, yaw: 0, z: 0.05 },
  drep: 0,
  koleno: 0,
  pokrcena: -1,
  hrudnik: [0.06, 0, -0.03],
  hlava: [0.05, 0, 0],
  pred: 0.35,
  spicka: 0.15,
  list: [0, 0, -1],
});

/** Jednotkový směr násady (od rukojeti k listu) z [odklon od svislice, natočení k +x]. */
export function shovelAxis([tilt, turn]) {
  return [Math.sin(tilt) * Math.sin(turn), -Math.cos(tilt), Math.sin(tilt) * Math.cos(turn)];
}

/**
 * Klouby a kořen klíčové pózy bez paží: pánev, trup, hlava a nohy (chodidla na zemi). Výška pánve
 * root.y se dopočítá tak, aby nižší kotník zůstal ve výšce kotníku v klidu.
 */
function shovelBody(kostra, key) {
  const { x, yaw, z } = key.root;
  const joints = { hrudnik: [...key.hrudnik], hlava: [...key.hlava] };
  for (const side of [1, -1]) {
    const bent = key.pokrcena === side ? 0.12 : 0;
    joints['stehno' + side] = [-x - (key.drep ?? 0) - bent, -yaw, -z];
    joints['lytko' + side] = [(key.koleno ?? 0) + 2 * bent, 0, 0];
  }
  const root = { x, yaw, z, y: 0 };
  const frames = boneFrames(kostra, { joints, root });
  const ankle = (side) => pointOn(kostra, frames, PART_NAMES.indexOf('lytko' + side), kostra.body['kotnik' + side]);
  const rest = Math.min(kostra.body.kotnik1[1], kostra.body['kotnik-1'][1]);
  root.y = rest - Math.min(ankle(1)[1], ankle(-1)[1]);
  return { joints, root };
}

// Výchozí úhly paží pro IK lopaty (přírůstky k póze v klidu): paže předpažené, lokty pokrčené.
const SHOVEL_REF = { 1: [-0.9, -0.3, -0.3, -0.6], [-1]: [-0.7, 0.3, 0.3, -1.0] };

/**
 * Dlaň strany side v póze s pevným hrudníkem (frame) a pažemi podle θ (přírůstky k póze v klidu):
 * stejný výpočet jako boneFrames() a pointOn() pro paži a předloktí, jen bez ostatních kostí.
 */
function palmFrom(kostra, chest, side, theta, palm) {
  const b = kostra.body,
    shoulder = b['rameno' + side],
    elbow = b['loket' + side];
  const arm = multiply(chest.rotation, eulerXYZ([theta[0], theta[1], theta[2] + side * ARM_REST.odklon]));
  const forearm = multiply(arm, eulerXYZ([theta[3] + ARM_REST.loket, 0, 0]));
  const s0 = apply(chest.rotation, sub(shoulder, b.pas)).map((v, k) => chest.origin[k] + v);
  const e0 = apply(arm, sub(elbow, shoulder)).map((v, k) => s0[k] + v);
  return apply(forearm, sub(palm, elbow)).map((v, k) => e0[k] + v);
}

/**
 * IK jedné klíčové pózy: paže obou stran a poloha rukojeti se hledají společně, aby pravá dlaň držela
 * rukojeť a levá násadu (u opírání obě rukojeť) a u kopání se špička listu dotkla země, má-li. Rukojeť
 * se drží co nejblíž návrhu. Vrací { joints, root, rukojet, osa, list }.
 */
function shovelKeyFit(kostra, key, lean = false) {
  const body = shovelBody(kostra, key);
  const frames = boneFrames(kostra, body),
    pelvis = frames[0].rotation,
    pas = frames[PART_NAMES.indexOf('hrudnik')].origin;
  // hrudník se smí předklonit o něco víc nebo míň než v návrhu (krátké paže sáhnou dál)
  const chestAt = (lean) => ({
    rotation: multiply(pelvis, eulerXYZ([key.hrudnik[0] + lean, key.hrudnik[1], key.hrudnik[2]])),
    origin: pas,
  });
  const palms = { [-1]: palmPoint(kostra, -1), 1: palmPoint(kostra, 1) };
  let axis, grip;
  if (lean) {
    // špička listu před špičkami bot, násada svisle, rukojeť nad ní
    const toe = Math.max(kostra.body.kotnik1[2], kostra.body['kotnik-1'][2]) + key.spicka;
    axis = [0, -1, 0];
    grip = [0, SHOVEL.spicka, toe + key.pred];
  } else {
    axis = shovelAxis(key.smer);
    grip = [...key.rukojet];
  }
  const range = (side) => {
    const a = limits('paze' + side),
      e = limits('predlokti' + side),
      r = [0, 0, side * ARM_REST.odklon, ARM_REST.loket];
    return [
      [a.x[0], a.y[0], a.z[0], e.x[0]].map((v, i) => v - r[i]),
      [a.x[1], a.y[1], a.z[1], e.x[1]].map((v, i) => v - r[i]),
    ];
  };
  const [rLo, rHi] = range(-1),
    [lLo, lHi] = range(1);
  // θ: pravá paže 4, levá paže 4, posun rukojeti [x, y, z] (u opírání jen výška), předklon hrudníku
  const chest = limits('hrudnik').x;
  const lower = [...rLo, ...lLo, -0.25, -0.3, -0.25, Math.max(-0.25, chest[0] - key.hrudnik[0])],
    upper = [...rHi, ...lHi, 0.25, 0.3, 0.25, Math.min(0.3, chest[1] - key.hrudnik[0])];
  const start = [...SHOVEL_REF[-1], ...SHOVEL_REF[1], 0, 0, 0, 0];
  const gripAt = (t) => (lean ? [grip[0], grip[1] + t[9], grip[2]] : [grip[0] + t[8], grip[1] + t[9], grip[2] + t[10]]);
  const residual = (weight) => (t) => {
    const g = gripAt(t),
      chest = chestAt(t[11]);
    const second = lean ? [g[0], g[1] + 0.02, g[2]] : g.map((v, k) => v + SHOVEL.leva * axis[k]);
    const out = [
      ...sub(palmFrom(kostra, chest, -1, t.slice(0, 4), palms[-1]), g),
      ...sub(palmFrom(kostra, chest, 1, t.slice(4, 8), palms[1]), second),
    ];
    if (key.zem) out.push(3 * (g[1] + SHOVEL.spicka * axis[1]));
    out.push(0.25 * t[8], 0.25 * t[9], 0.25 * t[10], 0.15 * t[11]);
    for (let i = 0; i < 8; i++) out.push(weight * (t[i] - start[i]));
    return out;
  };
  const rough = leastSquares(residual(0.05), start, lower, upper, 25);
  const theta = leastSquares(residual(1e-4), rough, lower, upper, 30);
  const result = armPose(armPose(body.joints, -1, theta.slice(0, 4)).joints, 1, theta.slice(4, 8));
  result.joints.hrudnik = [key.hrudnik[0] + theta[11], key.hrudnik[1], key.hrudnik[2]];
  return { joints: result.joints, root: body.root, rukojet: gripAt(theta), osa: axis, list: unit(key.list) };
}

/**
 * Pózy s lopatou pro kostru: kopani = klíčové pózy DIG_KEYS s úhly kloubů a lopatou, opirani = LEAN_KEY.
 * Jedna klíčová póza trvá asi 7 ms, proto se dají počítat postupně: step() spočítá další a vrátí true,
 * když jsou hotové všechny; result() dopočítá zbytek najednou.
 */
function shovelFitter(kostra) {
  const kopani = [];
  let opirani = null,
    done = null;
  const step = () => {
    if (kopani.length < DIG_KEYS.length) {
      const key = DIG_KEYS[kopani.length];
      kopani.push(freeze({ u: key.u, zem: !!key.zem, ...shovelKeyFit(kostra, key) }));
    } else opirani ??= freeze(shovelKeyFit(kostra, LEAN_KEY, true));
    return opirani !== null;
  };
  const result = () => {
    while (!step());
    return (done ??= freeze({ kopani: freeze(kopani), opirani }));
  };
  return { step, result };
}

/**
 * Lopata v dlaních postavy v póze pose (characterPose s pose.lopata): počátek = pravá dlaň (rukojeť),
 * osa = jednotkový směr násady k listu (od pravé dlaně k levé), list = kam hledí vydutá strana listu
 * (kolmo k ose). Při opírání stojí lopata svisle se špičkou listu na zemi pod pravou dlaní. Souřadnice
 * postavy, bez lopaty null. Model lopaty (LOPATA) má násadu podél −y a vydutou stranu listu k +z.
 */
export function shovelPlacement(kostra, pose, tuning = poseTuning(kostra)) {
  const lopata = pose?.lopata;
  if (!lopata) return null;
  const frames = boneFrames(kostra, pose, tuning);
  const palm = (side) => pointOn(kostra, frames, PART_NAMES.indexOf('predlokti' + side), palmPoint(kostra, side));
  const right = palm(-1);
  let origin = right,
    osa;
  if (lopata.opirani) {
    osa = [0, -1, 0];
    origin = [right[0], SHOVEL.spicka, right[2]];
  } else {
    const d = sub(palm(1), right);
    osa = Math.hypot(...d) > 0.05 ? unit(d) : [0, -1, 0];
  }
  const along = lopata.list[0] * osa[0] + lopata.list[1] * osa[1] + lopata.list[2] * osa[2];
  let list = lopata.list.map((v, k) => v - along * osa[k]);
  list = Math.hypot(...list) > 1e-6 ? unit(list) : unit(cross(osa, [1, 0, 0]));
  return { origin, osa, list };
}

// ---- řidič MHD (E147): sezení na stanovišti

/**
 * Sezení řidiče: pánev skloněná dozadu o panev (stehna pak sáhnou dopředu skoro vodorovně, kloub kyčle
 * dovolí jen 60°), hrudník předkloněný proti pánvi o hrudnik (trup je pak skloněný o 5° dopředu), lýtko
 * skoro svisle (sklon lytko, kladný = chodidlo za kolenem), aby chodidlo leželo naplocho. Hlava hledí
 * dopředu a v zastávce se otočí o dvere ke dveřím. Úhly v radiánech.
 */
export const DRIVE = Object.freeze({
  panev: -20 * RAD,
  hrudnik: 25 * RAD,
  lytko: 3 * RAD,
  dvere: 32 * RAD,
});
// Výchozí úhly paží (přírůstky k póze v klidu): předpažené s lokty dole.
const DRIVE_REF = {
  volant: { 1: [-0.85, 0.1, -0.15, -1.1], [-1]: [-0.85, -0.1, 0.15, -1.1] },
  paka: { 1: [-0.55, 0.15, 0.05, -1.3], [-1]: [-0.8, -0.1, 0.1, -1.2] },
};

/**
 * Posazení řidiče s kostrou kostra do kabiny cab (transitCabs, souřadnice vozu). Pánev sedí spodkem
 * kvádru na bodu sedáku, chodidla stojí na podlaze kabiny u bodů nohou, levá dlaň (strana 1) drží
 * levý úchop a pravá pravý (volant, nebo páka a pult). Úchopy a nohy jsou v modelu v pořadí levá,
 * pravá z pohledu řidiče. Vrací { joints, root, offset, yaw, dvere }:
 * pózu ve tvaru characterPose(), polohu počátku postavy ve voze (offset), natočení postavy (yaw, čelem
 * ke konci cab.konec) a natočení hlavy ke dveřím (dveře jsou na straně −x vozu).
 */
export function driveFit(kostra, cab) {
  const end = cab.konec < 0 ? -1 : 1;
  const root = { x: DRIVE.panev, y: 0, z: 0, yaw: 0 };
  const joints = {};
  for (const name of PART_NAMES) joints[name] = [0, 0, 0];
  joints.hrudnik = [DRIVE.hrudnik, 0, 0];
  // hlava hledí vodorovně: vyrovná sklon trupu
  joints.hlava = [-(DRIVE.panev + DRIVE.hrudnik), 0, 0];
  const pelvis = kostra.dily.panev,
    seat = [pelvis.stred[0], pelvis.stred[1] - pelvis.kvadr[1] / 2, pelvis.stred[2]];
  const contact = pointOn(kostra, boneFrames(kostra, { joints, root }), 0, seat);
  // počátek postavy ve voze; bod vozu p je v souřadnicích postavy local(p)
  const offset = [cab.sedak[0] - end * contact[0], cab.sedak[1] - contact[1], cab.sedak[2] - end * contact[2]];
  const local = (p) => [end * (p[0] - offset[0]), p[1] - offset[1], end * (p[2] - offset[2])];

  // nohy: kotník nad bodem nohy ve výšce kotníku v klidu, lýtko co nejblíž sklonu DRIVE.lytko
  for (const side of [1, -1]) {
    const shin = PART_NAMES.indexOf('lytko' + side),
      ankle = kostra.body['kotnik' + side],
      foot = local(cab.nohy[side > 0 ? 0 : 1]),
      target = [foot[0], foot[1] + ankle[1], foot[2]];
    const thigh = limits('stehno' + side),
      knee = limits('lytko' + side);
    const legAt = (t) => {
      joints['stehno' + side] = [t[0], 0, t[1]];
      joints['lytko' + side] = [t[2], 0, 0];
      return boneFrames(kostra, { joints, root });
    };
    const residual = (t) => {
      const miss = sub(pointOn(kostra, legAt(t), shin, ankle), target);
      return [miss[0], 10 * miss[1], 0.1 * miss[2], 0.3 * (DRIVE.panev + t[0] + t[2] - DRIVE.lytko), 0.2 * t[1]];
    };
    const theta = leastSquares(
      residual,
      [thigh.x[0], 0, DRIVE.lytko - DRIVE.panev - thigh.x[0]],
      [thigh.x[0], thigh.z[0], knee.x[0]],
      [thigh.x[1], thigh.z[1], knee.x[1]],
    );
    legAt(theta);
  }

  // paže: dlaň na úchopu, lokty dole
  const ref = DRIVE_REF[cab.ovladac] ?? DRIVE_REF.volant;
  for (const side of [1, -1]) {
    const grip = local(cab.ruce[side > 0 ? 0 : 1]);
    const pose = (t) => ({
      joints: {
        ...joints,
        ['paze' + side]: [t[0], t[1], t[2] + side * ARM_REST.odklon],
        ['predlokti' + side]: [t[3] + ARM_REST.loket, 0, 0],
      },
      root,
    });
    const theta = reachArm(kostra, side, palmPoint(kostra, side), () => grip, pose, ref[side]);
    Object.assign(joints, pose(theta).joints);
  }
  return freeze({ joints, root, offset, yaw: end > 0 ? 0 : Math.PI, dvere: -end * DRIVE.dvere });
}

// ---- jezdec na kole

const LOW_PEDAL = [ANKLE_Y - CRANK_ARM, CRANK_Z];

/**
 * Končetina v rovině y–z (kolo ohýbá klouby jen kolem osy x): délky průmětů obou článků a jejich
 * úhly v klidu (0 = svisle dolů, kladný úhel = konec dozadu jako rotation.x kosti). Průměr obou stran.
 */
function planarLimb(b, top, mid, end) {
  const one = (side) => {
    const u = sub(b[mid + side], b[top + side]),
      l = sub(b[end + side], b[mid + side]);
    return [Math.hypot(u[1], u[2]), Math.hypot(l[1], l[2]), Math.atan2(-u[2], -u[1]), Math.atan2(-l[2], -l[1])];
  };
  return [0, 1, 2, 3].map((k) => (one(1)[k] + one(-1)[k]) / 2);
}

// Kyčel a rameno jezdce v soustavě kola (y, z) pro počátek origin a předklon hrudníku tilt.
function riderHip(bike, origin) {
  return [origin[1] + bike.hip[0], origin[2] + bike.hip[1]];
}
function riderShoulder(bike, origin, tilt) {
  const [up, forward] = bike.shoulder;
  return [
    origin[1] + bike.waist[0] + (up * Math.cos(tilt) - forward * Math.sin(tilt)),
    origin[2] + bike.waist[1] + (up * Math.sin(tilt) + forward * Math.cos(tilt)),
  ];
}

// Vysunutí sedla podél sedlové trubky (m), aby kyčel byla od nejnižšího pedálu reach daleko; kyčel
// leží tam, kde u E137, posunutá o totéž vysunutí.
function saddleFor(reach, hip0) {
  const d = [hip0[0] - LOW_PEDAL[0], hip0[1] - LOW_PEDAL[1]],
    du = d[0] * SEAT_TUBE[0] + d[1] * SEAT_TUBE[1];
  return -du + Math.sqrt(Math.max(0, du * du - (d[0] * d[0] + d[1] * d[1]) + reach * reach));
}

// Předklon hrudníku, při kterém je rameno od úchopu reach daleko (půlením; čím větší předklon, tím
// blíž k řídítkům).
function tiltFor(bike, origin, reach) {
  let lo = 0.2,
    hi = 1.4;
  const gap = (tilt) => {
    const [y, z] = riderShoulder(bike, origin, tilt);
    return Math.hypot(GRIP_Y - y, GRIP_Z - z) - reach;
  };
  if (gap(hi) > 0) return hi;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2;
    if (gap(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Mezera mezi spodkem kvádru pánve jezdce MakeHuman a horní plochou sedla (m). */
export const SADDLE_GAP = 0.01;

/**
 * Posazení jezdce na kolo podle kostry. Tabulka s naměřenými úhly (E137) sedí tam, kde dnes: kyčel
 * na výšce sedla, posunutá o rozdíl délky nohou (u E137 vyjdou rozdíly téhož výpočtu 0, rám se nemění).
 * Tabulka MakeHuman sedí spodkem pánve na sedle (kvádr pánve SADDLE_GAP nad ním, kyčel nad středem
 * sedla) a sedlo se posune podél sedlové trubky tak, aby noha v dolní úvrati byla natažená stejným
 * dílem délky jako u E137. Hrudník se předkloní tak, aby ruce dosáhly na řídítka stejně pokrčené.
 */
function rideFit(kostra, bike) {
  const leg = planarLimb(kostra.body, 'kycel', 'koleno', 'kotnik'),
    arm = planarLimb(kostra.body, 'rameno', 'loket', 'zapesti');
  e137Ride ??= rideBase(KOSTRA_E137);
  const base = e137Ride;
  const reach = (legLength) => (base.legReach / base.legLength) * legLength;
  let saddle, origin;
  if (kostra.pozy) {
    saddle = saddleFor(reach(leg[0] + leg[1]), base.hip) - saddleFor(reach(base.legLength), base.hip);
    origin = [
      RIDER_ORIGIN[0],
      RIDER_ORIGIN[1] + (base.bike.hip[0] - bike.hip[0]) + saddle * SEAT_TUBE[0],
      RIDER_ORIGIN[2] + (base.bike.hip[1] - bike.hip[1]) + saddle * SEAT_TUBE[1],
    ];
  } else {
    const pelvis = kostra.dily.panev,
      seated = [SADDLE_TOP + SADDLE_GAP + bike.hip[0] - (pelvis.stred[1] - pelvis.kvadr[1] / 2), SADDLE.center[1]];
    saddle = Math.min(SADDLE_MAX, Math.max(SADDLE_MIN, saddleFor(reach(leg[0] + leg[1]), seated)));
    origin = [
      RIDER_ORIGIN[0],
      seated[0] + saddle * SEAT_TUBE[0] - bike.hip[0],
      seated[1] + saddle * SEAT_TUBE[1] - bike.hip[1],
    ];
  }
  const tiltRaw = (b, o, armLength) => tiltFor(b, o, (base.armReach / base.armLength) * armLength);
  const tilt = CHEST_TILT + (tiltRaw(bike, origin, arm[0] + arm[1]) - tiltRaw(base.bike, RIDER_ORIGIN, base.armLength));
  return {
    origin,
    saddle,
    frame: kostra.pozy ? 'e137' : 'mh',
    tilt,
    head: HEAD_TILT - (tilt - CHEST_TILT),
    leg,
    arm,
  };
}
let e137Ride = null;
function rideBase(kostra) {
  const bike = bikeBody(kostra),
    leg = planarLimb(kostra.body, 'kycel', 'koleno', 'kotnik'),
    arm = planarLimb(kostra.body, 'rameno', 'loket', 'zapesti');
  const hip = riderHip(bike, RIDER_ORIGIN),
    shoulder = riderShoulder(bike, RIDER_ORIGIN, CHEST_TILT);
  return {
    bike,
    hip,
    legLength: leg[0] + leg[1],
    legReach: Math.hypot(hip[0] - LOW_PEDAL[0], hip[1] - LOW_PEDAL[1]),
    armLength: arm[0] + arm[1],
    armReach: Math.hypot(GRIP_Y - shoulder[0], GRIP_Z - shoulder[1]),
  };
}

// Rozměry jezdce na kole (tuning.bike), viz poseTuning().
function bikeBody(kostra) {
  const b = kostra.body;
  const length = (from, to) => bothSides((side) => distance(b[from + side], b[to + side])),
    hip = (k) => bothSides((side) => b['kycel' + side][k]),
    shoulder = (k) => bothSides((side) => b['rameno' + side][k]);
  return {
    hip: [hip(1), hip(2)],
    waist: [b.pas[1], b.pas[2]],
    shoulder: [shoulder(1) - b.pas[1], shoulder(2) - b.pas[2]],
    thigh: length('kycel', 'koleno'),
    shin: length('koleno', 'kotnik'),
    arm: length('rameno', 'loket'),
    forearm: length('loket', 'zapesti'),
  };
}

const tunings = new WeakMap();

/**
 * Čísla pro pózy postavy s danou kostrou (počítají se jednou na kostru):
 * - root: výška kořene (kosti pánve) nad zemí v klidu; k ní se přičte pose.root.y;
 * - stride: násobek délky kroku podle výšky kyčlí (kyčel.y / 0,84);
 * - swim, tread: o kolik je počátek postavy pod hladinou při plavání a při šlapání vody;
 * - carry: kotva krabice pizzy, viz carryAnchor();
 * - phone: natočení kosti telefonu v ruce [x, y, z]; phoneArm: pravá paže s telefonem { paze, predlokti };
 * - akimbo: ruce v bok { paze: [x, y, z] strany 1, predlokti: ohnutí lokte };
 * - bike: rozměry jezdce na kole: hip a waist = [y, z] kyčle a pasu, shoulder = [y, z] ramene vůči pasu,
 *   thigh, shin, arm a forearm = délky stehna, lýtka (ke kotníku), paže a předloktí (k zápěstí);
 * - ride: posazení na kolo: origin = počátek jezdce v soustavě kola, saddle = posun sedla podél sedlové
 *   trubky (m), frame = 'e137' (sdílený rám) nebo 'mh' (rám podle jezdce, viz bikeFrame),
 *   tilt a head = předklon hrudníku a natočení hlavy, leg a arm = [délka, délka, úhel, úhel] průmětů
 *   článků do roviny y–z (viz planarLimb).
 * - arrest (E145, počítá se až při prvním čtení): ruce nahoru a gesto „stůj“, viz arrestFit().
 * Tabulka s naměřenými úhly (pozy, E137) je použije. Tabulka bez nich dostane ruce v bok z IK a telefon
 * z IK, má-li osy telefonu (MakeHuman); jinak úhly telefonu E137.
 */
export function poseTuning(kostra) {
  const cached = tunings.get(kostra);
  if (cached) return cached;
  const b = kostra.body,
    pozy = kostra.pozy,
    bike = bikeBody(kostra);
  const phone = pozy || !kostra.telefon ? null : phoneFit(kostra),
    measured = pozy ?? KOSTRA_E137.pozy;
  const tuning = {
    root: b.panev[1],
    stride: bothSides((side) => b['kycel' + side][1]) / KYCEL_E137,
    swim: b.krk[1] - KRK_PLAVANI,
    tread: b.krk[1] - KRK_SLAPANI,
    carry: carryAnchor(kostra),
    phone: phone ? phone.rotace : [...measured.telefon],
    phoneArm: phone ? phone.ruka : { paze: [...measured.telefonRuka.paze], predlokti: measured.telefonRuka.predlokti },
    akimbo: pozy ? { paze: [...pozy.bok.paze], predlokti: pozy.bok.predlokti } : akimboFit(kostra),
    bike,
    ride: rideFit(kostra, bike),
  };
  // pózy zatčení potřebuje jen hrdina a policisté, proto se počítají až při prvním čtení
  let arrest = null;
  Object.defineProperty(tuning, 'arrest', { get: () => (arrest ??= arrestFit(kostra)) });
  // pózy s lopatou (E146) potřebují jen dělníci
  // (tuning.prepareShovel() je spočítá po částech, aby výpočet nezdržel jeden snímek)
  const shovel = shovelFitter(kostra);
  Object.defineProperty(tuning, 'shovel', { get: shovel.result });
  Object.defineProperty(tuning, 'prepareShovel', { value: shovel.step });
  freeze(tuning);
  if (Object.isFrozen(kostra)) tunings.set(kostra, tuning);
  return tuning;
}

/** Čísla póz dnešních postav (KOSTRA_E137). */
export const TUNING_E137 = poseTuning(KOSTRA_E137);

/**
 * Soustavy kostí v póze (pro testy a IK): pole 11 { rotation: matice 3 × 3, origin: [x, y, z] }
 * v pořadí PART_NAMES v souřadnicích postavy. Póza ve tvaru characterPose(): { joints: { díl: [x, y, z] },
 * root: { x, yaw, z, y } }. Kosti se natáčejí jako kosti three.js (Euler XYZ) kolem svých kloubů,
 * kořen o (root.x, root.yaw, root.z) a posune se na výšku tuning.root + root.y jako v poseCharacter().
 */
export function boneFrames(kostra, pose = null, tuning = null) {
  const joints = boneJoints(kostra),
    root = pose?.root ?? {},
    rootY = tuning?.root ?? kostra.body.panev[1];
  const frames = [];
  STAVBA.forEach((s, i) => {
    const o = joints[i];
    if (s.parent < 0) {
      const rotation = eulerXYZ([root.x ?? 0, root.yaw ?? 0, root.z ?? 0]);
      frames.push({ rotation, origin: [o[0], rootY + (root.y ?? 0), o[2]] });
      return;
    }
    const parent = frames[s.parent],
      base = joints[s.parent];
    const offset = apply(parent.rotation, [o[0] - base[0], o[1] - base[1], o[2] - base[2]]);
    frames.push({
      rotation: multiply(parent.rotation, eulerXYZ(pose?.joints?.[s.name] ?? [0, 0, 0])),
      origin: parent.origin.map((c, k) => c + offset[k]),
    });
  });
  return frames;
}

/** Poloha bodu p (v klidové póze) pevně spojeného s kostí bone (index) v soustavách frames. */
export function pointOn(kostra, frames, bone, p) {
  const frame = frames[bone],
    o = kostra.body[STAVBA[bone].kloub ?? 'panev'];
  const local = apply(frame.rotation, [p[0] - o[0], p[1] - o[1], p[2] - o[2]]);
  return frame.origin.map((c, k) => c + local[k]);
}

/**
 * Dopředná kinematika (pro testy): polohy bodů tabulky v souřadnicích postavy (síť bez polohy
 * a natočení ve světě) pro pózu ve tvaru characterPose(), viz boneFrames(). Bez pózy vrátí klidovou
 * polohu, tedy body tabulky. Vrací { bod: [x, y, z] }.
 */
export function forwardKinematics(kostra, pose = null, tuning = poseTuning(kostra)) {
  const frames = boneFrames(kostra, pose, tuning);
  const points = {};
  for (const [name, bone] of Object.entries(BOD_KOST))
    points[name] = pointOn(kostra, frames, PART_NAMES.indexOf(bone), kostra.body[name]);
  return points;
}

/**
 * Dvojice dílů (indexy), které nejsou rodič a dítě a jejichž kvádry se v klidové póze překrývají nebo
 * jsou blíž než gap (m). U tabulek MakeHuman je to předloktí a stehno (překryv 0–18 mm), případně
 * předloktí a pánev; ragdoll mezi nimi vypne srážky, jinak by je Jolt na začátku pádu prudce odstrčil.
 * U E137 je seznam prázdný (nejbližší dvojice je 37 mm od sebe).
 */
export function restContacts(bodyParts, gap = 0.005) {
  const pairs = [];
  for (let i = 0; i < bodyParts.length; i++)
    for (let j = i + 1; j < bodyParts.length; j++) {
      const a = bodyParts[i],
        c = bodyParts[j];
      if (a.parent === j || c.parent === i) continue;
      const ca = [a.x, a.y, a.z],
        cc = [c.x, c.y, c.z];
      if ([0, 1, 2].every((k) => Math.abs(ca[k] - cc[k]) < (a.size[k] + c.size[k]) / 2 + gap)) pairs.push([i, j]);
    }
  return pairs;
}
