// Lokální osa x je náprava, z míří k přídi. Všechna kola vozu sdílejí jednu geometrii.
import { DynamicDrawUsage, InstancedMesh, Object3D, Sphere, Vector3 } from 'three/webgpu';

const pose = new Object3D();

export function makeCarWheels(geometry, material, chassis, animated) {
  const wheels = new InstancedMesh(geometry, material, 4);
  wheels.instanceMatrix.setUsage(DynamicDrawUsage);
  wheels.castShadow = true;
  const { wheelX, wheelZ, wheelR } = chassis;
  wheels.userData = { wheelX, wheelZ, wheelR, animated, roll: 0 };
  wheels.boundingSphere = new Sphere(new Vector3(0, wheelR, 0), Math.hypot(wheelX, wheelZ) + wheelR + 0.18);
  setWheelMatrices(wheels, 0, 0);
  return wheels;
}

// Skutečné otočení kola za jeden krok fyziky. Jolt úhel zalamuje a posouvá ho o rychlost z
// předchozího kroku (`expected`), proto se z možných zalomení vybere to nejbližší očekávanému.
export function wheelStepSpin(angle, previousAngle, expected) {
  const turn = 2 * Math.PI;
  const difference = angle - previousAngle - expected;
  return expected + difference - turn * Math.round(difference / turn);
}

function setWheelMatrices(wheels, steer, roll, vehicle, alpha) {
  const { wheelX, wheelZ, wheelR, lost = 0 } = wheels.userData;
  for (let i = 0; i < 4; i++) {
    const side = i % 2 ? -1 : 1;
    const front = i < 2;
    const wheel = vehicle?.wheels[i];
    const yaw = wheel ? wheel.GetSteerAngle() : front ? steer : 0;
    // Jako u karoserie: mezi úhlem předchozího a posledního kroku. Aktuální rychlost kola by
    // se při prokluzu a brzdění lišila od té, kterou se kolo skutečně otočilo.
    const spin = wheel ? wheel.GetRotationAngle() - vehicle.wheelSpin[i] * (1 - alpha) : roll;
    const lift = wheel ? vehicle.previousWheelOffset[i] * (1 - alpha) + vehicle.wheelOffset[i] * alpha : 0;
    pose.position.set(side * wheelX, wheelR + lift, front ? wheelZ : -wheelZ);
    pose.rotation.set(side * spin, yaw + (side < 0 ? Math.PI : 0), 0, 'YXZ');
    // Upadlé kolo (E141) se nekreslí.
    pose.scale.setScalar(lost & (1 << i) ? 0 : 1);
    pose.updateMatrix();
    wheels.setMatrixAt(i, pose.matrix);
  }
  wheels.instanceMatrix.needsUpdate = true;
}

/** Překreslí kola v klidové poloze, například po upadnutí nebo opravě kola (E141). */
export function showCarWheels(wheels) {
  setWheelMatrices(wheels, 0, wheels.userData.roll ?? 0);
}

export function updateCarWheels(car, dt, vehicle, alpha) {
  const wheels = car.mesh.userData.wheels;
  if (!wheels.userData.animated) return;
  const state = wheels.userData;
  if (vehicle) {
    state.roll = vehicle.wheels[0].GetRotationAngle();
  } else {
    if (car.mode === 'parked' && !state.wasMoving) return;
    state.roll = (state.roll + (car.speed * dt) / state.wheelR) % (2 * Math.PI);
  }
  state.wasMoving = car.mode !== 'parked';
  setWheelMatrices(wheels, -car.steer, state.roll, vehicle, alpha);
}
