import { FixedStep } from './step.js';
import { SCRAPE, scrapeKind, tangentialSpeed, uprightness } from './scrape.js';

export const layers = Object.freeze({
  STATIC: 0,
  VEHICLE: 1,
  CHARACTER: 2,
  RAILING: 3,
  BREAKABLE: 4,
  DEBRIS: 5,
  TRANSIT: 6,
  SENSOR: 7,
  FOOT_RAIL: 8,
  GOLF_LANE: 9,
  GOLF_BALL: 10,
});

const { STATIC, VEHICLE, CHARACTER, RAILING, BREAKABLE, DEBRIS, TRANSIT, SENSOR, FOOT_RAIL, GOLF_LANE, GOLF_BALL } =
  layers;
const partners = [
  [STATIC, VEHICLE, CHARACTER, DEBRIS],
  [VEHICLE, VEHICLE, CHARACTER, RAILING, BREAKABLE, DEBRIS, TRANSIT, SENSOR],
  [CHARACTER, RAILING, BREAKABLE, DEBRIS, TRANSIT, SENSOR, FOOT_RAIL],
  [DEBRIS, DEBRIS, TRANSIT],
  [GOLF_LANE, GOLF_BALL],
];

function contactSpeed(body, points, base, normal) {
  const speed = body.GetLinearVelocity().Dot(normal);
  if (body.IsStatic() || points.empty()) return speed;
  const spin = body.GetAngularVelocity();
  const wx = spin.GetX(),
    wy = spin.GetY(),
    wz = spin.GetZ();
  if (wx === 0 && wy === 0 && wz === 0) return speed;

  // Průměr kontaktních bodů mírní rozdíl mezi zásahem levým a pravým rohem.
  const center = body.GetCenterOfMassPosition();
  const count = points.size();
  let x = 0,
    y = 0,
    z = 0;
  for (let i = 0; i < count; i++) {
    const point = points.at(i);
    x += point.GetX();
    y += point.GetY();
    z += point.GetZ();
  }
  x = x / count + (base.GetX() - center.GetX());
  y = y / count + (base.GetY() - center.GetY());
  z = z / count + (base.GetZ() - center.GetZ());
  return (
    speed + (wy * z - wz * y) * normal.GetX() + (wz * x - wx * z) * normal.GetY() + (wx * y - wy * x) * normal.GetZ()
  );
}

// Rychlost bodu (x, y, z) tělesa ve světě (v + ω × r), přičtená se znaménkem sign do out.
function addPointVelocity(body, x, y, z, sign, out) {
  const v = body.GetLinearVelocity();
  let vx = v.GetX(),
    vy = v.GetY(),
    vz = v.GetZ();
  if (!body.IsStatic()) {
    const w = body.GetAngularVelocity();
    const wx = w.GetX(),
      wy = w.GetY(),
      wz = w.GetZ();
    if (wx !== 0 || wy !== 0 || wz !== 0) {
      const c = body.GetCenterOfMassPosition();
      const rx = x - c.GetX(),
        ry = y - c.GetY(),
        rz = z - c.GetZ();
      vx += wy * rz - wz * ry;
      vy += wz * rx - wx * rz;
      vz += wx * ry - wy * rx;
    }
  }
  out[0] += sign * vx;
  out[1] += sign * vy;
  out[2] += sign * vz;
}

// Dření (E143) se hlásí jen o tyto vrstvy: lampy, úlomky a chodci mají vlastní události.
const SCRAPE_LAYERS = new Set([STATIC, VEHICLE, RAILING, TRANSIT]);
const relative = new Float64Array(3);

