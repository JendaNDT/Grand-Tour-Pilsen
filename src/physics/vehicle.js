import { updateCarWheels, wheelStepSpin } from '../entities/car-wheels.js';
import { WHEEL_LOSS, crashHealthLoss, dentCar, enginePower, steeringPull } from '../entities/damage.js';
import { Euler, Quaternion, Vector3 } from 'three/webgpu';
import { clamp } from '../util/math.js';
import { BodyPose, STEP_SECONDS } from './step.js';
import {
  GROUND,
  PEAK_FRICTION,
  airDrag,
  driveReserve,
  groundBump,
  loadGrip,
  rollingDrag,
  stabilityTurn,
  tireGrip,
  tractionShare,
} from './tires.js';
import { layers } from './world.js';

// Zesílení provozní brzdy platí pouze při brzdění pedálem.
const ARCADE_SERVICE_BRAKE_BOOST = 1.6;
const REALISTIC_BRAKE_GRIP = 0.9;
const ARCADE_BRAKE_GRIP = 1.14;
// Moment motoru navíc v arkádě.
const ARCADE_TORQUE = 1.24;
const BASE_GRIP = 8.5;
// Jak silně se dělí přilnavost kola mezi brzdění a zatáčení (gripShare). Arkáda odpouští víc.
const REALISTIC_COMBINED_GRIP = 1;
const ARCADE_COMBINED_GRIP = 0.45;
// Stabilizátory náprav v N/m na kilogram auta: přední je tužší, auto proto spíš tlačí předkem.
const ANTI_ROLL = Object.freeze([3.6, 2.4]);
// Při brzdění řidič vyšlápne spojku. Motor na volnoběhu by jinak tlačil kola proti brzdám (E148).
const CLUTCH = 12;
const ENGINE_INERTIA = 0.28;
const CLUTCH_BRAKING = 0.7;
const DRAG_AREA = Object.freeze({ sport: 0.62, van: 1.35, suv: 0.95, pickup: 1.1 });

export const SUSPENSION = Object.freeze({ rest: 0.28, min: 0.1, max: 0.38 });

export function vehicleSpec(type, upgrades = {}) {
  const sport = type.id === 'sport',
    mass = 1200 * type.mass;
  const radius = type.id === 'suv' || type.id === 'pickup' ? 0.39 : type.id === 'van' ? 0.36 : 0.31;
  const rpm = sport ? 7200 : 6200;
  const grip = (type.grip ?? BASE_GRIP) - BASE_GRIP;
  const finalRatio = 3.7;
  const lastGear = (rpm * Math.PI * radius) / (30 * type.maxSpeed * finalRatio);
  const driven = ['suv', 'pickup', 'police'].includes(type.id)
    ? [0, 2]
    : ['sport', 'van'].includes(type.id)
      ? [2]
      : [0];
  return {
    mass,
    radius,
    rpm,
    driven,
    finalRatio,
    wheelbase: type.len * 0.64,
    track: type.wid * 0.84,
    gears: [3.95, 2.45, 1.75, 1.32, 1].map((v) => v * lastGear),
    torque: (mass * (sport ? 0.37 : 0.142) * type.accel) / (sport ? 10.5 : 6.2),
    // Větší kolo potřebuje na stejnou brzdnou sílu větší moment.
    brake: mass * (upgrades.brakes ? 1.18 : 1) * Math.max(1, radius / 0.33),
    grip: (1 + grip * (grip < 0 ? 0.012 : 0.045)) * (upgrades.tires ? 1.08 : 1),
    frequency: 1.65 - (type.ride ?? 0) * 2,
    height: type.h * 0.43,
    // Setrvačnost kola s pneumatikou, brzdou a poloosou v kg·m².
    wheelInertia: 1.4 * type.mass * (radius / 0.31),
    // Těžiště je u aut s motorem vpředu blíž k přední nápravě.
    nose: type.len * 0.64 * (sport ? -0.01 : driven[0] === 0 ? 0.04 : 0.05),
    antiRoll: ANTI_ROLL.map((k) => k * mass * (sport ? 1.5 : 1)),
    dragArea: DRAG_AREA[type.id] ?? 0.7,
  };
}

