// Krátké kontaktní stíny v obrazovém prostoru: přitisknou kola aut, boty chodců,
// obrubníky a lavičky k zemi tam, kde kaskádová mapa stínů odsadí stín o několik centimetrů.
import { Vector2, Vector3, Vector4 } from 'three/webgpu';
import {
  Break,
  Fn,
  If,
  Loop,
  float,
  isBackgroundDepth,
  mix,
  screenCoordinate,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { clamp01 } from '../util/math.js';
import { env } from './materials.js';
import { cloudCover } from './weather-surfaces.js';

const STEPS = 8;

function smooth(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Určuje, zda jsou kontaktní stíny z adresy hry povolené (vypne ?efekty=0 nebo ?kontakty=0). */
export function contactShadowsAllowed(params) {
  return params?.get?.('efekty') !== '0' && params?.get?.('kontakty') !== '0';
}

/** Čistý výpočet síly kontaktních stínů podle výšky slunce, noci a oblačnosti. */
export function contactShadowStrength(sunElevation, night, cloud = 0.41) {
  const sunUp = smooth(0.03, 0.16, sunElevation) * (1 - clamp01(night));
  if (sunUp <= 0) return 0;
  const overcast = 1 - 0.35 * clamp01((cloud - 0.55) / 0.45);
  return 0.46 * sunUp * overcast;
}

export class ContactShadows {
  constructor(depth, camera, environment) {
    this.depth = depth;
    this.camera = camera;
    this.environment = environment;
    this.enabled = true;
    this.screenDirection = uniform(new Vector3());
    this.strength = uniform(0);
    this.depthCoefficients = uniform(new Vector2());
    this._clip = new Vector4();
  }

  update() {
    if (!this.enabled || !this.environment) {
      this.strength.value = 0;
      return;
    }
    const sunDir = this.environment.sunDir;
    const strength = contactShadowStrength(sunDir.y, env.night.value, cloudCover.value);
    this.strength.value = strength;
    if (strength <= 0.001) return;
    const inverse = this.camera.projectionMatrixInverse.elements;
    // U perspektivní kamery je převrácená vzdálenost lineární funkcí uložené hloubky.
    this.depthCoefficients.value.set(inverse[11], inverse[15]);
    const dir = this.screenDirection.value.copy(sunDir).transformDirection(this.camera.matrixWorldInverse);
    const clip = this._clip.set(dir.x, dir.y, dir.z, 0).applyMatrix4(this.camera.projectionMatrix);
    // Jeden metr ke slunci v homogenních souřadnicích textury (u·w, v·w, w).
    dir.set((clip.x + clip.w) * 0.5, (clip.w - clip.y) * 0.5, clip.w);
  }

  apply(image) {
    const depth = this.depth;
    const direction = this.screenDirection;
    const strength = this.strength;
    const coeff = this.depthCoefficients;
    const distanceAtDepth = (d) => d.mul(coeff.x).add(coeff.y).reciprocal();
    return Fn(() => {
      const out = image.rgb.toVar();
      If(strength.greaterThan(0.001), () => {
        const d0 = depth.sample(uv()).r.toVar();
        If(isBackgroundDepth(d0).not(), () => {
          const dist = distanceAtDepth(d0).toVar();
          const distFade = smoothstep(50, 24, dist).toVar();
          If(distFade.greaterThan(0.001), () => {
            const distT = smoothstep(4, 34, dist).toVar();
            const stepLen = mix(0.036, 0.092, distT).toVar();
            const bias = mix(0.024, 0.055, distT).toVar();
            const thickness = mix(0.26, 0.44, distT).toVar();
            const jitter = screenCoordinate.xy
              .dot(vec2(0.06711056, 0.00583715))
              .fract()
              .mul(52.9829189)
              .fract()
              .mul(0.55)
              .add(0.45);
            const occ = float(0).toVar();
            const step = direction.mul(stepLen).toVar();
            const ray = vec3(uv(), 1).mul(dist).add(step.mul(jitter)).toVar();
            Loop(STEPS, () => {
              // Okraje (0 až w) lze ověřit ještě před dělením a čtením textury.
              If(
                ray.z
                  .lessThanEqual(0.01)
                  .or(ray.x.lessThan(0), ray.y.lessThan(0), ray.x.greaterThan(ray.z), ray.y.greaterThan(ray.z)),
                () => {
                  Break();
                },
              );
              const sd = depth.sample(ray.xy.div(ray.z)).level(0).r.toVar();
              If(isBackgroundDepth(sd).not(), () => {
                const delta = ray.z.sub(distanceAtDepth(sd));
                const hit = smoothstep(bias, bias.add(0.038), delta).mul(
                  smoothstep(thickness, thickness.mul(0.32), delta),
                );
                occ.addAssign(hit);
                If(occ.greaterThanEqual(2.4), () => {
                  Break();
                });
              });
              ray.addAssign(step);
            });
            const softOcc = occ.div(2.4).clamp(0, 1);
            const shade = mix(1, float(1).sub(strength.mul(distFade)), softOcc);
            out.mulAssign(shade);
          });
        });
      });
      return vec4(out, image.a);
    })();
  }
}
