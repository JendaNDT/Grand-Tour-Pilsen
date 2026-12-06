// Pořadí vozidel rozhoduje při shodě předností. Buňky jen označí indexy kandidátů,
// jejichž původní pořadí při čtení zachovají bity v masce po skupinách 32 vozidel.
const CELL = 32;
const cellKey = (col, row) => col * 65536 + row;
const grids = new WeakMap();
const departures = Symbol('výjezd ze zastávky');

class TrafficGrid {
  constructor() {
    this.buckets = new Map();
    this.pool = [];
    this.members = [];
    this.cells = [];
    this.groups = [];
    this.pullouts = [];
    this.slots = new WeakMap();
    this.mask = [];
    this.result = [];
  }

  add(key, index) {
    let list = this.buckets.get(key);
    if (!list) {
      list = this.pool[this.used] ?? (this.pool[this.used] = []);
      this.used++;
      list.length = 0;
      this.buckets.set(key, list);
    }
    list.push(index);
  }

  change(keys, index, key) {
    const old = keys[index];
    if (old === key) return;
    if (old !== undefined) {
      const bucket = this.buckets.get(old);
      bucket.splice(bucket.indexOf(index), 1);
    }
    keys[index] = key;
    if (key !== undefined) this.add(key, index);
  }

  update(item, index) {
    this.change(this.cells, index, cellKey(Math.floor(item.x / CELL), Math.floor(item.z / CELL)));
    const control = item.control ?? item.junctionMovement?.control ?? item.trafficStop?.movement?.control;
    this.change(this.groups, index, control?.group);
    this.change(this.pullouts, index, item.departureLane ? departures : undefined);
    this.extent = Math.max(this.extent, item.radius ?? 1, item.halfLen ?? 0);
  }

  append(item) {
    // Po odebrání zůstane volný index do konce kroku. Nový vůz patří vždy až na konec.
    const index = this.members.length;
    this.members.push(item);
    this.slots.set(item, index);
    this.mask.length = Math.ceil(this.members.length / 32);
    this.update(item, index);
    this.length++;
  }

  remove(item) {
    const index = this.slots.get(item);
    this.change(this.cells, index, undefined);
    this.change(this.groups, index, undefined);
    this.change(this.pullouts, index, undefined);
    this.members[index] = null;
    this.slots.delete(item);
    this.length--;
  }

  build(items) {
    this.used = this.extent = this.length = 0;
    this.cells.length = this.groups.length = this.pullouts.length = this.members.length = 0;
    this.buckets.clear();
    for (const item of items) this.append(item);
    this.dirty = false;
  }

  mark(key) {
    const bucket = this.buckets.get(key);
    if (bucket) for (const i of bucket) this.mask[i >>> 5] |= 1 << (i & 31);
  }

  collect() {
    this.result.length = 0;
    for (let word = 0; word < this.mask.length; word++) {
      let bits = this.mask[word];
      while (bits) {
        this.result.push(this.members[word * 32 + 31 - Math.clz32(bits & -bits)]);
        bits &= bits - 1;
      }
    }
    return this.result;
  }
}

// Index platí pouze během jednoho průchodu simulací. Samostatné volání s ručně
// vybranými účastníky (např. rozbor kolony) vždy pracuje přesně s předaným polem.
export function beginTrafficQueries(items) {
  let grid = grids.get(items);
  if (!grid) grids.set(items, (grid = new TrafficGrid()));
  grid.active = grid.dirty = true;
}

export function endTrafficQueries(items) {
  const grid = grids.get(items);
  if (grid) {
    grid.active = false;
    grid.members.length = grid.result.length = 0;
  }
}

export function appendTraffic(items, item) {
  const grid = grids.get(items);
  if (grid?.active && !grid.dirty) grid.append(item);
}

export function removeTraffic(items, item) {
  const grid = grids.get(items);
  if (grid?.active && !grid.dirty) grid.remove(item);
}

export function refreshTraffic(items, item) {
  const grid = grids.get(items);
  if (!grid?.active || grid.dirty) return;
  const index = grid.slots.get(item);
  if (grid.members[index] === item) grid.update(item, index);
}

function readyGrid(items) {
  // Pro několik překážek je přímý průchod levnější než sestavení seznamu kandidátů.
  if (items.length < 8) return null;
  const grid = grids.get(items);
  if (!grid?.active) return null;
  if (grid.dirty || grid.length !== items.length) grid.build(items);
  grid.mask.fill(0);
  return grid;
}

export function junctionTraffic(items, group) {
  const grid = readyGrid(items);
  if (!grid || group === undefined) return items;
  grid.mark(group);
  return grid.collect();
}

export function trafficInBounds(items, west, north, east, south, padding = 0, includeDepartures = false) {
  const grid = readyGrid(items);
  if (!grid) return items;
  // U obsazenosti pruhu musí dosah zahrnout i konec nejdelšího článku soupravy.
  const margin = padding > 0 ? padding + grid.extent : 0;
  const x0 = Math.floor((west - margin) / CELL),
    x1 = Math.floor((east + margin) / CELL);
  const z0 = Math.floor((north - margin) / CELL),
    z1 = Math.floor((south + margin) / CELL);
  if ((x1 - x0 + 1) * (z1 - z0 + 1) > items.length) return items;
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) grid.mark(cellKey(x, z));
  if (includeDepartures) grid.mark(departures);
  return grid.collect();
}

export function nearbyTraffic(items, x, z, radius) {
  return trafficInBounds(items, x - radius, z - radius, x + radius, z + radius);
}
