// Mapové bloky se slaďují se stejným počátkem a stejnými podklady jako terén.
import { fetchGraphicResponse } from './graphic-asset.js';
import { vegetationMask } from './ground-cover.js';

const CHUNKS_PER_BLOCK = 4;
const METERS_PER_PIXEL = 2;
const REQUEST_LIMIT = 2;
const SHA256 = /^[a-f0-9]{64}$/;

export function orthophotoTile(index, cols, chunk) {
  const x = index % cols,
    z = Math.floor(index / cols);
  const bx = Math.floor(x / CHUNKS_PER_BLOCK),
    bz = Math.floor(z / CHUNKS_PER_BLOCK);
  const pixels = chunk / METERS_PER_PIXEL;
  return {
    key: `${bx}_${bz}`,
    left: (x % CHUNKS_PER_BLOCK) * pixels,
    top: (z % CHUNKS_PER_BLOCK) * pixels,
    pixels,
  };
}

export function orthophotoBlocks(manifest, { origin, chunk, cols, rows, fingerprints }) {
  const { version, crs, metersPerPixel, blockMeters, sources, blocks } = manifest ?? {};
  if (
    version !== 1 ||
    crs !== 'EPSG:5514' ||
    metersPerPixel !== METERS_PER_PIXEL ||
    blockMeters !== chunk * CHUNKS_PER_BLOCK ||
    !Array.isArray(manifest.origin) ||
    manifest.origin.length !== 2 ||
    !origin.every((value, i) => value === manifest.origin[i]) ||
    !['terrain', 'land'].every((name) => fingerprints[name] && fingerprints[name] === sources?.[name]) ||
    !blocks ||
    typeof blocks !== 'object' ||
    Array.isArray(blocks)
  )
    return null;
  const result = new Map();
  for (const [key, info] of Object.entries(blocks)) {
    const [bx, bz] = key.split('_').map(Number);
    if (
      !/^\d+_\d+$/.test(key) ||
      bx * CHUNKS_PER_BLOCK >= cols ||
      bz * CHUNKS_PER_BLOCK >= rows ||
      info?.file !== `${key}.webp` ||
      !SHA256.test(info.sha256) ||
      !Number.isSafeInteger(info.bytes) ||
      info.bytes <= 0
    )
      return null;
    result.set(key, info.file);
  }
  return result;
}

export class Orthophoto {
  constructor(
    grid,
    capacity,
    {
      base = `${import.meta.env?.BASE_URL || '/'}detail/orthophoto/`,
      fetchFile = (url, options) => fetchGraphicResponse('detail/orthophoto/' + url.slice(base.length), url, options),
      decode = (blob) => createImageBitmap(blob),
      availableRequests = () => REQUEST_LIMIT,
      readPixels = readBitmapPixels,
    } = {},
  ) {
    this.grid = grid;
    this.capacity = capacity;
    this.base = base;
    this.fetchFile = fetchFile;
    this.decode = decode;
    this.availableRequests = availableRequests;
    this.readPixels = readPixels;
    // Masky zeleně (E112) k blokům v mezipaměti; uvolní se spolu s blokem.
    this.masks = new Map();
    this.dimension = (grid.chunk * CHUNKS_PER_BLOCK) / METERS_PER_PIXEL;
    this.blocks = undefined;
    this.cache = new Map();
    this.pending = new Set();
    this.failed = new Set();
    this.timedOut = new Set();
    this.wanted = new Set();
    this.loading = false;
    this._loadPromise = null;
    this.revision = 0;
  }

  get requests() {
    return this.pending.size + Number(this.loading);
  }

  get working() {
    if (this.requests) return true;
    for (const key of this.wanted) if (!this.cache.has(key) && !this.failed.has(key)) return true;
    return false;
  }

