// Pohyby postavy (hráč i chodci) jako čisté výpočty: z rychlosti, fáze kroku a stavu (stání,
// chůze, běh, skok, dopad, plavání) vrátí natočení kloubů. Kloubů je stejně jako dílů fyzikální
// postavy (physics/ragdoll.js) a natočení nikdy nepřekročí jejich meze, takže živá postava
// a postava při pádu mají stejný rozsah pohybu. Hlídá tests/character-pose.test.js.
//
// Osy kloubu jako u kostí three.js: x = předklon a záklon (kladné x posune konec končetiny
// dozadu, u kolena a lokte je to ohnutí), y = natočení kolem svislé osy, z = do strany
// (kladné z posune konec končetiny ke straně +x). Strana 1 leží na +x, strana −1 na −x.
import { parts } from '../physics/ragdoll.js';
import { ARM_REST, DIG_CYCLE, PHONE_LEAN, TUNING_E137 } from './character-skeleton.js';
import { clamp } from '../util/math.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export const WALK_SPEED = 2.4,
  RUN_SPEED = 6.4; // rychlosti hráče z Player.update (m/s)

/** Meze kloubů z fyzikální postavy v radiánech: { x: [min, max], y, z }. Pánev je volná. */
export const JOINT_LIMITS = Object.fromEntries(
  parts.map((part) => {
    if (part.hinge) return [part.name, { x: [part.hinge[0] * RAD, part.hinge[1] * RAD], y: [0, 0], z: [0, 0] }];
    if (part.cone) {
      const [normal, plane, twist] = part.cone.map((deg) => deg * RAD);
      return [part.name, { x: [-normal, normal], y: [-twist, twist], z: [-plane, plane] }];
    }
    return [part.name, null];
  }),
);

/**
 * Délka jednoho celého cyklu kroku (levá i pravá noha) v metrech podle rychlosti. Svižná chůze
 * 2,4 m/s má cyklus asi 0,8 s (150 kroků za minutu), běh 6,4 m/s asi 0,66 s (180 kroků).
 * scale = násobek podle délky nohou (poseTuning(kostra).stride, u dnešních postav 1).
 */
export function strideLength(speed, scale = 1) {
  const s = Math.max(0, speed);
  if (s <= WALK_SPEED) return mix(0.95, 1.9, s / WALK_SPEED) * scale;
  return mix(1.9, 4.2, clamp((s - WALK_SPEED) / (RUN_SPEED - WALK_SPEED), 0, 1.3)) * scale;
}

/**
 * Přírůstek fáze kroku (radiány za sekundu). Za celý cyklus 2π urazí postava právě délku kroku,
 * takže boty po zemi neklouzají. scale viz strideLength().
 */
export function phaseRate(speed, scale = 1) {
  return speed > 0.02 ? (TAU * speed) / strideLength(speed, scale) : 0;
}

/** Podíl běhu (0 = chůze, 1 = plný běh) podle rychlosti. */
export function runBlend(speed) {
  return smooth(3.2, 5.6, speed);
}

/** Podíl pohybu (0 = stání, 1 = chůze) podle rychlosti. */
export function moveBlend(speed) {
  return smooth(0.05, 0.9, speed);
}

function emptyPose() {
  const joints = {};
  for (const part of parts) joints[part.name] = [0, 0, 0];
  // phone: velikost (0 = schovaný) a natočení pomocné kosti telefonu v pravé dlani (E137)
  // lopata (E146): null, nebo { opirani, list } pro shovelPlacement() z entities/character-skeleton.js
  return { joints, root: { y: 0, x: 0, z: 0, yaw: 0 }, phone: { scale: 0, rotation: [0, 0, 0] }, lopata: null };
}

/** Pseudonáhodné číslo 0–1 ze semínka (stejné semínko, stejné číslo). */
function hash(seed) {
  const x = Math.sin(seed * 12.9898 + 4.1414) * 43758.5453;
  return x - Math.floor(x);
}

/** Činnosti čekajícího chodce (E137). */
export const IDLE_ACTIVITIES = ['telefon', 'bok', 'preslap', 'rozhled'];
export const IDLE_START = 1.5; // jak dlouho chodec stojí, než začne první činnost (s)
const IDLE_BLEND = 0.7; // náběh a doběh činnosti (s)

/**
 * Váhy činností čekajícího chodce 0–1 podle doby stání a semínka. Činnosti se střídají po 5–8 s
 * v pořadí podle semínka, mezi nimi chodec krátce jen stojí. Telefon vytáhne jen chodec, který ho má.
 */
