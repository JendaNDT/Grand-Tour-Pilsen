// Všechny efekty používají společné místo v jedné instancované geometrii.
import { effectsRandom } from '../game/random.js';
import { carWreckPhase } from '../entities/wreck.js';
import {
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  OctahedronGeometry,
} from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraViewMatrix,
  instanceIndex,
  instancedArray,
  mix,
  positionGeometry,
  positionView,
  smoothstep,
  step,
  uniform,
  varying,
  vec3,
  vec4,
} from 'three/tsl';

const effects = {
  sparks: { color: 0xffbc43, gravity: -10, size: 0.055, time: 0.45, spread: 4.0 },
  glass: { color: 0x9bdde9, gravity: -9.8, size: 0.09, time: 0.75, spread: 3.0 },
  dust: { color: 0xbaaa91, drift: 0.6, gravity: 0.2, size: 0.3, time: 0.9, spread: 1.4, soft: 0.7 },
  spray: { color: 0xc2dce2, drift: 0.16, gravity: -7, size: 0.075, time: 0.68, spread: 1.7 },
  smoke: { color: 0x5d6063, gravity: 0.5, size: 0.27, time: 1.55, spread: 0.55, soft: 0.65 },
  // Pneumatika ve smyku (E148): světlý obláček, který naroste a rozplyne se.
  tireSmoke: { color: 0xd3d5d6, drift: 0.5, gravity: 0.5, size: 0.62, time: 1.3, spread: 0.45, puff: 1, soft: 0.34 },
  // Vrak (E141): plameny svítí (barva nad 1 ve světlém rozsahu), stoupají a mění barvu od žluté k červené.
  // Obláčky (soft = krytí) jsou průsvitné a kulaté; viditelná je asi 0,7 velikosti, proto jsou větší.
  fire: {
    color: 0xffb347,
    color2: 0xff4a12,
    glow: 4,
    gravity: 3,
    size: 0.55,
    time: 0.6,
    spread: 0.5,
    puff: 1,
    soft: 0.9,
  },
  smokeDark: { color: 0x1d1e20, drift: 0.4, gravity: 1.2, size: 0.8, time: 2.6, spread: 0.5, puff: 1, soft: 0.6 },
};
const colors = Object.fromEntries(
  Object.entries(effects).map(([k, v]) => [k, new Color(v.color).multiplyScalar(v.glow ?? 1)]),
);
const secondColors = Object.fromEntries(
  Object.entries(effects)
    .filter(([, v]) => v.color2)
    .map(([k, v]) => [k, new Color(v.color2).multiplyScalar(v.glow ?? 1)]),
);
const tint = new Color();

