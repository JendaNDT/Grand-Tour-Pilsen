import { bodyKey, readPose } from './body-pose.js';
import { layers } from './world.js';
import { HLINA, KUZEL, TABULE, VYKOP, ZABRANA, roadworksPieceId } from '../world/roadworks-props.js';

/**
 * Fyzika vybavení pracovních míst (E146). Kužely, zábrany a tabule jsou dynamická tělesa Jolt jako
 * dočasné uzavírky v RoadFurnitureBodies: vznikají při načtení dlaždice a do nárazu spí. Posunutý díl
 * dostane v evidenci rozbitného vybavení stav 'moved' a další den ve 4:00 se vrátí. Výkop a hlína
 * tělesa nemají, chodcům a hráči pěšky ale překážejí stejně jako ohrazení.
 */

export const ROADWORKS_MASS = Object.freeze({ kuzel: 3, zabrana: 20, tabule: 8 });
/** Materiál nárazu pro zvuk a částice: plastový kužel nejiskří a zazní jen lehkým nárazem. */
export const ROADWORKS_MATERIAL = Object.freeze({ kuzel: 'plast', zabrana: 'metal', tabule: 'metal' });
export const ROADWORKS_BODY_LIMIT = 14;

/** Síla lehkého nárazu do kužele (0–1) podle impulzu nárazu (N·s); nahrávka dopadu dílu „dil“. */
export function coneThud(impulse) {
  return Math.min(0.45, 0.12 + Math.max(0, impulse) / 200);
}
// Stejné meze posunu a natočení jako u uzavírek, pod nimi díl zůstává nedotčený.
const MOVE_LIMIT = 0.015;
const TURN_LIMIT = 0.9999;

/** Body konvexního obalu dílu v místních souřadnicích (délka v ose z, počátek na zemi). */
export function roadworksHull(druh) {
  if (druh === 'kuzel') {
    // Patka a válcový obal se zúžením ke špičce.
    const half = KUZEL.patka / 2,
      top = 0.03,
      points = [];
    for (const [x, z] of [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ])
      points.push([x, 0, z], [x, KUZEL.patkaVyska, z]);
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI * k) / 3;
      points.push([Math.cos(a) * top, KUZEL.vyska, Math.sin(a) * top]);
    }
    return points;
  }
  if (druh === 'zabrana') {
    // Obal jako u uzavírky: dole šířka patek, nahoře deska.
    const hz = ZABRANA.delka / 2,
      foot = ZABRANA.sirka / 2,
      board = ZABRANA.tloustka / 2;
    return [-hz, hz].flatMap((z) => [
      [-foot, 0, z],
      [foot, 0, z],
      [-board, ZABRANA.horni, z],
      [board, ZABRANA.horni, z],
    ]);
  }
  if (druh === 'tabule') {
    // Přední nohy, zadní opěra a trojúhelníková deska.
    const half = TABULE.strana / 2,
      top = TABULE.spodni + (TABULE.strana * Math.sqrt(3)) / 2;
    return [
      [-0.32, 0, -0.03],
      [0.32, 0, -0.03],
      [0, 0, -0.45],
      [-half, TABULE.spodni, 0],
      [half, TABULE.spodni, 0],
      [-half, TABULE.spodni, -0.05],
      [half, TABULE.spodni, -0.05],
      [0, top, 0],
      [0, top, -0.05],
    ];
  }
  throw new Error('Díl bez tělesa: ' + druh);
}

/** Překážky [x, z, r] dílu pro chodce a hráče pěšky. */
export function pieceObstacles(item) {
  const c = Math.cos(item.yaw),
    s = Math.sin(item.yaw),
    out = [];
  // a podél délky dílu (místní z), o napříč (místní x)
  const add = (a, o, r) => out.push(item.x + o * c + a * s, item.z - o * s + a * c, r);
  if (item.druh === 'zabrana') for (const a of [-0.45, 0, 0.45]) add(a, 0, 0.32);
  else if (item.druh === 'kuzel') add(0, 0, 0.22);
  else if (item.druh === 'tabule') add(-0.2, 0, 0.4);
  else if (item.druh === 'vykop') for (const a of [-0.8, 0, 0.8]) add(a, 0, VYKOP.sirka / 2);
  else if (item.druh === 'hlina') for (const a of [-0.3, 0.3]) add(a, 0, HLINA.sirka / 2);
  return out;
}

/**
 * Tělesa a pevné překážky všech míst: { fixtures, obstacles }. Díl s tělesem má id `prace/<místo>/<pořadí>`
 * (pořadí v sitePlacements), dlaždici, klidovou polohu na zemi (x, y, z, yaw), hmotnost, materiál
 * a své překážky. obstacles jsou překážky výkopu a hlíny, které se nikdy nehnou.
 */
