import { snowColor } from './weather-surfaces.js';
import { puddleNode } from './puddles.js';
import {
  attribute,
  float,
  Fn,
  If,
  mix,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  struct,
  transformNormalToView,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { hash21, valueNoise } from './material-noise.js';
import { detailFadeRange } from './image-quality.js';
import { pavingSample } from './paving.js';
import { PAVING_FAR, PAVING_LAYER } from './paving-layers.js';

// Buňky zrna v metrech; druhé pole je původní mizení pro ?obraz=puvodni (hrubé zrno tam nebylo).
export const STONE_FADE = detailFadeRange(1 / 32, [0.018, 0.1]);
export const COARSE_FADE = detailFadeRange(1 / 8, [-2, -1]);
export const SLOT_FADE = detailFadeRange(1 / 13, [0.018, 0.1]);

const sampleType = struct({ gain: 'vec3', roughness: 'float', normal: 'vec3', snow: 'float' });

/**
 * paving: pěší zóny (vrstva roadLayout.x < 0) dostanou žulové kostky z atlasu dlažby (E107).
 * Leží ve stejné síti jako asfalt, takže nepřibude vykreslovací volání.
 */
export function asphaltNodes(color, wet, camera, paving = false) {
  const uv = attribute('roadMeters', 'vec2');
  const layout = attribute('roadLayout', 'vec3');
  const sample = Fn(() => {
    const p = positionWorld.xz.toVar(),
      distance = camera.sub(positionWorld).length();
    const near = smoothstep(34, 90, distance).oneMinus().mul(layout.z.greaterThan(0).toFloat()).toVar();
    const lane = layout.x.max(0.5),
      width = layout.y.abs();
    const cross = uv.y.add(width).div(lane).fract().sub(0.5).abs().mul(lane);
    const track = smoothstep(0.12, 0.42, cross.sub(lane.mul(0.24)).abs())
      .oneMinus()
      .mul(layout.z)
      .toVar();
    // Opakované metry podél osy drží spáry oprav i mříže na místě na hranicích dlaždic.
    const cell = vec2(uv.x.div(9), uv.y.add(width).div(lane));
    const seed = hash21(cell.floor());
    const rect = cell.fract().sub(0.5).abs();
    const patch = smoothstep(0.23, 0.27, rect.x)
      .oneMinus()
      .mul(smoothstep(0.33, 0.37, rect.y).oneMinus(), smoothstep(float(0.95).sub(layout.z.mul(0.22)), 1, seed))
      .toVar();
    const curb = width.sub(uv.y.abs()).sub(0.29).abs();
    const end = uv.x.add(7).mod(31).sub(15.5).abs();
    const grate = smoothstep(0.18, 0.22, curb)
      .oneMinus()
      .mul(smoothstep(0.36, 0.4, end).oneMinus(), layout.y.greaterThan(0).toFloat())
      .toVar();
    const px = p.x.fwidth().max(p.y.fwidth());
    // Jemné zrno (buňka 3 cm) mizí dřív, než jeho buňka zabere méně než dva pixely, jinak za jízdy bliká.
    // Hrubší zrno (buňka 12,5 cm) drží strukturu asfaltu dál od kamery.
    const fine = smoothstep(...STONE_FADE, px)
      .oneMinus()
      .toVar();
    const coarse = smoothstep(...COARSE_FADE, px)
      .oneMinus()
      .mul(fine.oneMinus(), 0.6)
      .toVar();
    const stone = valueNoise(p.mod(32).mul(32))
      .sub(0.5)
      .mul(fine)
      .add(
        valueNoise(p.mod(32).mul(8).add(vec2(1.7, 3.1)))
          .sub(0.5)
          .mul(coarse),
      )
      .toVar();
    const relief = vec2(0).toVar();
    const pores = valueNoise(p.mod(32).mul(32).add(vec2(4.3, 8.7)))
      .sub(0.5)
      .mul(fine)
      .add(
        valueNoise(p.mod(32).mul(8).add(vec2(6.1, 2.3)))
          .sub(0.5)
          .mul(coarse),
      );
    if (paving) {
      // Skutečná kresba kameniva z fotografie asfaltu (E148). Druhé, pootočené a větší čtení rozbije
      // opakování; do dálky ho zjemní mipmapy, takže za jízdy nebliká.
      const turned = vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8)));
      const close = pavingSample(PAVING_LAYER.asfalt, p),
        wide = pavingSample(PAVING_LAYER.asfalt, turned.mul(0.31));
      stone.assign(close.tint.g.mul(2).sub(1).mul(1.7).add(wide.tint.g.mul(2).sub(1).mul(0.75)));
      relief.assign(close.normal.mul(0.55));
    }
    const slots = smoothstep(0.32, 0.56, uv.x.mul(13).fract()).mul(smoothstep(...SLOT_FADE, px).oneMinus());
    const dry = float(1).add(stone.mul(0.32), track.mul(-0.16), patch.mul(-0.21));
    const gain = vec3(
      mix(1, dry.mul(mix(1, 0.77, wet)), near).mul(mix(1, float(0.52).sub(slots.mul(0.28)), grate.mul(near))),
    ).toVar();
    const rough = float(0.94).add(stone.mul(0.1), track.mul(-0.18), patch.mul(-0.12));
    const pool = puddleNode(p, wet, normalWorldGeometry.y).mul(near);
    const roughness = mix(mix(0.96, mix(rough, rough.mul(0.4), wet), near), 0.09, pool).toVar();
    if (paving) {
      If(layout.x.lessThan(0).and(distance.lessThan(PAVING_FAR)), () => {
        // Pěší zóna: kostky v řadách podél ulice; mokré ztmavnou a lesknou se jako mokrý asfalt.
        gain.assign(
          pavingSample(PAVING_LAYER.kostky, uv)
            .tint.mul(2)
            .mul(mix(1, 0.78, wet)),
        );
        roughness.assign(mix(0.82, 0.32, wet));
      });
    }
    const bump = near.mul(float(1).sub(track.mul(0.44)), float(1).sub(wet.mul(0.55)));
    const normal = (
      paving ? vec3(relief.x.mul(bump), 1, relief.y.mul(bump)) : vec3(stone.mul(bump, 0.26), 1, pores.mul(bump, 0.26))
    ).normalize();
    return sampleType(gain.mul(float(1).sub(pool.mul(0.16))), roughness, normal, track.mul(-0.85).add(1));
  })();
  return {
    colorNode: vec4(snowColor(color.rgb.mul(sample.get('gain')), sample.get('snow')), 1),
    roughnessNode: sample.get('roughness'),
    normalNode: transformNormalToView(sample.get('normal')),
  };
}
