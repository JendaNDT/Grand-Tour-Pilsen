import { graphicAsset } from './graphic-asset.js';
import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  attribute,
  cameraPosition,
  float,
  mix,
  normalWorldGeometry,
  positionGeometry,
  positionLocal,
  positionWorld,
  renderGroup,
  smoothstep,
  struct,
  texture,
  transformNormalToView,
  uniform,
  uv,
  vertexColor,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { PARAMS, QUALITY } from '../config.js';
import { LEAF_EDGE, LEAF_SIZE, leafPattern } from './leaf-pattern.js';
import { SEASON_TINT, TREE_FRAME, TREE_PIVOT, TREE_TYPES, treeModel, treeSeason } from './tree-models.js';
import { snowColor, snowDepth } from './weather-surfaces.js';
import { env, makeSurfaceMaterial } from './materials.js';
import { SURFACE } from './material-table.js';
import { valueNoise } from './material-noise.js';

const season = uniform(1).setGroup(renderGroup),
  seasonTint = uniform(new THREE.Vector3(1, 1, 1)).setGroup(renderGroup);
const foliageFx = uniform(1).setGroup(renderGroup);
const foliage = attribute('foliage', 'float');
const winterOpacity = foliage.oneMinus();
let currentDay, assets;
/** Koruny z malovaného listí (E148); ?stromy=puvodni má plné trsy. */
const LEAFY = foliageEffectsAllowed();

/** Určuje, zda je z adresy hry vyžádán původní vzhled stromů bez prosvítání a chvění listoví. */
export function foliageEffectsAllowed(params = PARAMS) {
  return params?.get?.('stromy') !== 'puvodni';
}

export function setFoliageEffects(enabled) {
  foliageFx.value = enabled && foliageEffectsAllowed() ? 1 : 0;
}

export function getFoliageEffects() {
  return foliageFx.value > 0.5;
}

/** Deterministická botanická rozmanitost odstínu pro jednotlivé stromy (bez blikání a náhody). */
export function treeInstanceTint(rotation) {
  const shade = 0.8 + rotation * 0.36;
  const warmth = ((rotation * 7.13) % 1) - 0.5;
  return [
    shade * (0.94 + warmth * 0.22 + rotation * 0.14),
    shade * (1.0 + warmth * 0.06),
    shade * (0.86 - warmth * 0.14),
  ];
}

function applyLeafSeason(material) {
  const winter = season.value === 3;
  material.opacityNode = winter ? winterOpacity : null;
  // Přechod mezi nulou a kladnou hodnotou zároveň obnoví program materiálu.
  material.alphaTest = winter ? 0.5 : 0;
}

export function updateTreeSeason(day) {
  if (currentDay === day) return;
  currentDay = day;
  const value = treeSeason(day);
  season.value = value;
  seasonTint.value.fromArray(SEASON_TINT[value]);
  if (assets) applyLeafSeason(assets.deciduous);
}

function wind(point, height, leaf, shell) {
  // Poryvy větru se přelévají po krajině ve vlnách (~35 m), kmen se jen jemně kývá.
  const gustPhase = point.x.mul(0.045).add(point.z.mul(0.032), env.time.mul(0.95));
  const gust = gustPhase.sin().mul(0.62).add(gustPhase.mul(0.43).add(1.3).sin().mul(0.38));
  const crossPhase = point.x.mul(0.036).sub(point.z.mul(0.048)).add(env.time.mul(0.71));
  const bendScale = height
    .max(0)
    .pow2()
    .mul(mix(0.0022, 0.0033, foliageFx));
  const sway = vec3(gust, 0, crossPhase.sin().mul(0.55)).mul(bendScale);

  // Vnější trsy listí se v poryvech jemně chvějí, kmen a větve zůstávají pevné.
  const flutterPhase = point.x.mul(1.35).add(point.z.mul(1.15), point.y.mul(0.9), env.time.mul(3.35));
  const flutter = vec3(flutterPhase.sin(), flutterPhase.mul(1.37).cos().mul(0.42), flutterPhase.mul(0.83).cos()).mul(
    leaf,
    shell,
    foliageFx,
    0.052,
  );
  return sway.add(flutter);
}

const foliageSurface = struct({ albedo: 'vec3', normal: 'vec3' });

let leafMap;
/** Textura malovaného listí; kreslí se jednou při prvním stromu. */
function leafTexture() {
  if (leafMap) return leafMap;
  leafMap = new THREE.DataTexture(leafPattern(), LEAF_SIZE, LEAF_SIZE);
  leafMap.wrapS = leafMap.wrapT = THREE.RepeatWrapping;
  leafMap.magFilter = THREE.LinearFilter;
  leafMap.minFilter = THREE.LinearMipmapLinearFilter;
  leafMap.generateMipmaps = true;
  leafMap.anisotropy = 4;
  leafMap.needsUpdate = true;
  return leafMap;
}

