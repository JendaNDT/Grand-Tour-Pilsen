// Čtyři varianty na skupinu dovolí uložit i několik téměř stejných výjezdů.
// Celková kapacita odpovídá původním 1 024 položkám.
const GROUPS = 256;
const WAYS = 4;

function groupOffset(edge, lane, start, end) {
  let key = Math.imul(edge, 31) + Math.floor(lane);
  key = Math.imul(key, 31) + Math.floor(start);
  key = Math.imul(key, 31) + Math.floor(end);
  return ((key ^ (key >>> 16)) & (GROUPS - 1)) * WAYS;
}

export class ExitPathCache {
  constructor() {
    this.paths = new Array(GROUPS * WAYS);
    this.sequence = 0;
    this.spareSegments = [];
    this.startPoint = {};
    this.endPoint = {};
  }

  get(world, edge, lane, start, end) {
    const first = groupOffset(edge, lane, start, end);
    const use = ++this.sequence;
    let oldest = first;
    for (let i = first; i < first + WAYS; i++) {
      const path = this.paths[i];
      if (!path) {
        oldest = i;
        break;
      }
      // Celé metry pouze vybírají skupinu. I o milimetr jiný odstup potřebuje vlastní geometrii.
      if (path.edge === edge && path.lane === lane && path.start === start && path.end === end) {
        path.lastUse = use;
        return path;
      }
      if (path.lastUse < this.paths[oldest].lastUse) oldest = i;
    }
    const path = (this.paths[oldest] ??= { segments: [] });
    this.build(path, world, edge, lane, start, end);
    path.lastUse = use;
    return path;
  }

  build(path, world, edge, lane, start, end) {
    path.edge = edge;
    path.lane = lane;
    path.start = start;
    path.end = end;
    path.minX = path.minZ = Infinity;
    path.maxX = path.maxZ = -Infinity;
    const a = this.startPoint,
      b = this.endPoint;
    world.edgePoint(edge, start, lane, a);
    let count = 0;
    for (let s = start; s < end; s += 4) {
      world.edgePoint(edge, Math.min(s + 4, end), lane, b);
      const dx = b.x - a.x,
        dz = b.z - a.z,
        length = Math.hypot(dx, dz);
      if (length > 0.01) {
        const segment = (path.segments[count++] ??= this.spareSegments.pop() ?? {});
        segment.x = a.x;
        segment.z = a.z;
        segment.length = length;
        segment.tx = dx / length;
        segment.tz = dz / length;
        path.minX = Math.min(path.minX, a.x - length);
        path.maxX = Math.max(path.maxX, a.x + length);
        path.minZ = Math.min(path.minZ, a.z - length);
        path.maxZ = Math.max(path.maxZ, a.z + length);
      }
      a.x = b.x;
      a.z = b.z;
    }
    while (path.segments.length > count) this.spareSegments.push(path.segments.pop());
  }
}
