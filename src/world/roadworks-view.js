import * as THREE from 'three/webgpu';
import { attribute, float, fract, smoothstep, step, uniform, vertexColor } from 'three/tsl';
import { env, makeSolidMaterial } from './materials.js';
import { ROADWORKS_FAR, TABULE, ZABRANA, roadworksPieceId, roadworksPropBuffer } from './roadworks-props.js';
import { trafficSignAtlas } from './traffic-sign-atlas.js';

/**
 * Vykreslení pracovních míst (E146). Vybavení se nekreslí do sítí dlaždic: díly míst v dosahu kamery
 * se skládají do jedné společné sítě (jedno volání, stíny jen ve vysoké a ultra) a štít tabule A15
 * se kreslí z atlasu značek. Výstražná světla jsou plochy té sítě, které v noci blikají.
 */

/** Dosah kreslení podle předvolby (m od kamery ke středu místa). */
export const ROADWORKS_DRAW = Object.freeze({ ultra: 200, high: 200, medium: 150, low: 100 });
// Hystereze proti přepínání podoby, když kamera stojí na hranici dosahu.
export const ROADWORKS_HYSTERESIS = 5;
// Výstražné světlo svítí v noci 1× za sekundu po polovinu periody.
const BLINK_PERIOD = 1;
const GLOW = 2.5;

export function roadworksDrawDistance(name) {
  return ROADWORKS_DRAW[name] ?? ROADWORKS_DRAW.low;
}

export function roadworksShadows(name) {
  return name === 'ultra' || name === 'high';
}

/** Svítí výstražná světla? V nízké předvolbě ne, `?svetla-prace=0` je vypne vždy. */
export function roadworksLightsOn(name, params = null) {
  return name !== 'low' && params?.get?.('svetla-prace') !== '0';
}

/** Podoba místa ve vzdálenosti `distance`: 'full', 'far', nebo null (nekreslí se). */
export function siteDetail(distance, drawDistance, previous = null) {
  if (distance > drawDistance + (previous ? ROADWORKS_HYSTERESIS : 0)) return null;
  return distance <= ROADWORKS_FAR + (previous === 'full' ? ROADWORKS_HYSTERESIS : 0) ? 'full' : 'far';
}

/** Povrch pod místem pro barvu výkopu a hlíny. */
export function siteSurface(world, layout) {
  const pit = layout.pieces.find((piece) => piece.druh === 'vykop');
  return world.isSoft(pit.x, pit.z) ? 'trava' : 'dlazba';
}

// Díly, které kopírují terén vrchol po vrcholu; ostatní stojí svisle na nejnižším bodě půdorysu.
const CONFORM = new Set(['vykop', 'hlina']);

function lowestGround(world, item, la, lo) {
  const c = Math.cos(item.yaw),
    s = Math.sin(item.yaw);
  let lowest = world.heightAt(item.x, item.z);
  for (const [u, v] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ]) {
    // místní x je šířka (lo), místní z délka (la), jako v roadworks-props.js
    const lx = (u * lo) / 2,
      lz = (v * la) / 2;
    lowest = Math.min(lowest, world.heightAt(item.x + lx * c + lz * s, item.z - lx * s + lz * c));
  }
  return lowest;
}

/**
 * Umístění všech dílů místa: { druh, x, y, z, yaw, conform, glow }. Tabule stojí na svém místě,
 * výstražná světla na horní hraně dvou krajních zábran (natočených napříč).
 */
export function sitePlacements(world, layout) {
  const out = [];
  for (const piece of layout.pieces) {
    const conform = CONFORM.has(piece.druh);
    const y = conform ? 0 : lowestGround(world, piece, piece.la, piece.lo);
    out.push({ druh: piece.druh, x: piece.x, y, z: piece.z, yaw: piece.yaw, conform, glow: false, piece });
    // Světlo sedí na své zábraně (parent) a s převrženou zábranou se hne i ono.
    if (piece.druh === 'zabrana' && piece.natoceni)
      out.push({
        druh: 'svetlo',
        x: piece.x,
        y: y + ZABRANA.horni,
        z: piece.z,
        yaw: piece.yaw,
        conform: false,
        glow: true,
        piece,
        parent: out.length - 1,
      });
  }
  if (layout.sign) {
    const sign = layout.sign;
    const y = lowestGround(world, sign, 0.5, TABULE.strana);
    out.push({ druh: 'tabule', x: sign.x, y, z: sign.z, yaw: sign.yaw, conform: false, glow: false, piece: sign });
  }
  return out;
}

