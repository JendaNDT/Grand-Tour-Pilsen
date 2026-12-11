// Měkké objemové světelné kužely pouličních lamp a světlometů aut v noci, dešti a mlze.
// Používají dvě společné InstancedMesh vrstvy na úrovni scény (ve dne zcela skryté = 0 volání).
import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  MeshBasicNodeMaterial,
  Object3D,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { normalView, positionView, positionViewDirection, smoothstep, uniform, uv } from 'three/tsl';
import { clamp01 } from '../util/math.js';

const MAX_LAMPS = 48;
const MAX_BEAMS = 14;
const LAMP_RANGE_SQ = 155 * 155;
const BEAM_RANGE_SQ = 110 * 110;

/** Určuje, zda jsou noční světelné kužely povolené z adresy hry (vypne ?efekty=0 nebo ?kuzely=0). */
export function lightConesAllowed(params) {
  return params?.get?.('efekty') !== '0' && params?.get?.('kuzely') !== '0';
}

/**
 * Čistý výpočet síly světelných kuželů podle noci, mlhy a deště.
 * Přes den je přesně 0; v jasné noci jemný nádech, v mlze a dešti výraznější kužel ve vzduchu.
 */
export function lightConeIntensity(night, fog = 0, rain = 0) {
  const n = clamp01((night - 0.035) / 0.965);
  if (n <= 0) return 0;
  const haze = clamp01(fog) * 0.24 + clamp01(rain) * 0.14;
  return n * (0.14 + haze);
}

function makeConeMaterial(hexColor, intensityNode, invertV, farNode = null) {
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
  const along = invertV ? uv().y.oneMinus() : uv().y;
  // Měkký nástup u zdroje světla a plynulý útlum směrem k zemi / do dálky.
  const axial = smoothstep(0.0, 0.14, along).mul(along.oneMinus().pow(1.9));
  // Fresnelův útlum rozpustí boční okraje kužele bez viditelných hran geometrie.
  const edge = normalView.normalize().dot(positionViewDirection.normalize()).abs().pow(2.2);
  const viewDist = positionView.length();
  const nearFade = smoothstep(1.2, 4.5, viewDist);
  const farFade = farNode ? smoothstep(farNode.mul(0.65), farNode, viewDist).oneMinus() : 1;
  mat.colorNode = uniform(new Color(hexColor));
  mat.opacityNode = axial.mul(edge, nearFade, farFade, intensityNode);
  return mat;
}

export class LightCones {
  constructor(scene, maxLamps = MAX_LAMPS, maxBeams = MAX_BEAMS) {
    this.enabled = true;
    this.maxLamps = maxLamps;
    this.maxBeams = maxBeams;
    this.lampIntensity = uniform(0);
    this.lampFar = uniform(155);
    this.beamIntensity = uniform(0);

    // Kužel pouliční lampy: vrchol (malý poloměr) v y = 0, základna v y = -1.
    const lampGeom = new CylinderGeometry(0.22, 1.0, 1.0, 14, 1, true);
    lampGeom.translate(0, -0.5, 0);
    this.lampMat = makeConeMaterial(0xffcf88, this.lampIntensity, true, this.lampFar);
    this.lampMesh = new InstancedMesh(lampGeom, this.lampMat, maxLamps);
    this.lampMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.lampMesh.frustumCulled = false;
    this.lampMesh.visible = false;
    this.lampMesh.renderOrder = 22;

    // Kužel světlometu auta: vrchol (světlomet) v z = 0, konec paprsku v z = +1.
    const beamGeom = new CylinderGeometry(1.0, 0.14, 1.0, 14, 1, true);
    beamGeom.rotateX(Math.PI / 2);
    beamGeom.translate(0, 0, 0.5);
    this.beamMat = makeConeMaterial(0xfff1d2, this.beamIntensity, false);
    this.beamMesh = new InstancedMesh(beamGeom, this.beamMat, maxBeams);
    this.beamMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.beamMesh.frustumCulled = false;
    this.beamMesh.visible = false;
    this.beamMesh.renderOrder = 22;

    this._pose = new Object3D();
    this._origin = new Vector3();
    this._target = new Vector3();
    this._dir = new Vector3();
    this._quat = new Quaternion();
    this._forward = new Vector3(0, 0, 1);

    scene.add(this.lampMesh, this.beamMesh);
  }

  hide() {
    this.lampMesh.visible = false;
    this.beamMesh.visible = false;
    this.lampMesh.count = 0;
    this.beamMesh.count = 0;
    this.lampIntensity.value = 0;
    this.beamIntensity.value = 0;
  }