function buildConstraint(physics, body, spec) {
  const { Jolt } = physics;
  const settings = new Jolt.VehicleConstraintSettings();
  settings.mMaxPitchRollAngle = Math.PI;
  for (let i = 0; i < 4; i++) {
    const w = new Jolt.WheelSettingsWV();
    w.mPosition.Set(
      ((i % 2 ? -1 : 1) * spec.track) / 2,
      spec.radius + SUSPENSION.rest - spec.height,
      ((i < 2 ? 1 : -1) * spec.wheelbase) / 2,
    );
    w.mRadius = spec.radius;
    w.mWidth = 0.21;
    w.mInertia = spec.wheelInertia;
    w.mSuspensionMinLength = SUSPENSION.min;
    w.mSuspensionMaxLength = SUSPENSION.max;
    w.mSuspensionSpring.mFrequency = spec.frequency;
    w.mSuspensionSpring.mDamping = 0.65;
    w.mMaxSteerAngle = i < 2 ? 0.62 : 0;
    w.mMaxBrakeTorque = spec.brake * (i < 2 ? 1.4 : 0.94);
    w.mMaxHandBrakeTorque = i < 2 ? 0 : spec.mass * 2;
    settings.mWheels.push_back(w);
  }
  for (const first of [0, 2]) {
    const bar = new Jolt.VehicleAntiRollBar();
    bar.mLeftWheel = first;
    bar.mRightWheel = first + 1;
    // Jolt sílu stabilizátoru nenásobí délkou kroku, tuhost v N/m se proto zadává na jeden krok (E148).
    bar.mStiffness = spec.antiRoll[first / 2] * STEP_SECONDS;
    settings.mAntiRollBars.push_back(bar);
    Jolt.destroy(bar);
  }
  const drive = new Jolt.WheeledVehicleControllerSettings();
  drive.mEngine.mAngularDamping = 0.035;
  drive.mEngine.mInertia = ENGINE_INERTIA;
  drive.mTransmission.mSwitchTime = 0.22;
  drive.mTransmission.mClutchReleaseTime = 0.17;
  drive.mEngine.mMaxTorque = spec.torque;
  drive.mEngine.mMaxRPM = spec.rpm;
  drive.mEngine.mNormalizedTorque.Clear();
  for (const [rpm, torque] of [
    [0, 0.55],
    [0.35, 0.95],
    [0.68, 1],
    [1, 0.78],
  ])
    drive.mEngine.mNormalizedTorque.AddPoint(rpm, torque);
  drive.mTransmission.mGearRatios.clear();
  for (const gear of spec.gears) drive.mTransmission.mGearRatios.push_back(gear);
  drive.mTransmission.mShiftUpRPM = spec.rpm * 0.91;
  drive.mTransmission.mShiftDownRPM = spec.rpm * 0.34;
  drive.mTransmission.mClutchStrength = CLUTCH;
  drive.mDifferentials.clear();
  for (const first of spec.driven) {
    const diff = new Jolt.VehicleDifferentialSettings();
    diff.mLeftWheel = first;
    diff.mRightWheel = first + 1;
    diff.mEngineTorqueRatio = 1 / spec.driven.length;
    diff.mDifferentialRatio = spec.finalRatio;
    drive.mDifferentials.push_back(diff);
    Jolt.destroy(diff);
  }
  settings.mController = drive;
  const constraint = new Jolt.VehicleConstraint(body, settings);
  constraint.SetVehicleCollisionTester(new Jolt.VehicleCollisionTesterCastCylinder(layers.VEHICLE, 0.05));
  physics.system.AddConstraint(constraint);
  Jolt.destroy(settings);
  return constraint;
}

