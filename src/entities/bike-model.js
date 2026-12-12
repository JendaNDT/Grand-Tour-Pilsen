import * as THREE from 'three/webgpu';
import { Parts } from './models.js';
import { BIKE_RADIUS } from '../physics/bike-motion.js';
import { TUNING_E137 } from './character-skeleton.js';
import {
  ANKLE_Y,
  CRANK_ARM,
  CRANK_Z,
  GRIP_Y,
  GRIP_Z,
  RIDER_ORIGIN,
  STEERING,
  STEM,
  bikeFrame,
  saddleTop,
} from './bike-geometry.js';

export { RIDER_ORIGIN };

const color = (hex) => new THREE.Color(hex).toArray();
const enamel = color(0x559847),
  rubber = color(0x24282a),
  steel = color(0x929d9e),
  black = color(0x1c2521);
let parts;

function tube(shape, from, to, radius, shade) {
  const start = new THREE.Vector3(...from),
    end = new THREE.Vector3(...to);
  const axis = end.clone().sub(start);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize());
  const geometry = new THREE.CylinderGeometry(radius, radius, axis.length(), 7).toNonIndexed();
  geometry.applyQuaternion(rotation);
  const center = start.lerp(end, 0.5);
  geometry.translate(center.x, center.y, center.z);
  shape.mesh(geometry, shade);
}

// Rám kola z dat bikeFrame (bike-geometry.js); saddle = 0 a fitted = false je rám E137.
function frameGeometry(saddle, fitted = false) {
  const frame = new Parts(),
    shades = { enamel, steel, black, red: color(0xe64d36) };
  const { tubes, boxes } = bikeFrame(saddle, fitted);
  for (const { from, to, radius, shade } of tubes) tube(frame, [0, ...from], [0, ...to], radius, shades[shade]);
  for (const { size, center, shade } of boxes) frame.box(...size, 0, ...center, shades[shade]);
  return frame.geometry();
}

function geometry() {
  const wheel = new Parts(),
    crank = new Parts(),
    fork = new Parts(),
    rack = new Parts();
  const tire = new THREE.TorusGeometry(BIKE_RADIUS - 0.026, 0.024, 6, 24).toNonIndexed();
  tire.rotateY(Math.PI / 2);
  wheel.mesh(tire, rubber);
  for (const side of [-1, 1]) wheel.ring(0.275, 0.292, side * 0.013, 0, 0, side, steel, 24);
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5;
    tube(wheel, [0, 0, 0], [0, 0.282 * Math.cos(a), 0.282 * Math.sin(a)], 0.0032, steel);
  }
  for (const side of [-1, 1]) {
    tube(fork, [side * 0.045, 0, 0.16], [side * 0.065, -0.53, 0.16], 0.018, enamel);
    tube(crank, [side * 0.08, 0, 0], [side * 0.129, side * 0.14, 0], 0.013, steel);
    crank.box(0.078, 0.028, 0.108, side * 0.166, side * 0.14, 0, black);
  }
  tube(fork, [0, ...STEM[0]], [0, ...STEM[1]], 0.023, steel);
  tube(fork, [-0.28, 0.31, -0.01], [0.28, 0.31, -0.01], 0.016, black);
  fork.box(0.055, 0.045, 0.044, 0, 0.044, 0.15, color(0xf4e6ac));
  rack.box(0.09, 1.04, 0.09, 0, 0.52, 0, steel);
  rack.box(0.38, 0.3, 0.052, 0, 1.1, 0, enamel);
  const symbol = color(0xf0f4e5);
  for (const face of [-1, 1]) {
    const z = face * 0.03,
      hubs = [-0.1, 0.1];
    for (const x of hubs) {
      const rim = new THREE.TorusGeometry(0.052, 0.006, 4, 14).toNonIndexed();
      rack.mesh(rim.translate(x, 1.07, z), symbol);
    }
    for (const [from, to] of [
      [
        [-0.1, 1.07, z],
        [-0.04, 1.145, z],
      ],
      [
        [-0.04, 1.145, z],
        [0.1, 1.07, z],
      ],
      [
        [-0.1, 1.07, z],
        [0.015, 1.07, z],
      ],
      [
        [0.015, 1.07, z],
        [-0.037, 1.16, z],
      ],
      [
        [0.1, 1.07, z],
        [0.06, 1.16, z],
      ],
      [
        [0.06, 1.16, z],
        [0.09, 1.16, z],
      ],
    ])
      tube(rack, from, to, 0.006, symbol);
  }
  return {
    frame: frameGeometry(0),
    wheel: wheel.geometry(),
    crank: crank.geometry(),
    fork: fork.geometry(),
    rack: rack.geometry(),
    material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.77 }),
  };
}

