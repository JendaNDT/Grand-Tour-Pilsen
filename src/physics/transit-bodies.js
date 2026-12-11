// Každá skříň sleduje svoje nápravy. Spřáhlo ani měch mezi skříněmi netlačí na auto podruhé.
import { Vector3 } from 'three/webgpu';
import { layers } from './world.js';

export class TransitBodies {
  constructor(physics) {
    this.physics = physics;
    this.sections = new Map();
    this.tick = 0;
    this.center = new Vector3();
    this.pos = new physics.Jolt.RVec3(0, 0, 0);
    this.rotation = new physics.Jolt.Quat(0, 0, 0, 1);
    physics.managers.add(this);
  }

  /** Článek MHD, kterému patří těleso s daným číslem (GetIndexAndSequenceNumber), jinak null. */
  sectionForBody(index) {
    for (const [mesh, entry] of this.sections)
      if (entry.body.GetID().GetIndexAndSequenceNumber() === index) return mesh;
    return null;
  }

  remove(mesh, entry) {
    const { bodies } = this.physics;
    const id = entry.body.GetID();
    bodies.RemoveBody(id);
    bodies.DestroyBody(id);
    this.sections.delete(mesh);
  }

  // Každý článek soupravy má vlastní těleso, proto se ruší všechny zapsané skříně.
  dispose() {
    const { physics } = this;
    if (!physics.managers.has(this)) return;
    for (const [mesh, entry] of this.sections) this.remove(mesh, entry);
    physics.Jolt.destroy(this.pos);
    physics.Jolt.destroy(this.rotation);
    physics.managers.delete(this);
  }

  update(vehicles, focus, dt) {
    const { Jolt, bodies } = this.physics;
    this.tick++;
    for (const v of vehicles) {
      if (!v.visible) continue;
      for (const [index, mesh] of v.meshes.entries()) {
        const length = v.sections[index].length;
        const p = mesh.position,
          q = mesh.quaternion;
        if (Math.hypot(p.x - focus.x, p.z - focus.z) > 150 + length / 2) continue;
        const height = v.isTram ? 3.2 : 2.9;
        this.center
          .set(0, height / 2 + 0.15, 0)
          .applyQuaternion(q)
          .add(p);
        let entry = this.sections.get(mesh);
        // Při přeskočení herních hodin nevznikne náraz přes celý projetý úsek.
        if (entry && Math.hypot(p.x - entry.x, p.z - entry.z) > 2 + dt * 25) {
          this.remove(mesh, entry);
          entry = null;
        }
        if (!entry) {
          this.pos.Set(this.center.x, this.center.y, this.center.z);
          this.rotation.Set(q.x, q.y, q.z, q.w);
          const half = new Jolt.Vec3(1.25, height / 2, length / 2);
          const settings = new Jolt.BodyCreationSettings(
            new Jolt.BoxShape(half),
            this.pos,
            this.rotation,
            Jolt.EMotionType_Kinematic,
            layers.TRANSIT,
          );
          const body = bodies.CreateBody(settings);
          bodies.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
          Jolt.destroy(settings);
          Jolt.destroy(half);
          entry = { body, position: this.center.clone(), rotation: q.clone(), moving: false };
          this.sections.set(mesh, entry);
        } else this.physics.moveKinematicTarget(entry, this.center, q, dt);
        entry.x = p.x;
        entry.z = p.z;
        entry.tick = this.tick;
      }
    }
    for (const [mesh, entry] of this.sections)
      if (entry.tick !== this.tick) {
        this.remove(mesh, entry);
      }
  }
}
