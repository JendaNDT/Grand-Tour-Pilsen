// Načítání herních dat (binární balíčky vyrobené skriptem tools/build_data.py).
import { assetFingerprint } from './fingerprint.js';
import { canopyEnabled, validCanopy } from './world/canopy-trees.js';
import { CATHEDRAL_TOWER_URL, cathedralTowerModel } from './world/cathedral-tower.js';
import { CATHEDRAL_NAVE_URL, cathedralNaveModel } from './world/cathedral-nave.js';
import { matchesGraphicAsset } from './world/graphic-asset.js';
export { assetFingerprint } from './fingerprint.js';
import { validRailSections } from './world/rail-deck.js';
import { validRoadSurfaces } from './world/road-surfaces.js';
import { modelParts, SHELTER_MODEL_URL, validShelterModel } from './world/street-models.js';
import { CHARACTER_MODEL_URL, characterModelParts, validCharacterModel } from './entities/character-model.js';
import { MH_MODEL_URL, loadsMhModel, mhModelParts, validMhModel } from './entities/character-mh.js';
import { PROFESSION_MODEL_URL } from './entities/character-profession.js';
import { CAR_MODEL_URL, carModelParts, validCarModel } from './entities/car-model.js';
import { TRANSIT_MODEL_URL, validTransitModel } from './entities/transit-model.js';

const TYPES = {
  i1: Int8Array,
  u1: Uint8Array,
  i2: Int16Array,
  u2: Uint16Array,
  i4: Int32Array,
  u4: Uint32Array,
  f4: Float32Array,
};

// Volitelná vrstva se vzdá, když server 12 s nepošle ani bajt, nebo když stahování trvá přes 90 s.
// Pevný limit 12 s na celý soubor shazoval vrstvy na pomalé síti, i když data stále přicházela.
const OPTIONAL_LIMITS = { idle: 12_000, total: 90_000 };