/** Zda bod koruny zůstane (leafKept v leaf-pattern.js): u okraje větviček jen vrchní listy. */
function leafCoverage(leaves) {
  const corner = attribute('leafPattern', 'vec4').zw;
  const edge = corner.x.min(corner.y, corner.x.add(corner.y).oneMinus()).mul(-3).add(1);
  return leaves.g.greaterThan(smoothstep(LEAF_EDGE[0], LEAF_EDGE[1], edge));
}

function foliageNodes(leaf, shell, tint, backlightGain, seasonal, leaves) {
  const sample = Fn(() => {
    const base = seasonal ? vertexColor().rgb.mul(mix(vec3(1), tint, leaf)) : vertexColor().rgb;
    const dist = env.cam.sub(positionWorld).length();
    const nearLeaf = smoothstep(42, 115, dist).oneMinus().mul(leaf, foliageFx).toVar();
    const nearBark = smoothstep(18, 52, dist).oneMinus().mul(leaf.oneMinus(), foliageFx).toVar();
    const albedo = base.toVar();
    const normal = normalWorldGeometry.toVar();
    if (leaves) {
      // Malované listy (E148): mezery jsou tmavé, vrchní listy světlejší a každý natočený trochu jinak.
      const shade = leaves.r,
        height = leaves.g,
        hue = leaves.b;
      const light = shade.mul(1.02).add(0.5).mul(height.mul(0.42).add(0.62));
      const tone = vec3(hue.mul(0.2).add(0.92), hue.mul(0.05).add(0.98), hue.mul(-0.24).add(1.08)).mul(light);
      albedo.mulAssign(mix(vec3(1), tone, leaf));
      const tilt = vec3(hue.sub(0.5), shade.sub(0.5).mul(0.6), hue.mul(3.7).fract().sub(0.5));
      normal.addAssign(tilt.mul(leaf, nearLeaf, 0.62));
    }
    If(nearBark.greaterThan(0), () => {
      const bark = valueNoise(vec2(positionWorld.x.add(positionWorld.z).mul(8.5), positionWorld.y.mul(1.5)))
        .sub(0.5)
        .mul(0.28, nearBark)
        .add(1)
        .toVar();
      albedo.mulAssign(bark);
      normal.addAssign(vec3(bark.sub(1), 0, bark.sub(1).negate()).mul(nearBark, 0.55));
    });
    return foliageSurface(albedo, normal.normalize());
  })().toVar();

  const albedo = sample.get('albedo');

  const emissive = Fn(() => {
    const viewDir = env.cam.sub(positionWorld).normalize();
    const facing = viewDir.dot(env.sunDir.negate()).saturate().pow(3.6);
    const sunUp = smoothstep(0.02, 0.18, env.sunDir.y).mul(env.night.oneMinus());
    // Měkké prosvícení celého vnějšího okraje koruny bez ostrého světlého pruhu na hraně plošky.
    const softRim = normalWorldGeometry.dot(viewDir).abs().oneMinus().mul(0.32).add(0.68);
    const strength = facing.mul(sunUp, leaf, shell, softRim, foliageFx, backlightGain);
    return albedo.mul(vec3(1.02, 1.12, 0.18), strength);
  })();

  return {
    colorNode: vec4(snowColor(albedo), 1),
    normalNode: transformNormalToView(sample.get('normal')),
    emissiveNode: emissive,
  };
}

/** Modely a materiály blízkých stromů; leafy = koruny z malovaných větviček. */
function crownResources(leafy) {
  const shell = attribute('crownShell', 'float');
  const position = positionLocal.add(wind(positionLocal, positionGeometry.y, foliage, shell));
  const leaves = leafy ? texture(leafTexture(), attribute('leafPattern', 'vec4').xy) : null;
  const crown = leafy
    ? {
        maskNode: foliage.lessThan(0.5).or(leafCoverage(leaves)),
        // Stín koruny propouští sluneční skvrny mezi listy.
        maskShadowNode: foliage.lessThan(0.5).or(leafCoverage(leaves).and(leaves.g.greaterThan(0.3))),
      }
    : {};
  const green = makeSurfaceMaterial(SURFACE.grass, {
    positionNode: position,
    ...foliageNodes(foliage, shell, seasonTint, 0.28, false, leaves),
    ...crown,
  });
  const deciduous = makeSurfaceMaterial(SURFACE.grass, {
    positionNode: position,
    ...foliageNodes(foliage, shell, seasonTint, 0.44, true, leaves),
    ...crown,
    // Větvičkami je vidět na druhou stranu koruny.
    ...(leafy ? { side: THREE.DoubleSide } : {}),
  });
  applyLeafSeason(deciduous);
  return { leafy, geometries: TREE_TYPES.map((_, i) => treeModel(i, leafy)), green, deciduous };
}