export function idleActivity(idle, seed, hasPhone) {
  const weights = { telefon: 0, bok: 0, preslap: 0, rozhled: 0 };
  if (!(idle > IDLE_START)) return weights;
  const length = 5 + 3 * hash(seed),
    t = idle - IDLE_START,
    k = Math.floor(t / length),
    u = t - k * length;
  const order = hasPhone ? ['telefon', 'rozhled', 'telefon', 'bok', 'preslap'] : ['rozhled', 'bok', 'preslap'];
  const name = order[(k + Math.floor(hash(seed + 1) * order.length)) % order.length];
  weights[name] = smooth(0, IDLE_BLEND, u) * (1 - smooth(length - IDLE_BLEND, length, u));
  return weights;
}

/**
 * Činnost čekající postavy daná zvenku (E146, dělníci): s.cinnost = 'rozhled' nebo 'bok' s vahou
 * s.cinnostVaha (0–1, bez ní 1). Vrací váhy jako idleActivity().
 */
export function chosenActivity(s) {
  const weights = { telefon: 0, bok: 0, preslap: 0, rozhled: 0 };
  if (s.cinnost in weights) weights[s.cinnost] = clamp(s.cinnostVaha ?? 1, 0, 1) || 0;
  return weights;
}

/** Váha reakce v čase t (s) od jejího začátku: náběh za rise, drží do hold, odezní do end. */
export function reactionWeight(t, rise, hold, end) {
  if (!(t >= 0) || t >= end) return 0;
  return smooth(0, rise, t) * (1 - smooth(hold, end, t));
}

// Délky reakcí (s): uskočení před autem, leknutí z klaksonu s otočením hlavy, zamávání.
export const DODGE_TIME = 0.65,
  STARTLE_TIME = 2.4,
  WAVE_TIME = 2.4;
// Průběh leknutí a mávání: trhnutí doznívá do STARTLE_KEEP, hlava se dívá do STARTLE_HOLD,
// ruka se zvedne za WAVE_RISE, mává do WAVE_HOLD a kmitá s periodou WAVE_PERIOD.
export const STARTLE_KEEP = 0.55,
  STARTLE_HOLD = 1.6,
  WAVE_RISE = 0.3,
  WAVE_HOLD = WAVE_TIME - 0.5,
  WAVE_PERIOD = 1 / 2.2;

/**
 * Čas reakce po opakovaném podnětu (další klakson, další zamávání). Bez běžící reakce začne nová
 * v čase start. Reakce v plné síle (keep až hold) se prodlouží návratem o celé periody kmitání, takže
 * se pohyb nepřeruší skokem. Reakce, která ještě nezačala nebo už doznívá, běží dál beze změny.
 */
export function renewReaction(t, start, keep, hold, period = 0) {
  if (!Number.isFinite(t)) return start;
  if (t < keep || t > hold) return t;
  return period > 0 ? keep + ((t - keep) % period) : keep;
}

/** Přiblíží natočení kloubu k cíli [x, y, z] s vahou w. */
function blendJoint(J, name, target, w) {
  const j = J[name];
  for (let k = 0; k < 3; k++) j[k] = mix(j[k], target[k], w);
}

/**
 * Gesta a reakce (E137): uskočení před autem (s.dodgeTime), leknutí z klaksonu (s.startleTime),
 * mávání pravou rukou (s.waveTime) a otočení hlavy k autu nebo k hráči (s.lookYaw, rad vůči tělu).
 * Časy jsou sekundy od začátku reakce, bez reakce undefined.
 */