export function roadworksFixtures(world, layouts, placements) {
  const fixtures = [],
    obstacles = [];
  layouts.forEach((layout, site) => {
    placements[site].forEach((item, placement) => {
      if (item.druh === 'vykop' || item.druh === 'hlina') obstacles.push(...pieceObstacles(item));
      if (!ROADWORKS_MASS[item.druh]) return;
      fixtures.push({
        id: roadworksPieceId(layout, placement),
        site,
        placement,
        druh: item.druh,
        tile: world.chunkIndex(item.x, item.z),
        x: item.x,
        y: item.y,
        z: item.z,
        yaw: item.yaw,
        mass: ROADWORKS_MASS[item.druh],
        material: ROADWORKS_MATERIAL[item.druh],
        obstacles: pieceObstacles(item),
      });
    });
  });
  return { fixtures, obstacles };
}

/**
 * Natočení z klidové polohy (otočení o yaw kolem svislé osy) do polohy tělesa: q · q0⁻¹.
 * Vrací čtveřici [x, y, z, w].
 */
export function restRelative(pose, yaw) {
  const s = Math.sin(yaw / 2),
    c = Math.cos(yaw / 2);
  const { qx, qy, qz, qw } = pose;
  return [qx * c + qz * s, qy * c - qw * s, qz * c - qx * s, qw * c + qy * s];
}

/** Posune překážky dílu z klidové polohy do polohy tělesa. */
export function movedObstacles(fixture, pose) {
  const [x, y, z, w] = restRelative(pose, fixture.yaw);
  const list = [];
  for (let i = 0; i < fixture.obstacles.length; i += 3) {
    const dx = fixture.obstacles[i] - fixture.x,
      dz = fixture.obstacles[i + 1] - fixture.z;
    list.push(
      pose.x + dx * (1 - 2 * (y * y + z * z)) + dz * 2 * (x * z + w * y),
      pose.z + dx * 2 * (x * z - w * y) + dz * (1 - 2 * (x * x + y * y)),
      fixture.obstacles[i + 2],
    );
  }
  return list;
}

/** Díl je posunutý, když se hnul o víc než 1,5 cm nebo pootočil. */
export function pieceMoved(fixture, pose) {
  if (Math.hypot(pose.x - fixture.x, pose.y - fixture.y, pose.z - fixture.z) >= MOVE_LIMIT) return true;
  return Math.abs(restRelative(pose, fixture.yaw)[3]) <= TURN_LIMIT;
}

export class RoadworksBodies {
  constructor(physics, world, fixtures, staticObstacles = []) {
    this.physics = physics;
    this.world = world;
    this.registry = world.breakables;
    this.fixtures = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
    this.byTile = new Map();
    this.moved = new Map();
    for (const fixture of fixtures) {
      if (!this.byTile.has(fixture.tile)) this.byTile.set(fixture.tile, []);
      this.byTile.get(fixture.tile).push(fixture);
      // Překážky platí i u nenačtené dlaždice; posunutý díl (třeba po přestavbě grafiky) si je nese s sebou.
      const pose = this.pose(fixture.id);
      world.addObstacles(pose ? this.remember(fixture, pose) : fixture.obstacles);
    }
    this.staticObstacles = staticObstacles;
    world.addObstacles(staticObstacles);
    this.tiles = new Set();
    this.bodies = new Map();
    this.byBody = new Map();
    this.pending = new Set();
    /** Místa, jejichž díly se od posledního čtení hnuly nebo vrátily (pro vykreslení). */
    this.changed = new Set();
    const { Jolt } = physics;
    this.position = new Jolt.RVec3(0, 0, 0);
    this.vector = new Jolt.Vec3(0, 0, 0);
    this.rotation = new Jolt.Quat(0, 0, 0, 1);
    // Každý druh má jeden sdílený obal; vznikne při prvním načtení dílu toho druhu.
    this.shapes = new Map();
    physics.managers.add(this);
  }

  remember(fixture, pose) {
    const list = movedObstacles(fixture, pose);
    this.moved.set(fixture.id, list);
    return list;
  }

  shape(druh) {
    let shape = this.shapes.get(druh);
    if (shape) return shape;
    const { Jolt } = this.physics;
    const hull = new Jolt.ConvexHullShapeSettings();
    hull.mHullTolerance = 0.0001;
    hull.mMaxConvexRadius = 0.005;
    for (const [x, y, z] of roadworksHull(druh)) {
      this.vector.Set(x, y, z);
      hull.mPoints.push_back(this.vector);
    }
    const result = hull.Create();
    shape = result.Get();
    shape.AddRef();
    result.Clear();
    Jolt.destroy(hull);
    this.shapes.set(druh, shape);
    return shape;
  }

  load(ci) {
    this.tiles.add(ci);
    for (const fixture of this.byTile.get(ci) ?? []) this.pending.add(fixture);
  }

