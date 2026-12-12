import { layers } from './world.js';
import { KOSTRA_E137, ragdollParts, restContacts } from '../entities/character-skeleton.js';

const radians = (degrees) => (degrees * Math.PI) / 180;

// Díly dnešních postav (KOSTRA_E137) v pevném pořadí. Středy, kvádry a klouby jsou v místní soustavě
// stojící postavy (entities/character-skeleton.js); jiná kostra dá díly přes ragdollParts(kostra).
export const parts = ragdollParts(KOSTRA_E137);

function jointSettings(Jolt, part) {
  const [x, y, z] = part.joint;
  if (part.hinge) {
    const c = new Jolt.HingeConstraintSettings();
    c.mPoint1.Set(x, y, z);
    c.mPoint2.Set(x, y, z);
    c.mHingeAxis1.Set(1, 0, 0);
    c.mHingeAxis2.Set(1, 0, 0);
    c.mNormalAxis1.Set(0, 0, 1);
    c.mNormalAxis2.Set(0, 0, 1);
    c.mLimitsMin = radians(part.hinge[0]);
    c.mLimitsMax = radians(part.hinge[1]);
    c.mMaxFrictionTorque = 2;
    return c;
  }
  const c = new Jolt.SwingTwistConstraintSettings();
  c.mPosition1.Set(x, y, z);
  c.mPosition2.Set(x, y, z);
  c.mTwistAxis1.Set(0, 1, 0);
  c.mTwistAxis2.Set(0, 1, 0);
  c.mPlaneAxis1.Set(0, 0, 1);
  c.mPlaneAxis2.Set(0, 0, 1);
  c.mNormalHalfConeAngle = radians(part.cone[0]);
  c.mPlaneHalfConeAngle = radians(part.cone[1]);
  c.mTwistMinAngle = -radians(part.cone[2]);
  c.mTwistMaxAngle = radians(part.cone[2]);
  c.mMaxFrictionTorque = 3;
  return c;
}

let group = 0;
export class Ragdoll {
  /** bodyParts = díly postavy z ragdollParts(kostra), výchozí jsou díly dnešních postav. */
  constructor(physics, actor, vx, vy, vz, floor, bodyParts = parts) {
    const { Jolt, bodies, system } = physics;
    this.physics = physics;
    const settings = new Jolt.RagdollSettings(),
      skeleton = new Jolt.Skeleton();
    settings.mSkeleton = skeleton;
    settings.mParts.resize(bodyParts.length);
    const half = new Jolt.Vec3();
    for (const [i, p] of bodyParts.entries()) {
      const name = new Jolt.JPHString(p.name, p.name.length);
      skeleton.AddJoint(name, p.parent);
      Jolt.destroy(name);
      const spec = settings.mParts.at(i);
      half.Set(p.size[0] / 2, p.size[1] / 2, p.size[2] / 2);
      spec.SetShape(new Jolt.BoxShape(half, 0.015));
      spec.mPosition.Set(p.x, p.y, p.z);
      spec.mMotionType = Jolt.EMotionType_Dynamic;
      spec.mObjectLayer = layers.DEBRIS;
      spec.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
      spec.mMassPropertiesOverride.mMass = p.mass;
      spec.mFriction = 0.85;
      spec.mAngularDamping = 0.45;
      spec.mLinearDamping = 0.2;
      if (p.parent >= 0) spec.mToParent = jointSettings(Jolt, p);
    }
    settings.Stabilize();
    settings.DisableParentChildCollisions();
    // Díly typů MakeHuman, které se v klidu překrývají (předloktí a stehno o 0–18 mm), spolu nekolidují
    // stejně jako rodič s dítětem; jinak by je Jolt na začátku pádu prudce odstrčil (E144). U E137 nic.
    const contacts = restContacts(bodyParts);
    if (contacts.length) {
      const filter = Jolt.castObject(settings.mParts.at(0).mCollisionGroup.GetGroupFilter(), Jolt.GroupFilterTable);
      for (const [a, b] of contacts) filter.DisableCollision(a, b);
    }
    // Ragdoll převezme nastavení se skeletem, tvary i klouby a uvolní je při zániku.
    this.doll = settings.CreateRagdoll(++group, 0, system);
    const cos = Math.cos(actor.yaw),
      sin = Math.sin(actor.yaw);
    const pos = new Jolt.RVec3(),
      rot = new Jolt.Quat(0, Math.sin(actor.yaw / 2), 0, Math.cos(actor.yaw / 2));
    let base = actor.y;
    for (const p of bodyParts) {
      for (const sx of [-0.5, 0.5])
        for (const sz of [-0.5, 0.5]) {
          const x = p.x + p.size[0] * sx,
            z = p.z + p.size[2] * sz;
          base = Math.max(
            base,
            floor(actor.x + cos * x + sin * z, actor.z - sin * x + cos * z) - p.y + p.size[1] / 2 + 0.02,
          );
        }
    }
    this.links = bodyParts.map((p, i) => {
      const id = this.doll.GetBodyID(i);
      pos.Set(actor.x + cos * p.x + sin * p.z, base + p.y, actor.z - sin * p.x + cos * p.z);
      bodies.SetPositionAndRotation(id, pos, rot, Jolt.EActivation_DontActivate);
      return system.GetBodyLockInterfaceNoLock().TryGetBody(id);
    });
    this.doll.AddToPhysicsSystem(Jolt.EActivation_Activate);
    const scale = Math.min(1, 16 / (Math.hypot(vx, vy, vz) || 1));
    half.Set(vx * scale, vy * scale, vz * scale);
    const angular = new Jolt.Vec3(vz * scale * 0.3 + 0.5, 0, -vx * scale * 0.3);
    this.doll.SetLinearAndAngularVelocity(half, angular);
    for (const value of [half, pos, rot, angular]) Jolt.destroy(value);
    this.age = 0;
    this.rest = 0;
  }

  update(dt) {
    this.age += dt;
    const resting = this.links.every(
      (body) =>
        !body.IsActive() || (body.GetLinearVelocity().LengthSq() < 0.04 && body.GetAngularVelocity().LengthSq() < 0.25),
    );
    this.rest = resting ? this.rest + dt : 0;
  }

  dispose() {
    this.doll.RemoveFromPhysicsSystem();
    this.physics.Jolt.destroy(this.doll);
  }
}
