import {
  Break,
  Fn,
  If,
  Loop,
  float,
  getScreenPosition,
  getViewPosition,
  isBackgroundDepth,
  mix,
  perspectiveDepthToViewZ,
  reference,
  reflect,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';

const REACH = 85;
const STEPS = 24;

// Paprsek vychází jen z viditelné hladiny ve stejném snímku. Překážku hledá v hloubce scény.
export function waterReflection(color, depth, normal, mask, camera) {
  const proj = uniform(camera.projectionMatrix);
  const inverse = uniform(camera.projectionMatrixInverse);
  const near = reference('near', 'float', camera);
  const far = reference('far', 'float', camera);
  return Fn(() => {
    const light = vec3(0).toVar();
    If(mask.greaterThan(0), () => {
      const start = getViewPosition(uv(), depth.r, inverse).toVar();
      const incident = start.normalize().toVar();
      const direction = reflect(incident, normal.rgb.normalize()).toVar();
      const reach = float(REACH).toVar();
      If(direction.z.greaterThan(0.0001), () => {
        reach.assign(reach.min(near.negate().sub(start.z).div(direction.z)));
      });
      const end = start.add(direction.mul(reach)).toVar();
      const delta = getScreenPosition(end, proj).sub(uv()).toVar();
      const edge = delta.greaterThan(vec2(0)).select(uv().oneMinus(), uv());
      const limit = edge.div(delta.abs().max(0.000001)).toVar();
      const span = limit.x.min(limit.y).min(1).toVar();
      const sceneZ = (at) => perspectiveDepthToViewZ(depth.sample(at).level(0).r, near, far);
      // V obrazových souřadnicích se podél paprsku mění lineárně převrácená hloubka.
      const rayZ = (t) => mix(start.z.reciprocal(), end.z.reciprocal(), t).reciprocal();
      const previous = float(0).toVar();
      Loop(STEPS, ({ i }) => {
        // Kratší kroky u výchozího bodu zachytí i blízké mostní pilíře.
        const fraction = float(i).add(1).div(STEPS);
        const t = fraction.mul(fraction, span).toVar();
        const at = uv().add(delta.mul(t)).toVar();
        If(rayZ(t).lessThan(sceneZ(at)), () => {
          // Půlením posledního kroku dohledáme průsečík u siluety odráženého objektu.
          const low = previous.toVar(),
            high = t.toVar();
          Loop(3, () => {
            const mid = low.add(high).mul(0.5).toVar();
            If(rayZ(mid).lessThan(sceneZ(uv().add(delta.mul(mid)))), () => {
              high.assign(mid);
            }).Else(() => {
              low.assign(mid);
            });
          });
          const hit = uv().add(delta.mul(high)).toVar();
          const d = depth.sample(hit).level(0).r.toVar();
          const difference = perspectiveDepthToViewZ(d, near, far).sub(rayZ(high));
          If(
            isBackgroundDepth(d)
              .not()
              .and(difference.lessThan(0.8), direction.dot(normal.sample(hit).level(0).rgb).lessThan(0)),
            () => {
              const distance = getViewPosition(hit, d, inverse).sub(start).length();
              const weight = distance.div(REACH).oneMinus().clamp().pow2().mul(incident.dot(direction).add(1).mul(0.5));
              light.assign(color.sample(hit).level(0).rgb.mul(weight, 0.55, mask));
              Break();
            },
          );
        });
        previous.assign(t);
      });
    });
    return light;
  })();
}