function gesturePose(pose, s, add) {
  const J = pose.joints,
    root = pose.root;
  const dodge = reactionWeight(s.dodgeTime, 0.08, 0.22, DODGE_TIME);
  if (dodge > 0) {
    // ruce před sebe, záklon a pokrčená kolena, pak se z toho chodec rozběhne
    for (const side of [1, -1]) {
      blendJoint(J, 'paze' + side, [-1.15, 0, side * 0.3], dodge);
      blendJoint(J, 'predlokti' + side, [-1.45, 0, 0], dodge);
      add('stehno' + side, -0.25 * dodge);
      add('lytko' + side, 0.45 * dodge);
    }
    root.x -= 0.22 * dodge;
    root.y -= 0.05 * dodge;
    add('hlava', -0.15 * dodge);
    add('hrudnik', -0.1 * dodge);
  }
  const flinch = reactionWeight(s.startleTime, 0.06, 0.16, STARTLE_KEEP);
  if (flinch > 0) {
    // trhnutí: přikrčení, ruce k tělu a nahoru, hlava dozadu
    for (const side of [1, -1]) {
      add('paze' + side, -0.3 * flinch, 0, -side * 0.04 * flinch);
      add('predlokti' + side, -0.7 * flinch);
    }
    root.y -= 0.035 * flinch;
    root.x -= 0.06 * flinch;
    add('hlava', -0.12 * flinch);
  }
  const wave = reactionWeight(s.waveTime, WAVE_RISE, WAVE_HOLD, WAVE_TIME);
  if (wave > 0) {
    // pravá paže do strany a nahoru, dlaň vedle hlavy (úhly změřené na modelu), ruka kmitá ze strany na stranu
    const swing = Math.sin((s.waveTime * TAU) / WAVE_PERIOD) * 0.32;
    blendJoint(J, 'paze-1', [-1.42, swing, -1.1], wave);
    blendJoint(J, 'predlokti-1', [-1.84, 0, 0], wave);
    add('hrudnik', 0, 0, 0.04 * wave);
  }
  const look = Math.max(reactionWeight(s.startleTime, 0.3, STARTLE_HOLD, STARTLE_TIME), wave);
  if (look > 0 && Number.isFinite(s.lookYaw)) {
    const yaw = clamp(s.lookYaw, -1.6, 1.6);
    add('hlava', 0, clamp(yaw * 0.7, -0.95, 0.95) * look);
    add('hrudnik', 0, clamp(yaw * 0.3, -0.3, 0.3) * look);
  }
}

/**
 * Pózy zatčení (E145, i s ?animace=puvodni, řídí je scéna zatčení): s.stuj = policista ukazuje „stůj“
 * (pravá dlaň vpřed k hráči, levá ruka u opasku), s.ruceNahoru = obě dlaně nad temenem, lokty mírně
 * pokrčené. Váhy 0–1 plynule nahradí pohyb paží (chůzi, gesta i činnosti v klidu). Úhly počítá IK podle
 * kostry postavy (poseTuning(kostra).arrest).
 */
function arrestPose(pose, s, tuning) {
  const stop = clamp(s.stuj ?? 0, 0, 1),
    up = clamp(s.ruceNahoru ?? 0, 0, 1);
  if (!(stop > 0) && !(up > 0)) return;
  const J = pose.joints,
    { stuj, ruceNahoru } = tuning.arrest;
  // úhly paže strany side (přírůstky k póze v klidu); mirror = úhly strany 1 zrcadlené na stranu side
  const arm = (side, { paze, predlokti }, mirror, w) => {
    const k = mirror ? side : 1;
    blendJoint(J, 'paze' + side, [paze[0], k * paze[1], k * paze[2] + side * ARM_REST.odklon], w);
    blendJoint(J, 'predlokti' + side, [predlokti + ARM_REST.loket, 0, 0], w);
  };
  if (stop > 0) {
    arm(-1, stuj.prava, false, stop);
    arm(1, stuj.leva, false, stop);
  }
  if (up > 0) for (const side of [1, -1]) arm(side, ruceNahoru, true, up);
}

// Catmull-Rom: hladká křivka přes body b a c (t = 0 až 1), a a d jsou sousední body.
const spline = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));

/**
 * Póza kopání v čase time: klíčové pózy (poseTuning(kostra).shovel.kopani) projde dokola za DIG_CYCLE
 * a mezi nimi úhly plynule prolne. Vrací { joints, root, list }.
 */
export function digFrame(keys, time) {
  const u = ((((Number.isFinite(time) ? time : 0) / DIG_CYCLE) % 1) + 1) % 1,
    n = keys.length;
  let i = n - 1;
  while (i > 0 && keys[i].u > u) i--;
  const at = (k) => keys[(k + n) % n],
    end = i + 1 < n ? keys[i + 1].u : 1,
    t = (u - keys[i].u) / (end - keys[i].u);
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  const curve = (get) => spline(get(a), get(b), get(c), get(d), t);
  const joints = {};
  for (const name of Object.keys(b.joints)) joints[name] = [0, 1, 2].map((k) => curve((key) => key.joints[name][k]));
  const root = {};
  for (const name of ['x', 'y', 'z', 'yaw']) root[name] = curve((key) => key.root[name]);
  return { joints, root, list: [0, 1, 2].map((k) => curve((key) => key.list[k])) };
}

/**
 * Pózy s lopatou (E146, dělníci u výkopu): s.kopani = kopání (cyklus DIG_CYCLE podle s.digTime, jinak
 * s.time), s.opirani = opírání o lopatu. Váhy 0–1 plynule nahradí celé tělo. Pózy počítá IK podle
 * kostry postavy (poseTuning(kostra).shovel); polohu lopaty v dlaních dá shovelPlacement().
 */
