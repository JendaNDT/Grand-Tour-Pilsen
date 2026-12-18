// Pracovní místa u silnic a tramvajových tratí (E146). Ručně vybraný seznam a rozložení vybavení jako
// čisté funkce. Pravidla polohy (mimo vozovku, pás chůze a průjezd tramvaje) ověřuje
// tests/roadworks-sites.test.js na skutečných datech světa. Mapa míst je v docs/E146/mista.jpg.
import { COLL_CELL, DRIVABLE_MAX, RF } from '../config.js';

/**
 * x, z: střed výkopu. smer: směr osy místa ve stupních (0 = na jih, 90 = na východ, jako yaw postav).
 * Vozovka nebo trať leží vlevo od osy, výkop a hromada vpravo. druh: 'silnice' | 'koleje',
 * velikost: 'male' (2 dělníci) | 'velke' (3 dělníci).
 */
export const ROADWORKS_SITES = Object.freeze(
  [
    {
      id: 'lochotin',
      ulice: 'alej Svobody',
      ctvrt: 'Lochotín',
      obvod: 1,
      druh: 'silnice',
      velikost: 'velke',
      x: -219.1,
      z: -2041.7,
      smer: -122,
    },
    {
      id: 'kosutka',
      ulice: 'Kralovická',
      ctvrt: 'Košutka',
      obvod: 1,
      druh: 'silnice',
      velikost: 'male',
      x: -954.2,
      z: -3386,
      smer: -19,
    },
    {
      id: 'bolevec-koleje',
      ulice: 'trať do Bolevce',
      ctvrt: 'Bolevec',
      obvod: 1,
      druh: 'koleje',
      velikost: 'velke',
      x: -320.9,
      z: -3909,
      smer: 129,
    },
    {
      id: 'slovany',
      ulice: 'Koterovská',
      ctvrt: 'Slovany',
      obvod: 2,
      druh: 'silnice',
      velikost: 'velke',
      x: 1705.3,
      z: 1635.4,
      smer: -125,
    },
    {
      id: 'slovany-koleje',
      ulice: 'trať na Slovany',
      ctvrt: 'Slovany',
      obvod: 2,
      druh: 'koleje',
      velikost: 'velke',
      x: 1210.7,
      z: 1885.3,
      smer: -150,
    },
    {
      id: 'svetovar-koleje',
      ulice: 'trať u Světovaru',
      ctvrt: 'Světovar',
      obvod: 2,
      druh: 'koleje',
      velikost: 'male',
      x: 1982.2,
      z: 2298.4,
      smer: 28,
    },
    {
      id: 'jizni-predmesti',
      ulice: 'Klatovská třída',
      ctvrt: 'Jižní Předměstí',
      obvod: 3,
      druh: 'silnice',
      velikost: 'velke',
      x: -549.3,
      z: 1572.8,
      smer: -3,
    },
    {
      id: 'bory',
      ulice: '17. listopadu',
      ctvrt: 'Bory',
      obvod: 3,
      druh: 'silnice',
      velikost: 'velke',
      x: -192.6,
      z: 2004.9,
      smer: -131,
    },
    {
      id: 'bory-koleje',
      ulice: 'trať na Bory',
      ctvrt: 'Zelený trojúhelník',
      obvod: 3,
      druh: 'koleje',
      velikost: 'male',
      x: -1938,
      z: 2239.5,
      smer: -84,
    },
    {
      id: 'skvrnany',
      ulice: 'Vejprnická',
      ctvrt: 'Skvrňany',
      obvod: 3,
      druh: 'silnice',
      velikost: 'male',
      x: -2843.2,
      z: 512.9,
      smer: 106,
    },
    {
      id: 'doubravka',
      ulice: 'Masarykova',
      ctvrt: 'Doubravka',
      obvod: 4,
      druh: 'silnice',
      velikost: 'male',
      x: 3135.2,
      z: -1137.4,
      smer: -16,
    },
    {
      id: 'lobzy',
      ulice: 'Rokycanská',
      ctvrt: 'Lobzy',
      obvod: 4,
      druh: 'silnice',
      velikost: 'velke',
      x: 2074.6,
      z: -83.6,
      smer: -95,
    },
  ].map((site) => Object.freeze(site)),
);

/** Čtvrti městských obvodů, podle kterých test ověří rozmístění (názvy míst z OpenStreetMap). */
export const ROADWORKS_DISTRICTS = Object.freeze({
  1: Object.freeze(['Lochotín', 'Košutka', 'Bolevec', 'Malý Bolevec', 'Severní Předměstí', 'Zavadilka']),
  2: Object.freeze(['Slovany', 'Světovar', 'Petřín', 'Koterov']),
  3: Object.freeze(['Jižní Předměstí', 'Bory', 'Zelený trojúhelník', 'Skvrňany', 'Přední Skvrňany', 'Bezovka']),
  4: Object.freeze(['Doubravka', 'Lobzy', 'Švábiny', 'Újezd']),
});