export class PhysicsWorld {
  constructor(Jolt, maxBodies) {
    this.Jolt = Jolt;
    this.clock = new FixedStep();
    this.managers = new Set();
    const count = Object.keys(layers).length;
    const pairs = new Jolt.ObjectLayerPairFilterTable(count);
    for (const [layer, ...others] of partners) {
      for (const other of others) pairs.EnableCollision(layer, other);
    }
    const broad = new Jolt.BroadPhaseLayerInterfaceTable(count, 2);
    const stationary = new Jolt.BroadPhaseLayer(0);
    const moving = new Jolt.BroadPhaseLayer(1);
    for (const layer of Object.values(layers)) {
      broad.MapObjectToBroadPhaseLayer(
        layer,
        [STATIC, RAILING, BREAKABLE, SENSOR, FOOT_RAIL, GOLF_LANE].includes(layer) ? stationary : moving,
      );
    }
    Jolt.destroy(stationary);
    Jolt.destroy(moving);
    const settings = new Jolt.JoltSettings();
    settings.mMaxWorkerThreads = 0;
    if (maxBodies !== undefined) {
      settings.mMaxBodies = maxBodies;
      settings.mMaxBodyPairs = maxBodies * maxBodies;
      settings.mMaxContactConstraints = maxBodies * 8;
    }
    settings.mObjectLayerPairFilter = pairs;
    settings.mBroadPhaseLayerInterface = broad;
    settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(broad, 2, pairs, count);
    this.engine = new Jolt.JoltInterface(settings);
    Jolt.destroy(settings);
    this.system = this.engine.GetPhysicsSystem();
    this.bodies = this.system.GetBodyInterface();
    const gravity = new Jolt.Vec3(0, -9.81, 0);
    this.system.SetGravity(gravity);
    Jolt.destroy(gravity);

    const resistance = [];
    const slowed = new WeakSet();
    let stepping = false;
    this.furnitureImpulse = new Jolt.Vec3(0, 0, 0);
    this.kinematicPosition = new Jolt.RVec3(0, 0, 0);
    this.kinematicRotation = new Jolt.Quat(0, 0, 0, 1);
    this.stepEngine = (dt) => {
      stepping = true;
      try {
        this.engine.Step(dt, 1);
        // Jolt během kontaktu zamyká tělesa. Odpor po proražení přičteme až po skončení kroku.
        for (const { vehicle, x, y, z, impulse } of resistance) {
          const v = vehicle.GetLinearVelocity();
          const forward = v.GetX() * x + v.GetY() * y + v.GetZ() * z;
          const applied = Math.min(impulse, Math.max(0, forward) / vehicle.GetMotionProperties().GetInverseMass());
          if (applied > 0) {
            this.furnitureImpulse.Set(-x * applied, -y * applied, -z * applied);
            vehicle.AddImpulse(this.furnitureImpulse);
          }
        }
      } finally {
        stepping = false;
        resistance.length = 0;
      }
    };
    this.step = this.stepEngine;

    this.listener = new Jolt.ContactListenerJS();
    this.listener.OnContactValidate = () => Jolt.ValidateResult_AcceptAllContactsForThisBodyPair;

    this.listener.OnContactRemoved = () => {};
    // E143: karoserie se otírá o zeď, svodidlo, zábradlí, jiné auto nebo MHD, případně převrácené auto
    // klouže po zemi. Hlásí rychlost po povrchu v bodě dotyku; fyzika se tím nemění. Hlásí i první dotyk:
    // auto podél zdi se o ni často jen otře a odrazí, trvalý dotyk vznikne až při natočení ke zdi.
    const scrape = (vehicle, other, contact) => {
      const layer = other.GetObjectLayer();
      if (!SCRAPE_LAYERS.has(layer)) return;
      const manifold = Jolt.wrapPointer(contact, Jolt.ContactManifold);
      const points = manifold.mRelativeContactPointsOn1;
      if (points.empty()) return;
      const n = manifold.mWorldSpaceNormal;
      const nx = n.GetX(),
        ny = n.GetY(),
        nz = n.GetZ();
      const stationary = layer === STATIC;
      let up = 1;
      if (stationary && Math.abs(ny) >= SCRAPE.ground) {
        const q = vehicle.GetRotation();
        up = uprightness(q.GetX(), q.GetZ());
      }
      const kind = scrapeKind(stationary, ny, up);
      if (!kind) return;
      const base = manifold.mBaseOffset;
      const count = points.size();
      let x = 0,
        y = 0,
        z = 0;
      for (let i = 0; i < count; i++) {
        const point = points.at(i);
        x += point.GetX();
        y += point.GetY();
        z += point.GetZ();
      }
      x = base.GetX() + x / count;
      y = base.GetY() + y / count;
      z = base.GetZ() + z / count;
      relative.fill(0);
      addPointVelocity(vehicle, x, y, z, 1, relative);
      addPointVelocity(other, x, y, z, -1, relative);
      const speed = tangentialSpeed(relative[0], relative[1], relative[2], nx, ny, nz);
      if (speed > SCRAPE.min) this.onScrape(vehicle, kind, speed, x, y, z);
    };
    const contactEvent = (a, b, contact, settings, added) => {
      const first = Jolt.wrapPointer(a, Jolt.Body);
      const second = Jolt.wrapPointer(b, Jolt.Body);
      const la = first.GetObjectLayer(),
        lb = second.GetObjectLayer();
      if (la === GOLF_BALL || lb === GOLF_BALL) return;
      if ((la === CHARACTER && lb === VEHICLE) || (lb === CHARACTER && la === VEHICLE)) {
        this.onPedContact?.(la === CHARACTER ? first : second, la === VEHICLE ? first : second);
        return;
      }
      if ((la === VEHICLE || la === TRANSIT) && (lb === VEHICLE || lb === TRANSIT)) {
        this.onVehicleContact?.(first, second);
      }
      if (!added && this.onMetalScrape && la === VEHICLE && lb === VEHICLE) {
        const manifold = Jolt.wrapPointer(contact, Jolt.ContactManifold);
        const n = manifold.mWorldSpaceNormal,
          v = first.GetLinearVelocity(),
          w = second.GetLinearVelocity();
        const dx = v.GetX() - w.GetX(),
          dy = v.GetY() - w.GetY(),
          dz = v.GetZ() - w.GetZ();
        const along = dx * n.GetX() + dy * n.GetY() + dz * n.GetZ();
        if (dx * dx + dy * dy + dz * dz - along * along > 16 && !manifold.mRelativeContactPointsOn1.empty()) {
          const base = manifold.mBaseOffset,
            point = manifold.mRelativeContactPointsOn1.at(0);
          this.onMetalScrape(base.GetX() + point.GetX(), base.GetY() + point.GetY(), base.GetZ() + point.GetZ());
        }
      }
      const vehicle = la === VEHICLE ? first : lb === VEHICLE ? second : null;
      if (vehicle && this.onScrape) scrape(vehicle, vehicle === first ? second : first, contact);
      const fixture = vehicle === first ? second : first;
      const fixtureLayer = vehicle === first ? lb : la;
      const rail = vehicle && fixtureLayer === RAILING && this.onRailingHit;
      const breakable =
        vehicle?.IsDynamic() &&
        (fixtureLayer === BREAKABLE || (added && fixtureLayer === DEBRIS)) &&
        this.onBreakableHit;
      if (!(added && this.onImpact) && !rail && !breakable) return;
      const inverseMass =
        (first.IsDynamic() ? first.GetMotionProperties().GetInverseMass() : 0) +
        (second.IsDynamic() ? second.GetMotionProperties().GetInverseMass() : 0);
      if (!inverseMass) return;
      const manifold = Jolt.wrapPointer(contact, Jolt.ContactManifold);
      const normal = manifold.mWorldSpaceNormal;
      const base = manifold.mBaseOffset;
      const approach =
        contactSpeed(first, manifold.mRelativeContactPointsOn1, base, normal) -
        contactSpeed(second, manifold.mRelativeContactPointsOn2, base, normal);
      let impulse = Math.max(0, approach) / inverseMass;
      if (
        rail &&
        this.onRailingHit(fixture, vehicle, fixture === first ? manifold.mSubShapeID1 : manifold.mSubShapeID2, impulse)
      )
        Jolt.wrapPointer(settings, Jolt.ContactSettings).mIsSensor = true;
      const hit = breakable ? this.onBreakableHit(fixture, vehicle, impulse) : null;
      if (hit) {
        Jolt.wrapPointer(settings, Jolt.ContactSettings).mIsSensor = true;
        impulse = 0;
        if (!slowed.has(hit)) {
          slowed.add(hit);
          // Zlomení odebere jen malou část odhadovaného impulsu. Zbytek kontaktu řeší volné úlomky.
          impulse = hit.impulse * 0.08;
          const sign = vehicle === first ? 1 : -1;
          if (stepping)
            resistance.push({
              vehicle,
              x: normal.GetX() * sign,
              y: normal.GetY() * sign,
              z: normal.GetZ() * sign,
              impulse,
            });
        }
      }
      if (added && impulse > 0) this.onImpact?.(first, second, impulse, manifold);
    };
    this.listener.OnContactAdded = (a, b, contact, settings) => contactEvent(a, b, contact, settings, true);
    this.listener.OnContactPersisted = (a, b, contact, settings) => {
      if (
        this.onPedContact ||
        this.onVehicleContact ||
        this.onMetalScrape ||
        this.onScrape ||
        this.onRailingHit ||
        this.onBreakableHit
      )
        contactEvent(a, b, contact, settings, false);
    };
    this.system.SetContactListener(this.listener);
  }

