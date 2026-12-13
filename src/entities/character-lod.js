// Úrovně podrobnosti realistických postav z MakeHuman (E144, krok 10).
//
// Výběr úrovně je čistá funkce characterLevels (volá se jednou za LOD_INTERVAL snímků): L0 do 12 m
// (zpět na L1 až nad 15 m), L1 do 40 m (zpět na L2 až nad 48 m). Počet postav na L0 a L1 omezují stropy
// předvolby, nejbližší mají přednost. Hrdina má L0 kromě nízké předvolby (tam L1) a do stropů se nepočítá.
// L0 se použije jen s texturami a s načteným atlasem; ?urovne-postav=0 dá všem L1.
//
// L1 a L2 se složí při instalaci modelu, L0 líně přes L0Cache: fronta skládá nejvýš jednu geometrii
// za snímek a hotové geometrie drží mezipaměť LRU s počítáním odkazů. Používanou geometrii (odkazy > 0)
// mezipaměť nikdy nezahodí, nepoužívané nad strop zahodí od nejdéle nepoužité.

export const LOD_INTERVAL = 4;
export const LOD_DISTANCE = Object.freeze({ l0In: 12, l0Out: 15, l1In: 40, l1Out: 48 });
export const LOD_CAPS = Object.freeze({
  ultra: Object.freeze({ L0: 4, L1: 16 }),
  high: Object.freeze({ L0: 4, L1: 12 }),
  medium: Object.freeze({ L0: 2, L1: 8 }),
  low: Object.freeze({ L0: 0, L1: 4 }),
});
/** Strop mezipaměti geometrií L0 podle předvolby. */
export const L0_CACHE_LIMIT = Object.freeze({ ultra: 8, high: 8, medium: 4, low: 0 });

/** Přepínač adresy ?urovne-postav=0 (všichni na L1). get(jméno) vrací hodnotu parametru (nebo null). */
export function characterLodEnabled(get) {
  return get('urovne-postav') !== '0';
}

/** Úroveň podle vzdálenosti s hysterezí (bez stropů): kmitání kolem hranice úroveň nepřepíná. */
export function levelForDistance(distance, previous = 'L1') {
  const { l0In, l0Out, l1In, l1Out } = LOD_DISTANCE;
  if (distance < l0In || (previous === 'L0' && distance <= l0Out)) return 'L0';
  if (distance < l1In || (previous !== 'L2' && distance <= l1Out)) return 'L1';
  return 'L2';
}

// Pomocná pole řazení podle vzdálenosti (znovu používaná, herní smyčka nealokuje).
const order = [];
const distances = [];
const byDistance = (a, b) => distances[a] - distances[b] || a - b;

/**
 * Úrovně postav. actors: pole { distance, level (dosavadní úroveň), hero }. options: quality
 * ('ultra' | 'high' | 'medium' | 'low'), enabled (false = všichni L1), textures, atlasReady.
 * Výsledek zapíše do out (pole stejné délky) a vrátí ho. Nealokuje nic kromě prvního zvětšení pomocného
 * pole, takže se dá volat v herní smyčce.
 */
export function characterLevels(
  actors,
  { quality = 'high', enabled = true, textures = true, atlasReady = true } = {},
  out = [],
) {
  out.length = actors.length;
  if (!enabled) {
    out.fill('L1');
    return out;
  }
  const caps = LOD_CAPS[quality] ?? LOD_CAPS.high;
  const l0Allowed = textures && atlasReady;
  order.length = 0;
  distances.length = actors.length;
  for (let i = 0; i < actors.length; i++) {
    const a = actors[i];
    distances[i] = a.distance;
    if (a.hero) out[i] = l0Allowed && quality !== 'low' ? 'L0' : 'L1';
    else order.push(i);
  }
  order.sort(byDistance);
  let l0 = 0,
    l1 = 0;
  for (const i of order) {
    let level = levelForDistance(actors[i].distance, actors[i].level);
    if (level === 'L0' && (!l0Allowed || l0 >= caps.L0)) level = 'L1';
    if (level === 'L1' && l1 >= caps.L1) level = 'L2';
    if (level === 'L0') l0++;
    else if (level === 'L1') l1++;
    out[i] = level;
  }
  return out;
}

/**
 * Mezipaměť líně skládaných geometrií L0. build(key) vrací geometrii, dispose(geometrie) ji uvolní.
 * get(key) vrací hotovou geometrii nebo null (a posune ji na konec pořadí LRU), request(key) ji zařadí
 * do fronty, step() složí nejvýš jednu geometrii z fronty, acquire/release počítají odkazy.
 */
export class L0Cache {
  constructor({ limit = 8, build, dispose = () => {} }) {
    this.limit = limit;
    this.build = build;
    this.dispose = dispose;
    this.entries = new Map();
    this.queue = [];
    this.built = 0;
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  has(key) {
    return this.entries.has(key);
  }

  refs(key) {
    return this.entries.get(key)?.refs ?? 0;
  }

  request(key) {
    if (this.limit <= 0 || this.entries.has(key) || this.queue.includes(key)) return false;
    this.queue.push(key);
    return true;
  }

  acquire(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    entry.refs++;
    return entry.value;
  }

  release(key) {
    const entry = this.entries.get(key);
    if (!entry || entry.refs <= 0) return;
    entry.refs--;
    this.trim();
  }

  /** Složí nejvýš jednu geometrii z fronty. Vrací její klíč, nebo null. */
  step() {
    while (this.queue.length) {
      const key = this.queue.shift();
      if (this.entries.has(key)) continue;
      this.entries.set(key, { value: this.build(key), refs: 0 });
      this.built++;
      this.trim(key);
      return key;
    }
    return null;
  }

  /** Zahodí nepoužívané geometrie nad strop od nejdéle nepoužité (keep zůstane, je čerstvě složená). */
  trim(keep = null) {
    if (this.entries.size <= this.limit) return;
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= this.limit) break;
      if (entry.refs > 0 || key === keep) continue;
      this.entries.delete(key);
      this.dispose(entry.value);
    }
  }

  setLimit(limit) {
    this.limit = limit;
    if (limit <= 0) this.queue.length = 0;
    this.trim();
  }

  /** Zahodí všechny geometrie (nová instalace modelu); odkazy tím přestanou platit. */
  clear() {
    for (const entry of this.entries.values()) this.dispose(entry.value);
    this.entries.clear();
    this.queue.length = 0;
  }
}
