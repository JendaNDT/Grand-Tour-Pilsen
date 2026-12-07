// Společné části materiálů památek: sdílené textury z SVG a sníh na střechách a římsách.
import * as THREE from 'three/webgpu';
import { faceDirection, float, normalWorldGeometry, vec4 } from 'three/tsl';
import { snowColor } from './weather-surfaces.js';

// Textura z SVG se při každém návratu do dlaždice jinak dekóduje znovu. Pamatuje se podle adresy
// a stupně anizotropie, dokud ji používá aspoň jedna dlaždice a ještě GRACE_MS po odchodu poslední.
// Pak se uvolní z paměti grafické karty, aby velké textury (až 3 072 × 2 048) nezůstávaly zbytečně.
export const GRACE_MS = 30_000;
const cache = new Map();

function defaultLoad(url) {
  return new THREE.TextureLoader().load(url);
}

function evict(key) {
  const entry = cache.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  cache.delete(key);
  entry.map.dispose();
}

/** Sdílená textura památky. Každé volání je potřeba vyvážit `releaseLandmarkTexture`. */
export function landmarkTexture(url, anisotropy = 4, load = defaultLoad) {
  const key = `${url}#${anisotropy}`;
  let entry = cache.get(key);
  if (!entry) {
    const map = load(url);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = anisotropy;
    entry = { key, map, users: 0, timer: null };
    cache.set(key, entry);
  }
  clearTimeout(entry.timer);
  entry.timer = null;
  entry.users++;
  return entry.map;
}

export function releaseLandmarkTexture(map) {
  for (const entry of cache.values()) {
    if (entry.map !== map) continue;
    if (entry.users > 0 && --entry.users === 0) {
      entry.timer = setTimeout(() => evict(entry.key), GRACE_MS);
      // Čekající úklid nesmí držet proces v Node při zkouškách.
      entry.timer.unref?.();
    }
    return;
  }
}

/** Předmět pro `disposables` dlaždice: při jejím zániku texturu uvolní ze sdílení. */
export function landmarkTextureOwner(map) {
  let released = false;
  return {
    map,
    dispose() {
      if (released) return;
      released = true;
      releaseLandmarkTexture(map);
    },
  };
}

/** Okamžitě uvolní všechny textury, například při ukončení hry. */
export function clearLandmarkTextures() {
  for (const key of [...cache.keys()]) evict(key);
}

/** Uvolní textury, které nikdo nepoužívá, bez čekání na lhůtu (zkoušky, nedostatek paměti). */
export function flushLandmarkTextures() {
  for (const entry of [...cache.values()]) if (entry.users === 0) evict(entry.key);
}

/** Počet textur v paměti (pro zkoušky). */
export function landmarkTextureCount() {
  return cache.size;
}

// Památky jsou oboustranné, normála se natočí ke kameře jako u chodníků (makeSolidMaterial).
const facing = normalWorldGeometry.y.mul(faceDirection).max(0);

/**
 * Barva památky se sněhem na vodorovných a mírně šikmých plochách: stejný odstín a práh jako na
 * měřených budovách (building-nodes.js), aby střechy katedrály nebo radnice ladily s okolními domy.
 */
export function landmarkSnow(rgb, alpha = float(1)) {
  return vec4(snowColor(rgb, 1, facing), alpha);
}
