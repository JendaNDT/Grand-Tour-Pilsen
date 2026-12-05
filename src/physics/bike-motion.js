import { clamp } from '../util/math.js';
import { layers } from './world.js';

const ASSIST_LIMIT = 25 / 3.6;
export const BIKE_RADIUS = 0.33;
export const FRONT_WHEEL_PROBE_RADIUS = 0.26;
const WHEEL_OBSTACLES = new Set([
  layers.STATIC,
  layers.VEHICLE,
  layers.RAILING,
  layers.FOOT_RAIL,
  layers.TRANSIT,
  layers.BREAKABLE,
]);

export function pedalSpeed(speed, pedal, brake, grade, dt) {
  if (brake) return clamp(speed - (5.5 * brake + grade * 6.3) * dt, 0, 10);
  const assist = Math.max(0, Math.min(1, (ASSIST_LIMIT - speed) / 1.2));
  const force = pedal * (0.56 + assist * 2.65) - 0.18 - 0.064 * speed - grade * 6.3;
  return Math.max(0, Math.min(10, speed + force * dt));
}

export function bikeTurn(speed, steer) {
  return (steer * speed * 0.82) / (1 + speed * speed * 0.115);
}

export function slideBikeVelocity(velocity, nx, nz) {
  const inward = velocity.x * nx + velocity.z * nz;
  if (inward >= 0) return false;
  velocity.x -= inward * nx;
  velocity.z -= inward * nz;
  return true;
}

export class BikeWheelProbe {
  constructor(physics) {
    const { Jolt } = physics;
    this.physics = physics;
    this.position = new Jolt.RVec3(0, 0, 0);
    this.transform = Jolt.RMat44.prototype.sIdentity();
    this.sphere = new Jolt.SphereShape(FRONT_WHEEL_PROBE_RADIUS);
    this.scale = new Jolt.Vec3(1, 1, 1);
    this.settings = new Jolt.CollideShapeSettings();
    this.collector = new Jolt.CollideShapeAllHitCollisionCollector();
    const objects = new Jolt.ObjectLayerFilterJS();
    objects.ShouldCollide = (layer) => WHEEL_OBSTACLES.has(layer);
    this.filters = [new Jolt.BroadPhaseLayerFilter(), objects, new Jolt.BodyFilter(), new Jolt.ShapeFilter()];
  }

  slide(x, y, z, velocity) {
    this.position.Set(x, y, z);
    this.transform.SetTranslation(this.position);
    this.collector.Reset();
    this.physics.system
      .GetNarrowPhaseQuery()
      .CollideShape(
        this.sphere,
        this.scale,
        this.transform,
        this.settings,
        this.position,
        this.collector,
        ...this.filters,
      );
    const hits = this.collector.mHits;
    let strongest = 0,
      nx = 0,
      nz = 0;
    for (let i = 0; i < hits.size(); i++) {
      const hit = hits.at(i);
      if (hit.mPenetrationDepth <= strongest) continue;
      const axis = hit.mPenetrationAxis;
      const ax = axis.GetX(),
        ay = axis.GetY(),
        az = axis.GetZ();
      const horizontal = Math.hypot(ax, az);
      // Došlap a horní plocha nízkého obrubníku nebrzdí kolo jako bok zdi.
      if (horizontal < 1e-6 || Math.abs(ay) >= horizontal * 0.8 || ax * velocity.x + az * velocity.z <= 0) continue;
      nx = -ax / horizontal;
      nz = -az / horizontal;
      strongest = hit.mPenetrationDepth;
    }
    return strongest > 0 && slideBikeVelocity(velocity, nx, nz);
  }

  dispose() {
    const { Jolt } = this.physics;
    for (const resource of [
      this.collector,
      this.settings,
      this.sphere,
      this.scale,
      this.transform,
      this.position,
      ...this.filters,
    ])
      Jolt.destroy(resource);
  }
}
