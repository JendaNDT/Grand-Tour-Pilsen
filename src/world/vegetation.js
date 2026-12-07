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
import { PARAMS } from '../config.js';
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

function foliageNodes(leaf, shell, tint, backlightGain, seasonal) {
  const sample = Fn(() => {
    const base = seasonal ? vertexColor().rgb.mul(mix(vec3(1), tint, leaf)) : vertexColor().rgb;
    const dist = env.cam.sub(positionWorld).length();
    const nearLeaf = smoothstep(42, 115, dist).oneMinus().mul(leaf, foliageFx).toVar();
    const nearBark = smoothstep(18, 52, dist).oneMinus().mul(leaf.oneMinus(), foliageFx).toVar();
    const albedo = base.toVar();
    const normal = normalWorldGeometry.toVar();
    // Listí a kůra mají různý dosah detailu. Za jeho hranicí už šum povrch nezmění.
    If(nearLeaf.greaterThan(0), () => {
      const coarse = valueNoise(positionWorld.xz.mul(0.95).add(positionWorld.y.mul(0.62)))
        .sub(0.5)
        .toVar();
      const fine = valueNoise(positionWorld.xz.mul(2.45).sub(positionWorld.y.mul(1.35)))
        .sub(0.5)
        .toVar();
      const leafMix = coarse.mul(0.68).add(fine.mul(0.32)).toVar();
      const leafGain = leafMix.mul(0.34, nearLeaf).add(1);
      const leafWarmth = vec3(
        leafMix.mul(0.14, nearLeaf).add(1),
        leafMix.mul(0.06, nearLeaf).add(1),
        leafMix.mul(-0.14, nearLeaf).add(1),
      );
      albedo.assign(albedo.mul(leafGain, leafWarmth));
      normal.addAssign(vec3(coarse, fine.mul(0.75), coarse.sub(fine)).mul(nearLeaf, 0.36));
    });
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

function resources() {
  if (assets) return assets;
  const shell = attribute('crownShell', 'float');
  const position = positionLocal.add(wind(positionLocal, positionGeometry.y, foliage, shell));
  const green = makeSurfaceMaterial(SURFACE.grass, {
    positionNode: position,
    ...foliageNodes(foliage, shell, seasonTint, 0.28, false),
  });
  const deciduous = makeSurfaceMaterial(SURFACE.grass, {
    positionNode: position,
    ...foliageNodes(foliage, shell, seasonTint, 0.44, true),
  });
  applyLeafSeason(deciduous);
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
  assets = { ready: false, geometries: TREE_TYPES.map((_, i) => treeModel(i)), green, deciduous, far };
  return assets;
}

const dummy = new THREE.Object3D();
const color = new THREE.Color();
/** Vzdálenost, do které se strom kreslí plným modelem (m). */
export const NEAR_TREE = 150;
/** Výběr podle prostorové vzdálenosti včetně výšky kamery (E114); ?lodStromu=0 ho vypne. */
export const TREE_LOD_HEIGHT = new URLSearchParams(globalThis.location?.search ?? '').get('lodStromu') !== '0';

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