/**
 * Síť místa ve světových souřadnicích pro podobu 'full' nebo 'far': pole p, n, c (po třech složkách),
 * g (záře po vrcholu) a ranges (díl, první vrchol, počet vrcholů).
 */
export function siteGeometry(world, layout, detail, placements = sitePlacements(world, layout)) {
  const surface = siteSurface(world, layout);
  const far = detail === 'far';
  const buffers = placements.map((item) => roadworksPropBuffer(item.druh, far, surface));
  const vertices = buffers.reduce((sum, buf) => sum + buf.p.length / 3, 0);
  const p = new Float32Array(vertices * 3),
    n = new Float32Array(vertices * 3),
    c = new Float32Array(vertices * 3),
    g = new Float32Array(vertices);
  const ranges = [];
  let at = 0;
  placements.forEach((item, index) => {
    const buf = buffers[index];
    const count = buf.p.length / 3;
    writePiece(world, item, buf, p, n, at);
    c.set(buf.c, at * 3);
    if (item.glow) g.fill(1, at, at + count);
    ranges.push({ index, druh: item.druh, start: at, count });
    at += count;
  });
  return { p, n, c, g, ranges, triangles: vertices / 3, placements };
}

/**
 * Zapíše vrcholy dílu do pole od vrcholu `at`. `pose` (volitelně) nahradí klidovou polohu dílu
 * maticí (THREE.Matrix4), například podle fyzikálního tělesa.
 */
export function writePiece(world, item, buf, p, n, at, pose = null) {
  const c = Math.cos(item.yaw),
    s = Math.sin(item.yaw);
  const e = pose?.elements;
  for (let i = 0; i < buf.p.length; i += 3) {
    const lx = buf.p[i],
      ly = buf.p[i + 1],
      lz = buf.p[i + 2];
    const nx = buf.n[i],
      ny = buf.n[i + 1],
      nz = buf.n[i + 2];
    const o = at * 3 + i;
    if (e) {
      p[o] = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
      p[o + 1] = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
      p[o + 2] = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
      n[o] = e[0] * nx + e[4] * ny + e[8] * nz;
      n[o + 1] = e[1] * nx + e[5] * ny + e[9] * nz;
      n[o + 2] = e[2] * nx + e[6] * ny + e[10] * nz;
      continue;
    }
    const x = item.x + lx * c + lz * s,
      z = item.z - lx * s + lz * c;
    p[o] = x;
    p[o + 1] = (item.conform ? world.heightAt(x, z) : item.y) + ly;
    p[o + 2] = z;
    n[o] = nx * c + nz * s;
    n[o + 1] = ny;
    n[o + 2] = -nx * s + nz * c;
  }
}

// Lopata se zapisuje vždy podle matice (writePiece s pose), vlastní poloha dílu se nepoužije.
const SHOVEL_ITEM = Object.freeze({ x: 0, y: 0, z: 0, yaw: 0, conform: false });
const poseMatrix = new THREE.Matrix4(),
  faceScale = new THREE.Vector3(),
  restPosition = new THREE.Vector3(),
  restRotation = new THREE.Quaternion(),
  unitScale = new THREE.Vector3(1, 1, 1),
  upAxis = new THREE.Vector3(0, 1, 0),
  offset = new THREE.Matrix4();

/**
 * Matice dílu `k` podle tělesa posunutého dílu (poloha z evidence rozbitného vybavení), nebo null,
 * když díl stojí na svém místě. Světlo se řídí svou zábranou.
 */
export function placementPose(world, layout, placements, k, target) {
  const item = placements[k];
  const pose = world.breakables?.damaged.get(roadworksPieceId(layout, item.parent ?? k))?.pose;
  if (!pose) return null;
  restPosition.set(pose.x, pose.y, pose.z);
  restRotation.set(pose.qx, pose.qy, pose.qz, pose.qw);
  target.compose(restPosition, restRotation, unitScale);
  if (item.parent !== undefined) target.multiply(offset.makeTranslation(0, ZABRANA.horni, 0));
  return target;
}

