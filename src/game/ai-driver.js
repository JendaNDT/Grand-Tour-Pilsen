import { clamp, clamp01 } from '../util/math.js';

export const AI_STOP_DECELERATION = 3;

// Vzorek trasy leží před středem auta. Úhel kol počítáme od zadní nápravy.
export function driveRoute(car, pointAt, speedLimit, stopGap, previous, dt, cornerGrip = 1) {
  const speed = Math.max(0, car.speed);
  const look = 2.5 + Math.min(7, speed * 0.45);
  const point = pointAt(look);
  const dx = point.x - car.x,
    dz = point.z - car.z;
  const sin = Math.sin(car.yaw),
    cos = Math.cos(car.yaw);
  // V oblouku se střed vozu pohybuje šikmo vůči karoserii i bez smyku.
  // Řízení koriguje jen rychlost napříč trasou, například při sklouznutí na svahu.
  const here = pointAt(0);
  const sideSpeed = (car.vx || 0) * (here.tz ?? cos) - (car.vz || 0) * (here.tx ?? sin);
  const across = dx * cos - dz * sin - 0.45 * sideSpeed;
  const wheelbase = car.type.len * 0.64;
  const along = dx * sin + dz * cos + wheelbase / 2;
  const curvature = (2 * across) / Math.max(0.1, along * along + across * across);
  const steer = clamp(-Math.atan(wheelbase * curvature) / 0.62, -1, 1);

  const room = Math.max(0, stopGap - 0.55);
  // Když už nárazník stojí před čárou v požadované vzdálenosti, drž brzdu.
  // Opakované přidávání po centimetrech na svahu rozkývá podvozek.
  const atLine = stopGap <= 0.95 && Math.abs(car.speed) < 0.55;
  const targetSpeed = atLine
    ? 0
    : Math.max(
        0,
        Math.min(
          speedLimit,
          Math.sqrt((3.4 * Math.min(1, cornerGrip)) / Math.max(0.001, Math.abs(curvature))),
          Math.sqrt(2 * AI_STOP_DECELERATION * room),
          1.8 * room,
        ),
      );
  const error = targetSpeed - car.speed;
  const derivative = previous && dt > 0 ? (error - previous.error) / dt : 0;
  const integral = targetSpeed < 0.12 ? 0 : clamp((previous?.integral ?? 0) + error * dt, -1, 1);
  const stopping = Number.isFinite(room) && targetSpeed < speedLimit;
  const deceleration = stopping ? Math.min(AI_STOP_DECELERATION, 1.8 * speed) : 0;
  // V brzdné dráze přidáme sílu potřebnou k udržení auta na sjezdu.
  const slope = Math.max(0, Math.sin(car.pitch ?? 0));
  const brakingForLine = room <= (speed * speed) / (2 * AI_STOP_DECELERATION) + car.type.len;
  // Při jízdě ustálenou rychlostí po prudkém svahu působí gravitace i daleko od stopčáry.
  const approachingLimit = slope >= 0.1 ? clamp01((speed - targetSpeed + 0.35) / 0.7) : 0;
  const downhill = 9.81 * slope * (brakingForLine ? 1 : approachingLimit);
  const effort = -deceleration - downhill + 1.6 * error + 0.45 * integral + 0.12 * clamp(derivative, -10, 10);
  const hold = atLine || (targetSpeed < 0.12 && speed < 0.18);
  return {
    targetSpeed,
    steer,
    throttle: hold ? 0 : clamp01(effort / 3.5),
    brake: hold ? 1 : clamp01(-effort / 8),
    integral,
    error,
  };
}