  unload(ci) {
    this.tiles.delete(ci);
    for (const fixture of this.byTile.get(ci) ?? []) this.pending.add(fixture);
  }

  bump(first, second, impulse) {
    const vehicle = first.GetObjectLayer() === layers.VEHICLE ? first : second;
    if (vehicle.GetObjectLayer() !== layers.VEHICLE) return;
    const item = this.byBody.get(bodyKey(vehicle === first ? second : first));
    if (item) item.hit = { car: bodyKey(vehicle), impulse };
  }

  /** Poloha posunutého dílu { x, y, z, qx, qy, qz, qw }, nebo null pro díl na svém místě. */
  pose(id) {
    return this.registry.damaged.get(id)?.pose ?? null;
  }

  /** Počet těles na místě (pro kontrolu stropu). */
  bodiesAt(site) {
    let count = 0;
    for (const { fixture } of this.bodies.values()) if (fixture.site === site) count++;
    return count;
  }

  createBody(fixture) {
    const { Jolt, bodies } = this.physics;
    const pose = this.pose(fixture.id);
    if (pose) {
      this.position.Set(pose.x, pose.y, pose.z);
      this.rotation.Set(pose.qx, pose.qy, pose.qz, pose.qw);
    } else {
      this.position.Set(fixture.x, fixture.y, fixture.z);
      this.rotation.Set(0, Math.sin(fixture.yaw / 2), 0, Math.cos(fixture.yaw / 2));
    }
    const settings = new Jolt.BodyCreationSettings(
      this.shape(fixture.druh),
      this.position,
      this.rotation,
      Jolt.EMotionType_Dynamic,
      layers.DEBRIS,
    );
    settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    settings.mMassPropertiesOverride.mMass = fixture.mass;
    const body = bodies.CreateBody(settings);
    Jolt.destroy(settings);
    bodies.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
    const item = { body, fixture, active: false, hit: null };
    this.bodies.set(fixture.id, item);
    this.byBody.set(bodyKey(body), item);
  }

  destroyBody(item) {
    const id = item.body.GetID();
    this.byBody.delete(bodyKey(item.body));
    this.physics.bodies.RemoveBody(id);
    this.physics.bodies.DestroyBody(id);
    this.bodies.delete(item.fixture.id);
  }

  repair(ids) {
    for (const id of ids) {
      const fixture = this.fixtures.get(id);
      if (!fixture) continue;
      this.updateObstacles(fixture, null);
      this.pending.add(fixture);
      this.changed.add(fixture.site);
    }
  }

  /** Překážky posunutého dílu jdou s ním, po opravě se vrátí na původní místo. */
  updateObstacles(fixture, pose) {
    const was = this.moved.get(fixture.id);
    if (!pose && !was) return;
    this.world.removeObstacles(was ?? fixture.obstacles);
    if (pose) {
      this.world.addObstacles(this.remember(fixture, pose));
      return;
    }
    this.moved.delete(fixture.id);
    this.world.addObstacles(fixture.obstacles);
  }

  step(now, budget = 20) {
    for (const fixture of this.pending) {
      if (budget < 2) break;
      this.pending.delete(fixture);
      const old = this.bodies.get(fixture.id);
      if (old) {
        this.destroyBody(old);
        budget--;
      }
      if (this.tiles.has(fixture.tile)) {
        this.createBody(fixture);
        budget--;
      }
    }
    for (const item of this.bodies.values()) {
      const { fixture, body } = item;
      if (!body.IsActive() && !item.active) continue;
      item.active = body.IsActive();
      const pose = readPose(body);
      if (!Number.isFinite(pose.x + pose.y + pose.z + pose.qx + pose.qy + pose.qz + pose.qw)) continue;
      if (this.registry.state(fixture.id) === 'intact') {
        if (!pieceMoved(fixture, pose)) continue;
        this.registry.damage(fixture.id, 'moved', now);
        if (item.hit) this.physics.onFurnitureDamage?.(fixture, item.hit, fixture.material);
      }
      this.updateObstacles(fixture, pose);
      this.registry.setPose(fixture.id, pose);
      this.changed.add(fixture.site);
    }
    return budget;
  }

  // Stav posunutí zůstává v evidenci světa, ruší se jen tělesa a překážky.
  dispose() {
    const { physics } = this;
    if (!physics.managers.has(this)) return;
    for (const item of [...this.bodies.values()]) this.destroyBody(item);
    for (const fixture of this.fixtures.values())
      this.world.removeObstacles(this.moved.get(fixture.id) ?? fixture.obstacles);
    this.world.removeObstacles(this.staticObstacles);
    for (const shape of this.shapes.values()) shape.Release();
    this.shapes.clear();
    for (const value of [this.position, this.vector, this.rotation]) physics.Jolt.destroy(value);
    this.pending.clear();
    this.moved.clear();
    physics.managers.delete(this);
  }
}