function resources() {
  // Nízká předvolba má plné trsy bez průhledných okrajů, které slabé grafice zdržují kreslení.
  const leafy = LEAFY && QUALITY.treeDetail;
  if (assets?.leafy === leafy) return assets;
  if (assets) {
    // Přepnutí předvolby za běhu: dlaždice se starými stromy už jsou zrušené (applyQuality v chunks.js).
    for (const old of [...assets.geometries, assets.green, assets.deciduous]) old.dispose();
    return Object.assign(assets, crownResources(leafy));
  }
  const atlas = new THREE.Texture();
  graphicAsset('models/vegetation/stromy.png')
    .then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY' }))
    .then((bitmap) => {
      atlas.image = bitmap;
      atlas.flipY = false;
      atlas.needsUpdate = true;
      assets.ready = true;
    })
    .catch(() => {}); // Do načtení zůstávají v dálce jednoduché koruny.
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.minFilter = THREE.LinearMipMapLinearFilter;
  const root = attribute('treeRoot', 'vec4'),
    layout = attribute('treeLayout', 'vec3');
  const center = root.xyz.add(vec3(0, layout.y.mul(TREE_PIVOT), 0));
  const az = layout.x,
    cs = az.cos(),
    sn = az.sin();
  const dir = cameraPosition.sub(center);
  const local = vec3(dir.x.mul(cs).sub(dir.z.mul(sn)), dir.y.max(0), dir.x.mul(sn).add(dir.z.mul(cs)));
  const sum = local.abs().dot(vec3(1)).max(0.001);
  const frame = vec2(local.x.add(local.z), local.x.sub(local.z)).div(sum).add(1).mul(2).round().clamp(0, 4);
  // Rozložení horní poloviny osmistěnu je shodné s převodníkem atlasu.
  const encoded = frame.div(2).sub(1);
  const fx = encoded.x.add(encoded.y).mul(0.5),
    fz = encoded.x.sub(encoded.y).mul(0.5);
  const facing = vec3(fx, float(1).sub(fx.abs(), fz.abs()), fz).normalize();
  const right = facing.y.greaterThan(0.999).select(vec3(1, 0, 0), vec3(facing.z, 0, facing.x.negate()).normalize());
  const top = facing.cross(right);
  const offset = right.mul(positionGeometry.x).add(top.mul(positionGeometry.y)).mul(TREE_FRAME);
  const farGust = root.x.mul(0.045).add(root.z.mul(0.032), env.time.mul(0.95)).sin();
  const farSway = vec3(farGust, 0, farGust.mul(0.55)).mul(uv().y.pow2(), layout.y, foliageFx, 0.14);
  const point = center
    .add(
      vec3(
        offset.x.mul(cs).add(offset.z.mul(sn)).mul(root.w),
        offset.y.mul(layout.y),
        offset.z.mul(cs).sub(offset.x.mul(sn)).mul(root.w),
      ),
    )
    .add(farSway);
  const atlasCell = varying(vec2(layout.z.mul(5).add(frame.x), season.mul(5).add(frame.y)));
  const sample = texture(
    atlas,
    atlasCell
      .add(
        uv()
          .mul(63 / 64)
          .add(0.5 / 64),
      )
      .div(20),
  );
  const farBacklight = Fn(() => {
    const viewDir = env.cam.sub(positionWorld).normalize();
    const facingSun = viewDir.dot(env.sunDir.negate()).saturate().pow(3.2);
    const sunUp = smoothstep(0.02, 0.18, env.sunDir.y).mul(env.night.oneMinus());
    return sample.rgb.mul(vec3(1.24, 1.14, 0.54), facingSun.mul(sunUp, uv().y, foliageFx, 0.24));
  })();
  const far = makeSurfaceMaterial(SURFACE.grass, {
    positionNode: point,
    normalNode: transformNormalToView(vec3(0, 1, 0)),
    colorNode: vec4(mix(sample.rgb, vec3(0.78, 0.83, 0.87), snowDepth.mul(uv().y, 0.74)), sample.a),
    emissiveNode: farBacklight,
    alphaTest: 0.4,
    side: THREE.DoubleSide,
  });
  assets = { ready: false, far, ...crownResources(leafy) };
  return assets;
}

const dummy = new THREE.Object3D();
const color = new THREE.Color();
/** Vzdálenost, do které se strom kreslí plným modelem (m). */
export const NEAR_TREE = 150;
/** Výběr podle prostorové vzdálenosti včetně výšky kamery (E114); ?lodStromu=0 ho vypne. */
export const TREE_LOD_HEIGHT = PARAMS.get('lodStromu') !== '0';

