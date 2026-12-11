// Společné materiály čtou stav právě vykreslovaného vozu.
import { MeshPhysicalNodeMaterial, Vector4 } from 'three/webgpu';
import {
  attribute,
  dot,
  max,
  materialColor,
  mix,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
  vertexColor,
} from 'three/tsl';
import { makeBatchedSurfaceMaterial } from '../world/materials.js';

const neutral = new Vector4();
const signals = uniform(neutral).onObjectUpdate(({ object }) => object.userData.carSignals ?? neutral);
const dirt = uniform(0).onObjectUpdate(({ object }) => object.userData.dirt ?? 0);
// Ohořelost vraku (E141, wreck.js): lak zčerná a zmatní, místy prosvitne rezavě hnědý plech.
// Plameny začerní lak rychle, rezavé skvrny přibývají až později: odmocnina z ohořelosti.
export const burnt = uniform(0).onObjectUpdate(({ object }) => Math.sqrt(object.userData.burn ?? 0));
/** Barva ohořelého plechu v místě p: saze s rezavými skvrnami. */
export function charColor(p) {
  // Dvě soustavy vln různé hustoty: nepravidelné skvrny místo pravidelných teček.
  const a = p.x
    .mul(7.3)
    .add(p.y.mul(3.1))
    .sin()
    .mul(p.z.mul(5.7).sub(p.y.mul(9.2)).sin());
  const b = p.x
    .mul(17.9)
    .sub(p.z.mul(13.3))
    .sin()
    .mul(p.y.mul(21.1).add(p.z.mul(4.3)).sin());
  const rust = smoothstep(0.35, 0.9, a.mul(0.75).add(b.mul(0.35)));
  return mix(vec3(0.024, 0.022, 0.021), vec3(0.085, 0.042, 0.022), rust);
}
const paint = new Map();
let lamps;

export function carPaint(hex) {
  if (paint.has(hex)) return paint.get(hex);
  const p = positionLocal;
  const mud = dirt.mul(smoothstep(0.05, 0.95, p.y.add(p.z.mul(4).sin().mul(0.07))).oneMinus());
  const stripe = smoothstep(0.76, 0.93, p.z.mul(21).add(p.y.mul(58)).sin());
  const scratch = stripe.mul(attribute('aScratch', 'float'));
  const metalness = [0xf2f2ef, 0xdfe3e6, 0xe0b020, 0xc8922e].includes(hex) ? 0.16 : 0.69;
  const mat = new MeshPhysicalNodeMaterial({
    color: hex,
    clearcoat: 1,
    clearcoatRoughness: 0.14,
    colorNode: mix(
      mix(mix(materialColor.rgb, vec3(0.29, 0.3, 0.3), scratch), vec3(0.16, 0.105, 0.06), mud),
      charColor(p),
      burnt,
    ),
    metalnessNode: mud.oneMinus().mul(metalness).mul(burnt.oneMinus()),
    roughnessNode: mix(mud.mul(0.62).add(0.24), 0.92, burnt),
    clearcoatNode: mud.oneMinus().mul(scratch.oneMinus()).mul(burnt.oneMinus()),
  });
  paint.set(hex, mat);
  return mat;
}

// Síť prasklin: tři soustavy úzkých čar v různých směrech. Atribut aCrack (E141) ji zesiluje.
function crackLines(p) {
  const line = (x, y, z, freq) =>
    smoothstep(
      0.1,
      0,
      dot(p, vec3(x, y, z))
        .mul(freq)
        .sin()
        .abs(),
    );
  return max(max(line(0.8, 0.6, 0.1, 37), line(-0.5, 0.85, 0.2, 29)), line(0.3, -0.2, 0.93, 43));
}

export function carLenses() {
  if (lamps) return lamps;
  const id = attribute('aLens', 'float');
  const gain = id.equal(1).select(signals.x, id.equal(2).select(signals.y, id.equal(3).select(signals.z, 0)));
  const crack = attribute('aCrack', 'float');
  const frosted = mix(vertexColor().rgb, vec3(0.62, 0.68, 0.7), crack.mul(0.3));
  const colorNode = mix(frosted, vec3(0.86, 0.9, 0.92), crackLines(positionLocal).mul(crack));
  lamps = makeBatchedSurfaceMaterial({ emissiveNode: vertexColor().rgb.mul(gain), colorNode });
  return lamps;
}

export function dirtLevel(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function trackCarDirt(car, world) {
  const distance = Math.hypot(car.x - car.dirtX, car.z - car.dirtZ);
  if (distance < 1) return;
  car.dirtX = car.x;
  car.dirtZ = car.z;
  if (
    distance < 30 &&
    !car.air &&
    car.dirt < 1 &&
    world.isSoft(car.x, car.z) &&
    !world.onRoad(car.x, car.z, 1) &&
    !world.isWater(car.x, car.z)
  ) {
    car.dirt = dirtLevel(car.dirt + distance / 850);
  }
}