export async function fetchBuffer(url, onBytes, limits, request) {
  const controller = new AbortController();
  const abort = (why) => controller.abort(new Error(`${url}: ${why}`));
  let idleTimer;
  const touch = () => {
    clearTimeout(idleTimer);
    if (limits) idleTimer = setTimeout(abort, limits.idle, `${limits.idle / 1000} s bez dat`);
  };
  const totalTimer = limits && setTimeout(abort, limits.total, `stahování trvá přes ${limits.total / 1000} s`);
  touch();
  try {
    const res = await request(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Nepodařilo se načíst ${url} (${res.status})`);
    if (!res.body) return await res.arrayBuffer();
    const reader = res.body.getReader();
    // Bez Content-Encoding je Content-Length přesně délka dat: stačí jedna alokace a žádné kopírování.
    // Komprimovaná odpověď má v hlavičce délku před rozbalením, tu nelze použít.
    const length = Number(res.headers?.get('content-length'));
    const sized = Number.isSafeInteger(length) && length > 0 && !res.headers.get('content-encoding');
    let out = sized ? new Uint8Array(length) : null;
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      touch();
      if (out && total + value.length > out.length) {
        // Hlavička lhala (přenos přes mezičlánek): pokračovat s větším polem.
        const bigger = new Uint8Array(Math.max(out.length * 2, total + value.length));
        bigger.set(out.subarray(0, total));
        out = bigger;
      }
      if (out) out.set(value, total);
      else chunks.push(value);
      total += value.length;
      onBytes?.(value.length);
    }
    if (!out) {
      out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.length;
      }
    }
    return total === out.length ? out.buffer : out.buffer.slice(0, total);
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  }
}

export function parsePack(buf) {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'PLZ1') throw new Error('Neznámý formát dat');
  const hlen = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hlen)));
  const base = 8 + hlen;
  const out = { header };
  for (const [name, a] of Object.entries(header.arrays)) {
    out[name] = new TYPES[a.dtype](buf, base + a.offset, a.length);
  }
  return out;
}

// přibližné velikosti souborů (bajty) pro ukazatel průběhu
const FILES = [
  ['collisionRoofs', 'data/collision-roofs.json', 2_335_000],
  ['buildings', 'data/buildings.bin', 6_104_000],
  ['roads', 'data/roads.bin', 2_100_000],
  ['land', 'data/land.bin', 3_215_000],
  ['terrain', 'data/terrain.bin', 10_475_000],
  ['rails', 'data/rails.bin', 96_000],
  ['trees', 'data/trees.bin', 161_000],
  ['buildingMaterials', 'data/building-materials.json', 2_000],
  ['treeTypes', 'data/tree-types.json', 108_000],
  ['meta', 'data/meta.json', 2_082_000],
  ['timetable', 'data/timetable.json', 3_513_000],
  ['trafficProfiles', 'data/traffic-profiles.json', 212_000],
  ['landscape', 'data/landscape.bin', 1_354_000],
  ['gradeSeparations', 'data/grade-separations.json', 460_000],
  ['underpasses', 'data/underpasses.json', 492_000],
  ['lampSurvey', 'data/lamp-survey.json', 580_000],
  ['stopSurvey', 'data/stop-survey.json', 18500],
  ['roadSurfaces', 'data/road-surfaces.json', 337_000],
  ['canopyTrees', 'data/canopy-trees.bin', 2_320_000],
  ['soundPlaces', 'data/sound-places.json', 2_000],
  ['streetDetails', 'detail/streets/index.json', 600],
  ['heritage', 'detail/city/index.json', 75_000],
  ['shelterModel', SHELTER_MODEL_URL, 37_000],
  ['characterModel', CHARACTER_MODEL_URL, 275_000],
  // realistické postavy (E144), výchozí; s ?postava=stylizovana|puvodni a ?modely=0 se nestahují, viz loadAll
  ['characterModelMh', MH_MODEL_URL, 2_198_000],
  ['carModel', CAR_MODEL_URL, 689_000],
  ['transitModel', TRANSIT_MODEL_URL, 1_411_000],
];

export async function loadCityTile(file, signal, fingerprint = false) {
  const base = import.meta.env?.BASE_URL || '/';
  const response = await fetch(`${base}detail/city/${file}`, { signal, cache: 'no-cache' });
  if (!response.ok) throw new Error(`Dlaždice centra ${file} (${response.status})`);
  const buffer = await response.arrayBuffer();
  if (!matchesGraphicAsset('detail/city/' + file, buffer)) throw new Error('Nesouhlasí otisk městské dlaždice ' + file);
  const pack = parsePack(buffer);
  if (fingerprint) pack.fileHash = assetFingerprint(buffer);
  return pack;
}

const structuresPath = (import.meta.env?.BASE_URL || '/') + 'detail/structures/';

function checkedPositions(buffer, hash, version = 1) {
  if (assetFingerprint(buffer) !== hash) return null;
  const { header, p, i: indices } = parsePack(buffer);
  if (header.version !== version || !(p instanceof Float32Array) || p.length % 3 || !p.every(Number.isFinite))
    return null;
  if (version === 1) return p.length % 9 === 0 ? p : null;
  if (
    !(indices instanceof Uint16Array || indices instanceof Uint32Array) ||
    indices.length % 3 ||
    !indices.every((i) => i < p.length / 3)
  )
    return null;
  const positions = new Float32Array(indices.length * 3);
  for (let i = 0; i < indices.length; i++) {
    const j = indices[i] * 3;
    positions[3 * i] = p[j];
    positions[3 * i + 1] = p[j + 1];
    positions[3 * i + 2] = p[j + 2];
  }
  return positions;
}

export async function loadStructureDetail(tile, signal) {
  try {
    const response = await fetch(structuresPath + tile.file, { signal });
    if (!response.ok) return null;
    const positions = checkedPositions(await response.arrayBuffer(), tile.hash);
    const last = tile.objects.at(-1);
    return positions?.length === 3 * (last.dStart + last.dCount) ? positions : null;
  } catch {
    return null;
  }
}

export async function loadStructureCore(
  search = globalThis.location?.search,
  verifyIndex = matchesGraphicAsset,
  request = fetch,
) {
  if (new URLSearchParams(search).get('structures') === '0') return null;
  try {
    const [manifestBytes, buffer] = await Promise.all(
      ['index.json', 'core.bin'].map((file) => fetchBuffer(structuresPath + file, null, OPTIONAL_LIMITS, request)),
    );
    if (!verifyIndex('detail/structures/index.json', manifestBytes)) return null;
    const index = JSON.parse(new TextDecoder().decode(manifestBytes));
    if (![1, 2].includes(index.version) || buffer.byteLength > 2 * 1024 * 1024 || !Array.isArray(index.tiles))
      return null;
    const rails = new Set();
    for (const model of index.railDecks ?? []) {
      if (
        !Number.isSafeInteger(model.rail) ||
        model.rail < 0 ||
        rails.has(model.rail) ||
        !validRailSections(model.sections)
      )
        return null;
      rails.add(model.rail);
    }
    const roads = new Set();
    for (const bridge of index.bridges ?? []) {
      if (
        !Number.isSafeInteger(bridge.road) ||
        bridge.road < 0 ||
        roads.has(bridge.road) ||
        !Number.isFinite(bridge.halfWidth) ||
        bridge.halfWidth <= 0 ||
        ![bridge.shiftX, bridge.shiftZ, bridge.lift].every(Number.isFinite)
      )
        return null;
      roads.add(bridge.road);
      if (bridge.kind === 'plan') {
        if (bridge.lift !== 0 || bridge.strips !== undefined || bridge.archStops !== undefined) return null;
        continue;
      }
      if (
        bridge.kind !== undefined ||
        !Number.isFinite(bridge.railHeight) ||
        bridge.railHeight <= 0 ||
        !Array.isArray(bridge.archStops) ||
        bridge.archStops.length !== 3 ||
        !bridge.archStops.every((v, i, a) => Number.isFinite(v) && v >= 0 && v <= 1 && (!i || v > a[i - 1])) ||
        !Array.isArray(bridge.strips) ||
        !bridge.strips.length ||
        !bridge.strips.every(
          (s) =>
            Array.isArray(s) &&
            s.length === 6 &&
            s.every(Number.isFinite) &&
            s[3] > s[0] &&
            s[2] >= s[1] &&
            s[5] >= s[4],
        )
      )
        return null;
    }
    const positions = checkedPositions(buffer, index.hash, index.version);
    if (!positions) return null;
    const visited = new Set();
    let end = 0;
    for (const tile of index.tiles) {
      if (
        ![tile.cx, tile.cz].every((v) => Number.isSafeInteger(v) && v >= 0) ||
        tile.file !== tile.cx + '_' + tile.cz + '.bin' ||
        visited.has(tile.file) ||
        !Array.isArray(tile.objects) ||
        !tile.objects.length
      )
        return null;
      visited.add(tile.file);
      let detailEnd = 0;
      for (const part of tile.objects) {
        if (
          part.start !== end ||
          part.dStart !== detailEnd ||
          ![part.count, part.dCount].every((v) => Number.isSafeInteger(v) && v > 0 && v % 3 === 0)
        )
          return null;
        end += part.count;
        detailEnd += part.dCount;
      }
    }
    return end * 3 === positions.length ? { index, positions, manifestHash: assetFingerprint(manifestBytes) } : null;
  } catch {
    return null;
  }
}

const searchParam = (name) => new URLSearchParams(globalThis.location?.search).get(name);
const signedLayers = new Set([
  'heritage',
  'streetDetails',
  'collisionRoofs',
  'shelterModel',
  'characterModel',
  'characterModelMh',
  'carModel',
  'transitModel',
]);
// Čtení modelů GLB podle vrstvy (výchozí je model vybavení ulic). MHD má stejný zápis sítí jako auta.
const glbReaders = {
  characterModel: characterModelParts,
  characterModelMh: mhModelParts,
  carModel: carModelParts,
  transitModel: carModelParts,
};
const rowsOf = (rows, length) =>
  Array.isArray(rows) && rows.every((row) => Array.isArray(row) && row.length === length && row.every(Number.isFinite));
const gradeProfiles = (rows) =>
  Array.isArray(rows) &&
  rows.every(
    (row) =>
      Array.isArray(row) &&
      Number.isSafeInteger(row[0]) &&
      row[0] >= 0 &&
      rowsOf([row[1]], 4) &&
      Array.isArray(row[2]) &&
      row[2].length >= 2 &&
      row[2].every(Number.isFinite),
  );

const uniqueLampRows = (rows) =>
  rowsOf(rows, 3) &&
  rows.every(([id]) => Number.isSafeInteger(id) && id > 0) &&
  new Set(rows.map((row) => row[0])).size === rows.length;

const optionalLayers = {
  lampSurvey: (data) =>
    uniqueLampRows(data?.lamps) &&
    (!data.wallLamps || uniqueLampRows(data.wallLamps)) &&
    (!data.wireLamps || uniqueLampRows(data.wireLamps)),
  roadSurfaces: validRoadSurfaces,
  canopyTrees: (pack) => validCanopy(pack),
  stopSurvey: (data) =>
    data?.platforms && typeof data.platforms === 'object' && rowsOf(Object.values(data.platforms), 4),
  soundPlaces: (data) => rowsOf(data?.weirs, 2),
  treeTypes: (data) => rowsOf(data?.trees, 2) && rowsOf(data?.land, 2),
  buildingMaterials: (data) => rowsOf(data?.surfaces, 3),
  underpasses: (data) =>
    data?.version === 1 &&
    rowsOf(data.terrain, 3) &&
    data.terrain.every((row) => row.every(Number.isSafeInteger)) &&
    gradeProfiles(data.decks) &&
    Array.isArray(data.approaches) &&
    data.approaches.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 4 &&
        row.slice(0, 3).every(Number.isSafeInteger) &&
        row[0] >= 0 &&
        row[1] >= 0 &&
        row[2] > row[1] &&
        Array.isArray(row[3]) &&
        row[3].length >= 2 &&
        row[3].every(Number.isSafeInteger),
    ),
  gradeSeparations: (data) =>
    data?.version === 1 &&
    data.grid === 2 &&
    rowsOf(data.terrain, 3) &&
    rowsOf(data.clear ?? [], 3) &&
    gradeProfiles(data.roads) &&
    gradeProfiles(data.rails) &&
    rowsOf(data.trackUnderpasses ?? [], 6) &&
    Array.isArray(data.railAbutments ?? []) &&
    (data.railAbutments ?? []).every(Number.isSafeInteger),
  collisionRoofs: (data) => Array.isArray(data?.tiles),
  streetDetails: (data) => Array.isArray(data?.sections),
  heritage: (data) => Array.isArray(data?.tiles) && Array.isArray(data?.districts),
  landscape: (data) => ArrayBuffer.isView(data?.tiles) && ArrayBuffer.isView(data?.offsets),
  shelterModel: validShelterModel,
  characterModel: validCharacterModel,
  characterModelMh: validMhModel,
  carModel: validCarModel,
  transitModel: validTransitModel,
};

// Vrstvy, jejichž otisk (hash celého souboru) potvrzuje, že na sebe navazující soubory vznikly spolu.
// Otisk se spočítá hned po stažení, aby se syrová data nemusela držet v paměti do konce načítání.
const FINGERPRINTED = new Set([
  'terrain',
  'roads',
  'rails',
  'buildings',
  'land',
  'trees',
  'landscape',
  'gradeSeparations',
]);
const CANOPY_URL = 'data/canopy-trees.bin';

/** Vrstva stromů podle výšky patří přesně k této verzi stromů, budov a land. */
function canopyMatches(pack, treeCount, hashes) {
  return (
    validCanopy(pack, treeCount) &&
    ['trees', 'buildings', 'land'].every((name) => pack.header.sources?.[name] === hashes[name])
  );
}

/**
 * Dotáhne vrstvu stromů podle výšky (E113) až při přepnutí z nízké předvolby na vyšší.
 * Nikdy nevyhodí chybu: při výpadku sítě nebo neplatných datech vrátí null a hra běží dál bez ní.
 */
export async function loadCanopy(treeCount, hashes, request = fetch, base = import.meta.env?.BASE_URL || '/') {
  try {
    const pack = parsePack(await fetchBuffer(base + CANOPY_URL, null, OPTIONAL_LIMITS, request));
    if (!canopyMatches(pack, treeCount, hashes)) throw new Error('neplatná struktura vrstvy');
    return pack;
  } catch (error) {
    console.warn('Vynechávám volitelnou vrstvu ' + CANOPY_URL + ' · ' + error.message);
    return null;
  }
}

/**
 * Model hlavní věže katedrály z Blenderu (E134). Stahuje se až s dlaždicí katedrály ve střední a vyšší
 * předvolbě. Nikdy nevyhodí chybu: při výpadku sítě, cizím otisku nebo vadném modelu vrátí null
 * a katedrála se nakreslí z měření jako dřív.
 */
export async function loadCathedralTower(request = fetch, base = import.meta.env?.BASE_URL || '/') {
  try {
    const buffer = await fetchBuffer(base + CATHEDRAL_TOWER_URL, null, OPTIONAL_LIMITS, request);
    if (!matchesGraphicAsset(CATHEDRAL_TOWER_URL, buffer)) throw new Error('nesouhlasí otisk');
    return cathedralTowerModel(buffer);
  } catch (error) {
    console.warn('Vynechávám model ' + CATHEDRAL_TOWER_URL + ' · ' + error.message);
    return null;
  }
}

/**
 * Model lodi, presbytáře a kaplí katedrály z Blenderu (E135). Stahuje se spolu s věží a stejně jako ona nikdy
 * nevyhodí chybu: při výpadku sítě, cizím otisku nebo vadném modelu vrátí null a loď se nakreslí z měření.
 */
export async function loadCathedralNave(request = fetch, base = import.meta.env?.BASE_URL || '/') {
  try {
    const buffer = await fetchBuffer(base + CATHEDRAL_NAVE_URL, null, OPTIONAL_LIMITS, request);
    if (!matchesGraphicAsset(CATHEDRAL_NAVE_URL, buffer)) throw new Error('nesouhlasí otisk');
    return cathedralNaveModel(buffer);
  } catch (error) {
    console.warn('Vynechávám model ' + CATHEDRAL_NAVE_URL + ' · ' + error.message);
    return null;
  }
}

/**
 * Model profesí z Rocketboxu (E145). Hra ho stahuje až po startu (po modelu postav MakeHuman), aby start
 * nezdržel. Nikdy nevyhodí chybu: při výpadku sítě, cizím otisku nebo poškozeném souboru vrátí null
 * a hra je bez profesí jako v E144. Obsah ověří installProfessionModel.
 */
export async function loadProfessionModel(request = fetch, base = import.meta.env?.BASE_URL || '/') {
  try {
    const buffer = await fetchBuffer(base + PROFESSION_MODEL_URL, null, OPTIONAL_LIMITS, request);
    if (!matchesGraphicAsset(PROFESSION_MODEL_URL, buffer)) throw new Error('nesouhlasí otisk');
    return mhModelParts(buffer);
  } catch (error) {
    console.warn('Vynechávám model ' + PROFESSION_MODEL_URL + ' · ' + error.message);
    return null;
  }
}

/**
 * options.canopy === false: vrstva stromů podle výšky se nestahuje hned (nízká předvolba ji nepoužije,
 * ušetří 2,3 MB); hra dostane `canopyLoader` a dotáhne ji, až bude potřeba.
 */
export async function loadAll(onProgress, request = fetch, options = {}) {
  const canopyAllowed = canopyEnabled(searchParam('stromy'), searchParam('obraz') === 'puvodni');
  const canopyNow = canopyAllowed && options.canopy !== false;
  const skipped = (name) =>
    // ?povrchy=0 vrstvu povrchu cest (E108) nenačte.
    (name === 'roadSurfaces' && searchParam('povrchy') === '0') ||
    // ?modely=0 modely z Blenderu nenačte: přístřešky zůstanou z kvádrů, postavy, auta a MHD z kódu.
    (['shelterModel', 'characterModel', 'carModel', 'transitModel'].includes(name) && searchParam('modely') === '0') ||
    // Model realistických postav (E144) se stahuje ve výchozím stylu, ne s ?postava=stylizovana|puvodni
    // a ?modely=0. Při chybě zůstane model E137 (characterModel), který se stahuje vždy jako náhrada.
    (name === 'characterModelMh' && !loadsMhModel(searchParam)) ||
    // ?auta=puvodni a ?obraz=puvodni model aut (E138) nenačtou.
    (name === 'carModel' && (searchParam('auta') === 'puvodni' || searchParam('obraz') === 'puvodni')) ||
    // ?mhd=puvodni a ?obraz=puvodni model MHD (E139) nenačtou.
    (name === 'transitModel' && (searchParam('mhd') === 'puvodni' || searchParam('obraz') === 'puvodni')) ||
    // ?stromy=puvodni a ?obraz=puvodni vrstvu stromů podle výšky (E113) nenačtou, nízká předvolba ji odloží.
    (name === 'canopyTrees' && !canopyNow);
  const totalSize = FILES.reduce((s, [name, , size]) => s + (skipped(name) ? 0 : size), 0);
  let loaded = 0;
  const bump = (n) => {
    loaded += n;
    onProgress(Math.min(1, loaded / totalSize));
  };
  const base = import.meta.env?.BASE_URL || '/';
  const structureRequest = loadStructureCore(undefined, matchesGraphicAsset, request);
  const out = {};
  const hashes = {};
  await Promise.all(
    FILES.map(async ([name, url]) => {
      const validate = optionalLayers[name];
      if (skipped(name)) return;
      try {
        const buffer = await fetchBuffer(base + url, bump, validate ? OPTIONAL_LIMITS : undefined, request);
        if (signedLayers.has(name) && !matchesGraphicAsset(url, buffer)) throw new Error('nesouhlasí otisk');
        const value = url.endsWith('.json')
          ? JSON.parse(new TextDecoder().decode(buffer))
          : url.endsWith('.glb')
            ? (glbReaders[name] ?? modelParts)(buffer)
            : parsePack(buffer);
        if (validate && !validate(value)) throw new Error('neplatná struktura vrstvy');
        out[name] = value;
        if (FINGERPRINTED.has(name)) hashes[name] = assetFingerprint(buffer);
      } catch (error) {
        if (!validate) throw new Error('Chyba povinných dat ' + url + ' · ' + error.message, { cause: error });
        console.warn('Vynechávám volitelnou vrstvu ' + url + ' · ' + error.message);
      }
    }),
  );
  const fingerprint = (name) => hashes[name];
  out.heritage ??= { tiles: [], districts: [] };
  out.collisionRoofs ??= { tiles: [] };
  if (
    fingerprint('buildings') !== out.heritage.osm ||
    fingerprint('terrain') !== out.heritage.terrain ||
    out.heritage.sha256 !== out.collisionRoofs.source
  )
    out.heritage.tiles = [];
  if (
    out.landscape &&
    !['terrain', 'roads', 'rails', 'buildings', 'land'].every(
      (name) => out.landscape.header.sources?.[name] === fingerprint(name),
    )
  )
    delete out.landscape;
  if (
    out.gradeSeparations &&
    (!out.landscape ||
      !['terrain', 'roads', 'rails', 'landscape'].every(
        (name) => out.gradeSeparations.sources?.[name] === fingerprint(name),
      ))
  )
    delete out.gradeSeparations;
  if (out.underpasses && (!out.gradeSeparations || out.underpasses.source !== fingerprint('gradeSeparations')))
    delete out.underpasses;
  if (out.canopyTrees && !canopyMatches(out.canopyTrees, out.trees.header.count, hashes)) delete out.canopyTrees;
  if (canopyAllowed && !out.canopyTrees && !canopyNow) {
    const treeCount = out.trees.header.count;
    const sources = { trees: hashes.trees, buildings: hashes.buildings, land: hashes.land };
    out.canopyLoader = () => loadCanopy(treeCount, sources, request, base);
  }
  if (
    out.treeTypes &&
    (out.treeTypes.osm !== out.meta.osmTimestamp ||
      !['trees', 'land'].every((name) => out.treeTypes.sources?.[name] === fingerprint(name)))
  )
    delete out.treeTypes;
  if (
    out.buildingMaterials &&
    (out.buildingMaterials.osm !== out.meta.osmTimestamp ||
      out.buildingMaterials.buildings !== fingerprint('buildings'))
  )
    delete out.buildingMaterials;
  const structures = await structureRequest;
  if (
    structures &&
    out.gradeSeparations &&
    out.landscape &&
    ['terrain', 'roads', 'rails', 'landscape', 'buildings', 'trees', 'grade-separations'].every(
      (key) => structures.index.sources?.[key] === fingerprint(key === 'grade-separations' ? 'gradeSeparations' : key),
    )
  ) {
    out.structures = structures;
  }
  const streets = out.streetDetails;
  if (
    searchParam('streets') === '0' ||
    !out.heritage.tiles.length ||
    !streets ||
    streets.version !== 1 ||
    streets.city !== out.heritage.sha256 ||
    streets.structures !== out.structures?.manifestHash ||
    !Array.isArray(streets.sections) ||
    !streets.sections.every(
      (s) =>
        s &&
        typeof s.id === 'string' &&
        /^[a-z0-9-]+$/.test(s.id) &&
        s.name === s.id + '.bin' &&
        Array.isArray(s.tiles),
    )
  )
    delete out.streetDetails;
  out.orthophotoSources = { terrain: fingerprint('terrain'), land: fingerprint('land') };
  if (out.lampSurvey?.osm !== out.meta.osmTimestamp) delete out.lampSurvey;
  // Povrch cest patří k přesné verzi silnic (pořadí a počet); jinak se zahodí.
  if (out.roadSurfaces && out.roadSurfaces.sources.roads !== fingerprint('roads')) delete out.roadSurfaces;
  if (out.stopSurvey?.osm !== out.meta.osmTimestamp) delete out.stopSurvey;
  out.soundPlaces = out.soundPlaces && out.soundPlaces.osm === out.meta.osmTimestamp ? out.soundPlaces.weirs : [];
  return out;
}
