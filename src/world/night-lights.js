import { Group, PointLight, SpotLight } from 'three/webgpu';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { PARAMS } from '../config.js';
import { LightCones, lightConesAllowed } from './light-cones.js';

// Pravděpodobnost rozsvíceného okna se mezi celými hodinami mění plynule.
const home = [
  0.15, 0.09, 0.07, 0.06, 0.08, 0.16, 0.28, 0.27, 0.14, 0.1, 0.09, 0.1, 0.12, 0.11, 0.12, 0.16, 0.28, 0.43, 0.6, 0.72,
  0.78, 0.72, 0.56, 0.34,
];
export function windowSchedule(hour) {
  const h = ((hour % 24) + 24) % 24,
    i = Math.floor(h),
    frac = h - i;
  const house = home[i] + frac * (home[(i + 1) % 24] - home[i]);
  const office = h < 6 ? 0.05 : h < 8 ? 0.05 + (h - 6) * 0.36 : h < 17 ? 0.77 : h < 20 ? 0.77 - (h - 17) * 0.22 : 0.06;
  return [house, office, h >= 7 && h < 20 ? 0.87 : 0];
}

export const CLUSTER_CONFIG = { tileSize: 48, zSlices: 20, maxLightsPerCluster: 48 };
export const LAMP_LIGHT_RANGE = 20;

export function lightEdgeFade(dist, cutoff) {
  if (!Number.isFinite(cutoff) || cutoff <= 0) return 1;
  const inner = cutoff * 0.72;
  if (dist <= inner) return 1;
  if (dist >= cutoff) return 0;
  const t = (dist - inner) / (cutoff - inner);
  return 1 - t * t * (3 - 2 * t);
}

function lightDistanceSq(item, point) {
  const x = item.lightX ?? item.x;
  const z = item.lightZ ?? item.z;
  return (x - point.x) ** 2 + (z - point.z) ** 2 + ((item.y ?? 0) - (point.y ?? 0)) ** 2;
}

function fartherLamp(a, b) {
  return a.d > b.d || (a.d === b.d && a.order > b.order);
}

// Nejdále ležící lampa je v kořeni haldy. Při shodě vyřazujeme později nalezenou.
function siftLampDown(heap, index, length) {
  const entry = heap[index];
  for (let child = index * 2 + 1; child < length; child = index * 2 + 1) {
    if (child + 1 < length && fartherLamp(heap[child + 1], heap[child])) child++;
    if (!fartherLamp(heap[child], entry)) break;
    heap[index] = heap[child];
    index = child;
  }
  heap[index] = entry;
}

function buildLampHeap(heap, count) {
  for (let i = Math.floor(count / 2) - 1; i >= 0; i--) siftLampDown(heap, i, count);
}

export function nearestLights(entries, point, limit, range = Infinity) {
  const candidates = [];
  for (const item of entries) {
    if (item.intact === false) continue;
    const d = lightDistanceSq(item, point);
    if (d < range * range) candidates.push({ item, d });
  }
  candidates.sort((a, b) => a.d - b.d);
  return candidates.slice(0, limit).map((c) => c.item);
}