/** Matice dílu na jeho místě (svisle, natočený o yaw). */
export function restMatrix(item, target) {
  restPosition.set(item.x, item.y, item.z);
  restRotation.setFromAxisAngle(upAxis, item.yaw);
  return target.compose(restPosition, restRotation, unitScale);
}

/** Obdélníky bez trávy pod výkopem a hromadou: { x, z, tx, tz, ha, ho, box }. */
export function roadworksGrassHoles(layouts) {
  const holes = [];
  for (const layout of layouts)
    for (const piece of layout.pieces) {
      if (!CONFORM.has(piece.druh)) continue;
      const tx = Math.sin(piece.yaw),
        tz = Math.cos(piece.yaw);
      const ha = piece.la / 2 + 0.15,
        ho = piece.lo / 2 + 0.15;
      const ex = Math.abs(tx) * ha + Math.abs(tz) * ho,
        ez = Math.abs(tz) * ha + Math.abs(tx) * ho;
      holes.push({
        x: piece.x,
        z: piece.z,
        tx,
        tz,
        ha,
        ho,
        box: [piece.x - ex, piece.z - ez, piece.x + ex, piece.z + ez],
      });
    }
  return holes;
}

let material = null;
const lightsOn = uniform(1);

/** Materiál vybavení: pevné díly s barvou ve vrcholech, výstražná světla v noci blikají. */
export function roadworksMaterial() {
  if (material) return material;
  material = makeSolidMaterial();
  const glow = attribute('roadworksGlow', 'float');
  const blink = step(0.5, fract(env.time.div(BLINK_PERIOD)));
  const night = smoothstep(0.02, 0.2, env.night);
  material.emissiveNode = vertexColor().rgb.mul(glow.mul(blink).mul(night).mul(lightsOn).mul(float(GLOW)));
  return material;
}