function shovelPose(pose, s, tuning) {
  const dig = clamp(s.kopani ?? 0, 0, 1),
    lean = clamp(s.opirani ?? 0, 0, 1);
  if (!(dig > 0) && !(lean > 0)) return;
  const { kopani, opirani } = tuning.shovel;
  const apply = (target, w) => {
    for (const [name, angles] of Object.entries(target.joints)) blendJoint(pose.joints, name, angles, w);
    for (const name of ['x', 'y', 'z', 'yaw']) pose.root[name] = mix(pose.root[name], target.root[name], w);
  };
  const frame = dig > 0 ? digFrame(kopani, s.digTime ?? s.time) : null;
  if (dig > 0) apply(frame, dig);
  if (lean > 0) apply(opirani, lean);
  // leknutí z klaksonu je vidět i s lopatou v rukou (lopata jde s dlaněmi)
  const flinch = reactionWeight(s.startleTime, 0.06, 0.16, STARTLE_KEEP) * Math.max(dig, lean);
  if (flinch > 0) {
    for (const side of [1, -1]) {
      pose.joints['paze' + side][0] -= 0.2 * flinch;
      pose.joints['predlokti' + side][0] -= 0.3 * flinch;
    }
    pose.joints.hlava[0] -= 0.12 * flinch;
    pose.root.y -= 0.035 * flinch;
  }
  pose.lopata = lean > dig ? { opirani: true, list: [...opirani.list] } : { opirani: false, list: frame.list };
}

/**
 * Doručování pošty (E147, pošťák): fáze t (0–1) doručování dá váhy dvou póz ruky. Do brašny sáhne
 * v první pětině, chvíli v ní hledá, pak ruku natáhne s dopisem, podrží a vrátí. Každá dvojice čísel
 * je náběh a odeznění (začátek, plná váha, konec plné váhy, konec).
 */
export const DELIVERY_STEPS = Object.freeze({ brasna: [0, 0.2, 0.38, 0.5], podani: [0.38, 0.56, 0.8, 1] });

/** Váhy póz doručování { brasna, podani } (0–1) ve fázi t. */
export function deliveryWeights(t) {
  const weight = ([a, b, c, d]) => (!(t > a && t < d) ? 0 : t < b ? smooth(a, b, t) : t <= c ? 1 : 1 - smooth(c, d, t));
  return { brasna: weight(DELIVERY_STEPS.brasna), podani: weight(DELIVERY_STEPS.podani) };
}

/**
 * Póza doručování (E147): s.dorucovani = { fit, t, w } – fit = úhly paže z deliveryFit()
 * (character-skeleton.js), t = fáze 0–1, w = váha celé pózy (plynulý náběh a konec po přerušení).
 * Paže strany fit.strana sáhne do brašny a pak podá dopis skoro nataženou rukou; mezi tím ji odkloní
 * od boku, aby ruka neprošla stehnem. Hlava se dívá k brašně a pak na ruku s dopisem.
 */
function deliveryPose(pose, s) {
  const d = s.dorucovani;
  if (!d?.fit || !Number.isFinite(d.t)) return;
  const w = clamp(d.w ?? 1, 0, 1),
    { brasna, podani } = deliveryWeights(clamp(d.t, 0, 1));
  if (!(w * (brasna + podani) > 0)) return;
  const J = pose.joints,
    side = d.fit.strana;
  const arm = ({ paze, predlokti }, weight) => {
    blendJoint(J, 'paze' + side, [paze[0], paze[1], paze[2] + side * ARM_REST.odklon], weight);
    blendJoint(J, 'predlokti' + side, [predlokti + ARM_REST.loket, 0, 0], weight);
  };
  arm(d.fit.brasna, w * brasna);
  arm(d.fit.podani, w * podani);
  J['paze' + side][2] += side * 0.4 * w * Math.min(brasna, podani);
  J.hlava[0] += w * (0.35 * brasna + 0.12 * podani);
  J.hlava[1] += side * 0.45 * w * brasna;
}

/**
 * Pohyby čekajícího chodce: telefon, ruce v bok, přešlapování a rozhlížení. tuning = čísla póz podle
 * kostry (poseTuning): paže a natočení telefonu v ruce a úhly rukou v bok.
 */