export function makeBikeMesh() {
  parts ??= geometry();
  const model = new THREE.Group(),
    steering = new THREE.Group();
  const mesh = (part) => new THREE.Mesh(parts[part], parts.material);
  const solid = mesh('frame'),
    rear = mesh('wheel'),
    front = mesh('wheel'),
    crank = mesh('crank');
  rear.position.set(0, BIKE_RADIUS, -0.56);
  steering.position.set(0, ...STEERING);
  front.position.set(0, BIKE_RADIUS - 0.86, 0.16);
  crank.position.set(0, 0.31, -0.08);
  steering.add(mesh('fork'), front);
  model.add(solid, rear, steering, crank);
  solid.castShadow = rear.castShadow = front.castShadow = true;
  model.userData = { rear, front, crank, steering, solid };
  return model;
}

// Rámy podle jezdce po milimetrech posunu sedla (jezdec je jen hráč, typů těl je 13).
const fittedFrames = new Map();

/**
 * Rám kola podle jezdce (E144): ride = poseTuning(kostra).ride. Postavy E137 (ride.frame 'e137') mají
 * sdílený rám beze změny; postavy MakeHuman rám se sedlem posunutým o ride.saddle podél sedlové trubky.
 * Do model.userData.seat zapíše střed horní plochy sedla [y, z].
 */
export function fitBikeSaddle(model, ride) {
  const solid = model.userData.solid,
    fitted = ride.frame === 'mh',
    mm = fitted ? Math.round(ride.saddle * 1000) : 0;
  if (!fitted) solid.geometry = parts.frame;
  else {
    if (!fittedFrames.has(mm)) fittedFrames.set(mm, frameGeometry(mm / 1000, true));
    solid.geometry = fittedFrames.get(mm);
  }
  model.userData.seat = saddleTop(mm / 1000);
}

export function makeBikeStationPost() {
  parts ??= geometry();
  return new THREE.Mesh(parts.rack, parts.material);
}

// Ohnutí končetiny kolem osy x tak, aby konec dosáhl na bod (dy, dz) od kořene. limb = [a, b, restUpper,
// restLower]: délky průmětů článků do roviny y–z a jejich úhly v klidové póze (u E137 svislé, tedy 0);
// parent = natočení rodiče kolem osy x.
function bendLimb(upper, lower, dy, dz, [a, b, restUpper, restLower], direction, parent = 0) {
  const distance = Math.max(Math.abs(a - b) + 0.001, Math.min(Math.hypot(dy, dz), a + b - 0.001));
  const angle = Math.atan2(-dz, -dy);
  upper.rotation.x =
    angle - parent - direction * Math.acos((a * a + distance * distance - b * b) / (2 * a * distance)) - restUpper;
  lower.rotation.x =
    direction * (Math.PI - Math.acos((a * a + b * b - distance * distance) / (2 * a * b))) + (restUpper - restLower);
}

/**
 * Póza jezdce na kole: rider = kosti postavy podle jména, crank = natočení kliky (rad), tuning = čísla
 * póz kostry jezdce (poseTuning). Nohy dosáhnou na pedály a ruce na řídítka ohnutím kolen a loktů;
 * počátek jezdce, předklon a výška sedla jsou podle kostry (tuning.ride, u E137 dnešní čísla).
 */
export function poseBikeRider(rider, crank, tuning = TUNING_E137) {
  const body = tuning.bike,
    ride = tuning.ride,
    chestTilt = ride.tilt;
  const originY = ride.origin[1],
    originZ = ride.origin[2],
    shoulderUp = body.shoulder[0],
    shoulderForward = body.shoulder[1];
  // rameno na předkloněném hrudníku (hrudník se otáčí v pase) a kyčel v soustavě kola
  const shoulderY =
      originY + body.waist[0] + (shoulderUp * Math.cos(chestTilt) - shoulderForward * Math.sin(chestTilt)),
    shoulderZ = originZ + body.waist[1] + (shoulderUp * Math.sin(chestTilt) + shoulderForward * Math.cos(chestTilt));
  const hipY = originY + body.hip[0],
    hipZ = originZ + body.hip[1];
  rider.get('panev').position.y = tuning.root;
  rider.get('hrudnik').rotation.x = chestTilt;
  rider.get('hlava').rotation.x = ride.head;
  for (const side of [1, -1]) {
    const y = ANKLE_Y + side * CRANK_ARM * Math.cos(crank),
      z = CRANK_Z + side * CRANK_ARM * Math.sin(crank);
    bendLimb(rider.get('stehno' + side), rider.get('lytko' + side), y - hipY, z - hipZ, ride.leg, 1);
    bendLimb(
      rider.get('paze' + side),
      rider.get('predlokti' + side),
      GRIP_Y - shoulderY,
      GRIP_Z - shoulderZ,
      ride.arm,
      -1,
      chestTilt,
    );
  }
}

export function makePizzaBox() {
  const box = new Parts();
  box.box(0.36, 0.045, 0.36, 0, 0, 0, color(0xc89d64));
  box.box(0.365, 0.014, 0.365, 0, 0.025, 0, color(0xf2dca8));
  box.box(0.055, 0.002, 0.363, 0.06, 0.033, 0, color(0xb64430));
  parts ??= geometry();
  return new THREE.Mesh(box.geometry(), parts.material);
}