/** Střed náměstí Republiky; místa jsou od něj aspoň ROADWORKS_CENTER_GAP metrů. */
export const SQUARE_CENTER = Object.freeze({ x: 0, z: 40 });
export const ROADWORKS_CENTER_GAP = 500;
// Rezerva vybavení od čáry, po které chodí chodci (polovina šířky vozovky + 1,75 m), a od pěších cest.
export const WALK_CLEARANCE = 1.0;
export const WALK_LINE = 1.75;
// Odstupy od zastávek MHD, přechodů a služeben policie (m).
export const STOP_GAP = 30,
  CROSSING_GAP = 15,
  STATION_GAP = 50;
// Tabule A15 stojí 10–25 m před místem ve směru, odkud přijíždějí auta v bližším pruhu.
export const SIGN_DISTANCES = Object.freeze([10, 25]);

/** Jednotkové vektory místa: t podél osy, o od vozovky ven (vpravo od osy). */
export function siteFrame(site) {
  const yaw = (site.smer * Math.PI) / 180;
  const tx = Math.sin(yaw),
    tz = Math.cos(yaw);
  return { tx, tz, ox: -tz, oz: tx, yaw };
}

/** Směr hry (yaw jako u postav, 0 = na jih) pro místní úhel n od osy a k ose o. */
export function localYaw(frame, n) {
  const c = Math.cos(n),
    s = Math.sin(n);
  return Math.atan2(frame.tx * c + frame.ox * s, frame.tz * c + frame.oz * s);
}

/** Bod místa v souřadnicích hry z místních (a podél osy, o od vozovky ven). */
export function sitePoint(site, a, o, frame = siteFrame(site)) {
  return { x: site.x + frame.tx * a + frame.ox * o, z: site.z + frame.tz * a + frame.oz * o };
}

const CONES = Object.freeze({
  male: Object.freeze([-2.4, -0.8, 0.8, 2.4]),
  velke: Object.freeze([-4, -2.4, -0.8, 0.8, 2.4, 4]),
});
const ROAD_BARRIERS = Object.freeze([-1.25, 0.05, 1.35, 2.65]);
const TRACK_BARRIERS = Object.freeze([-2.55, -1.25, 0.05, 1.35, 2.65, 3.95]);
// Místa dělníků: kopáč za výkopem, druhý u jeho konce, třetí (velké místo) za hromadou.
const CREW = Object.freeze([
  Object.freeze({ a: 0.5, o: 0.85, role: 'kopac' }),
  Object.freeze({ a: -1.3, o: 0.95, role: 'druhy' }),
  Object.freeze({ a: 1.9, o: 1.15, role: 'treti' }),
]);

/**
 * Díly místa v místních souřadnicích: { druh, a, o, la, lo, natoceni }. la a lo jsou rozměry podél osy
 * a napříč. natoceni (rad) otáčí díl v místní rovině od osy a k ose o; π/2 tedy staví díl napříč.
 * Tabule A15 se umisťuje zvlášť (signSpot).
 */
export function sitePieces(site) {
  const out = [];
  const add = (druh, a, o, la, lo, natoceni = 0) => out.push({ druh, a, o, la, lo, natoceni });
  add('vykop', 0, 0, 2.4, 1.0);
  add('hlina', 2.05, 0.1, 1.4, 0.8);
  for (const a of site.druh === 'koleje' ? TRACK_BARRIERS : ROAD_BARRIERS) add('zabrana', a, -1.0, 1.3, 0.3);
  add('zabrana', -1.9, -0.35, 1.3, 0.3, Math.PI / 2);
  add('zabrana', 3.3, -0.35, 1.3, 0.3, Math.PI / 2);
  if (site.druh === 'silnice') for (const c of CONES[site.velikost]) add('kuzel', 0.7 + c, -1.6, 0.4, 0.4);
  return out;
}

/** Místa dělníků: { a, o, role, natoceni } – všichni hledí k vozovce, kopáč a druhý přes výkop. */
export function crewSpots(site) {
  return CREW.slice(0, site.velikost === 'velke' ? 3 : 2).map((spot) => ({ ...spot, natoceni: -Math.PI / 2 }));
}

/** Obdélník dílu nebo místa dělníka jako body po nejvýš 0,35 m (pro kontrolu volného místa). */
export function footprintPoints(item, step = 0.35) {
  const la = item.la ?? 0.7,
    lo = item.lo ?? 0.7;
  const c = Math.cos(item.natoceni ?? 0),
    s = Math.sin(item.natoceni ?? 0);
  const na = Math.max(1, Math.ceil(la / step)),
    no = Math.max(1, Math.ceil(lo / step));
  const out = [];
  for (let i = 0; i <= na; i++)
    for (let j = 0; j <= no; j++) {
      const u = la * (i / na - 0.5),
        v = lo * (j / no - 0.5);
      out.push([item.a + u * c - v * s, item.o + u * s + v * c]);
    }
  return out;
}