export class PlayerVehicle {
  constructor(physics, car) {
    const { Jolt, bodies } = physics;
    this.physics = physics;
    this.car = car;
    this.spec = vehicleSpec(car.type, car.upgrades);
    const s = this.spec;
    this.pos = new Jolt.RVec3(0, 0, 0);
    this.quat = new Jolt.Quat(0, 0, 0, 1);
    this.velocity = new Jolt.Vec3(0, 0, 0);
    const curbClearance = car.type.id === 'sport' ? 0.03 : 0;
    const half = new Jolt.Vec3(car.type.wid * 0.46, car.type.h * 0.28 - curbClearance, car.type.len * 0.48);
    const offset = new Jolt.Vec3(0, curbClearance, 0);
    const box = new Jolt.BoxShapeSettings(half);
    const chassis = curbClearance ? new Jolt.RotatedTranslatedShapeSettings(offset, this.quat, box) : box;
    offset.Set(0, -car.type.h * 0.18, s.nose);
    const shape = new Jolt.OffsetCenterOfMassShapeSettings(offset, chassis);
    const result = shape.Create();
    const settings = new Jolt.BodyCreationSettings(
      result.Get(),
      this.pos,
      this.quat,
      Jolt.EMotionType_Dynamic,
      layers.VEHICLE,
    );
    settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    settings.mMassPropertiesOverride.mMass = s.mass;
    settings.mLinearDamping = 0.006;
    settings.mMotionQuality = Jolt.EMotionQuality_LinearCast;
    this.body = bodies.CreateBody(settings);
    bodies.AddBody(this.body.GetID(), Jolt.EActivation_Activate);
    result.Clear();
    for (const value of [settings, shape, offset, half]) Jolt.destroy(value);
    this.constraint = buildConstraint(physics, this.body, s);
    this.controller = Jolt.castObject(this.constraint.GetController(), Jolt.WheeledVehicleController);
    this.listener = new Jolt.VehicleConstraintStepListener(this.constraint);
    physics.system.AddStepListener(this.listener);
    this.wheels = Array.from({ length: 4 }, (_, i) => Jolt.castObject(this.constraint.GetWheel(i), Jolt.WheelWV));
    this.wheelOffset = new Float32Array(this.wheels.length);
    this.previousWheelOffset = new Float32Array(this.wheels.length);
    // Úhel a rychlost kol po posledním kroku a o kolik se kola v tom kroku otočila.
    this.wheelAngle = new Float64Array(this.wheels.length);
    this.wheelRate = new Float64Array(this.wheels.length);
    this.wheelSpin = new Float64Array(this.wheels.length);
    this.arcade = false;
    this.holdingSlope = false;
    this.friction = 1;
    this.brakeGrip = 1;
    this.callbacks = new Jolt.VehicleConstraintCallbacksJS();
    this.lostWheels = 0;
    this.callbacks.GetCombinedFriction = (index, direction, tireFriction) =>
      this.wheelFriction(index, direction === Jolt.ETireFrictionDirection_Longitudinal, tireFriction);
    this.hubTorque = new Jolt.Vec3(0, 0, 0);
    this.hubArm = new Vector3();
    this.hubRotation = new Quaternion();
    this.callbacks.OnPreStepCallback = () => {
      if (this.lostWheels) this.leanOnHubs();
    };
    this.callbacks.OnPostCollideCallback = () => {};
    this.callbacks.OnPostStepCallback = () => {};
    this.callbacks.SetVehicleConstraint(this.constraint);
    this.pose = new BodyPose(this.body);
    this.spawnFragment = (car, mesh, center) => physics.onCarFragment(car, mesh, center, this.pose, this.spec.height);
    this.euler = new Euler(0, 0, 0, 'YXZ');
    this.rotation = new Quaternion();
    this.impactPoint = new Vector3();
    this.impactNormal = new Vector3();
    this.worldPoint = new Vector3();
    this.worldPush = new Vector3();
    this.surfaceTimer = 0;
    // Přilnavost a povrch pod každým kolem zvlášť; v každém kroku se přečte jedno kolo.
    this.wheelSurface = new Float32Array(this.wheels.length).fill(1);
    this.wheelGround = Array.from(this.wheels, () => GROUND.asfalt);
    this.wheelBump = new Float32Array(this.wheels.length);
    this.wheelTurn = 0;
    this.restLoad = (s.mass * 9.81 * STEP_SECONDS) / this.wheels.length;
    this.combinedGrip = 0;
    this.antiLock = false;
    this.clutchPressed = false;
    this.traction = 1;
    this.assist = 1;
    this.share = new Float32Array(2);
    this.teleport();
    this.syncWheels();
  }

  /**
   * Přilnavost kola: povrch, výbava a poškození; za volantem hráče i společná mez pro brzdění a zatáčení
   * a zatížení kola. Jolt se ptá v každém kroku nejdřív na podélný, potom na boční směr.
   */
  wheelFriction(index, longitudinal, tireFriction) {
    let scale = this.friction * this.wheelSurface[index];
    if (this.lostWheels & (1 << index)) scale *= WHEEL_LOSS.friction;
    if (!this.combinedGrip) return tireFriction * scale * (longitudinal ? this.brakeGrip : 1);
    const wheel = this.wheels[index];
    const load = wheel.GetSuspensionLambda();
    scale *= loadGrip(load / this.restLoad);
    if (!longitudinal) return tireFriction * scale * this.share[1];
    const used = load ? Math.abs(wheel.GetLongitudinalLambda()) / (PEAK_FRICTION * scale * this.brakeGrip * load) : 0;
    const speed = Math.abs(this.car.speed);
    const slip = this.antiLock ? 0 : wheel.mLongitudinalSlip;
    tireGrip(tireFriction, slip, wheel.mLateralSlip, used, speed, this.combinedGrip, this.share);
    return scale * this.brakeGrip * this.share[0];
  }