function idlePose(pose, s, w, add, tuning) {
  const time = s.time ?? 0,
    seed = s.seed ?? 0;
  if (w.telefon > 0) {
    const t = w.telefon,
      scroll = 0.04 * Math.sin(time * 2.7 + seed) * t;
    // pravá paže dopředu a k tělu, loket pokrčený, telefon v dlani před obličejem (u E137 úhly
    // z modelu, u typů MakeHuman z IK), hlava skloněná
    const { paze, predlokti } = tuning.phoneArm;
    add('paze-1', paze[0] * t, paze[1] * t, paze[2] * t);
    add('predlokti-1', predlokti * t + scroll);
    add('paze1', -0.08 * t, 0, -0.03 * t);
    add('predlokti1', -0.35 * t);
    add('hlava', PHONE_LEAN.hlava * t);
    add('hrudnik', PHONE_LEAN.hrudnik * t);
    if (t > 0.3) {
      // displej v ruce míří k očím
      pose.phone.scale = 1;
      pose.phone.rotation = tuning.phone;
    }
  }
  if (w.bok > 0) {
    const t = w.bok,
      { paze, predlokti } = tuning.akimbo;
    // ruce v bok: lokty do stran a dozadu, dlaně na bocích v pase (u E137 úhly změřené na modelu,
    // u typů MakeHuman z IK dvou článků)
    for (const side of [1, -1]) {
      add('paze' + side, paze[0] * t, side * paze[1] * t, side * paze[2] * t);
      add('predlokti' + side, predlokti * t);
    }
  }
  if (w.preslap > 0) {
    const t = w.preslap;
    // přešlapování: střídavě zvednutá pata, váha na druhé noze
    for (const side of [1, -1]) {
      const lift = Math.max(0, Math.sin((time * TAU) / 1.4 + (side > 0 ? 0 : Math.PI))) * t;
      add('stehno' + side, -0.16 * lift);
      add('lytko' + side, 0.4 * lift);
      pose.root.z += side * 0.025 * lift;
      pose.root.y -= 0.008 * lift;
    }
  }
  if (w.rozhled > 0) {
    const t = w.rozhled,
      dir = clamp(1.6 * Math.sin((time * TAU) / 4.5 + seed), -1, 1);
    // rozhlížení na obě strany s krátkým zastavením pohledu
    add('hlava', -0.05 * t, 0.85 * dir * t);
    add('hrudnik', 0, 0.2 * dir * t);
  }
}

/** Pozvolné „náhodné“ kolísání pro rozhlížení a přenášení váhy (stejné pro stejný čas a semínko). */
function drift(t, seed) {
  return (
    Math.sin(t * 0.37 + seed) * 0.6 + Math.sin(t * 0.91 + seed * 2.3) * 0.3 + Math.sin(t * 1.73 + seed * 0.7) * 0.1
  );
}

/**
 * Natočení kloubů pro stav postavy.
 * s.speed: rychlost po zemi (m/s), s.phase: fáze kroku (rad), s.time: čas (s) pro dýchání,
 * s.idle: jak dlouho postava stojí (s), s.grounded, s.vy: svislá rychlost (m/s),
 * s.landing: síla dopadu 0–1 (doznívá), s.swimming, s.turn: rychlost otáčení (rad/s),
 * s.seed: odlišení postav, s.calm: 1 = chodec (menší rozmach, bez rozhlížení při chůzi).
 * Od E137: s.waiting = chodec čeká (činnosti v klidu), s.phone = chodec má telefon, gesta a reakce
 * viz gesturePose(), rozběh, zastavení a otočka hráče viz playerMoves(). Od E145: s.stuj a s.ruceNahoru
 * (váhy 0–1) viz arrestPose(). Od E146: s.kopani, s.opirani a s.digTime viz shovelPose(). Od E147:
 * s.dorucovani viz deliveryPose().
 * extras = false vrátí pohyby z E136 (?animace=puvodni). tuning = čísla póz podle kostry postavy
 * (poseTuning z entities/character-skeleton.js), výchozí jsou dnešní postavy.
 * Vrací { joints: { jméno: [x, y, z] }, root: { y, x, z, yaw }, phone: { scale, rotation }, lopata } – root je
 * posun pánve nahoru (m), předklon (x) a náklon do strany (z) celé postavy.
 */