export class Particles {
  constructor(scene, renderer, limit, capacity = 512) {
    this.renderer = renderer;
    this.limit = limit;
    this.capacity = capacity;
    this.enabled = true;
    this.cursor = 0;
    this.time = 0;
    this.last = -Infinity;
    this.nextSmoke = 0;
    this.wheelElapsed = 0;
    this.firstCar = 0;
    this.weirs = [];
    this.sprayCredit = 0;
    const geom = new InstancedBufferGeometry();
    const shard = new OctahedronGeometry(1);
    geom.index = shard.index;
    geom.setAttribute('position', shard.attributes.position);
    this.tint = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    geom.setAttribute('particleColor', this.tint);
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const color = attribute('particleColor', 'vec4');
    material.colorNode = color.xyz;
    this.origin = new Float32Array(capacity * 4);
    this.velocity = new Float32Array(capacity * 4);
    this.shape = new Float32Array(capacity * 4);
    let state;
    if (renderer.backend.isWebGPUBackend) {
      const start = instancedArray(this.origin, 'vec4').toReadOnly();
      const speed = instancedArray(this.velocity, 'vec4').toReadOnly();
      const shape = instancedArray(this.shape, 'vec4').toReadOnly();
      this.inputs = [start, speed, shape];
      this.output = instancedArray(capacity, 'vec4');
      this.clock = uniform(0);
      this.compute = Fn(() => {
        const s = start.element(instanceIndex),
          v = speed.element(instanceIndex),
          p = shape.element(instanceIndex);
        const age = this.clock.sub(s.w).max(0);
        const left = p.y.sub(age).div(p.y.max(0.001)).clamp(0, 1);
        // Kouř a plameny (puff = 1) nejdřív narostou a pak zmizí, ostatní částice se jen zmenšují.
        const radius = p.x.mul(mix(left, left.mul(left.oneMinus()).mul(4), p.w));
        const center = s.xyz.add(v.xyz.mul(age)).add(vec3(p.z, v.w.mul(0.5), p.z.mul(0.25)).mul(age.pow2()));
        this.output.element(instanceIndex).assign(vec4(center, radius));
      })().compute(capacity);
      state = this.output.toAttribute();
    } else {
      // Výpočet na procesoru je referenční model pohybu pro testy v Node, kde WebGPU není.
      this.state = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
      geom.setAttribute('particleState', this.state);
      state = attribute('particleState', 'vec4');
    }
    material.positionNode = positionGeometry.mul(state.w).add(state.xyz);
    // Obláček je kulatý: krytí klesá se vzdáleností bodu od paprsku kamery středem částice a za 0,7
    // poloměru je nulové, takže hrany osmistěnu nejsou vidět ani zblízka. Střepy a jiskry jsou plné.
    const center = varying(cameraViewMatrix.mul(vec4(state.xyz, 1)).xyz),
      size = varying(state.w);
    const offset = positionView.sub(center),
      ray = center.normalize();
    const across = offset
      .sub(ray.mul(offset.dot(ray)))
      .length()
      .div(size.max(0.0001));
    const round = smoothstep(0.15, 0.7, across).oneMinus();
    material.opacityNode = color.w.mul(mix(round, 1, step(0.999, color.w)));
    this.mesh = new Mesh(geom, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    this.mesh.visible = enabled && this.time < this.last;
  }

  emit(kind, x, y, z, count) {
    if (!this.enabled) return;
    const limit = Math.min(this.capacity, this.limit()),
      effect = effects[kind],
      color = colors[kind];
    if (!limit || !effect) return;
    for (let n = 0; n < Math.min(count, limit); n++) {
      const index = this.cursor++ % limit,
        i = index * 4;
      const life = effect.time * (0.75 + effectsRandom() * 0.5);
      this.origin.set([x, y, z, this.time], i);
      this.velocity.set(
        [
          (effectsRandom() - 0.5) * effect.spread * 2,
          (0.3 + effectsRandom()) * effect.spread,
          (effectsRandom() - 0.5) * effect.spread * 2,
          effect.gravity,
        ],
        i,
      );
      this.shape.set([effect.size * (0.7 + effectsRandom() * 0.6), life, effect.drift ?? 0, effect.puff ?? 0], i);
      const second = secondColors[kind];
      const c = second ? tint.copy(color).lerp(second, effectsRandom()) : color;
      this.tint.setXYZW(index, c.r, c.g, c.b, effect.soft ?? 1);
      this.last = Math.max(this.last, this.time + life);
    }
    this.tint.needsUpdate = true;
    for (const input of this.inputs ?? []) input.value.needsUpdate = true;
  }

  wheelTrails(dt, cars, focus) {
    this.wheelElapsed += Math.min(dt, 0.2);
    if (this.wheelElapsed < 0.12 || !cars.length) return;
    const elapsed = this.wheelElapsed;
    this.wheelElapsed = 0;
    let left = Math.min(24, Math.floor(this.limit() / 8));
    for (let k = 0; k < cars.length && left > 0; k++) {
      const car = cars[(this.firstCar + k) % cars.length];
      const speed = Math.abs(car.speed);
      const slide = car.tireSlide ?? 0;
      if (car.air || (speed < 2.5 && !slide) || (car.x - focus.x) ** 2 + (car.z - focus.z) ** 2 > 75 ** 2) continue;
      const dx = Math.sin(car.yaw),
        dz = Math.cos(car.yaw);
      const rear = car.type.len * 0.32;
      for (const sign of [-1, 1]) {
        const lateral = car.type.wid * 0.41 * sign;
        const x = car.x - dx * rear + dz * lateral,
          z = car.z - dz * rear - dx * lateral;
        const kind = this.wheelSurface(x, z, car.y, slide > 0);
        if (!kind || left <= 0) continue;
        const pace = kind === 'tireSmoke' ? slide * 26 : Math.max(speed, slide * 12);
        const count = Math.min(left, 3, Math.max(1, Math.round(pace * elapsed)));
        this.emit(kind, x, car.y + 0.09, z, count);
        left -= count;
      }
    }
    this.firstCar = (this.firstCar + 1) % cars.length;
  }

  update(dt, cars, focus, waterDetail = false) {
    this.time += dt;
    if (this.enabled && this.time >= this.nextSmoke) {
      this.nextSmoke = this.time + 0.15;
      for (const car of cars) {
        if (car.health >= 20 || Math.hypot(car.x - focus.x, car.z - focus.z) > 90) continue;
        const hood = car.type.len * 0.32,
          h = car.type.h;
        const x = car.x + Math.sin(car.yaw) * hood,
          y = car.y + h * 0.72,
          z = car.z + Math.cos(car.yaw) * hood;
        // Vrak (E141): hustý kouř, pak oheň z motoru i kabiny, nakonec slabě doutná; vychladlý nekouří.
        const phase = carWreckPhase(car);
        if (phase === 'smoke') this.emit('smokeDark', x, y, z, 3);
        else if (phase === 'fire') {
          // Hoří motor, kabina i kufr; nad autem stoupá černý dým.
          for (const along of [1, 0, -0.8]) {
            const d = along * hood;
            this.emit('fire', car.x + Math.sin(car.yaw) * d, car.y + h * 0.5, car.z + Math.cos(car.yaw) * d, 3);
          }
          this.emit('smokeDark', car.x, car.y + h + 0.3, car.z, 3);
        } else if (phase === 'smoulder') this.emit('smoke', car.x, car.y + h * 0.8, car.z, 1);
        else if (phase !== 'cold') this.emit('smoke', x, y, z, 2);
      }
    }
    if (this.enabled && waterDetail && this.wheelSurface) this.wheelTrails(dt, cars, focus);
    if (this.enabled && waterDetail && this.weirs.length) {
      this.sprayCredit += Math.min(dt, 0.2) * 15;
      const count = Math.floor(this.sprayCredit);
      if (count) {
        this.sprayCredit -= count;
        for (const [x, y, z] of this.weirs) {
          if ((x - focus.x) ** 2 + (z - focus.z) ** 2 < 75 ** 2) this.emit('spray', x, y + 0.12, z, count);
        }
      }
    }
    this.mesh.visible = this.enabled && this.time < this.last;
    if (!this.mesh.visible) return;
    const count = Math.min(this.limit(), this.capacity);
    this.mesh.geometry.instanceCount = count;
    if (this.compute) {
      this.clock.value = this.time;
      this.renderer.compute(this.compute);
      return;
    }
    for (let i = 0; i < count; i++) {
      const j = i * 4,
        age = this.time - this.origin[j + 3],
        life = this.shape[j + 1];
      const left = life > age ? 1 - age / life : 0;
      const radius = this.shape[j] * (this.shape[j + 3] ? left * (1 - left) * 4 : left);
      const drift = this.shape[j + 2] * age * age;
      this.state.setXYZW(
        i,
        this.origin[j] + this.velocity[j] * age + drift,
        this.origin[j + 1] + this.velocity[j + 1] * age + 0.5 * this.velocity[j + 3] * age * age,
        this.origin[j + 2] + this.velocity[j + 2] * age + drift * 0.25,
        radius,
      );
    }
    this.state.needsUpdate = true;
  }
}