  // Síla v newtonech, kterou kolo teď přenese dopředu nebo dozadu, když zároveň zatáčí.
  wheelHold(index) {
    const wheel = this.wheels[index];
    const load = wheel.GetSuspensionLambda();
    const grip = PEAK_FRICTION * this.friction * this.wheelSurface[index] * loadGrip(load / this.restLoad);
    return (load / STEP_SECONDS) * grip * driveReserve(wheel.mLateralSlip);
  }

  /**
   * ABS: každé kolo dostane jen takový brzdný moment, jaký pneumatika při svém zatížení přenese, takže se
   * dál točí a auto jde při brzdění řídit. Zablokuje ho jen ruční brzda nebo úplné dobrzdění.
   */
  limitBrakes(active) {
    if (!active && !this.antiLock) return;
    this.antiLock = active;
    for (let i = 0; i < this.wheels.length; i++) {
      const wheel = this.wheels[i];
      let torque = this.brakeTorque(i);
      if (active) {
        const hold = this.wheelHold(i) * this.brakeGrip * this.spec.radius * 0.95;
        // Moment, který by kolo zastavil v jediném kroku fyziky; Jolt pak brzdí jen zbytkem nad ním.
        const stop = (Math.abs(wheel.GetAngularVelocity()) * this.spec.wheelInertia) / STEP_SECONDS;
        const rolling =
          (Math.abs(this.car.speed) / this.spec.radius) * this.spec.wheelInertia > hold * STEP_SECONDS * 1.2;
        // Zablokované kolo brzda na okamžik pustí, aby se znovu roztočilo.
        const limit = hold < stop ? hold : rolling ? 0 : stop + hold;
        torque = Math.min(torque + stop, limit);
      }
      wheel.GetSettings().mMaxBrakeTorque = torque;
    }
  }

  brakeTorque(index) {
    return this.spec.brake * (index < 2 ? 1.4 : 0.94) * (this.arcade ? 1.35 * ARCADE_SERVICE_BRAKE_BOOST : 1);
  }

  /**
   * Prokluz a stabilizace jako v dnešních autech. Ruční brzda je vypne a po jejím puštění se zvolna
   * vracejí, takže jde auto schválně uvést do smyku.
   */
  assistDriver(dt, handbrake, arcade) {
    const { car, spec } = this;
    this.assist = handbrake ? 0 : Math.min(1, this.assist + dt / (arcade ? 1.1 : 1.6));
    let hold = 0,
      slip = 0;
    for (const first of spec.driven)
      for (let i = first; i < first + 2; i++) {
        hold += this.wheelHold(i);
        if (this.wheels[i].HasContact()) slip = Math.max(slip, this.wheels[i].mLongitudinalSlip);
      }
    const ratio = (Math.abs(this.controller.GetTransmission().GetCurrentRatio()) * spec.finalRatio) / spec.radius;
    const need = this.controller.GetEngine().GetTorque(1) * ratio;
    // Část síly motoru spotřebuje roztočení jeho setrvačníku, hlavně na nízký převod.
    const flywheel = 1 + (ENGINE_INERTIA * ratio * ratio) / spec.mass;
    this.traction = 1 + (tractionShare(need, hold * 0.97 * flywheel, car.speed > 1.5 ? slip : 0) - 1) * this.assist;
    if (car.speed < 5 || this.contactCount() < 3) return;
    const sin = Math.sin(car.yaw),
      cos = Math.cos(car.yaw);
    const slide = Math.atan2(car.vx * cos - car.vz * sin, car.vx * sin + car.vz * cos);
    const rate = this.body.GetAngularVelocity().GetY();
    const turn = stabilityTurn(slide, rate, arcade ? 0.07 : 0.09, arcade ? 5 : 1.8) * this.assist;
    if (!turn) return;
    this.hubTorque.Set(0, (turn * spec.mass * (car.type.len ** 2 + car.type.wid ** 2)) / 12, 0);
    this.body.AddTorque(this.hubTorque);
  }

  // Místo kola na zemi z polohy auta; stačí pro dotaz na povrch.
  readGround(index, surface, ground) {
    const { car, spec } = this;
    const side = ((index % 2 ? -1 : 1) * spec.track) / 2,
      ahead = ((index < 2 ? 1 : -1) * spec.wheelbase) / 2;
    const sin = Math.sin(car.yaw),
      cos = Math.cos(car.yaw);
    const x = car.x + cos * side + sin * ahead,
      z = car.z - sin * side + cos * ahead;
    this.wheelSurface[index] = surface(x, z);
    this.wheelGround[index] = GROUND[ground?.(x, z) ?? 'asfalt'];
  }

