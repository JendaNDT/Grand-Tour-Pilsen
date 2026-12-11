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
//   pozy (nepovinné): úhly póz naměřené na modelu, viz poseTuning().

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
  // před hrudníkem mířil k očím, a ruce v bok (paže strany 1 [x, y, z], ohnutí lokte).
  pozy: {
    telefon: [-1.238, -0.946, -1.323],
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

/**
 * Kotva krabice pizzy na postavě při chůzi (střed krabice v souřadnicích postavy): v pase o 4 cm
 * níž, 27 cm před tělem a 10 cm vně levé kyčle. U E137 je to (0,22; 0,96; 0,27).
 */
export function carryAnchor(kostra) {
  const { kycel1, pas } = kostra.body;
  return [kycel1[0] + 0.1, pas[1] - 0.04, pas[2] + 0.27];
}

// Výška kyčlí, pro kterou platí délka kroku v character-pose.js (strideLength).
const KYCEL_E137 = 0.84;
// Ve vodě je krk při plavání 0,29 m a při šlapání vody 0,16 m nad hladinou (vidět je hlava a ramena).
const KRK_PLAVANI = 0.29,
  KRK_SLAPANI = 0.16;

const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const bothSides = (f) => (f(1) + f(-1)) / 2;

/**
 * Čísla pro pózy postavy s danou kostrou (počítají se jednou na kostru):
 * - root: výška kořene (kosti pánve) nad zemí v klidu; k ní se přičte pose.root.y;
 * - stride: násobek délky kroku podle výšky kyčlí (kyčel.y / 0,84);
 * - swim, tread: o kolik je počátek postavy pod hladinou při plavání a při šlapání vody;
 * - carry: kotva krabice pizzy, viz carryAnchor();
 * - phone: natočení kosti telefonu v ruce [x, y, z];
 * - akimbo: ruce v bok { paze: [x, y, z] strany 1, predlokti: ohnutí lokte };
 * - bike: rozměry jezdce na kole: hip a waist = [y, z] kyčle a pasu, shoulder = [y, z] ramene vůči pasu,
 *   thigh, shin, arm a forearm = délky stehna, lýtka (ke kotníku), paže a předloktí (k zápěstí).
 * Úhly póz bere z kostra.pozy; tabulka bez nich zatím dostane úhly E137 (krok 8 je dopočítá z kostry).
 */
export function poseTuning(kostra) {
  const b = kostra.body,
    pozy = kostra.pozy ?? KOSTRA_E137.pozy;
  const length = (from, to) => bothSides((side) => distance(b[from + side], b[to + side])),
    hip = (k) => bothSides((side) => b['kycel' + side][k]),
    shoulder = (k) => bothSides((side) => b['rameno' + side][k]);
  return freeze({
    root: b.panev[1],
    stride: hip(1) / KYCEL_E137,
    swim: b.krk[1] - KRK_PLAVANI,
    tread: b.krk[1] - KRK_SLAPANI,
    carry: carryAnchor(kostra),
    phone: [...pozy.telefon],
    akimbo: { paze: [...pozy.bok.paze], predlokti: pozy.bok.predlokti },
    bike: {
      hip: [hip(1), hip(2)],
      waist: [b.pas[1], b.pas[2]],
      shoulder: [shoulder(1) - b.pas[1], shoulder(2) - b.pas[2]],
      thigh: length('kycel', 'koleno'),
      shin: length('koleno', 'kotnik'),
      arm: length('rameno', 'loket'),
      forearm: length('loket', 'zapesti'),
    },
  });
}

/** Čísla póz dnešních postav (KOSTRA_E137). */
export const TUNING_E137 = poseTuning(KOSTRA_E137);

// Matice 3 × 3 po řádcích.
function eulerXYZ([x, y, z]) {
  // stejné pořadí jako Euler 'XYZ' v three.js: R = Rx · Ry · Rz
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
const multiply = (m, n) => m.map((row) => [0, 1, 2].map((j) => row[0] * n[0][j] + row[1] * n[1][j] + row[2] * n[2][j]));
const apply = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

/**
 * Dopředná kinematika (pro testy): polohy bodů tabulky v souřadnicích postavy (síť bez polohy
 * a natočení ve světě) pro pózu ve tvaru characterPose(): { joints: { díl: [x, y, z] },
 * root: { x, yaw, z, y } }. Kosti se natáčejí jako kosti three.js (Euler XYZ) kolem svých kloubů,
 * kořen o (root.x, root.yaw, root.z) a posune se na výšku tuning.root + root.y jako v poseCharacter().
 * Bez pózy vrátí klidovou polohu, tedy body tabulky. Vrací { bod: [x, y, z] }.
 */
export function forwardKinematics(kostra, pose = null, tuning = poseTuning(kostra)) {
  const joints = boneJoints(kostra),
    root = pose?.root ?? {};
  const frames = [];
  STAVBA.forEach((s, i) => {
    const o = joints[i];
    if (s.parent < 0) {
      const rotation = eulerXYZ([root.x ?? 0, root.yaw ?? 0, root.z ?? 0]);
      frames.push({ rotation, origin: [o[0], tuning.root + (root.y ?? 0), o[2]] });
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
  const points = {};
  for (const [name, bone] of Object.entries(BOD_KOST)) {
    const i = PART_NAMES.indexOf(bone),
      frame = frames[i],
      o = joints[i],
      p = kostra.body[name];
    const local = apply(frame.rotation, [p[0] - o[0], p[1] - o[1], p[2] - o[2]]);
    points[name] = frame.origin.map((c, k) => c + local[k]);
  }
  return points;
}
