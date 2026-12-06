import * as THREE from 'three/webgpu';
import { makeSurfaceMaterial } from './materials.js';
import { SURFACE } from './material-table.js';
import { trafficSignAtlas } from './traffic-sign-atlas.js';
import { trafficFurniture } from './traffic-furniture.js';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const BULB = new THREE.CircleGeometry(1, 10);
const PROPS = makeSurfaceMaterial(SURFACE.metal);
const LIGHTS = new THREE.MeshBasicMaterial({ toneMapped: false });
const transform = new THREE.Object3D();
const hiddenScale = new THREE.Vector3(0, 0, 0);
const unitScale = new THREE.Vector3(1, 1, 1);
const bendPosition = new THREE.Vector3();
const bendRotation = new THREE.Quaternion();
const bendMatrix = new THREE.Matrix4();
const instanceMatrix = new THREE.Matrix4();
const steel = new THREE.Color(0x73787a),
  housing = new THREE.Color(0x25272a);
const poleMaterial = PROPS.clone();
const housingMaterial = PROPS.clone();
poleMaterial.color.copy(steel);
housingMaterial.color.copy(housing);

function instance(mesh, index, x, y, z, yaw, width, height, depth) {
  transform.position.set(x, y, z);
  transform.rotation.set(0, yaw, 0);
  transform.scale.set(width, height, depth);
  transform.updateMatrix();
  mesh.setMatrixAt(index, transform.matrix);
}

function furnitureInstance(mesh, index, fixture, part) {
  instance(
    mesh,
    index,
    fixture.x + part.x,
    fixture.y + part.y,
    fixture.z + part.z,
    part.yaw,
    part.width,
    part.height,
    part.depth,
  );
}

export function trafficFragment(world, fixture, name) {
  const part = fixture[name];
  const mesh =
    name === 'panel' && fixture.type === 'sign'
      ? trafficSignAtlas(world).fragment(fixture.entry)
      : new THREE.Mesh(BOX, name === 'pole' ? poleMaterial : housingMaterial);
  mesh.scale.set(part.width, part.height, part.depth);
  return mesh;
}

export function buildTrafficMeshes(world, entries) {
  const group = new THREE.Group();
  const poleCount = entries.signs.length + entries.heads.length * 2 + (entries.posts?.length ?? 0);
  const poles = poleCount ? new THREE.InstancedMesh(BOX, PROPS, poleCount) : null;
  let pole = 0;
  const visuals = [];
  const remember = (fixture, instances) => {
    const { id, x, y, z } = fixture;
    const toOrigin = new THREE.Matrix4().makeTranslation(-x, -y, -z);
    const originals = instances.map(([mesh, i]) => {
      const matrix = new THREE.Matrix4();
      mesh.getMatrixAt(i, matrix);
      return matrix;
    });
    let intact = true;
    const visual = {
      id,
      show(show) {
        if (intact && show) return;
        intact = show;
        const pose = world.breakables.damaged.get(id)?.pose;
        if (pose) {
          bendPosition.set(pose.x, pose.y, pose.z);
          bendRotation.set(pose.qx, pose.qy, pose.qz, pose.qw);
          bendMatrix.compose(bendPosition, bendRotation, unitScale).multiply(toOrigin);
        }
        instances.forEach(([mesh, i], j) => {
          const source = originals[j];
          if (show) mesh.setMatrixAt(i, source);
          else {
            instanceMatrix.copy(source);
            if (pose) instanceMatrix.premultiply(bendMatrix);
            else instanceMatrix.scale(hiddenScale);
            mesh.setMatrixAt(i, instanceMatrix);
          }
          mesh.instanceMatrix.needsUpdate = true;
        });
      },
    };
    world.breakables.attach(visual);
    visuals.push(visual);
  };
  const setPole = (fixture) => {
    furnitureInstance(poles, pole, fixture, fixture.pole);
    poles.setColorAt(pole++, steel);
  };
  for (const entry of entries.posts ?? []) {
    const fixture = trafficFurniture(world, entry, 'bollard');
    const i = pole;
    setPole(fixture);
    remember(fixture, [[poles, i]]);
  }
  const faces = entries.signs.length ? trafficSignAtlas(world).batch(entries.signs) : null;
  if (faces) {
    entries.signs.forEach((sign, i) => {
      const fixture = trafficFurniture(world, sign, 'sign');
      const from = pole;
      setPole(fixture);
      furnitureInstance(faces, i, fixture, fixture.panel);
      remember(fixture, [
        [poles, from],
        [faces, i],
      ]);
    });
    group.add(faces);
  }
  const lensCount = entries.heads.reduce((n, h) => n + (h.kind === 'pedestrian' ? 2 : 3), 0);
  const bulbs = lensCount ? new THREE.InstancedMesh(BULB, LIGHTS, lensCount) : null;
  const heads = [];
  let lens = 0;
  for (const head of entries.heads) {
    const { tx, tz, kind } = head;
    const fixture = trafficFurniture(world, head, 'signal');
    const { x, y, z, panel } = fixture;
    const pedestrian = kind === 'pedestrian';
    const lights = pedestrian ? ['red', 'green'] : ['red', 'amber', 'green'];
    const instances = [
      [poles, pole],
      [poles, pole + 1],
    ];
    setPole(fixture);
    furnitureInstance(poles, pole, fixture, panel);
    poles.setColorAt(pole++, housing);
    heads.push({ head, from: lens, lights, color: '' });
    for (let j = 0; j < lights.length; j++) {
      const dy = ((lights.length - 1) / 2 - j) * (pedestrian ? 0.25 : 0.28);
      const radius = pedestrian ? 0.086 : 0.105;
      instances.push([bulbs, lens]);
      instance(bulbs, lens++, x - tx * 0.208, y + panel.y + dy, z - tz * 0.208, panel.yaw, radius, radius, 1);
    }
    remember(fixture, instances);
  }
  if (pole) group.add(poles);
  if (lens) group.add(bulbs);
  const colors = {
    red: new THREE.Color(0xff2926),
    amber: new THREE.Color(0xffbd1a),
    green: new THREE.Color(0x27fa61),
    off: new THREE.Color(0x272925),
  };
  const update = () => {
    let dirty = false;
    for (const entry of heads) {
      const color = world.traffic.light(entry.head);
      if (color === entry.color) continue;
      entry.color = color;
      dirty = true;
      entry.lights.forEach((light, i) => bulbs.setColorAt(entry.from + i, colors[light === color ? light : 'off']));
    }
    if (dirty) bulbs.instanceColor.needsUpdate = true;
  };
  update();
  return {
    group,
    update,
    dispose: () => {
      for (const visual of visuals) world.breakables.detach(visual);
      faces?.dispose();
      faces?.geometry.dispose();
      poles?.dispose();
      bulbs?.dispose();
    },
  };
}
