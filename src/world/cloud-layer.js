import { Color, HalfFloatType, Matrix4, NodeMaterial, QuadMesh, RenderTarget, Vector2, Vector3 } from 'three/webgpu';
import {
  Break,
  Fn,
  If,
  Loop,
  float,
  positionWorld,
  getScreenPositionFromClip,
  getViewPosition,
  mix,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { clamp01 } from '../util/math.js';
import { valueNoise } from './material-noise.js';
import { cloudCover } from './weather-surfaces.js';
import { env } from './materials.js';

function hg(cosTheta, g) {
  const g2 = g * g;
  return (1 - g2) / (4 * Math.PI * Math.pow(Math.max(0.05, 1 + g2 - 2 * g * cosTheta), 1.5));
}

/** Dvousložková fázová funkce Henyey–Greenstein pro jasný okraj mraků proti slunci. */
export function cloudPhase(cosTheta) {
  const c = Math.max(-1, Math.min(1, cosTheta));
  return Math.min(2.8, (0.55 * hg(c, 0.7) + 0.45 * hg(c, 0.22)) * 4 * Math.PI);
}

/** Čistý výpočet přímého slunečního osvětlení kroku v objemovém mraku (pro testy v Node). */
export function cloudStepLight(sunDensity, level, cosTheta, night) {
  const transmit = Math.exp(-Math.max(0, sunDensity) * 2.5);
  const powder = 1 - 0.38 * Math.exp(-Math.max(0, sunDensity) * 3.6);
  const phase = cloudPhase(cosTheta);
  const direct = transmit * powder * (0.36 + 0.56 * phase) * (1 - clamp01(night));
  const ambient = 0.22 + 0.66 * clamp01(level);
  return { direct, ambient };
}

function footprint(xz) {
  return xz.mul(0.00094).add(vec2(env.time.mul(0.0009), env.time.mul(0.00034)));
}
function broadDensity(xz) {
  const p = footprint(xz);
  return valueNoise(p)
    .mul(0.68)
    .add(valueNoise(p.mul(2.17).add(17)).mul(0.32));
}

function cloudDensityAt(at) {
  const level = at.y.sub(680).div(440);
  // Plošší spodek a nadýchanější vrcholky kupovitých oblaků.
  const profile = smoothstep(0, 0.16, level).mul(smoothstep(0.64, 1, level).oneMinus());
  const detail = valueNoise(footprint(at.xz).mul(5.1).add(at.y.mul(0.004)));
  const wisp = valueNoise(footprint(at.xz).mul(11.3).sub(at.y.mul(0.007)));
  return broadDensity(at.xz).add(detail.mul(0.18), wisp.mul(0.06), cloudCover.mul(0.59)).sub(0.81).max(0).mul(profile);
}

export function cloudShadow(shadow, enabled) {
  return Fn(() => {
    const direct = shadow.toVar();
    If(enabled.and(cloudCover.greaterThan(0.12), env.sunDir.y.greaterThan(0.025)), () => {
      const p = cloudShadowPosition();
      const mask = smoothstep(0.45, 0.67, broadDensity(p).add(cloudCover.sub(0.45).mul(0.6)));
      direct.mulAssign(mask.mul(-0.35).add(1));
    });
    return direct;
  })();
}
function cloudShadowPosition() {
  return positionWorld.xz.add(env.sunDir.xz.mul(float(880).sub(positionWorld.y).div(env.sunDir.y.max(0.11))));
}

function hgNode(cosTheta, g) {
  const g2 = g * g;
  return float(1 - g2).div(
    float(1 + g2)
      .sub(cosTheta.mul(2 * g))
      .max(0.05)
      .pow(1.5),
  );
}

export class CloudLayer {
  constructor(renderer, skyColors = null) {
    this.renderer = renderer;
    this.enabled = uniform(true, 'bool');
    this.targets = [0, 1].map(() => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }));
    this.targetIndex = 0;
    this.previous = texture(this.targets[1].texture);
    this.image = texture(this.targets[0].texture);
    this.inverse = uniform(new Matrix4());
    this.world = uniform(new Matrix4());
    this.oldClip = uniform(new Matrix4());
    this.previousVP = new Matrix4();
    this.eye = uniform(new Vector3());
    this.weight = uniform(0);
    this.jitter = uniform(0);
    this.size = new Vector2();
    this.frame = 0;
    this.valid = false;
    this.lastTime = 0;
    const sunColor = skyColors?.sun ?? uniform(new Color(0xfff4e0));
    const cloudColor = skyColors?.cloud ?? uniform(new Color(0xffffff));
    const shadeColor = skyColors?.shade ?? uniform(new Color(0xaab6c6));
    const mat = new NodeMaterial();
    mat.depthTest = false;
    mat.depthWrite = false;
    // Čtvrtý kanál nese krytí oblaků i u neprůhledného výpočetního průchodu.
    mat.fragmentNode = Fn(() => {
      const ray = this.world
        .mul(vec4(getViewPosition(uv(), 0.5, this.inverse).normalize(), 0))
        .xyz.normalize()
        .toVar();
      const result = vec4(0).toVar();
      If(ray.y.greaterThan(0.03), () => {
        const rise = ray.y.max(0.03);
        const entry = float(680).sub(this.eye.y).div(rise).max(0).toVar();
        const end = float(1120).sub(this.eye.y).div(rise).max(0);
        const stride = end.sub(entry).div(10).toVar();
        const cosTheta = ray.dot(env.sunDir).clamp(-1, 1).toVar();
        const phase = hgNode(cosTheta, 0.7).mul(0.55).add(hgNode(cosTheta, 0.22).mul(0.45)).min(2.8).toVar();
        const dayFactor = env.night
          .oneMinus()
          .mul(smoothstep(-0.08, 0.08, env.sunDir.y))
          .toVar();
        const sunStep = env.sunDir.mul(135).toVar();
        const transmittance = float(1).toVar(),
          lit = vec3(0).toVar();
        Loop(10, ({ i }) => {
          const at = this.eye.add(ray.mul(entry.add(stride.mul(float(i).add(this.jitter))))).toVar();
          const density = cloudDensityAt(at).toVar();
          If(density.greaterThan(0.0015), () => {
            const level = at.y.sub(680).div(440).clamp(0, 1);
            const opacity = density.mul(stride, -0.019).exp().oneMinus();
            const visible = transmittance.mul(opacity);
            // Druhý odběr směrem ke slunci dává plastické vlastní zastínění a zářící okraje.
            const sunDensity = cloudDensityAt(at.add(sunStep)).mul(2.15).add(density.mul(1.05));
            const sunTransmit = sunDensity.mul(-2.5).exp();
            const powder = sunDensity.mul(-3.6).exp().mul(-0.38).add(1);
            const ambient = mix(shadeColor.mul(0.76), cloudColor, level.mul(0.72).add(0.16));
            const direct = sunColor.mul(sunTransmit.mul(powder, phase.mul(0.56).add(0.36), dayFactor));
            lit.addAssign(visible.mul(ambient.add(direct)));
            transmittance.mulAssign(opacity.oneMinus());
            // Další vrstvy mohou zakrýt už jen méně než jedno procento pozadí.
            If(transmittance.lessThan(0.01), () => {
              Break();
            });
          });
        });
        const alpha = transmittance.oneMinus().toVar();
        const rawColor = lit.div(alpha.max(0.001));
        const horizonBlend = smoothstep(0.03, 0.16, rise);
        // U obzoru se barva oblaků jemně propojí se vzdušnou perspektivou.
        const cloudFinal = mix(env.sky, rawColor, horizonBlend.mul(0.75).add(0.25));
        result.assign(vec4(cloudFinal, alpha.mul(horizonBlend)));
        const anchor = this.eye.add(ray.mul(entry.add(stride.mul(4))));
        const clip = this.oldClip.mul(vec4(anchor, 1));
        const coord = getScreenPositionFromClip(clip);
        If(
          this.weight
            .greaterThan(0)
            .and(
              clip.w.greaterThan(0),
              coord.x.greaterThan(0),
              coord.y.greaterThan(0),
              coord.x.lessThan(1),
              coord.y.lessThan(1),
            ),
          () => {
            result.assign(mix(result, this.previous.sample(coord).level(0), this.weight));
          },
        );
      });
      return result;
    })();
    this.quad = new QuadMesh(mat);
  }

  render(camera) {
    if (!this.enabled.value) {
      this.valid = false;
      return;
    }
    const r = this.renderer;
    r.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.ceil(this.size.x / 4)),
      h = Math.max(1, Math.ceil(this.size.y / 4));
    if (this.targets[0].width !== w || this.targets[0].height !== h) {
      for (const target of this.targets) target.setSize(w, h);
      this.valid = false;
    }
    camera.updateMatrixWorld();
    this.weight.value =
      this.valid &&
      this.eye.value.distanceToSquared(camera.position) < 2500 &&
      Math.abs(env.time.value - this.lastTime) < 3
        ? 0.77
        : 0;
    this.lastTime = env.time.value;
    this.jitter.value = (++this.frame * 0.618034) % 1;
    this.oldClip.value.copy(this.previousVP);
    this.previousVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.inverse.value.copy(camera.projectionMatrixInverse);
    this.world.value.copy(camera.matrixWorld);
    this.eye.value.copy(camera.position);
    const target = this.targets[this.targetIndex];
    this.previous.value = this.targets[1 - this.targetIndex].texture;
    const oldTarget = r.getRenderTarget();
    try {
      r.setRenderTarget(target);
      this.quad.render(r);
    } finally {
      r.setRenderTarget(oldTarget);
    }
    this.image.value = target.texture;
    this.targetIndex = 1 - this.targetIndex;
    this.valid = true;
  }

  dispose() {
    for (const target of this.targets) target.dispose();
    this.quad.material.dispose();
  }
}