  // Nerovnost zvedne zem pod kolem: závěs se o ni stlačí stejně, jako by kolo najelo na hrbol.
  followBumps() {
    const { car, spec } = this;
    const sin = Math.sin(car.yaw),
      cos = Math.cos(car.yaw);
    for (let i = 0; i < this.wheels.length; i++) {
      const { bump } = this.wheelGround[i];
      if (!bump && !this.wheelBump[i]) continue;
      const side = ((i % 2 ? -1 : 1) * spec.track) / 2,
        ahead = ((i < 2 ? 1 : -1) * spec.wheelbase) / 2;
      const height = bump
        ? groundBump(car.x + cos * side + sin * ahead, car.z - sin * side + cos * ahead, this.wheelGround[i])
        : 0;
      this.wheelBump[i] = height;
      this.wheels[i].GetSettings().mPosition.SetY(spec.radius + SUSPENSION.rest - spec.height - height);
    }
  }

  // Odpor vzduchu a valivý odpor kol; sníh, tráva a hlína auto znatelně brzdí.
  resistMotion() {
    const { car, spec } = this;
    const speed = Math.hypot(car.vx, car.vy, car.vz);
    if (speed < 0.05) return;
    let roll = 0;
    for (let i = 0; i < this.wheels.length; i++) if (this.wheels[i].HasContact()) roll += this.wheelGround[i].roll / 4;
    const force = (spec.mass * (airDrag(speed, spec.dragArea, spec.mass) + rollingDrag(speed, roll))) / speed;
    this.velocity.Set(-car.vx * force, -car.vy * force, -car.vz * force);
    this.body.AddForce(this.velocity);
  }

  // Čtení kol probíhá v každém kroku fyziky, proto se obejde bez dočasných polí.
  contactCount() {
    let count = 0;
    for (let i = 0; i < this.wheels.length; i++) if (this.wheels[i].HasContact()) count++;
    return count;
  }

  teleport() {
    const { car, physics } = this;
    const pitch = (car.gPitch || 0) + (car.pitch || 0);
    const roll = (car.gRoll || 0) + (car.roll || 0);
    const q = this.rotation.setFromEuler(this.euler.set(pitch, car.yaw, roll, 'YXZ'));
    this.pos.Set(car.x, car.y + this.spec.height, car.z);
    this.quat.Set(q.x, q.y, q.z, q.w);
    this.velocity.Set(car.vx || 0, car.vy || 0, car.vz || 0);
    const id = this.body.GetID();
    physics.bodies.SetPositionAndRotation(id, this.pos, this.quat, physics.Jolt.EActivation_Activate);
    this.body.SetLinearVelocity(this.velocity);
    this.velocity.Set(0, 0, 0);
    this.body.SetAngularVelocity(this.velocity);
    const wheelSpeed = (car.speed || 0) / this.spec.radius;
    const wheelAngle = car.mesh?.userData.wheels?.userData.roll;
    for (let i = 0; i < this.wheels.length; i++) {
      const wheel = this.wheels[i];
      wheel.SetAngularVelocity(wheelSpeed);
      if (wheelAngle !== undefined) wheel.SetRotationAngle((wheelAngle + 2 * Math.PI) % (2 * Math.PI));
      wheel.SetSteerAngle(i < 2 ? -(car.steer || 0) * 0.62 : 0);
    }
    if (Math.abs(car.speed) >= 1.5) {
      const revs = (Math.abs(wheelSpeed) * this.spec.finalRatio * 30) / Math.PI;
      const transmission = this.controller.GetTransmission();
      const gearIndex = this.spec.gears.findIndex((ratio) => revs * ratio < transmission.mShiftUpRPM);
      const gear = car.speed < 0 ? -1 : gearIndex < 0 ? this.spec.gears.length : gearIndex + 1;
      transmission.Set(gear, 1);
      const engine = this.controller.GetEngine();
      engine.SetCurrentRPM(Math.abs(revs * transmission.GetCurrentRatio()));
      engine.ClampRPM();
    }
    this.wheelOffset.fill(0);
    this.previousWheelOffset.fill(0);
    for (let i = 0; i < this.wheels.length; i++) {
      this.wheelAngle[i] = this.wheels[i].GetRotationAngle();
      this.wheelRate[i] = this.wheels[i].GetAngularVelocity();
      this.wheelSpin[i] = this.wheelRate[i] * STEP_SECONDS;
    }
    this.holdingSlope = false;
    this.impactSpeed = 0;
    this.impactBody = null;
    this.pose.reset(this.body);
  }

