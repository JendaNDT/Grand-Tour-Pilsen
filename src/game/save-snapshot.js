import { formatDay } from './clock.js';
import { serializeMapLayers } from './map-layers.js';
import { readMapStyle } from './map-aerial.js';

export function safeSavePosition(world, focus) {
  const tube = world.tunnelAt(focus.x, focus.z, focus.y);
  return tube?.inside
    ? tube.tunnel.portals
        .map((p) => p.outside)
        .reduce((a, b) => (Math.hypot(a.x - focus.x, a.z - focus.z) < Math.hypot(b.x - focus.x, b.z - focus.z) ? a : b))
    : focus;
}

export function buildSave({
  money,
  day,
  hour,
  clockVisible,
  followsPrague,
  freeLook,
  cameraViews,
  cameraOcclusionEnabled,
  cameraLook,
  mapLayers,
  mapStyle,
  explored,
  soundEnabled,
  spatialSound,
  soundVolumes,
  orthophotoEnabled,
  flareEnabled,
  motionEnabled,
  foliageFxEnabled,
  sunBeamsEnabled,
  atmosphereFxEnabled,
  fullscreenEnabled,
  weatherMode,
  weatherModeV,
  particlesEnabled,
  fallsEnabled,
  graphics,
  steering,
  heliAssist,
  mode,
  focus: f,
  owned,
  wanted,
  pursuitOffence,
  stats,
  safe,
  cabin,
  landmarks,
  garage,
  job,
  shift,
  activity,
  bikeShare,
  changes,
}) {
  const relocated = Boolean(safe && (safe.x !== f.x || safe.z !== f.z));
  return {
    v: 2,
    money,
    date: formatDay(day),
    hour,
    clockVisible,
    clockMode: followsPrague ? 'prague' : 'manual',
    freeLook,
    cameraOcclusionEnabled,
    ...(cameraViews && { cameraViews: { ...cameraViews } }),
    ...(cameraLook && { cameraLook: { ...cameraLook } }),
    ...(mapLayers && { mapLayers: serializeMapLayers(mapLayers) }),
    ...(mapStyle && { mapStyle: readMapStyle(mapStyle) }),
    ...(explored && { explored }),
    soundEnabled,
    spatialSound,
    soundVolumes,
    orthophotoEnabled,
    flareEnabled,
    motionEnabled,
    foliageFxEnabled,
    sunBeamsEnabled,
    atmosphereFxEnabled,
    fullscreenEnabled,
    weatherMode,
    weatherModeV,
    particlesEnabled,
    fallsEnabled,
    graphics,
    steering,
    heliAssist,
    car:
      mode === 'car'
        ? {
            model: f.typeId,
            color: f.color,
            x: relocated ? safe.x : f.x,
            z: relocated ? safe.z : f.z,
            y: relocated && Number.isFinite(safe.y) ? safe.y : f.y,
            yaw: relocated && Number.isFinite(safe.yaw) ? safe.yaw : f.yaw,
            health: f.health,
            dirt: f.dirt,
            owned,
          }
        : null,
    pursuit: wanted && pursuitOffence ? { stars: wanted, ...pursuitOffence } : null,
    stats,
    x: cabin ? safe.x : Math.round(safe.x),
    z: cabin ? safe.z : Math.round(safe.z),
    found: landmarks.filter((l) => l.found).map((l) => l.name),
    garage,
    job,
    shift,
    activity,
    bikeShare,
    ...changes,
  };
}