export function characterPose(s, extras = true, tuning = TUNING_E137) {
  const pose = emptyPose(),
    J = pose.joints,
    root = pose.root;
  const speed = Math.max(0, s.speed ?? 0),
    phase = s.phase ?? 0,
    time = s.time ?? 0,
    seed = s.seed ?? 0;
  const move = moveBlend(speed),
    run = runBlend(speed) * (s.calm ? 0.5 : 1);
  const add = (name, x = 0, y = 0, z = 0) => {
    const j = J[name];
    j[0] += x;
    j[1] += y;
    j[2] += z;
  };

  if (s.swimming) {
    swimPose(pose, s, speed, time);
    return limit(pose);
  }
  if (s.rizeni) return limit(drivePose(pose, s));

  // ---- stání: dýchání, přenášení váhy, rozhlížení
  const still = 1 - move;
  const breath = Math.sin((time * TAU) / 4.2);
  add('hrudnik', 0.02 * breath * still);
  add('hlava', -0.015 * breath * still);
  const shift = drift(time * 0.5, seed) * still;
  root.z += 0.025 * shift;
  add('hrudnik', 0, 0, -0.02 * shift);
  // činnost čekajícího chodce (E137) nahradí volné rozhlížení
  const activity = extras && s.waiting ? (s.cinnost ? chosenActivity(s) : idleActivity(s.idle, seed, s.phone)) : null,
    busy = activity ? Math.max(activity.telefon, activity.bok, activity.preslap, activity.rozhled) : 0;
  const look = ((s.idle ?? 0) > 2.5 ? smooth(2.5, 4, s.idle) : 0) * (1 - busy);
  add('hlava', 0.05 * drift(time * 0.4, seed + 5) * look * still, 0.5 * drift(time * 0.3, seed + 1) * look * still);
  for (const side of [1, -1]) {
    // ruce volně podél těla, mírně od boků, lokty lehce pokrčené
    add('paze' + side, 0.02 * breath * still, 0, side * ARM_REST.odklon);
    add('predlokti' + side, ARM_REST.loket);
  }
  if (busy > 0 && still > 0) idlePose(pose, s, activity, add, tuning);

  // ---- chůze a běh (při otočce na místě nahradí kroky chůze přešlapování)
  const pivot = extras && s.grounded !== false ? pivotBlend(speed, s.turn) : 0,
    legs = move * (1 - pivot);
  if (move > 0) {
    for (const side of [1, -1]) {
      const legPhase = phase + (side > 0 ? 0 : Math.PI);
      const forward = Math.sin(legPhase); // 1 = noha nejvíc vpředu
      const swinging = Math.max(0, Math.cos(legPhase)); // noha jde dopředu (fáze švihu)
      const thigh = -mix(0.4, 0.72, run) * forward * (s.calm ? 0.85 : 1);
      const knee =
        mix(0.12, 0.25, run) * Math.max(0, forward) + mix(0.65, 1.55, run) * swinging ** 1.4 + mix(0.05, 0.15, run);
      add('stehno' + side, thigh * legs);
      add('lytko' + side, knee * legs);
      // paže proti noze téže strany; při běhu pokrčené lokty a silnější švih
      const armSwing = mix(0.32, 0.7, run) * forward * (s.calm ? 0.75 : 1);
      add('paze' + side, armSwing * move, 0, side * mix(0.02, 0.08, run) * move);
      add('predlokti' + side, -(mix(0.12, 1.35, run) + mix(0.18, 0.25, run) * Math.max(0, -forward)) * move);
    }
    // pánev nahoru a dolů dvakrát za cyklus, natočení pánve a protisměrné natočení hrudníku
    root.y += -mix(0.018, 0.045, run) * Math.cos(2 * phase) * move - mix(0.01, 0.06, run) * move;
    const twist = Math.sin(phase);
    root.yaw = mix(0.07, 0.1, run) * twist * move;
    add('hrudnik', 0, -mix(0.12, 0.16, run) * twist * move);
    add('hlava', 0, mix(0.05, 0.06, run) * twist * move);
    // předklon: při běhu výrazný, stehna ho vyrovnají, aby nohy mířily k zemi
    const lean = mix(0.035, 0.2, run) * move;
    root.x += lean;
    for (const side of [1, -1]) add('stehno' + side, -lean);
    add('hlava', -lean * 0.6);
    // náklon do zatáčky jen při rychlejším pohybu
    root.z += clamp(-(s.turn ?? 0) * speed * 0.035, -0.2, 0.2) * smooth(2, 5, speed);
  }

  if (extras && s.grounded !== false) playerMoves(pose, s, pivot, run, add);
  if (extras) gesturePose(pose, s, add);
  arrestPose(pose, s, tuning);
  shovelPose(pose, s, tuning);
  deliveryPose(pose, s);

  // ---- ve vzduchu: při stoupání pokrčené nohy, při pádu natažené a ruce do stran
  if (s.grounded === false) {
    const vy = s.vy ?? 0,
      falling = smooth(-1, -6, vy),
      air = 1;
    for (const side of [1, -1]) {
      J['stehno' + side][0] = mix(J['stehno' + side][0], mix(-0.75, -0.25, falling), air * 0.85);
      J['lytko' + side][0] = mix(J['lytko' + side][0], mix(1.1, 0.35, falling), air * 0.85);
      J['paze' + side][0] = mix(J['paze' + side][0], mix(-0.45, -0.2, falling), air * 0.8);
      J['paze' + side][2] = mix(J['paze' + side][2], side * mix(0.3, 0.95, falling), air * 0.8);
      J['predlokti' + side][0] = mix(J['predlokti' + side][0], -0.5, air * 0.6);
    }
    root.x = mix(root.x, mix(0.12, -0.05, falling), 0.7);
    root.y = 0;
  }

  // ---- dopad: krátký podřep podle síly dopadu
  const landing = clamp(s.landing ?? 0, 0, 1);
  if (landing > 0 && s.grounded !== false) {
    root.y -= 0.14 * landing;
    root.x += 0.22 * landing;
    for (const side of [1, -1]) {
      add('stehno' + side, -0.55 * landing);
      add('lytko' + side, 0.95 * landing);
      add('paze' + side, -0.25 * landing, 0, side * 0.2 * landing);
    }
  }
  return limit(pose);
}