export class NightLights {
  constructor(renderer, scene, capacity, headlights) {
    this.renderer = renderer;
    this.standard = renderer.lighting;
    this.group = new Group();
    this.group.visible = false;
    scene.add(this.group);
    // Husté osvětlení centra potřebuje jemnější mřížku klastrů i vyšší limit světel v buňce.
    this.clustered = new ClusteredLighting(
      capacity + headlights + 4,
      CLUSTER_CONFIG.tileSize,
      CLUSTER_CONFIG.zSlices,
      CLUSTER_CONFIG.maxLightsPerCluster,
    );
    this.lamps = Array.from({ length: capacity }, () => {
      const light = new PointLight(0xffd49a, 0, LAMP_LIGHT_RANGE, 2);
      light.visible = false;
      this.group.add(light);
      return light;
    });
    this.cars = Array.from({ length: headlights }, () => {
      const light = new SpotLight(0xffefcd, 0, 43, 0.43, 0.7, 2);
      light.visible = false;
      this.group.add(light, light.target);
      return light;
    });
    this.selectedCars = [];
    this.carDistances = new Float64Array(this.cars.length);
    this.playerBeams = Array.from({ length: 2 }, () => {
      const light = new SpotLight(0xfff2d6, 0, 55, 0.4, 0.65, 2);
      light.visible = false;
      this.group.add(light, light.target);
      return light;
    });
    this.cones = lightConesAllowed(PARAMS) ? new LightCones(scene) : null;
    this.last = -Infinity;
    this.selected = [];
    this.lampHeap = Array.from({ length: capacity }, () => ({ lamp: null, d: 0, order: 0 }));
    this.poolCutoff = 440;
    this.lastX = Infinity;
    this.lastZ = Infinity;
  }
  selectLamps(chunks, point) {
    const heap = this.lampHeap;
    const limit = heap.length;
    if (!limit) return;
    let count = 0;
    let order = 0;
    let cutoff = 440 ** 2;
    for (const tile of chunks.values()) {
      if (!tile.lamps || !(Math.hypot(tile.cx - point.x, tile.cz - point.z) < 600)) continue;
      for (const lamp of tile.lamps.entries) {
        if (lamp.intact === false) continue;
        const d = lightDistanceSq(lamp, point);
        if (!(d < cutoff)) continue;
        const entry = count < limit ? heap[count] : heap[0];
        entry.lamp = lamp;
        entry.d = d;
        entry.order = order++;
        if (count < limit) {
          count++;
          if (count < limit) continue;
          buildLampHeap(heap, count);
        } else {
          siftLampDown(heap, 0, count);
        }
        cutoff = heap[0].d;
      }
    }
    if (count < limit) buildLampHeap(heap, count);
    this.selected.length = count;
    for (let i = count - 1; i >= 0; i--) {
      const entry = heap[0];
      this.selected[i] = entry.lamp;
      entry.lamp = null;
      heap[0] = heap[i];
      heap[i] = entry;
      siftLampDown(heap, 0, i);
    }
  }
  selectCars(cars, point, playerCar) {
    const selected = this.selectedCars;
    const distances = this.carDistances;
    const limit = distances.length;
    if (!limit) return selected;
    let count = 0;
    let cutoff = 145 ** 2;
    for (const car of cars) {
      if (
        car === playerCar ||
        car.mode === 'parked' ||
        car.noLights ||
        car.headlightsOut ||
        !car.mesh.visible ||
        car.intact === false
      )
        continue;
      const d = lightDistanceSq(car, point);
      if (!(d < cutoff)) continue;
      // Do obsazeného pořadí posuneme jen vzdálenější vozy. Při shodě má přednost dřívější vůz.
      let i = Math.min(count, limit - 1);
      while (i > 0 && d < distances[i - 1]) {
        selected[i] = selected[i - 1];
        distances[i] = distances[i - 1];
        i--;
      }
      selected[i] = car;
      distances[i] = d;
      if (count < limit) count++;
      if (count === limit) cutoff = distances[limit - 1];
    }
    selected.length = count;
    return selected;
  }
  update(camera, chunks, cars, night, playerCar = null, fog = 0, rain = 0) {
    if (night < 0.035) {
      this.selectedCars.length = 0;
      this.group.visible = false;
      this.cones?.hide();
      this.renderer.lighting = this.standard;
      this.last = -Infinity;
      return;
    }
    this.group.visible = true;
    const point = camera.position,
      now = performance.now();
    if (now - this.last >= 100 || Math.hypot(point.x - this.lastX, point.z - this.lastZ) > 3) {
      this.selectLamps(chunks, point);
      if (this.selected.length >= this.lamps.length && this.selected.length > 0) {
        const edge = this.selected[this.selected.length - 1];
        const edgeDist = Math.hypot(
          (edge.lightX ?? edge.x) - point.x,
          (edge.y ?? 0) - point.y,
          (edge.lightZ ?? edge.z) - point.z,
        );
        this.poolCutoff = Math.min(440, Math.max(12, edgeDist));
      } else {
        this.poolCutoff = 440;
      }
      this.last = now;
      this.lastX = point.x;
      this.lastZ = point.z;
    }
    for (let i = 0; i < this.lamps.length; i++) {
      const light = this.lamps[i],
        lamp = this.selected[i];
      light.visible = !!lamp?.intact;
      if (!light.visible) continue;
      const dist = Math.hypot(lamp.lightX - point.x, (lamp.y ?? 0) - point.y, lamp.lightZ - point.z);
      light.position.set(lamp.lightX, lamp.y + lamp.height - 0.15, lamp.lightZ);
      light.intensity = night * (lamp.height > 7 ? 115 : 75) * lightEdgeFade(dist, this.poolCutoff);
    }
    const nearest = this.selectCars(cars, point, playerCar);
    for (let i = 0; i < this.cars.length; i++) {
      const light = this.cars[i],
        car = nearest[i];
      light.visible = !!car;
      if (!car) continue;
      const dx = Math.sin(car.yaw),
        dz = Math.cos(car.yaw),
        nose = car.type.len * 0.48,
        y = car.y + 0.68;
      light.position.set(car.x + dx * nose, y, car.z + dz * nose);
      light.target.position.set(car.x + dx * 23, y - 0.95, car.z + dz * 23);
      light.intensity = night * 170;
    }
    // Rozbitá přední světla (E141) nesvítí.
    const playerLights = playerCar && !playerCar.noLights && !playerCar.headlightsOut;
    for (let i = 0; i < 2; i++) {
      const light = this.playerBeams[i];
      light.visible = Boolean(playerLights);
      if (!playerLights) continue;
      const x = (i ? 1 : -1) * playerCar.type.wid * 0.33;
      const z = playerCar.type.len * 0.5;
      const high = playerCar.highBeam;
      playerCar.mesh.localToWorld(light.position.set(x, 0.7, z));
      playerCar.mesh.localToWorld(light.target.position.set(x, high ? 0.5 : -0.15, z + 18));
      light.distance = high ? 100 : 55;
      light.angle = high ? 0.26 : 0.4;
      light.intensity = night * (high ? 880 : 340);
    }
    this.cones?.update(camera, this.selected, nearest, playerCar, night, fog, rain);
    this.renderer.lighting = this.selected.length || nearest.length || playerLights ? this.clustered : this.standard;
  }
  dispose() {
    this.selected.length = 0;
    this.selectedCars.length = 0;
    this.cones?.dispose();
    this.renderer.lighting = this.standard;
    this.group.removeFromParent();
    for (const light of [...this.lamps, ...this.cars, ...this.playerBeams]) light.dispose();
    this.clustered.dispose();
  }
}
