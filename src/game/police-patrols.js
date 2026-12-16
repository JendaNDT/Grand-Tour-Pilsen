// Pěší hlídky a policisté u služeben (E145, krok 9) jako čisté funkce: kde hlídky chodí, kdy, kolik
// dvojic má která předvolba, kdo tvoří dvojici, kde stojí policisté u služeben a kdy hlídka postojí.
// Napojení na chodce je v PedManager (entities/player.js). Hlídky i policisté u služeben jsou chodci
// a započítávají se do počtu chodců předvolby (QUALITY.peds).
import { POLICE_STATIONS } from './police-stations.js';
import { SQUARE_PAVING } from '../world/start-area.js';
import { stationEntrance } from '../entities/station-walk.js';

/** Rychlost hlídky (m/s) a odstup dvojice (m): ve hře 1,1 m, zadání chce 0,8–1,4 m. */
export const PATROL_SPEED = 1.2,
  PATROL_GAP = 1.1,
  PATROL_GAP_RANGE = Object.freeze([0.8, 1.4]);
/** Hlídka vzniká jako chodec 30–170 m od hráče. */
export const PATROL_SPAWN = Object.freeze([30, 170]);
/** Hlídky chodí 6:00–22:00 (hodiny herního dne). */
export const PATROL_HOURS = Object.freeze([6, 22]);
/** Počet dvojic podle předvolby grafiky. */
export const PATROL_PAIRS = Object.freeze({ ultra: 2, high: 2, medium: 1, low: 1 });

/**
 * Oblasti hlídek: do 600 m od středu dlažby náměstí Republiky, do 250 m od hlavního vchodu hlavního
 * nádraží a do STATION_ZONE od každé služebny.
 */
export const PATROL_ZONES = Object.freeze([
  Object.freeze({
    name: 'náměstí Republiky',
    x: (SQUARE_PAVING.west + SQUARE_PAVING.east) / 2,
    z: (SQUARE_PAVING.north + SQUARE_PAVING.south) / 2,
    r: 600,
  }),
  Object.freeze({ name: 'hlavní nádraží', x: stationEntrance[0], z: stationEntrance[1], r: 250 }),
]);
export const STATION_ZONE = 150;

/** Dvojice hlídek: dva muži, nebo muž a žena (střídají se podle čísla dvojice). */
export const PATROL_CREWS = Object.freeze([
  Object.freeze(['policista1', 'policista2']),
  Object.freeze(['policista2', 'policistka']),
  Object.freeze(['policista1', 'policistka']),
]);

/** U služeben: nejvýš POST_STATIONS nejbližších do POST_RADIUS od hráče, odchod nad POST_KEEP. */
export const POST_RADIUS = 150,
  POST_KEEP = 200,
  POST_STATIONS = 2;
/**
 * Místa policisty kolem bodu služebny jako [dopředu, vpravo] v metrech vůči yaw služebny. Hráč po
 * zatčení stojí v bodě služebny čelem k budově (yaw míří k domu, viz docs/E46.md) a zeď je u většiny
 * služeben 1,5–2 m před ním. Nejdřív se zkusí 2–3 m před bodem, pak 2–3 m vedle něj podél domu
 * a nakonec 2–3 m za ním. Policista stojí zády k domu, čelem do ulice.
 */
export const POST_SPOTS = Object.freeze(
  [
    [2.5, 0],
    [2, 0],
    [3, 0],
    [0, 2],
    [0, -2],
    [0, 2.5],
    [0, -2.5],
    [0, 3],
    [0, -3],
    [1, 2],
    [1, -2],
    [-1, 2],
    [-1, -2],
    [-2, 0],
    [-2.5, 0],
    [-3, 0],
  ].map((spot) => Object.freeze(spot)),
);
/** Místa dvojice: vlevo a vpravo od bodu služebny (1,1 m od sebe před bodem, jinak po stranách). */
export const DOUBLE_POST_SPOTS = Object.freeze(
  [
    [2.5, 0.55],
    [2, 0.55],
    [3, 0.55],
    [0, 2],
    [0, 2.5],
    [0, 3],
    [1, 2],
    [-1, 2],
    [-2, 0.55],
    [-2.5, 0.55],
  ].map((spot) => Object.freeze(spot)),
);
/** Služebny, u kterých stojí dva policisté. */
export const DOUBLE_POSTS = Object.freeze([
  'Policie ČR – Plzeň-střed',
  'Městská policie – Plzeň-střed',
  'Městská policie – Plzeň, hlavní nádraží',
]);

/** Leží bod v oblasti hlídek? */
export function inPatrolZone(x, z, stations = POLICE_STATIONS) {
  for (const zone of PATROL_ZONES) if ((x - zone.x) ** 2 + (z - zone.z) ** 2 <= zone.r ** 2) return true;
  for (const s of stations) if ((x - s.x) ** 2 + (z - s.z) ** 2 <= STATION_ZONE ** 2) return true;
  return false;
}

/** Může v okolí reach (m) bodu vzniknout hlídka? Hrubé předběžné vyloučení míst daleko od oblastí. */
export function nearPatrolZone(x, z, reach = PATROL_SPAWN[1], stations = POLICE_STATIONS) {
  for (const zone of PATROL_ZONES) if ((x - zone.x) ** 2 + (z - zone.z) ** 2 <= (zone.r + reach) ** 2) return true;
  for (const s of stations) if ((x - s.x) ** 2 + (z - s.z) ** 2 <= (STATION_ZONE + reach) ** 2) return true;
  return false;
}

