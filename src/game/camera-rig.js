import { CameraOcclusionQuery } from './camera-occlusion.js';
import { effectsRandom } from './random.js';
import { cameraRailFraction } from '../world/camera-railings.js';
import * as THREE from 'three/webgpu';
import { TUNNEL_HEIGHT } from '../world/tunnels.js';
import { wrapAngle } from '../entities/vehicles.js';
import { input } from './input.js';
import { clamp } from '../util/math.js';
import { allowed } from './player-state.js';
import { cabinEyeLift } from '../entities/transit-models.js';
import {
  BEHIND,
  BEHIND_PITCH,
  NORTH,
  OVERHEAD,
  OVERHEAD_PITCH,
  overheadBlocked,
  overheadFraming,
  zoomCamera,
} from './camera-view.js';

const _v = new THREE.Vector3();
const sightStart = new THREE.Vector3();
const sightEnd = new THREE.Vector3();
const _clip = new THREE.Matrix4();
const overheadSin = Math.sin(OVERHEAD_PITCH);
const overheadCos = Math.cos(OVERHEAD_PITCH);

export function toggleCameraView(game) {
  if (!allowed(game, 'cameraToggle')) return;
  const { mode, cameraViews } = game;
  if (mode === 'foot' || mode === 'car') {
    cameraViews[mode] = cameraViews[mode] === OVERHEAD ? BEHIND : OVERHEAD;
    game.save();
  } else {
    game.camMode = 1 - game.camMode;
  }
}

function updateOverhead(game, dt, focus, facing, tunnel, recenter) {
  const car = game.mode === 'car';
  const targetYaw = car ? facing : NORTH;
  const info = game.camInfo;
  const heading =
    recenter || info.heading === undefined || !car || info.mode !== game.mode
      ? targetYaw
      : info.heading + wrapAngle(targetYaw - info.heading) * (1 - Math.exp(-4.5 * dt));
  const { distance, lead } = overheadFraming(car ? game.car.speed : 0, game.overheadZoom, car);
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const ty = focus.y + (car ? 1 : 0.9);
  const shift = lead - distance * overheadCos;
  const x = focus.x + fx * shift;
  const z = focus.z + fz * shift;
  const y = ty + distance * overheadSin;
  const fades = game.chunks.cameraFades;
  let hits = null;
  if (!tunnel && game.cameraOcclusionEnabled) {
    const query = (game.cameraOcclusionQuery ??= new CameraOcclusionQuery());
    hits = query.find(game.world, sightStart.set(focus.x, ty, focus.z), sightEnd.set(x, y, z));
  }
  if (tunnel || (hits?.size ? !fades.canFade(hits) : overheadBlocked(game.world, focus, ty, x, y, z))) {
    fades.clear();
    game.overheadRecovery = 0.32;
    return false;
  }
  game.overheadRecovery = Math.max(0, game.overheadRecovery - dt);
  if (game.overheadRecovery > 0) return false;

  if (hits) fades.update(hits, dt);
  else fades.clear();
  const cam = game.camera;
  cam.position.set(x, y, z);
  cam.lookAt(_v.set(focus.x + fx * lead, ty, focus.z + fz * lead));
  if (Math.abs(cam.fov - 60) > 0.1) {
    cam.fov += (60 - cam.fov) * Math.min(1, dt * 5);
    cam.updateProjectionMatrix();
  }
  cam.updateMatrixWorld();
  const frustum = (game.overheadFrustum ??= new THREE.Frustum());
  _clip.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  frustum.setFromProjectionMatrix(_clip, cam.coordinateSystem, cam.reversedDepth);
  game.shake *= Math.exp(-6 * dt);
  info.x = x;
  info.z = z;
  info.fx = fx;
  info.fz = fz;
  info.heading = heading;
  info.mode = game.mode;
  info.frustum = frustum;
  return true;
}

export function cabinCamera(game) {
  const c = game.cabin,
    mesh = game.ride.meshes[c.section],
    cam = game.camera;
  c.yaw = wrapAngle(c.yaw - input.lookDX * 0.0052);
  c.pitch = clamp(c.pitch + input.lookDY * 0.004, -1.25, 1.25);
  const pos = c.seat ?? c;
  const eye = (c.seat ? 1.93 : 2.44) - (game.ride.isTatra ? 0 : 0.34) + cabinEyeLift(mesh, pos, !!c.seat);
  cam.position.set(pos.x, eye, pos.z).applyQuaternion(mesh.quaternion).add(mesh.position);
  cam.quaternion.copy(mesh.quaternion);
  // V měchu se pohled plynule přikloní k ose sousedního článku z obou stran spoje.
  const section = c.layout[c.section];
  const neighbour = pos.z > 0 ? c.section - 1 : c.section + 1;
  const distance = section.length / 2 - Math.abs(pos.z);
  if (!game.ride.isTatra && c.layout[neighbour] && distance < 0.75) {
    const other = game.ride.meshes[neighbour];
    const z = pos.z - (Math.sign(pos.z) * (section.length + c.layout[neighbour].length)) / 2;
    _v.set(pos.x, eye, z).applyQuaternion(other.quaternion).add(other.position);
    const mix = (0.75 - distance) / 1.5;
    cam.position.lerp(_v, mix);
    cam.quaternion.slerp(other.quaternion, mix);
  }
  cam.rotateY(Math.PI + c.yaw);
  cam.rotateX(-c.pitch);
  const direction = cam.getWorldDirection(_v);
  game.camYaw = Math.atan2(direction.x, direction.z);
  Object.assign(game.camInfo, { x: cam.position.x, z: cam.position.z, fx: direction.x, fz: direction.z });
}