/** Za jak dlouho (s) řidič otočí hlavu ke dveřím a zpět (E147). */
export const DOOR_GLANCE_TIME = 0.6;

/**
 * Natočení hlavy řidiče ke dveřím 0–1 po kroku dt: při otevřených dveřích roste, po zavření klesá,
 * celá otočka trvá DOOR_GLANCE_TIME.
 */
export function doorGlance(current, open, dt) {
  const step = Math.max(0, dt) / DOOR_GLANCE_TIME,
    value = Number.isFinite(current) ? current : 0;
  return clamp(open ? value + step : value - step, 0, 1);
}

/**
 * Řidič MHD (E147): s.rizeni = posazení z driveFit() (character-skeleton.js) pro kostru postavy a kabinu
 * vozu. Póza je celá z posazení (pánev na sedáku, chodidla na podlaze, dlaně na volantu nebo na páce
 * a pultu); s.dvere (0–1, doorGlance) plynule otočí hlavu ke dveřím. Ruce se nehýbou, aby zůstaly
 * na úchopech.
 */
function drivePose(pose, s) {
  const fit = s.rizeni;
  for (const [name, angles] of Object.entries(fit.joints)) pose.joints[name] = [...angles];
  Object.assign(pose.root, fit.root);
  const glance = clamp(s.dvere ?? 0, 0, 1);
  pose.joints.hlava[1] += fit.dvere * glance * glance * (3 - 2 * glance);
  return pose;
}

/** Plavání: v pohybu prsa, na místě šlapání vody. Postava je skloněná dopředu. */
function swimPose(pose, s, speed, time) {
  const J = pose.joints,
    root = pose.root;
  const moving = smooth(0.2, 1.2, speed);
  // prsa: cyklus asi 1,3 s, šlapání vody pomalejší
  const cycle = mix((time * TAU) / 1.9, s.phase ?? (time * TAU) / 1.3, moving);
  const pull = Math.sin(cycle),
    kick = Math.sin(cycle + Math.PI * 0.6);
  root.x = mix(0.25, 1.05, moving); // skoro vodorovně při plavání
  root.y = 0;
  for (const side of [1, -1]) {
    // ruce: vpřed nad hlavu, roztažení do stran a přitažení k hrudi
    J['paze' + side][0] = mix(-0.35 + 0.25 * pull, -1.25 + 0.45 * pull, moving);
    J['paze' + side][2] = side * mix(0.55 + 0.25 * pull, 0.45 + 0.6 * Math.max(0, pull), moving);
    J['predlokti' + side][0] = -mix(0.7 + 0.3 * pull, 0.35 + 0.9 * Math.max(0, -pull), moving);
    // nohy: na místě střídavé šlapání, v pohybu žabí kop
    const tread = Math.sin(cycle * 1.5 + (side > 0 ? 0 : Math.PI));
    J['stehno' + side][0] = mix(-0.35 - 0.25 * tread, -0.05 - 0.45 * Math.max(0, kick), moving) - root.x * moving * 0.6;
    J['stehno' + side][2] = side * mix(0.08, 0.25 * Math.max(0, kick), moving);
    J['lytko' + side][0] = mix(0.55 + 0.35 * tread, 0.25 + 1.0 * Math.max(0, kick), moving);
  }
  J.hlava[0] = -root.x * 0.75; // hlava se dívá dopředu nad hladinu
  J.hrudnik[0] = 0.04 * Math.sin(cycle);
}

/** Omezí natočení každého kloubu na meze fyzikální postavy. */
function limit(pose) {
  for (const [name, angles] of Object.entries(pose.joints)) {
    const range = JOINT_LIMITS[name];
    if (!range) continue;
    angles[0] = clamp(angles[0], range.x[0], range.x[1]);
    angles[1] = clamp(angles[1], range.y[0], range.y[1]);
    angles[2] = clamp(angles[2], range.z[0], range.z[1]);
  }
  return pose;
}