/** Chodí v tuto hodinu (0–24, i přes půlnoc) hlídky? */
export function patrolHours(hour) {
  const h = ((hour % 24) + 24) % 24;
  return h >= PATROL_HOURS[0] && h < PATROL_HOURS[1];
}

/** Počet dvojic hlídek pro předvolbu (neznámá předvolba jako nízká). */
export function patrolPairs(quality) {
  return PATROL_PAIRS[quality] ?? PATROL_PAIRS.low;
}

/**
 * Kolik policistů smí být mezi target chodci: nejvýš polovina (zbytek zůstane běžným chodcům).
 * Přednost mají policisté u služeben (posts = počet míst), hlídky dostanou celé dvojice ze zbytku.
 * Vrací { posts, pairs }.
 */
export function policeQuota(target, posts, pairs) {
  const budget = Math.max(0, Math.floor(target / 2));
  const postCount = Math.min(posts, budget);
  return { posts: postCount, pairs: Math.max(0, Math.min(pairs, Math.floor((budget - postCount) / 2))) };
}

/** Profese dvojice číslo n. */
export function patrolCrew(n) {
  return PATROL_CREWS[((n % PATROL_CREWS.length) + PATROL_CREWS.length) % PATROL_CREWS.length];
}

/**
 * Policisté v měřicím davu (E145: `tools/measure_map.mjs --dav --profese` a budget-chodci.spec.js).
 * V davu count chodců seřazených od kamery nahradí čtyři postavy policisty ve stejných vzdálenostech:
 * dvojici hlídky na 2. a 3. místě a dva policisty od služeben uprostřed davu. Počet postav se nemění.
 * Vrací [[pořadí v davu, profese], …].
 */
export function crowdPolice(count) {
  const middle = Math.floor(count / 2);
  const [first, second] = patrolCrew(2);
  return [
    [1, first],
    [2, second],
    [middle, 'policista2'],
    [middle + 1, 'policistka'],
  ];
}

/**
 * Boční posun druhého člena hlídky (vpravo od osy silnice ve směru chůze, jako side u chodců):
 * o PATROL_GAP blíž k vozovce. Chodník chodců je 1,75 m od okraje vozovky, druhý člen jde 0,65 m
 * od něj, takže ani jeden nevejde do domu.
 */
export function partnerSide(side) {
  return side - (side < 0 ? -1 : 1) * PATROL_GAP;
}

/** Číslo 0–1 ze semínka (stejné semínko, stejné číslo; bez náhody simulace). */
function hash(seed) {
  const x = Math.sin(seed * 91.3458 + 47.853) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Stání hlídky: dvojice n po walk sekundách chůze postojí stand sekund (40–80 s chůze, 6–10 s stání)
 * a rozhlíží se. count = pořadí zastávky, takže se délky střídají bez náhody simulace.
 */
export function patrolPause(n, count) {
  return { walk: 40 + 40 * hash(n * 7 + count), stand: 6 + 4 * hash(n * 13 + count + 0.5) };
}

/**
 * Místa policistů u služeben pro hráče v (px, pz): nejvýš POST_STATIONS nejbližších služeben do radius,
 * bližší první. U služeb DOUBLE_POSTS stojí dva policisté. isFree(x, z) rozhodne, zda je místo volné
 * (viz freeSpot); policista, pro kterého není volné žádné místo z POST_SPOTS, se vynechá.
 * Vrací [{ key, station, x, z, yaw, profession }].
 */
export function stationPosts(px, pz, isFree, { stations = POLICE_STATIONS, radius = POST_RADIUS } = {}) {
  const near = stations
    .map((station, index) => ({ station, index, d2: (station.x - px) ** 2 + (station.z - pz) ** 2 }))
    .filter((s) => s.d2 <= radius * radius)
    .sort((a, b) => a.d2 - b.d2)
    .slice(0, POST_STATIONS);
  const posts = [];
  for (const { station, index } of near) posts.push(...postsAt(station, index, isFree));
  return posts;
}

/** Místa policistů u jedné služebny (viz stationPosts); index = pořadí služebny v seznamu. */
export function postsAt(station, index, isFree) {
  const double = DOUBLE_POSTS.includes(station.name),
    fx = Math.sin(station.yaw),
    fz = Math.cos(station.yaw);
  const crew = double ? ['policista1', 'policistka'] : [index % 2 ? 'policistka' : 'policista2'];
  const posts = [];
  crew.forEach((profession, k) => {
    // dvojice: první vlevo, druhý vpravo; vpravo ve směru yaw je (−fz, fx)
    const mirror = double && k === 0 ? -1 : 1;
    for (const [ahead, right] of double ? DOUBLE_POST_SPOTS : POST_SPOTS) {
      const x = station.x + fx * ahead - fz * right * mirror,
        z = station.z + fz * ahead + fx * right * mirror;
      if (!isFree(x, z)) continue;
      const yaw = Math.atan2(-fx, -fz);
      posts.push({ key: `${station.name}#${k}`, station: station.name, x, z, yaw, profession });
      break;
    }
  });
  return posts;
}

/**
 * Volné místo pro stojícího policistu ve světě: mimo budovu a překážky, vodu, vozovku a tramvajový
 * pás (jako místa návratu v docs/E46.md).
 */
export function freeSpot(world, x, z) {
  if (world.blocked(x, z, 0.35) || world.isWater(x, z) || world.buildingAt(x, z) >= 0) return false;
  const y = world.heightAt(x, z);
  return !world.onCarriageway(x, z, y, 0.3) && !world.blocksTramTrack(x, z, y, 0, 0.65, 0.65);
}