  load() {
    if (this.blocks !== undefined) return Promise.resolve();
    if (this._loadPromise) return this._loadPromise;
    this.loading = true;
    this._loadPromise = (async () => {
      try {
        const response = await this.fetchFile(`${this.base}index.json`, {
          // Katalog se načítá souběžně s přípravou světa a shaderů na stejném vlákně.
          signal: AbortSignal.timeout(60_000),
          cache: 'no-cache',
        });
        this.blocks = response.ok ? orthophotoBlocks(await response.json(), this.grid) : null;
      } catch (error) {
        // Původní povrch zůstane k dispozici i bez katalogu; vypršený přenos jde zkusit znovu.
        if (error?.name !== 'TimeoutError') this.blocks = null;
      } finally {
        this.loading = false;
        this._loadPromise = null;
      }
    })();
    return this._loadPromise;
  }

  /**
   * Maska zeleně bloku (Uint8Array dimension × dimension, 0–255), spočítaná jednou při první
   * potřebě. null, dokud blok není načtený.
   */
  coverMask(key) {
    const cached = this.masks.get(key);
    if (cached) return cached;
    const bitmap = this.cache.get(key);
    if (!bitmap) return null;
    const mask = vegetationMask(this.readPixels(bitmap), bitmap.width, bitmap.height);
    this.masks.set(key, mask);
    return mask;
  }

  get(key) {
    const bitmap = this.cache.get(key);
    if (!bitmap) return null;
    this.cache.delete(key);
    this.cache.set(key, bitmap);
    return bitmap;
  }

  prefetch(priorities) {
    if (!this.blocks) return;
    const wanted = new Set();
    for (const key of priorities) {
      if (this.blocks.has(key)) wanted.add(key);
      if (wanted.size >= this.capacity) break;
    }
    this.wanted = wanted;
    for (const key of this.timedOut) if (!wanted.has(key)) this.timedOut.delete(key);
    for (const [key, bitmap] of this.cache) {
      if (wanted.has(key)) continue;
      bitmap.close();
      this.cache.delete(key);
      this.masks.delete(key);
      this.revision++;
    }
    for (const key of this.failed) {
      if (!wanted.has(key)) this.failed.delete(key);
    }
    this.pump();
  }

  pump() {
    const limit = Math.min(REQUEST_LIMIT, this.availableRequests());
    for (const key of this.wanted) {
      if (this.requests >= limit) break;
      if (this.cache.has(key) || this.pending.has(key) || this.failed.has(key)) continue;
      this.pending.add(key);
      void this.fetchBitmap(key);
    }
  }

  async fetchBitmap(key) {
    try {
      const response = await this.fetchFile(this.base + this.blocks.get(key), {
        // Blok přichází během jízdy a přípravy dalších dlaždic na stejném vlákně.
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`Ortofoto ${response.status}`);
      const bitmap = await this.decode(await response.blob());
      if (bitmap.width !== this.dimension || bitmap.height !== this.dimension) {
        bitmap.close();
        throw new Error('Nesouhlasí rozměry bloku ortofota');
      }
      if (!this.wanted.has(key)) {
        bitmap.close();
        return;
      }
      this.timedOut.delete(key);
      this.cache.set(key, bitmap);
      this.revision++;
      if (this.cache.size > this.capacity) {
        const [oldest, unused] = this.cache.entries().next().value;
        unused.close();
        this.cache.delete(oldest);
        this.masks.delete(oldest);
      }
    } catch (error) {
      if (this.wanted.has(key)) {
        if (error?.name === 'TimeoutError' && !this.timedOut.has(key)) this.timedOut.add(key);
        else this.failed.add(key);
      }
    } finally {
      this.pending.delete(key);
      this.pump();
    }
  }
}

let pixelContext;

/** Čtení probíhá synchronně, takže další blok může stejnou plochu hned přepsat. */
function readBitmapPixels(bitmap) {
  const { width, height } = bitmap;
  pixelContext ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  const canvas = pixelContext.canvas;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  // Přepsat i průhledné body předchozího snímku.
  pixelContext.globalCompositeOperation = 'copy';
  pixelContext.drawImage(bitmap, 0, 0);
  return pixelContext.getImageData(0, 0, width, height).data;
}