  update(camera, lamps, cars, playerCar, night, fog = 0, rain = 0) {
    if (!this.enabled) {
      this.hide();
      return;
    }
    const strength = lightConeIntensity(night, fog, rain);
    if (strength <= 0.001) {
      this.hide();
      return;
    }
    this.lampIntensity.value = strength;
    this.beamIntensity.value = strength * 1.18;

    const cam = camera.position;
    const pose = this._pose;
    let lampCount = 0;
    let maxLampDistSq = 0;
    for (let i = 0; i < lamps.length && lampCount < this.maxLamps; i++) {
      const lamp = lamps[i];
      if (!lamp?.intact) continue;
      const dx = lamp.lightX - cam.x;
      const dz = lamp.lightZ - cam.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > LAMP_RANGE_SQ) continue;
      if (distSq > maxLampDistSq) maxLampDistSq = distSq;
      const height = Math.max(3.2, lamp.height - 0.15);
      const radius = height * 0.44;
      pose.position.set(lamp.lightX, lamp.y + height, lamp.lightZ);
      pose.rotation.set(0, 0, 0);
      pose.scale.set(radius, height, radius);
      pose.updateMatrix();
      this.lampMesh.setMatrixAt(lampCount++, pose.matrix);
    }
    this.lampFar.value = lampCount >= this.maxLamps ? Math.min(155, Math.max(24, Math.sqrt(maxLampDistSq))) : 155;
    this.lampMesh.count = lampCount;
    this.lampMesh.visible = lampCount > 0;
    if (lampCount > 0) this.lampMesh.instanceMatrix.needsUpdate = true;

    let beamCount = 0;
    const addBeam = (ox, oy, oz, tx, ty, tz, length, radius) => {
      if (beamCount >= this.maxBeams) return;
      this._dir.set(tx - ox, ty - oy, tz - oz);
      if (this._dir.lengthSq() < 1e-4) return;
      this._dir.normalize();
      this._quat.setFromUnitVectors(this._forward, this._dir);
      pose.position.set(ox, oy, oz);
      pose.quaternion.copy(this._quat);
      pose.scale.set(radius, radius * 0.68, length);
      pose.updateMatrix();
      this.beamMesh.setMatrixAt(beamCount++, pose.matrix);
    };

    if (playerCar && !playerCar.noLights && !playerCar.headlightsOut) {
      const high = Boolean(playerCar.highBeam);
      const length = high ? 25 : 15;
      const radius = high ? 3.2 : 2.5;
      for (let side = 0; side < 2; side++) {
        const x = (side ? 1 : -1) * playerCar.type.wid * 0.33;
        const z = playerCar.type.len * 0.5;
        playerCar.mesh.localToWorld(this._origin.set(x, 0.7, z));
        playerCar.mesh.localToWorld(this._target.set(x, high ? 0.45 : -0.25, z + 18));
        addBeam(
          this._origin.x,
          this._origin.y,
          this._origin.z,
          this._target.x,
          this._target.y,
          this._target.z,
          length,
          radius,
        );
      }
    }

    for (let i = 0; i < cars.length && beamCount + 1 < this.maxBeams; i++) {
      const car = cars[i];
      if (!car || car === playerCar || car.mode === 'parked' || car.noLights || car.headlightsOut || !car.mesh.visible)
        continue;
      const ddx = car.x - cam.x;
      const ddz = car.z - cam.z;
      if (ddx * ddx + ddz * ddz > BEAM_RANGE_SQ) continue;
      const fx = Math.sin(car.yaw);
      const fz = Math.cos(car.yaw);
      const rx = fz;
      const rz = -fx;
      const nose = car.type.len * 0.49;
      const halfW = car.type.wid * 0.32;
      const y = car.y + 0.68;
      for (const s of [-1, 1]) {
        const ox = car.x + fx * nose + rx * halfW * s;
        const oz = car.z + fz * nose + rz * halfW * s;
        addBeam(ox, y, oz, ox + fx * 16, y - 0.85, oz + fz * 16, 12.5, 2.05);
      }
    }

    this.beamMesh.count = beamCount;
    this.beamMesh.visible = beamCount > 0;
    if (beamCount > 0) this.beamMesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.lampMesh.removeFromParent();
    this.beamMesh.removeFromParent();
    this.lampMesh.geometry.dispose();
    this.beamMesh.geometry.dispose();
    this.lampMat.dispose();
    this.beamMat.dispose();
  }
}