function segmentDistance(world, k, x, z) {
  const ax = world.rpx[k],
    az = world.rpz[k],
    ex = world.rpx[k + 1] - ax,
    ez = world.rpz[k + 1] - az,
    l2 = ex * ex + ez * ez;
  const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
  return Math.hypot(ax + ex * t - x, az + ez * t - z);
}

/**
 * Rezerva bodu k čarám chůze silnic (w/2 + WALK_LINE) a k pěším a cyklistickým cestám (w/2), minus
 * WALK_CLEARANCE. Záporná hodnota znamená, že bod zasahuje do míst, kudy chodí chodci.
 */
export function walkClearance(world, x, z, reach = 25) {
  let worst = Infinity;
  const cx0 = Math.max(0, Math.floor((x - reach - world.minX) / COLL_CELL)),
    cx1 = Math.min(world.gcols - 1, Math.floor((x + reach - world.minX) / COLL_CELL));
  const cz0 = Math.max(0, Math.floor((z - reach - world.minZ) / COLL_CELL)),
    cz1 = Math.min(world.grows - 1, Math.floor((z + reach - world.minZ) / COLL_CELL));
  for (let row = cz0; row <= cz1; row++)
    for (let col = cx0; col <= cx1; col++) {
      const cell = row * world.gcols + col;
      for (let q = world.segCellStart[cell]; q < world.segCellStart[cell + 1]; q++) {
        const k = world.segCellItems[q],
          road = world.roadOfPt[k];
        const half = world.r.w[road] / 2 + (world.r.cls[road] <= DRIVABLE_MAX ? WALK_LINE : 0);
        worst = Math.min(worst, segmentDistance(world, k, x, z) - half - WALK_CLEARANCE);
      }
    }
  return worst;
}

/** Je bod volný pro díl vybavení? Vrací null, nebo důvod ('vozovka', 'chuze', 'koleje' …). */
export function spotProblem(world, x, z) {
  if (world.isWater(x, z)) return 'voda';
  if (world.buildingAt(x, z) >= 0) return 'budova';
  const y = world.heightAt(x, z);
  if (world.onCarriageway(x, z, y, 0.3)) return 'vozovka';
  if (!Number.isNaN(world.sidewalkY(x, z))) return 'chodnik';
  if (walkClearance(world, x, z) < 0) return 'chuze';
  if (world.blocksTramTrack(x, z, y, 0, 0.65, 0.65)) return 'koleje';
  if (world.blocked(x, z, 0.3)) return 'prekazka';
  return null;
}

/**
 * Místo pro tabuli A15: na čáře kuželů 10–25 m před místem ve směru, odkud přijíždějí auta
 * v bližším pruhu (u jednosměrky podle směru jízdy). U kolejí, nebo když není volno, null.
 */
export function signSpot(site, world, frame = siteFrame(site)) {
  if (site.druh !== 'silnice') return null;
  const road = world.nearestRoad(site.x, site.z, 40, DRIVABLE_MAX, 0, {});
  // Auta v bližším pruhu mají místo vpravo, jedou tedy po ose +t a přijíždějí od záporného a.
  let ahead = -1;
  if (road && world.r.flags[road.road] & RF.ONEWAY && road.dx * frame.tx + road.dz * frame.tz < 0) ahead = 1;
  for (let d = SIGN_DISTANCES[0]; d <= SIGN_DISTANCES[1]; d += 0.5) {
    const p = sitePoint(site, ahead * d, -1.6, frame);
    if (!spotProblem(world, p.x, p.z)) {
      // Líc tabule hledí proti přijíždějícím autům.
      return {
        druh: 'tabule',
        a: ahead * d,
        o: -1.6,
        x: p.x,
        z: p.z,
        yaw: Math.atan2(ahead * frame.tx, ahead * frame.tz),
      };
    }
  }
  return null;
}

/**
 * Celé rozložení místa ve světě: díly (x, z, yaw, rozměry), tabule a místa dělníků. Výšku dílů
 * dává až vykreslení podle terénu.
 */
export function roadworksLayout(site, world) {
  const frame = siteFrame(site);
  const place = (item) => {
    const p = sitePoint(site, item.a, item.o, frame);
    return { ...item, x: p.x, z: p.z, yaw: localYaw(frame, item.natoceni ?? 0) };
  };
  return {
    site,
    frame,
    pieces: sitePieces(site).map(place),
    sign: world ? signSpot(site, world, frame) : null,
    crew: crewSpots(site).map(place),
  };
}

/**
 * Režim pracovních míst podle adresy: 'vypnuto' s ?prace=0 (hra jako v E145), 'vzdy' s ?prace=vzdy
 * (dělníci i mimo pracovní dobu), jinak 'zapnuto'. get(jméno) vrací hodnotu parametru (nebo null).
 */
export function roadworksMode(get) {
  const value = get('prace');
  if (value === '0') return 'vypnuto';
  return value === 'vzdy' ? 'vzdy' : 'zapnuto';
}