  recordImpact(first, second, impulse, manifold) {
    const bodyID = this.body.GetID().GetIndexAndSequenceNumber();
    const a = first.GetID().GetIndexAndSequenceNumber(),
      b = second.GetID().GetIndexAndSequenceNumber();
    if (a !== bodyID && b !== bodyID) return;
    const speed = impulse / this.spec.mass;
    if (speed <= 3 || speed <= this.impactSpeed) return;
    this.impactSpeed = speed;
    this.impactBody = a === bodyID ? b : a;
    const points = a === bodyID ? manifold?.mRelativeContactPointsOn1 : manifold?.mRelativeContactPointsOn2;
    this.hasImpactPoint = !!points?.size();
    if (!this.hasImpactPoint) return;
    const origin = manifold.mBaseOffset,
      p = this.body.GetPosition(),
      q = this.body.GetRotation();
    const rotation = this.rotation.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW()).invert();
    // Střed kontaktní plochy omezuje náhodný výběr levého nebo pravého rohu.
    this.impactPoint.set(0, 0, 0);
    for (let i = 0; i < points.size(); i++) {
      const v = points.at(i);
      this.impactPoint.x += v.GetX();
      this.impactPoint.y += v.GetY();
      this.impactPoint.z += v.GetZ();
    }
    this.impactPoint.multiplyScalar(1 / points.size());
    this.impactPoint.x += origin.GetX() - p.GetX();
    this.impactPoint.y += origin.GetY() - p.GetY();
    this.impactPoint.z += origin.GetZ() - p.GetZ();
    this.impactPoint.applyQuaternion(rotation).y += this.spec.height;
    const n = manifold.mWorldSpaceNormal;
    this.impactNormal
      .set(n.GetX(), n.GetY(), n.GetZ())
      .applyQuaternion(rotation)
      .multiplyScalar(a === bodyID ? -1 : 1);
  }

  // Upadlé kolo (E141): kolo Jolt dostane poloměr náboje, auto klesne na roh a drhne.
  syncWheels() {
    const lost = this.car.mesh?.userData.wheels?.userData.lost ?? 0;
    if (lost === (this.lostWheels ?? 0)) return;
    this.lostWheels = lost;
    for (let i = 0; i < this.wheels.length; i++)
      this.wheels[i].GetSettings().mRadius = lost & (1 << i) ? WHEEL_LOSS.hub : this.spec.radius;
  }

  // Roh bez kola tlačí dolů síla části váhy auta (WHEEL_LOSS.lean), auto se opře o náboj. Volá se v kroku fyziky.
  leanOnHubs() {
    const q = this.body.GetRotation();
    this.hubRotation.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    const force = WHEEL_LOSS.lean * this.spec.mass * 9.81;
    let x = 0,
      z = 0;
    for (let i = 0; i < this.wheels.length; i++) {
      if (!(this.lostWheels & (1 << i))) continue;
      const arm = this.hubArm
        .set(((i % 2 ? -1 : 1) * this.spec.track) / 2, 0, ((i < 2 ? 1 : -1) * this.spec.wheelbase) / 2)
        .applyQuaternion(this.hubRotation);
      // moment síly (0, −F, 0) působící na rameni arm
      x += arm.z * force;
      z -= arm.x * force;
    }
    this.hubTorque.Set(x, 0, z);
    this.body.AddTorque(this.hubTorque);
  }

  applyImpact() {
    const speed = this.impactSpeed;
    if (speed <= 3) return 0;
    if (this.hasImpactPoint)
      dentCar(this.car, speed, this.impactPoint, this.impactNormal, this.physics.onCarFragment && this.spawnFragment);
    this.syncWheels();
    // Náraz do MHD (E141): bod nárazu ve světě a směr promáčknutí do druhého tělesa.
    if (this.hasImpactPoint && this.physics.onTransitHit) {
      const { position, rotation } = this.pose;
      this.worldPoint.copy(this.impactPoint);
      this.worldPoint.y -= this.spec.height;
      this.worldPoint.applyQuaternion(rotation).add(position);
      this.worldPush.copy(this.impactNormal).applyQuaternion(rotation).negate();
      this.physics.onTransitHit(this.impactBody, this.worldPoint, this.worldPush, speed);
    }
    this.car.health = Math.max(0, this.car.health - crashHealthLoss(speed));
    this.impactSpeed = 0;
    this.impactBody = null;
    return speed;
  }

  /**
   * Auto nesmí ujet za okraj světa. Poloha se vrátí na hranici a rychlost směrem ven se obrátí
   * a zeslabí na 30 % (stejně jako dřív u vozů bez tělesa Jolt). Volá se po `read()`.
   */
  keepInside({ minX, maxX, minZ, maxZ }) {
    const { car } = this;
    const x = clamp(car.x, minX, maxX),
      z = clamp(car.z, minZ, maxZ);
    if (x === car.x && z === car.z) return false;
    const body = this.body.GetPosition();
    this.pos.Set(x, body.GetY(), z);
    this.physics.bodies.SetPosition(this.body.GetID(), this.pos, this.physics.Jolt.EActivation_Activate);
    if (x !== car.x && (x < car.x ? car.vx > 0 : car.vx < 0)) car.vx *= -0.3;
    if (z !== car.z && (z < car.z ? car.vz > 0 : car.vz < 0)) car.vz *= -0.3;
    car.x = x;
    car.z = z;
    this.velocity.Set(car.vx, car.vy, car.vz);
    this.body.SetLinearVelocity(this.velocity);
    car.speed =
      (car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw)) * Math.cos(car.pitch) - car.vy * Math.sin(car.pitch);
    return true;
  }

  setArcade(enabled) {
    if (this.arcade === enabled) return;
    this.arcade = enabled;
    this.brakeGrip = 1;
    this.controller.GetEngine().mMaxTorque = this.spec.torque * (enabled ? ARCADE_TORQUE : 1);
    for (let i = 0; i < this.wheels.length; i++) this.wheels[i].GetSettings().mMaxBrakeTorque = this.brakeTorque(i);
    this.friction = this.spec.grip;
  }

  /** surface(x, z) vrací přilnavost, nepovinné ground(x, z) klíč povrchu z GROUND. */
  drive(dt, throttle, steer, handbrake, arcade, surface, ground = null) {
    const { car, spec } = this;
    this.setArcade(arcade);
    if (this.combinedGrip) this.readGround((this.wheelTurn = (this.wheelTurn + 1) % 4), surface, ground);
    else for (let i = 0; i < this.wheels.length; i++) this.readGround(i, surface, ground);
    this.combinedGrip = arcade ? ARCADE_COMBINED_GRIP : REALISTIC_COMBINED_GRIP;
    this.friction = (arcade ? 1.38 : 1) * spec.grip;
    this.followBumps();
    this.resistMotion();
    const speed = car.speed;
    const braking = throttle * speed < 0 && Math.abs(speed) > (arcade ? 0.12 : 0.65);
    const slope = Math.abs(Math.sin(car.pitch));
    this.holdingSlope =
      !throttle &&
      slope >= 0.05 &&
      Math.abs(speed) < (this.holdingSlope ? 0.4 : 0.23) &&
      Math.hypot(car.vx, car.vy, car.vz) < 0.4 &&
      this.contactCount() >= 2;
    this.brakeGrip = braking ? (arcade ? ARCADE_BRAKE_GRIP : REALISTIC_BRAKE_GRIP) : 1;
    this.limitBrakes(braking && !handbrake && Math.abs(speed) > 3);
    this.assistDriver(dt, handbrake, arcade);
    this.pressClutch(braking);
    car.brakeLights = braking || handbrake || this.holdingSlope;
    const steeringRange = arcade ? 60 : 32;
    const limit = Math.min(1, 0.13 + steeringRange / (steeringRange + speed * speed));
    const steeringRate = arcade ? (steer ? 12 : 16) : 8;
    // Mírné brzdění motorem po puštění plynu postupně slábne při dojezdu.
    const coastBrake = arcade && !throttle ? Math.min(0.09, Math.abs(speed) * 0.012) / ARCADE_SERVICE_BRAKE_BOOST : 0;
    car.steer +=
      (Math.max(-1, Math.min(1, steer + steeringPull(car))) * limit - car.steer) * Math.min(1, dt * steeringRate);
    const realisticThrottle = !arcade && car.type.id === 'hatch' ? 0.92 : 1;
    const driveInput = braking ? 0 : throttle * this.traction * enginePower(car) * realisticThrottle;
    car.engineLoad = Math.min(1, Math.abs(driveInput));
    const brake = this.holdingSlope ? 1 : braking ? 1 : coastBrake;
    this.controller.SetDriverInput(driveInput, car.steer, brake, handbrake ? 1 : 0);
    if (throttle || handbrake || steer) this.physics.bodies.ActivateBody(this.body.GetID());
    if (arcade && !handbrake && Math.abs(steer) < 1 && Math.abs(speed) > 4) {
      const damping = 2 * (1 - Math.abs(steer)) ** 2;
      const omega = this.body.GetAngularVelocity();
      this.velocity.Set(omega.GetX(), omega.GetY() * Math.exp(-dt * damping), omega.GetZ());
      this.body.SetAngularVelocity(this.velocity);
    }
  }

  pressClutch(pressed) {
    if (this.clutchPressed === pressed) return;
    this.clutchPressed = pressed;
    this.controller.GetTransmission().mClutchStrength = pressed ? CLUTCH_BRAKING : CLUTCH;
  }

  // Auto, ze kterého hráč vystoupil, jede dál jednodušším modelem provozu.
  leaveToTraffic() {
    this.combinedGrip = 0;
    this.limitBrakes(false);
    this.pressClutch(false);
    this.wheelSurface.fill(1);
    this.wheelGround.fill(GROUND.asfalt);
    this.followBumps();
    this.surfaceTimer = 0;
  }

  driveAI(input, dt, surface) {
    this.surfaceTimer -= dt;
    if (this.combinedGrip) this.leaveToTraffic();
    if (this.surfaceTimer <= 0) {
      this.surfaceTimer = 0.25;
      this.friction = surface(this.car.x, this.car.z) * this.spec.grip;
    }
    this.car.steer = Math.max(-1, Math.min(1, input.steer + steeringPull(this.car)));
    const c = this.car;
    c.brakeLights = input.brake > 0.05;
    const holding = input.brake === 1 && !input.throttle && Math.hypot(c.vx, c.vz) < 0.45 && Math.abs(c.vy) < 0.35;
    this.controller.SetDriverInput(input.throttle * enginePower(c), c.steer, input.brake, holding ? 1 : 0);
    if (input.throttle) this.physics.bodies.ActivateBody(this.body.GetID());
    // Na příčném svahu zabrzděné pneumatiky v klidu drží. Náraz nebo rozjezd
    // spící dynamické auto opět probudí stejně jako zaparkovaný vůz.
    if (holding && this.body.IsActive() && !this.touchedVehicle && Math.abs(c.roll) < 0.45 && this.contactCount() >= 3)
      this.physics.bodies.DeactivateBody(this.body.GetID());
  }

  read() {
    const { car } = this;
    this.pose.read(this.body);
    const { position: p, rotation: q } = this.pose;
    this.euler.setFromQuaternion(q, 'YXZ');
    car.x = p.x;
    car.y = p.y - this.spec.height;
    car.z = p.z;
    car.yaw = this.euler.y;
    car.pitch = this.euler.x;
    car.roll = this.euler.z;
    car.gPitch = 0;
    car.gRoll = 0;
    const v = this.body.GetLinearVelocity();
    car.vx = v.GetX();
    car.vy = v.GetY();
    car.vz = v.GetZ();
    car.speed =
      (car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw)) * Math.cos(car.pitch) - car.vy * Math.sin(car.pitch);
    this.previousWheelOffset.set(this.wheelOffset);
    for (let i = 0; i < this.wheels.length; i++) {
      const wheel = this.wheels[i];
      this.wheelOffset[i] = SUSPENSION.rest - wheel.GetSuspensionLength() - this.wheelBump[i];
      const angle = wheel.GetRotationAngle();
      this.wheelSpin[i] = wheelStepSpin(angle, this.wheelAngle[i], this.wheelRate[i] * STEP_SECONDS);
      this.wheelAngle[i] = angle;
      this.wheelRate[i] = wheel.GetAngularVelocity();
    }
    let skid = 0,
      slide = 0,
      touching = false;
    for (let i = 0; i < this.wheels.length; i++) {
      const wheel = this.wheels[i];
      if (!wheel.HasContact()) continue;
      touching = true;
      skid = Math.max(skid, Math.abs(wheel.mLateralSlip));
      // Zablokované nebo protáčející se kolo píská a pálí gumu, i když auto jede rovně.
      if (this.combinedGrip && !this.antiLock)
        slide = Math.max(slide, Math.abs(car.speed) * Math.hypot(wheel.mLongitudinalSlip, wheel.mLateralSlip));
    }
    car.air = !touching;
    car.tireSlide = Math.max(0, Math.min(1, (slide - 3.5) / 7));
    car.skid = Math.min(1, Math.max(skid, car.tireSlide * 0.8));
    car.rpm = this.controller.GetEngine().GetCurrentRPM();
    car.gear = this.controller.GetTransmission().GetCurrentGear();
  }

  render(alpha) {
    const { mesh } = this.car;
    this.pose.interpolate(alpha, mesh.position, mesh.quaternion);
    mesh.position.y -= this.spec.height;
    updateCarWheels(this.car, 0, this, alpha);
  }

  dispose() {
    const { Jolt, bodies, system } = this.physics;
    system.RemoveStepListener(this.listener);
    Jolt.destroy(this.listener);
    system.RemoveConstraint(this.constraint);
    Jolt.destroy(this.callbacks);
    const id = this.body.GetID();
    bodies.RemoveBody(id);
    bodies.DestroyBody(id);
    for (const value of [this.pos, this.quat, this.velocity, this.hubTorque]) Jolt.destroy(value);
    delete this.car.rpm;
  }
}