export function updateCamera(game, dt) {
  if (game.cabin || game.activities.golf.ball) {
    game.chunks.cameraFades.clear();
    game.camInfo.heading = undefined;
    game.camInfo.frustum = null;
    game.overheadRecovery = 0;
    if (game.cabin) return game._cabinCamera();
    return game.activities.golf.camera(dt, game.camera, game.camInfo);
  }
  const w = game.world;
  // Mezi kroky fyziky kamera sleduje stejnou polohu a natočení jako vykreslená karoserie.
  const carMesh = game.mode === 'car' && game.driver ? game.car.mesh : null;
  const f = carMesh?.position ?? game.focus;
  const tunnel = w.tunnelAt(f.x, f.z, f.y);
  const twoViews = game.mode === 'foot' || game.mode === 'car';
  const facing = game.mode === 'car' ? (carMesh?.rotation.y ?? game.car.yaw) : game.player.yaw;
  const recenter = twoViews && input.pressed.has('recenterCamera') && allowed(game, 'cameraToggle');
  const overhead = twoViews && game.cameraViews[game.mode] === OVERHEAD;
  if (overhead) {
    if (input.zoom) game.overheadZoom = zoomCamera(game.overheadZoom, input.zoom, true);
    if (updateOverhead(game, dt, f, facing, tunnel, recenter)) {
      if (game.tunnelLight) game.tunnelLight.visible = false;
      return;
    }
  } else {
    game.chunks.cameraFades.clear();
    game.overheadRecovery = 0;
    if (input.zoom) {
      if (twoViews) game.zoom = zoomCamera(game.zoom, input.zoom, false);
      else game.legacyZoom = zoomCamera(game.legacyZoom, input.zoom, false, true);
    }
  }
  if (recenter || (game.camInfo.heading !== undefined && twoViews)) game.camYaw = facing;
  game.camInfo.heading = undefined;
  game.camInfo.frustum = null;
  if (recenter) {
    game.camPitch = BEHIND_PITCH;
    game.lookIdle = 0;
  } else {
    game.camYaw -= input.lookDX * 0.0052;
    game.camPitch = clamp(game.camPitch + input.lookDY * 0.004, game.mode === 'foot' ? -Math.PI / 2 : 0.04, 1.35);
    if (input.lookDX || input.lookDY) game.lookIdle = 0;
    else game.lookIdle += dt;
  }

  let height = 1.5,
    base = 5.2,
    follow = null;
  if (game.mode === 'car') {
    height = 1.25;
    base = 7.2 + Math.min(4.5, Math.abs(game.car.speed) * 0.075);
    if (Math.abs(game.car.speed) > 1.5) {
      follow = facing;
      if (game.car.speed < -1.5 && game.car.reverseTime > 0.8) follow += Math.PI;
    }
  } else if (game.mode === 'bike') {
    height = 1.15;
    base = 4.6;
    follow = f.yaw;
  } else if (game.mode === 'heli') {
    height = 2;
    base = 15;
    if (game.heli.speed > 3 || !game.heli.landed) follow = game.heli.yaw;
  } else if (game.mode === 'transit') {
    height = 2.6;
    base = game.ride.isTram ? 20 : 15;
    follow = game.ride.yaw;
  } else if (!input.freeLooking && Math.hypot(game.player.vx, game.player.vz) > 1.2 && game.lookIdle > 1.6)
    follow = game.player.yaw;
  if (!twoViews && game.camMode === 1) base *= 1.9;
  if (follow !== null && game.lookIdle > (game.mode === 'foot' ? 1.6 : 0.9)) {
    const rate = game.mode === 'foot' ? 0.9 : 2.6;
    game.camYaw += wrapAngle(follow - game.camYaw) * Math.min(1, dt * rate);
  }
  game.camYaw = wrapAngle(game.camYaw);

  const fx = Math.sin(game.camYaw),
    fz = Math.cos(game.camYaw);
  // U vodorovného pohledu se zastaví oběh kolem postavy. Výš se otáčí už jen pohled.
  const pitch = overhead ? 0.15 : game.camPitch;
  const orbitPitch = Math.max(0.04, pitch);
  const cp = Math.cos(orbitPitch),
    sp = Math.sin(orbitPitch);
  const ty = (f.y || 0) + height;
  const zoom = overhead ? Math.min(game.zoom, 1) : twoViews ? game.zoom : game.legacyZoom;
  let dist = base * zoom;
  const cx = f.x - fx * dist * cp,
    cz = f.z - fz * dist * cp,
    cy = ty + dist * sp;
  const t = w.raycast(f.x, f.z, cx, cz, (ty + cy) / 2 - 0.3);
  if (t < 1) dist = Math.max(1.3, dist * t - 0.5);
  if (overhead) game.camDist = Math.min(dist, game.camDist);
  game.camDist += (dist - game.camDist) * Math.min(1, dt * (dist < game.camDist ? 18 : 3.5));
  dist = game.camDist;
  const cam = game.camera;
  let camX = f.x - fx * dist * cp,
    camZ = f.z - fz * dist * cp;
  let camY = ty + dist * sp;
  const clearance = tunnel?.tunnel.clearance ?? TUNNEL_HEIGHT;
  if (game.tunnelLight) {
    game.tunnelLight.visible = Boolean(tunnel?.inside);
    if (tunnel?.inside) game.tunnelLight.position.set(f.x, tunnel.floor + clearance - 0.45, f.z);
  }
  if (tunnel) {
    const tube = tunnel.tunnel,
      sampled = {};
    let floor = tunnel.floor;
    camX = f.x;
    camZ = f.z;
    camY = ty + 0.5;
    for (let d = 0.5; d <= dist; d += 0.5) {
      const x = f.x - fx * d * cp,
        z = f.z - fz * d * cp;
      if (!tube.position(x, z, tube.halfWidth - 0.3, sampled)) break;
      camX = x;
      camZ = z;
      floor = sampled.floor;
      camY = ty + d * sp;
    }
    camY = clamp(camY, floor + 0.7, floor + clearance - 0.35);
  } else {
    // Kamera zůstane nad terénem. U portálu respektuj výšku otevřeného zářezu.
    const ground = (x, z) => w.tunnelAt(x, z, Infinity)?.floor ?? w.heightAt(x, z);
    camY = Math.max(camY, ground(camX, camZ) + 0.7);
    for (let q = 1; q <= 3; q++) {
      const u = q / 4;
      const over = ground(f.x + (camX - f.x) * u, f.z + (camZ - f.z) * u) + 0.4 - (ty + (camY - ty) * u);
      if (over > 0) camY += over / u;
    }
    if (overhead) {
      const deck = w.deckAt(camX, camZ, Infinity);
      if (deck > ty && deck > ground(camX, camZ) + 1.5) camY = Math.min(camY, deck - 0.85);
    }
  }
  const rail = cameraRailFraction(w, f.x, ty - 0.18, f.z, camX, camY - 0.18, camZ);
  if (rail < 1) {
    const length = Math.hypot(camX - f.x, camY - ty, camZ - f.z);
    const fraction = Math.max(0, rail - 0.18 / length);
    camX = f.x + (camX - f.x) * fraction;
    camY = ty + (camY - ty) * fraction;
    camZ = f.z + (camZ - f.z) * fraction;
    game.camDist = Math.min(game.camDist, length * fraction);
  }
  cam.position.set(camX, camY, camZ);
  if (game.shake > 0.01) {
    cam.position.x += (effectsRandom() - 0.5) * game.shake * 0.5;
    cam.position.y += (effectsRandom() - 0.5) * game.shake * 0.5;
    game.shake *= Math.exp(-6 * dt);
  }
  _v.set(f.x + fx * 1.5, ty + 0.2, f.z + fz * 1.5);
  cam.lookAt(_v);
  if (pitch < orbitPitch) {
    const direction = _v.sub(cam.position);
    const elevation = Math.atan2(direction.y, Math.hypot(direction.x, direction.z));
    const fraction = (orbitPitch - pitch) / (orbitPitch + Math.PI / 2);
    cam.rotateX(fraction * (Math.PI / 2 - elevation));
  }
  const speed = Math.hypot(game.focus.vx || 0, game.focus.vz || 0);
  const fov = 60 + Math.min(14, speed * 0.3);
  if (Math.abs(cam.fov - fov) > 0.1) {
    cam.fov += (fov - cam.fov) * Math.min(1, dt * 3);
    cam.updateProjectionMatrix();
  }
  // Provoz a chodci při výběru místa vycházejí z kamery bez vizuálního otřesu.
  game.camInfo.x = camX;
  game.camInfo.z = camZ;
  game.camInfo.fx = fx;
  game.camInfo.fz = fz;
}
