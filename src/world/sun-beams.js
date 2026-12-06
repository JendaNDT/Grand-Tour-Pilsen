// Čisté sluneční paprsky v obrazovém prostoru: lámou se o věže, domy a stromy proti obloze
// a při jízdě nevrhají ostré pruhy přes karoserii auta (nečtou hrubou kaskádu stínů).
import { Color, RedFormat, Vector3, Vector4 } from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  float,
  getScreenPositionFromClip,
  isBackgroundDepth,
  rtt,
  screenCoordinate,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec4,
} from 'three/tsl';
import { clamp01 } from '../util/math.js';
import { env } from './materials.js';
import { cloudCover, weatherFog } from './weather-surfaces.js';

const STEPS = 16;

function smooth(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Určuje, zda je z adresy hry efekt povolen (vypne jej ?paprsky=0). */
export function sunBeamsAllowed(params) {
  return params?.get?.('paprsky') !== '0';
}

/**
 * Čistý výpočet síly slunečních paprsků podle natočení kamery ke slunci, jeho výšky,
 * noci, oblačnosti a mlhy. Nejsilnější jsou při nízkém ranním a podvečerním slunci.
 */
export function sunBeamStrength(viewDotSun, sunElevation, night, cloud = 0.41, fog = 0) {
  const facing = smooth(0.22, 0.86, viewDotSun);
  if (facing <= 0) return 0;
  const sunUp = smooth(0.005, 0.09, sunElevation) * (1 - clamp01(night));
  if (sunUp <= 0) return 0;
  // Zlatá hodina má výraznější paprsky, v poledne zůstanou jemné.
  const lowSun = 1 - 0.54 * smooth(0.14, 0.58, sunElevation);
  // Hustá zatažená obloha paprsky tlumí, mlha a opar je lehce zvýrazní.
  const overcast = 1 - 0.68 * clamp01((cloud - 0.68) / 0.32);
  const mist = 1 + 0.45 * clamp01(fog);
  return Math.min(0.62, 0.44 * facing * sunUp * lowSun * overcast * mist);
}

export class SunBeams {
  constructor(depth, camera, environment) {
    this.depth = depth;
    this.camera = camera;
    this.environment = environment;
    this.enabled = true;
    this.sunClip = uniform(new Vector4(0, 0, 1, 1));
    this.gain = uniform(0);
    this.tint = uniform(new Color(0xffdf9e));
    this._forward = new Vector3();
    this._anchor = new Vector3();
    this.visibility = rtt(this.sampleSky(), null, null, {
      format: RedFormat,
      depthBuffer: false,
      resolutionScale: 0.5,
      autoUpdate: false,
    });
  }

  update() {
    this.visibility.textureNeedsUpdate = false;
    if (!this.enabled || !this.environment) {
      this.gain.value = 0;
      return;
    }
    const cam = this.camera;
    const sunDir = this.environment.sunDir;
    cam.getWorldDirection(this._forward);
    const viewDotSun = this._forward.dot(sunDir);
    const fog = Math.max(env.morningFog.value, weatherFog.value);
    const strength = sunBeamStrength(viewDotSun, sunDir.y, env.night.value, cloudCover.value, fog);
    if (strength <= 0.0005) {
      this.gain.value = 0;
      return;
    }
    this._anchor.copy(cam.position).addScaledVector(sunDir, 1000);
    const clip = this.sunClip.value;
    clip.set(this._anchor.x, this._anchor.y, this._anchor.z, 1);
    clip.applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
    if (clip.w <= 0.001) {
      this.gain.value = 0;
      return;
    }
    this.gain.value = strength;
    this.visibility.textureNeedsUpdate = true;
    if (this.environment.skyColors?.sun) {
      this.tint.value.copy(this.environment.skyColors.sun.value);
    }
  }

  sampleSky() {
    return Fn(() => {
      const sunUV = getScreenPositionFromClip(this.sunClip).toVar();
      const coord = uv().toVar();
      const delta = sunUV.sub(coord).toVar();
      const dist = delta.length();
      // Měkký pokles se vzdáleností od slunce na obrazovce.
      const radial = smoothstep(0, 0.96, dist).oneMinus();
      // Prokládaný šum vyhladí 16 vzorků bez viditelných proužků.
      const jitter = screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715)).fract().mul(52.9829189).fract();
      const step = delta.mul(0.9 / STEPS).toVar();
      const sampleUV = coord.add(step.mul(jitter)).toVar();
      const acc = float(0).toVar();
      const weight = float(1).toVar();
      Loop(STEPS, () => {
        const inside = sampleUV.x
          .greaterThanEqual(0)
          .and(sampleUV.x.lessThanEqual(1), sampleUV.y.greaterThanEqual(0), sampleUV.y.lessThanEqual(1));
        If(inside, () => {
          const d = this.depth.sample(sampleUV).r;
          const sky = isBackgroundDepth(d).select(1, 0);
          acc.addAssign(sky.mul(weight));
        });
        sampleUV.addAssign(step);
        weight.mulAssign(0.9);
      });
      return vec4(acc.div(7.6).mul(radial), 0, 0, 1);
    })();
  }

  apply(image) {
    return Fn(() => {
      const out = image.rgb.toVar();
      If(this.gain.greaterThan(0.0005), () => {
        // Hranu střechy nebo stromu určuje původní hloubka i po zvětšení masky paprsků.
        const hereSky = isBackgroundDepth(this.depth.sample(uv()).r).select(0.45, 1);
        out.addAssign(this.tint.mul(this.visibility.r, this.gain, hereSky));
      });
      return vec4(out, image.a);
    })();
  }
}