export class RoadworksView {
  /** layouts = roadworksLayout() všech míst; params = parametry adresy (svetla-prace). */
  constructor(scene, world, layouts, { params = null, quality = 'high' } = {}) {
    this.scene = scene;
    this.world = world;
    this.layouts = layouts;
    this.params = params;
    this.quality = quality;
    this.centers = layouts.map(({ site }) => [site.x, world.heightAt(site.x, site.z), site.z]);
    this.placements = layouts.map((layout) => sitePlacements(world, layout));
    this.cache = new Map();
    this.detail = layouts.map(() => null);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), roadworksMaterial());
    this.mesh.name = 'pracovni-mista';
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);
    this.faces = layouts.map(() => null);
    // Lopaty dělníků (E146, krok 6): na každém místě v dosahu jedno místo v síti na dělníka. Matice
    // lopaty ve světě, nebo null (lopata není vidět: vrcholy se stáhnou do bodu).
    this.shovels = layouts.map((layout) => layout.crew.map(() => null));
    this.shovelsDirty = new Set();
    this.active = [];
    this.stats = { sites: 0, triangles: 0, faces: 0, rebuilds: 0, refreshes: 0, shovelWrites: 0 };
    this.applyQuality(quality);
  }

  applyQuality(name) {
    this.quality = name;
    this.mesh.castShadow = roadworksShadows(name);
    this.lights = roadworksLightsOn(name, this.params);
    lightsOn.value = this.lights ? 1 : 0;
  }

  /**
   * Volá se před každým vykreslením s polohou kamery. `moved` je množina míst, jejichž díly se od
   * minula hnuly nebo vrátily (RoadworksBodies.changed); vyprázdní se. Vrací true, když se změnila síť.
   */
  update(camera, name = this.quality, moved = null) {
    if (name !== this.quality) this.applyQuality(name);
    const draw = roadworksDrawDistance(name);
    let changed = false;
    for (let i = 0; i < this.layouts.length; i++) {
      const [x, y, z] = this.centers[i];
      const distance = Math.hypot(camera.x - x, camera.y - y, camera.z - z);
      const detail = siteDetail(distance, draw, this.detail[i]);
      if (detail !== this.detail[i]) {
        this.detail[i] = detail;
        changed = true;
      }
    }
    if (changed) this.rebuild();
    else if (moved?.size) changed = this.refresh(moved);
    moved?.clear();
    if (changed) this.shovelsDirty.clear();
    else changed = this.flushShovels();
    return changed;
  }

  /**
   * Lopata dělníka slot na místě index: matice ve světě (THREE.Matrix4, zkopíruje se), nebo null.
   * Síť se přepíše až ve flushShovels().
   */
  setShovel(index, slot, matrix) {
    const current = this.shovels[index]?.[slot];
    if (current === undefined) return;
    if (!matrix) {
      if (current === null) return;
      this.shovels[index][slot] = null;
    } else if (current) {
      if (current.equals(matrix)) return;
      current.copy(matrix);
    } else this.shovels[index][slot] = matrix.clone();
    this.shovelsDirty.add(index);
  }

  /** Zapíše lopaty místa do sítě (bez lopaty stažené do středu místa, takže se nic nekreslí). */
  writeShovels({ index, shovelStart }, p, n) {
    const buf = roadworksPropBuffer('lopata', this.detail[index] === 'far'),
      count = buf.p.length / 3;
    const [cx, cy, cz] = this.centers[index];
    this.shovels[index].forEach((matrix, slot) => {
      const at = shovelStart + slot * count;
      if (matrix) writePiece(this.world, SHOVEL_ITEM, buf, p, n, at, matrix);
      else
        for (let v = at; v < at + count; v++) {
          p[v * 3] = cx;
          p[v * 3 + 1] = cy;
          p[v * 3 + 2] = cz;
        }
    });
  }

  /** Přepíše v síti lopaty míst, které se od minula změnily. Vrací true, když se síť změnila. */
  flushShovels() {
    if (!this.shovelsDirty.size) return false;
    const geometry = this.mesh.geometry,
      position = geometry.getAttribute('position'),
      normal = geometry.getAttribute('normal');
    let any = false;
    for (const entry of this.active) {
      if (!this.shovelsDirty.has(entry.index)) continue;
      this.writeShovels(entry, position.array, normal.array);
      const count = entry.shovelCount * 3;
      position.addUpdateRange(entry.shovelStart * 3, count);
      normal.addUpdateRange(entry.shovelStart * 3, count);
      any = true;
    }
    this.shovelsDirty.clear();
    if (!any) return false;
    position.needsUpdate = normal.needsUpdate = true;
    this.stats.shovelWrites++;
    return true;
  }

  /** Zapíše vrcholy místa do společné sítě od vrcholu `start`, posunuté díly podle jejich těles. */
  writeSite(entry, p, n) {
    const { index, geometry, start } = entry;
    p.set(geometry.p, start * 3);
    n.set(geometry.n, start * 3);
    if (entry.shovelCount) this.writeShovels(entry, p, n);
    const layout = this.layouts[index],
      placements = this.placements[index],
      far = this.detail[index] === 'far';
    for (const range of geometry.ranges) {
      const pose = placementPose(this.world, layout, placements, range.index, poseMatrix);
      if (!pose) continue;
      const item = placements[range.index];
      writePiece(this.world, item, roadworksPropBuffer(item.druh, far), p, n, start + range.start, pose);
    }
  }

  /** Přepíše v síti jen místa s pohnutými díly; síť se znovu neskládá. */
  refresh(moved) {
    const position = this.mesh.geometry.getAttribute('position'),
      normal = this.mesh.geometry.getAttribute('normal');
    let any = false;
    for (const entry of this.active) {
      if (!moved.has(entry.index)) continue;
      this.writeSite(entry, position.array, normal.array);
      this.placeFace(entry.index);
      any = true;
    }
    for (const index of moved) if (!this.detail[index]) this.placeFace(index);
    if (!any) return false;
    position.needsUpdate = normal.needsUpdate = true;
    this.mesh.geometry.computeBoundingSphere();
    this.stats.refreshes++;
    return true;
  }

  geometryFor(index, detail) {
    const key = index + '/' + detail;
    if (!this.cache.has(key))
      this.cache.set(key, siteGeometry(this.world, this.layouts[index], detail, this.placements[index]));
    return this.cache.get(key);
  }

  rebuild() {
    this.active = [];
    let vertices = 0;
    for (let i = 0; i < this.layouts.length; i++)
      if (this.detail[i]) {
        const geometry = this.geometryFor(i, this.detail[i]);
        const shovel = roadworksPropBuffer('lopata', this.detail[i] === 'far');
        const per = shovel.p.length / 3,
          shovelCount = per * this.shovels[i].length;
        this.active.push({
          index: i,
          geometry,
          start: vertices,
          shovelStart: vertices + geometry.g.length,
          shovelCount,
        });
        vertices += geometry.g.length + shovelCount;
      }
    this.mesh.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    if (vertices) {
      const p = new Float32Array(vertices * 3),
        n = new Float32Array(vertices * 3),
        c = new Float32Array(vertices * 3),
        g = new Float32Array(vertices);
      for (const entry of this.active) {
        this.writeSite(entry, p, n);
        c.set(entry.geometry.c, entry.start * 3);
        g.set(entry.geometry.g, entry.start);
        const shovel = roadworksPropBuffer('lopata', this.detail[entry.index] === 'far');
        for (let at = entry.shovelStart; at < entry.shovelStart + entry.shovelCount; at += shovel.p.length / 3)
          c.set(shovel.c, at * 3);
      }
      geometry.setAttribute('position', new THREE.BufferAttribute(p, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(n, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(c, 3));
      geometry.setAttribute('roadworksGlow', new THREE.BufferAttribute(g, 1));
      geometry.computeBoundingSphere();
    }
    this.mesh.geometry = geometry;
    this.mesh.visible = vertices > 0;
    for (let i = 0; i < this.layouts.length; i++) this.showFace(i, !!this.detail[i]);
    this.stats.sites = this.active.length;
    this.stats.triangles = vertices / 3;
    this.stats.faces = this.faces.filter((face) => face?.visible).length;
    this.stats.rebuilds++;
  }

  /** Štít tabule A15 z atlasu značek (sdílí materiál s dopravními značkami). */
  showFace(index, visible) {
    const layout = this.layouts[index];
    if (!layout.sign) return;
    let face = this.faces[index];
    if (!face && visible) {
      face = trafficSignAtlas(this.world).fragment({ kind: 'prace' });
      face.name = 'tabule-a15';
      face.matrixAutoUpdate = false;
      this.scene.add(face);
      this.faces[index] = face;
      this.placeFace(index);
    }
    if (face) face.visible = visible;
  }

  /** Štít sedí na desce stojanu; s převrženou tabulí se hne i on. */
  placeFace(index) {
    const face = this.faces[index];
    if (!face) return;
    const placements = this.placements[index];
    const k = placements.findIndex((item) => item.druh === 'tabule');
    const base =
      placementPose(this.world, this.layouts[index], placements, k, poseMatrix) ??
      restMatrix(placements[k], poseMatrix);
    const { y, z, velikost } = TABULE.stit;
    face.matrix
      .copy(base)
      .multiply(offset.makeTranslation(0, y, z))
      .scale(faceScale.set(velikost, velikost, 1));
    face.matrix.decompose(face.position, face.quaternion, face.scale);
    face.matrixWorldNeedsUpdate = true;
  }

  /** Dočasné sítě pro přípravu vykreslovacích programů při startu a po změně předvolby. */
  warmupMeshes(camera) {
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    const buf = roadworksPropBuffer('kuzel', true);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(buf.n, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(buf.c, 3));
    geometry.setAttribute('roadworksGlow', new THREE.Float32BufferAttribute(new Float32Array(buf.p.length / 3), 1));
    const solid = new THREE.Mesh(geometry, roadworksMaterial());
    solid.castShadow = this.mesh.castShadow;
    const face = trafficSignAtlas(this.world).fragment({ kind: 'prace' });
    const meshes = [solid, face];
    meshes.forEach((mesh, i) => {
      mesh.position.copy(camera.position).addScaledVector(ahead, 5);
      mesh.position.x += i - 0.5;
      this.scene.add(mesh);
    });
    return meshes;
  }

  removeWarmup(meshes) {
    for (const mesh of meshes) {
      mesh.removeFromParent();
      if (mesh.material === material) mesh.geometry.dispose();
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    for (const face of this.faces) face?.removeFromParent();
    this.cache.clear();
  }
}
