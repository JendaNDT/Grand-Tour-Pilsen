import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  float,
  mix,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionPrevious,
  pow,
  screenSize,
  smoothstep,
  step,
  varying,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl';
import { env, getPoolMaterial } from './materials.js';
import { SURFACE } from './material-table.js';
import { Parts } from '../entities/models.js';
import { CURB_HEIGHT } from './sidewalks.js';
import { lin } from './tile-buildings.js';

// ---------------------------------------------------------------- lampy ----
const LAMP_POLE = lin(0x666c70),
  LAMP_HEAD = lin(SURFACE.lamp.emissive);

const LAMP_HEAD_BASE_RADIUS = 0.14;
const LAMP_HEAD_MIN_PIXELS = 2.2;
const LAMP_HEAD_MAX_EXPAND = 1.35;

const lampSurfaces = new Map([[LAMP_HEAD, SURFACE.lamp]]);

let lampGeometry;
let lampMaterial;

const lampMatrix = new THREE.Matrix4();

const lampScale = new THREE.Vector3();

const hiddenLamp = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Čistý výpočet zvětšení a energetického útlumu svítidla do dálky, aby ani vzdálené
 * lampy nepadaly pod jeden pixel a nepoblikávaly při stání ani za pohybu.
 */
export function lampHeadAntiAlias(pixelWorld, night) {
  const n = Math.max(0, Math.min(1, (night - 0.02) / 0.18));
  const raw = Math.max(0, pixelWorld * LAMP_HEAD_MIN_PIXELS - LAMP_HEAD_BASE_RADIUS);
  const expand = Math.min(LAMP_HEAD_MAX_EXPAND, raw) * n;
  const ratio = (LAMP_HEAD_BASE_RADIUS + expand) / LAMP_HEAD_BASE_RADIUS;
  const energy = Math.max(0.24, Math.pow(ratio, -1.45));
  return { expand, energy };
}

function getLampMaterial() {
  if (lampMaterial) return lampMaterial;
  const color = vertexColor().rgb;
  const isHead = step(0.9, color.r);
  // positionNode běží v three.js až po instancedMesh(), takže posun ramene/lanka, svítidla
  // i skrytí stožáru (u nástěnných, podhledových a převěsných lamp) aplikujeme ve světových osách.
  // Stejný posun zapisujeme i do positionPrevious, aby TRAA nevyrábělo falešné vektory pohybu.
  const part = attribute('aPart', 'vec3');
  const span = attribute('aSpan', 'vec4');
  const along = part.x.add(part.y.mul(span.z));
  const baseOffset = vec3(span.x.mul(along), part.z.mul(span.w), span.y.mul(along));

  // Vzdálené hlavy lamp se v noci drží nad velikostí ~3 pixelů na výšku, aby nevypadávaly mezi vzorky,
  // a zároveň úměrně ztlumí jas, takže celková svítivost zůstane vyrovnaná.
  const nightMask = smoothstep(0.02, 0.2, env.night);
  const worldPos = positionLocal.add(baseOffset);
  const dist = worldPos.sub(cameraPosition).length();
  const projY = cameraProjectionMatrix.element(1).element(1).abs().max(0.01);
  const pixelWorld = dist.mul(2).div(projY.mul(screenSize.y).max(1));
  const expand = pixelWorld
    .mul(LAMP_HEAD_MIN_PIXELS)
    .sub(LAMP_HEAD_BASE_RADIUS)
    .clamp(0, LAMP_HEAD_MAX_EXPAND)
    .mul(nightMask, part.y);
  const ratio = expand.add(LAMP_HEAD_BASE_RADIUS).div(LAMP_HEAD_BASE_RADIUS);
  const headEnergy = varying(pow(ratio, float(-1.45)).max(0.24), 'vLampHeadEnergy');

  const spanLen = span.xy.length();
  const hasSpan = spanLen.greaterThan(1e-4);
  const cosY = hasSpan.select(span.x.div(spanLen.max(1e-4)), float(1));
  const sinNegY = hasSpan.select(span.y.div(spanLen.max(1e-4)), float(0));
  const rel = positionGeometry.sub(vec3(0, 6.2, 0));
  const rawDir = vec3(rel.x.mul(cosY).sub(rel.z.mul(sinNegY)), rel.y.mul(3.5), rel.x.mul(sinNegY).add(rel.z.mul(cosY)));
  const headDir = rawDir.div(rawDir.length().max(1e-4));

  const positionNode = Fn((builder) => {
    const totalOffset = baseOffset.add(headDir.mul(expand));
    if (builder.needsPreviousData()) positionPrevious.addAssign(totalOffset);
    return positionLocal.add(totalOffset);
  })();

  // Lampy samy nepřijímají blízká bodová světla (vlastní světlo 15 cm pod hlavou a výložníkem
  // házelo subpixelové HDR záblesky do bloomu). Stožár se stíní podle slunce a oblohy, hlava svítí čistě.
  const sunLift = normalWorld.dot(env.sunDir).clamp(0, 1).mul(env.night.oneMinus());
  const skyShade = normalWorld.y.mul(0.25).add(0.75);
  // Podíly oblohy a slunce odpovídají dennímu světlu v daylight.js (E148).
  const poleColor = color.mul(skyShade.mul(mix(0.45, 0.05, env.night)).add(sunLift.mul(1.3)));
  const headColor = color
    .mul(color)
    .mul(env.night.mul(1.15).add(0.45))
    .mul(mix(1, headEnergy, env.night));
  // Bez vertexColors: barvu vrcholů bere colorNode sám. S ním ji three.js násobilo podruhé
  // a sloupy byly ve dne i v noci černé (E148).
  lampMaterial = new THREE.MeshBasicNodeMaterial({
    colorNode: vec4(mix(poleColor, headColor, isHead), 1),
    positionNode,
  });
  return lampMaterial;
}