/** Šířka pásu kolem NEAR_TREE (m), v němž se stromy mění z plného modelu na siluetu jeden po druhém. */
export const NEAR_BAND = 30;

/**
 * Stálé číslo −0,5 až 0,5 podle polohy stromu. Posouvá mez jeho přechodu o až ± NEAR_BAND / 2,
 * takže se stromy nepřepnou všechny na jediné hranici a přechod není vidět jako kruh.
 */
export function treeSpread(x, z) {
  const hash = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return hash - Math.floor(hash) - 0.5;
}

/**
 * Zda strom kreslit plným modelem: kamera je od něj vodorovně dx, dz a dy výš (m). Výška se
 * započítá jen nad stromem a jen s useHeight (E114); bez ní platí vodorovná vzdálenost. spread
 * (treeSpread) posouvá hranici přechodu stromu; bez něj leží přesně na NEAR_TREE.
 */
export function nearTree(dx, dz, dy = 0, useHeight = true, spread = 0) {
  const up = useHeight ? Math.max(0, dy) : 0;
  const limit = NEAR_TREE + spread * NEAR_BAND;
  return dx * dx + dz * dz + up * up <= limit * limit;
}

export function vegetationBatch(rows) {
  if (!rows.length) return null;
  const shared = resources(),
    counts = [0, 0, 0, 0],
    bounds = new THREE.Box3(),
    pt = new THREE.Vector3();
  for (const tree of rows) {
    counts[tree.type]++;
    bounds.expandByPoint(pt.set(tree.x, tree.y, tree.z));
  }
  bounds.expandByScalar(18);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const near = counts.map((count, type) => {
    if (!count) return null;
    const m = new THREE.InstancedMesh(shared.geometries[type], type === 1 ? shared.green : shared.deciduous, count);
    m.castShadow = true;
    m.boundingSphere = sphere;
    return m;
  });
  const plane = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(plane.index);
  for (const [name, attr] of Object.entries(plane.attributes)) geometry.setAttribute(name, attr);
  plane.dispose();
  const roots = new THREE.InstancedBufferAttribute(new Float32Array(rows.length * 4), 4);
  const layout = new THREE.InstancedBufferAttribute(new Float32Array(rows.length * 3), 3);
  geometry.setAttribute('treeRoot', roots);
  geometry.setAttribute('treeLayout', layout);
  geometry.boundingSphere = sphere;
  const far = new THREE.Mesh(geometry, shared.far);
  const meshes = [...near.filter(Boolean), far];
  let lastX = Infinity,
    lastZ = Infinity,
    lastY = NaN,
    zone,
    hadAtlas;
  // y = výška kamery (E114); bez ní se strom vybírá jen podle vodorovné vzdálenosti.
  function update(x, z, tileDistance, y) {
    const band = tileDistance > 332 ? 'far' : tileDistance < 24 ? 'center' : 'border';
    const height = TREE_LOD_HEIGHT && Number.isFinite(y) ? y : NaN;
    const moved =
      Math.hypot(x - lastX, z - lastZ) >= 6 ||
      Number.isNaN(height) !== Number.isNaN(lastY) ||
      Math.abs(height - lastY) >= 6;
    if (hadAtlas === shared.ready && zone === band && (band === 'far' || !moved)) return;
    lastX = x;
    lastZ = z;
    lastY = height;
    zone = band;
    hadAtlas = shared.ready;
    for (const m of near) if (m) m.count = 0;
    let n = 0;
    for (const t of rows) {
      // Výška podle měření (E113), jinak podle velikosti a náhodného pootočení.
      const sy = t.sy ?? t.size * (0.9 + t.rotation * 0.3),
        angle = t.rotation * 2 * Math.PI;
      t.spread ??= treeSpread(t.x, t.z);
      if (
        shared.ready &&
        (band === 'far' || !nearTree(t.x - x, t.z - z, height - t.y, !Number.isNaN(height), t.spread))
      ) {
        roots.setXYZW(n, t.x, t.y, t.z, t.size);
        layout.setXYZ(n++, angle, sy, t.type);
      } else {
        const m = near[t.type],
          i = m.count++;
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.y = angle;
        dummy.scale.set(t.size, sy, t.size);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
        const [r, g, b] = treeInstanceTint(t.rotation);
        m.setColorAt(i, color.setRGB(r, g, b));
      }
    }
    geometry.instanceCount = n;
    far.visible = n > 0;
    roots.needsUpdate = layout.needsUpdate = true;
    for (const m of near)
      if (m) {
        m.visible = m.count > 0;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
  }
  return {
    meshes,
    update,
    dispose() {
      for (const m of near) m?.dispose();
      geometry.dispose();
    },
  };
}