  // Dlaždice používají stejný dotaz po celou dobu života světa. Samostatné minihry ho nepotřebují.
  prepareExitHeightQuery() {
    if (this.exitHeightQuery) return this.exitHeightQuery;
    const { Jolt } = this;
    this.exitHeightQuery = {
      ray: new Jolt.RRayCast(),
      hit: new Jolt.CastRayClosestHitCollisionCollector(),
      settings: new Jolt.RayCastSettings(),
      filters: [
        new Jolt.BroadPhaseLayerFilter(),
        new Jolt.SpecifiedObjectLayerFilter(STATIC),
        new Jolt.BodyFilter(),
        new Jolt.ShapeFilter(),
      ],
    };
    return this.exitHeightQuery;
  }

  update(elapsed) {
    this.clock.advance(elapsed, this.step);
  }

  moveKinematicTarget(entry, position, rotation, dt) {
    const still = entry.position.equals(position) && entry.rotation.equals(rotation);
    if (still && !entry.moving) return;
    entry.position.copy(position);
    entry.rotation.copy(rotation);
    this.kinematicPosition.Set(position.x, position.y, position.z);
    this.kinematicRotation.Set(rotation.x, rotation.y, rotation.z, rotation.w);
    const id = entry.body.GetID();
    if (still) {
      // Po dojezdu zafixujeme poslední polohu. Kinematické těleso by se jinak dál pohybovalo poslední rychlostí.
      this.bodies.SetPositionAndRotation(
        id,
        this.kinematicPosition,
        this.kinematicRotation,
        this.Jolt.EActivation_DontActivate,
      );
      entry.body.ResetMotion();
    } else {
      this.bodies.MoveKinematic(id, this.kinematicPosition, this.kinematicRotation, dt);
    }
    entry.moving = !still;
  }

  // Správce těles lze ukončit samostatně při odchodu ze hry. Opakované volání je bezpečné.
  disposeManagers() {
    for (const manager of this.managers) manager.dispose();
  }

  dispose() {
    this.disposeManagers();
    if (this.exitHeightQuery) {
      const { ray, hit, settings, filters } = this.exitHeightQuery;
      for (const value of [ray, hit, settings, ...filters]) this.Jolt.destroy(value);
      this.exitHeightQuery = null;
    }
    for (const value of [this.furnitureImpulse, this.kinematicPosition, this.kinematicRotation])
      this.Jolt.destroy(value);
    this.Jolt.destroy(this.engine);
    this.Jolt.destroy(this.listener);
  }
}