function getLampGeometry() {
  if (lampGeometry) return lampGeometry;
  const parts = new Parts(SURFACE.metal, lampSurfaces);
  const pole = lampTube(0.1, 6.7, 3, false, 0, 2.85);
  const polePos = pole.attributes.position;
  const poleVerts = polePos.count;
  parts.mesh(pole, LAMP_POLE);

  // Výložník nebo převěsné lanko má oba konce v lokálním x = 0; v shaderu se vzdálený konec
  // (aPart.x = 1) posune o světový vektor aSpan.xy. U parkových a podhledových lamp má nulovou plochu.
  const arm = lampTube(0.032, 1.6, 3, true, 0.8, 6.14);
  const armPos = arm.attributes.position;
  const armFlags = new Float32Array(armPos.count);
  for (let i = 0; i < armPos.count; i++) {
    armFlags[i] = armPos.getX(i) > 0.8 ? 1 : 0;
    armPos.setX(i, 0);
  }
  parts.mesh(arm, LAMP_POLE);

  const head = lampHead(0.32, 0.14, 0.28, 6.2);
  const headVerts = head.attributes.position.count;
  parts.mesh(head, LAMP_HEAD);

  const geometry = parts.geometry();
  const totalVerts = poleVerts + armPos.count + headVerts;
  const aPart = new Float32Array(totalVerts * 3);
  for (let i = 0; i < poleVerts; i++) {
    if (polePos.getY(i) < 0) aPart[i * 3 + 2] = 1;
  }
  for (let i = 0; i < armPos.count; i++) {
    aPart[(poleVerts + i) * 3] = armFlags[i];
  }
  for (let i = 0; i < headVerts; i++) {
    aPart[(poleVerts + armPos.count + i) * 3 + 1] = 1;
  }
  geometry.setAttribute('aPart', new THREE.BufferAttribute(aPart, 3));
  // Obalový kvádr zahrnuje i maximální výložník (3 m), aby frustum culling neřezal svítidla.
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-0.4, -0.5, -0.4), new THREE.Vector3(3.4, 6.5, 0.4));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  lampGeometry = geometry;
  return lampGeometry;
}