/**
 * Doznívání dopadu: síla 0–1 podle svislé rychlosti těsně před dopadem (m/s, záporná dolů),
 * slabé došlapy (pod 2 m/s) se nepočítají.
 */
export function landingStrength(vy) {
  return smooth(2, 9, -vy);
}
export const LANDING_TIME = 0.32; // jak dlouho podřep po dopadu trvá (s)

// ---- rozběh, zastavení a otočka na místě (E137, jen hráč)
const ACCEL_SMOOTHING = 6; // vyhlazení zrychlení (1/s): náklon trvá asi půl vteřiny
const ACCEL_SCALE = 12; // zrychlení (m/s²), při kterém je náklon zhruba ze tří čtvrtin plný
const PIVOT_STEP = 0.42; // o kolik se postava otočí na jeden krok (rad), asi 24°
const PIVOT_MAX_RATE = 3 * Math.PI; // nejvýš 3 kroky za sekundu

/** Vyhlazené zrychlení po zemi (m/s²): rate = změna rychlosti za sekundu v tomto snímku. */
export function smoothAccel(accel, rate, dt) {
  return accel + (rate - accel) * Math.min(1, dt * ACCEL_SMOOTHING);
}

/** Rozběh (start) a brzdění (brake) 0–1 podle vyhlazeného zrychlení. */
export function accelLean(accel) {
  const a = Number.isFinite(accel) ? accel : 0;
  return { start: Math.tanh(Math.max(0, a) / ACCEL_SCALE), brake: Math.tanh(Math.max(0, -a) / ACCEL_SCALE) };
}

/** Přírůstek fáze přešlapování (rad/s) podle rychlosti otáčení (rad/s): jeden cyklus = dva kroky. */
export function pivotRate(turn) {
  return Math.min((Math.abs(turn) * Math.PI) / PIVOT_STEP, PIVOT_MAX_RATE);
}

/** Podíl přešlapování na místě 0–1: postava se otáčí a přitom skoro stojí. */
export function pivotBlend(speed, turn) {
  return smooth(0.8, 2.5, Math.abs(turn ?? 0)) * (1 - smooth(0.8, 2.4, speed));
}

/**
 * Pohyby hráče (E137): předklon při rozběhu, brzdný záklon s pokrčenými koleny při zastavení
 * a přešlapování při otočce na místě. s.accel = vyhlazené zrychlení (m/s²), s.pivotPhase = fáze
 * přešlapování (rad), s.turn = rychlost otáčení (rad/s). pivot = podíl přešlapování, run = podíl běhu.
 */
function playerMoves(pose, s, pivot, run, add) {
  const root = pose.root;
  const { start, brake } = accelLean(s.accel);
  if (start > 0) {
    // rozběh: tělo se předkloní hlavně v pase a hrudník jde napřed, nohy zůstanou svisle,
    // aby boty (postava nemá kotníky) nezajely špičkou do země
    root.x += 0.07 * start;
    add('hrudnik', 0.11 * start);
    add('hlava', -0.08 * start);
    for (const side of [1, -1]) add('stehno' + side, -0.07 * start);
  }
  if (brake > 0) {
    // brzdění: záklon, podřep, chodidla asi 15 cm před pánví, ruce mírně před tělo;
    // při běhu jsou nohy z kroku vpředu už dost, proto se stehna předkloní jen v chůzi
    root.x -= 0.2 * brake;
    root.y -= 0.02 * brake; // pokrčené nohy jsou asi o 2 cm kratší
    add('hlava', 0.12 * brake);
    for (const side of [1, -1]) {
      add('stehno' + side, -0.15 * brake * (1 - run));
      add('lytko' + side, 0.4 * brake * (1 - 0.5 * run));
      add('paze' + side, -0.35 * brake, 0, side * 0.08 * brake);
      add('predlokti' + side, -0.3 * brake);
    }
  }
  if (pivot > 0) {
    // otočka: nohy se střídavě zvednou a vytočí do směru otáčení, hlava a ramena jdou napřed
    const dir = Math.sign(s.turn ?? 0),
      phase = s.pivotPhase ?? 0;
    for (const side of [1, -1]) {
      const lift = Math.max(0, Math.sin(phase + (side > 0 ? 0 : Math.PI))) * pivot;
      // bérec zůstane svisle, takže se bota zvedne asi o 5 cm a špička nezajede do země
      add('stehno' + side, -0.5 * lift, 0.3 * dir * lift);
      add('lytko' + side, 0.5 * lift);
      root.z -= side * 0.02 * lift;
    }
    add('hrudnik', 0, 0.1 * dir * pivot);
    add('hlava', 0, 0.18 * dir * pivot);
  }
}