function lampHead(rx, ry, rz, y) {
  // Uzavřený jehlan se svítící spodní plochou (4 trojúhelníky, viditelný ze země i z vrtulníku).
  const by = y - ry * 0.5,
    ty = y + ry;
  const p = [rx, by, 0, -rx * 0.65, by, rz, -rx * 0.65, by, -rz];
  const top = [0, ty, 0];
  const positions = new Float32Array([
    p[0],
    p[1],
    p[2],
    p[6],
    p[7],
    p[8],
    top[0],
    top[1],
    top[2],
    p[6],
    p[7],
    p[8],
    p[3],
    p[4],
    p[5],
    top[0],
    top[1],
    top[2],
    p[3],
    p[4],
    p[5],
    p[0],
    p[1],
    p[2],
    top[0],
    top[1],
    top[2],
    p[0],
    p[1],
    p[2],
    p[3],
    p[4],
    p[5],
    p[6],
    p[7],
    p[8],
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

export function lampArmOffset(lamp) {
  return [(lamp.endX ?? lamp.lightX) - lamp.x, (lamp.endZ ?? lamp.lightZ) - lamp.z];
}

export function lampSpan(lamp) {
  const [sx, sz] = lampArmOffset(lamp);
  const headT = lamp.headT ?? (sx || sz ? 1 : 0);
  const hasPole = !lamp.mount || lamp.mount === 'pole';
  const poleLift = hasPole ? 0 : (6.7 * lamp.height) / 6.2;
  return [sx, sz, headT, poleLift];
}

export function lampTransform(lamp) {
  const [sx, sz] = lampArmOffset(lamp);
  const yaw = Math.atan2(-sz, sx);
  // Výložník, převěsné lanko i skrytí stožáru řídí instancovaný atribut aSpan, stožár se nedeformuje.
  lampScale.set(1, lamp.height / 6.2, lamp.head / 0.5);
  return lampMatrix.makeRotationY(yaw).scale(lampScale).setPosition(lamp.x, lamp.y, lamp.z);
}

function lampTube(radius, length, sides, horizontal, x, y) {
  const cylinder = new THREE.CylinderGeometry(radius, radius, length, sides, 1, true);
  if (horizontal) cylinder.rotateZ(Math.PI / 2);
  cylinder.translate(x, y, 0);
  const faces = cylinder.toNonIndexed();
  cylinder.dispose();
  return faces;
}

// Světelná louže leží nad skutečným povrchem pod lampou: terénem, vyvýšeným chodníkem nebo mostovkou,
// na kterou lampa dosáhne. Mostovka vysoko nad patou lampy (podhledové svítidlo pod mostem) se
// nepočítá. Odsazení pokryje obrubník, aby louže v úzkém pruhu chodníku mezi dvěma uzly sítě
// neležela pod jeho povrchem.
export const POOL_LIFT = CURB_HEIGHT + 0.02;
const POOL_REACH = 1;
// Uzlů sítě louže na jednu lampu (4 × 4).
const POOL_NODES = 16;

// Přesná výška včetně chodníku. Hledání chodníku stojí kolem 6 µs na uzel, dlaždice se 100 lampami
// tak potřebuje přes 10 ms, proto se počítá po částech (viz refinePools).
export function poolY(world, lamp, x, z) {
  return world.walkY(x, z, lamp.y + POOL_REACH) + POOL_LIFT;
}

// Rychlý odhad bez chodníků: terén nebo mostovka. Stačí, než se výška dopočítá přesně.
function poolYFast(world, lamp, x, z) {
  return world.groundY(x, z, lamp.y + POOL_REACH) + POOL_LIFT;
}

// Síť 4 × 4 uzlů na lampu (pp polohy, pu souřadnice textury, pi indexy po 54 na lampu). S `exact`
// leží každý uzel na skutečném povrchu, jinak jen na terénu nebo mostovce.
export function poolGrid(world, entries, exact = true) {
  const heightAt = exact ? poolY : poolYFast;
  const pp = [],
    pu = [],
    pi = [];
  for (const lamp of entries) {
    const b = pp.length / 3;
    for (let v = 0; v <= 3; v++)
      for (let u = 0; u <= 3; u++) {
        const x = lamp.lightX + ((u / 3) * 2 - 1) * lamp.radius;
        const z = lamp.lightZ + ((v / 3) * 2 - 1) * lamp.radius;
        pp.push(x, heightAt(world, lamp, x, z), z);
        pu.push(u / 3, v / 3);
      }
    for (let v = 0; v < 3; v++)
      for (let u = 0; u < 3; u++) {
        const a = b + v * 4 + u;
        pi.push(a, a + 4, a + 1, a + 1, a + 4, a + 5);
      }
  }
  return { pp, pu, pi };
}

/**
 * Dopočítá přesné výšky uzlů louží (včetně chodníků) od lampy `from`, dokud nevyprší `deadline`
 * (aspoň jednu lampu vždy). Vrací index první lampy, která zbývá.
 */
export function refinePools(world, entries, position, from, deadline = Infinity, now = () => performance.now()) {
  let i = from;
  while (i < entries.length && (i === from || now() < deadline)) {
    const lamp = entries[i];
    for (let k = 0; k < POOL_NODES; k++) {
      const at = i * POOL_NODES + k;
      position.setY(at, poolY(world, lamp, position.getX(at), position.getZ(at)));
    }
    i++;
  }
  position.needsUpdate = true;
  return i;
}

export function buildLamps(world, ci) {
  const entries = world.lampsInTile(ci);
  if (!entries.length) return null;
  const poles = new THREE.Group();
  poles.matrixAutoUpdate = false;
  const base = getLampGeometry();
  const geometry = new THREE.BufferGeometry();
  const sharedKeys = Object.keys(base.attributes);
  for (const key of sharedKeys) geometry.setAttribute(key, base.attributes[key]);
  geometry.boundingBox = base.boundingBox;
  geometry.boundingSphere = base.boundingSphere;
  const spans = new Float32Array(entries.length * 4);
  for (let i = 0; i < entries.length; i++) {
    const lamp = entries[i];
    const [sx, sz, headT, poleLift] = lampSpan(lamp);
    lamp.reach ??= Math.hypot(lamp.lightX - lamp.x, lamp.lightZ - lamp.z);
    spans[i * 4] = sx;
    spans[i * 4 + 1] = sz;
    spans[i * 4 + 2] = headT;
    spans[i * 4 + 3] = poleLift;
  }
  const spanAttr = new THREE.InstancedBufferAttribute(spans, 4);
  geometry.setAttribute('aSpan', spanAttr);
  // Stožáry, nástěnné konzoly, podhledy i převěsná lanka v dlaždici sdílejí jediné vykreslovací volání.
  const batch = new THREE.InstancedMesh(geometry, getLampMaterial(), entries.length);
  // Poloha i ulomení jednotlivé lampy se zapisují do matice instance.
  batch.matrixAutoUpdate = false;
  const bounds = new THREE.Box3();
  const corner = new THREE.Vector3();
  for (let i = 0; i < entries.length; i++) {
    const lamp = entries[i];
    lamp.instance = i;
    batch.setMatrixAt(i, lampTransform(lamp));
    bounds.expandByPoint(corner.set(lamp.x, lamp.y, lamp.z));
    bounds.expandByPoint(corner.set(lamp.lightX, lamp.y + lamp.height + 0.4, lamp.lightZ));
    if (lamp.endX !== undefined) bounds.expandByPoint(corner.set(lamp.endX, lamp.y + lamp.height + 0.4, lamp.endZ));
  }
  // Pevné meze zahrnují sloupy čekající na opravu i celé rozpětí převěsných lanek.
  batch.computeBoundingSphere();
  if (!bounds.isEmpty()) {
    const spanSphere = bounds.getBoundingSphere(new THREE.Sphere());
    spanSphere.radius += 1;
    batch.boundingSphere.union(spanSphere);
  }
  poles.add(batch);
  // Louže vzniknou hned podle terénu a mostovek, výšky nad chodníky se dopočítají v dalších snímcích.
  const { pp, pu, pi } = poolGrid(world, entries, false);
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
  pg.setAttribute('uv', new THREE.Float32BufferAttribute(pu, 2));
  pg.setIndex(pi);
  pg.computeBoundingSphere();
  const pools = new THREE.Mesh(pg, getPoolMaterial());
  pools.renderOrder = 18;
  pools.matrixAutoUpdate = false;
  // Bez chodníků (nízká kvalita) je odhad už přesný.
  let refined = world.sidewalks ? 0 : entries.length;
  const visuals = [];
  for (let index = 0; index < entries.length; index++) {
    const lamp = entries[index];
    // Nástěnné, podhledové a převěsné lampy nemají stožár u země a nejsou pozemní překážkou.
    if (lamp.mount && lamp.mount !== 'pole') {
      lamp.intact = true;
      continue;
    }
    const obstacle = [lamp.x, lamp.z, 0.14];
    let shown = false;
    visuals.push({
      id: lamp.id,
      show(intact) {
        lamp.intact = intact;
        batch.setMatrixAt(lamp.instance, intact ? lampTransform(lamp) : hiddenLamp);
        batch.instanceMatrix.needsUpdate = true;
        const [sx, sz, headT, poleLift] = intact ? lampSpan(lamp) : [0, 0, 0, 0];
        spanAttr.setXYZW(lamp.instance, sx, sz, headT, poleLift);
        spanAttr.needsUpdate = true;
        const start = index * 54;
        for (let i = start; i < start + 54; i++) pg.index.array[i] = intact ? pi[i] : pi[start];
        pg.index.needsUpdate = true;
        if (intact && !shown) world.addObstacles(obstacle);
        if (!intact && shown) world.removeObstacles(obstacle);
        shown = intact;
      },
      remove() {
        if (shown) world.removeObstacles(obstacle);
      },
    });
  }
  return {
    poles,
    pools,
    visuals,
    entries,
    get poolsPending() {
      return refined < entries.length;
    },
    /** Dopočítá další část louží; po poslední lampě upraví i obalovou kouli. */
    refinePools(deadline = Infinity) {
      if (refined >= entries.length) return;
      refined = refinePools(world, entries, pg.getAttribute('position'), refined, deadline);
      if (refined >= entries.length) pg.computeBoundingSphere();
    },
    dispose() {
      for (const key of sharedKeys) geometry.deleteAttribute(key);
      geometry.dispose();
      batch.dispose();
      pg.dispose();
    },
  };
}
