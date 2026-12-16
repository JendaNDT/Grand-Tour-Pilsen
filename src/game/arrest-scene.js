// Scéna zatčení (E145, krok 10). Kdy a jak se zatýká, se nemění (hlídka do 9 m, hráč pomaleji než 2,2 m/s,
// mimo vrtulník, ARREST_SECONDS); výsledek počítá dál Game._busted(). Scéna jen ukáže policistu, který
// vystoupí z hlídky, doběhne k hráči a ukáže „stůj“, zvednuté ruce, ztmavení a návrat obrazu.
// stepArrest() je čistý stavový automat (testy v Node), ArrestScene ho napojí na hru v _updateWanted.
// S ?zatykani=puvodni a bez modelu profesí se scéna nespustí a zatýká se jako dřív.
import { ARREST_SECONDS } from './police-stations.js';
import { PARAMS } from '../config.js';
import { makeProfessionMesh, professionsActive } from '../entities/models.js';
import { PoliceWalkers } from '../entities/police-walkers.js';
import { PROFESSION_ROLES } from '../entities/character-profession.js';

/** Hlídka stojí, když jede pomaleji (m/s); policista běží (m/s) a zastaví se u pěšího hráče (m). */
export const CAR_STOPPED = 1.5,
  OFFICER_SPEED = 4,
  STOP_GAP = 1.2;
/** Policista vystoupí 1 m od boku auta u levých předních dveří. */
export const DOOR_GAP = 1,
  DOOR_AHEAD = 0.5;
/** Scéna: čekání na policistu, zvednuté ruce, ztmavení a rozjasnění (s); celá nejvýš SCENE_MAX. */
export const SCENE_WAIT = 2,
  HANDS_TIME = 1.6,
  FADE_TIME = 0.4,
  SCENE_MAX = 4;
/** Hlídka po útěku hráče čeká na policistu nejvýš PATROL_WAIT s. */
export const PATROL_WAIT = 4;
/** Náběh pózy stůj a zvednutých rukou (s). */
export const STUJ_RISE = 0.3,
  HANDS_RISE = 0.5;
/** Policista je u cíle, když je blíž než AT_GOAL (m). */
export const AT_GOAL = 0.25;
/** Stavy scény. */
export const ARREST_STATES = Object.freeze(['klid', 'vystupuje', 'bezi', 'u hrace', 'zatceni', 'navrat']);

/** Režim zatýkání z adresy: 'puvodni' s ?zatykani=puvodni, jinak 'scena'. */
export function arrestMode(get) {
  return get('zatykani') === 'puvodni' ? 'puvodni' : 'scena';
}

/** Výchozí stav scény. */
export function newArrest() {
  return {
    state: 'klid',
    time: 0,
    scene: 0,
    arrived: null,
    busted: false,
    after: 0,
    officer: false,
    noOfficer: false,
    hold: false,
    lock: false,
    fade: 0,
    hands: 0,
    stuj: 0,
  };
}

/** Kdy začne ztmavení (s od začátku scény), když policista dorazil v čase arrived. */
export function darkStart(arrived) {
  return arrived === null ? Infinity : Math.min(arrived + HANDS_TIME, SCENE_MAX - 2 * FADE_TIME);
}

/**
 * Jeden krok scény. s = stav (newArrest), mění se na místě. ev = co se stalo ve hře:
 * bust a previous (doba zatýkání teď a v minulém kroku), carNear (vybraná hlídka do 9 m), carSpeed,
 * carAlive (hlídka existuje, pronásleduje a není vrak), officerAt (policista u cíle u hráče),
 * officerHome (policista u dveří hlídky), officerDown (policista leží nebo zmizel), skip (přeskočení).
 * Vrací pole akcí pro hru: 'vystup' (policista vystoupí), 'zatkni' (Game._busted), 'nastup' (policista
 * zmizí v autě) a 'pesky' (policista zůstane jako chodec).
 */
export function stepArrest(s, ev, dt) {
  const actions = [];
  const go = (state) => {
    s.state = state;
    s.time = 0;
  };
  // zatčení: hra přesune hráče ke služebně a policista zmizí; ve scéně pak doběhne rozjasnění
  const bust = () => {
    if (actions.includes('zatkni')) return;
    actions.push('zatkni');
    s.officer = false;
    if (s.state !== 'zatceni') return;
    s.busted = true;
    s.after = 0;
  };
  s.time += dt;
  if (s.state === 'zatceni') {
    if (s.busted) s.after += dt;
    else s.scene += dt;
  }
  const growing = ev.bust > ev.previous;
  if (ev.bust <= 0 && s.state !== 'zatceni') s.noOfficer = false;
  // srážka policisty: padá jako chodec, zatýká se dál jako dřív bez něj
  if (s.officer && ev.officerDown) {
    s.officer = false;
    if (s.state === 'zatceni') {
      if (!s.busted) bust();
      s.after = FADE_TIME;
    } else {
      s.noOfficer = ev.bust > 0;
      go('klid');
    }
  }
  for (let guard = 0; guard < 4; guard++) {
    const before = s.state;
    switch (s.state) {
      case 'klid':
        if (s.noOfficer) {
          if (ev.bust > ARREST_SECONDS) bust();
        } else if (growing && ev.carNear && ev.carAlive) go('vystupuje');
        else if (ev.bust > ARREST_SECONDS) bust();
        break;
      case 'vystupuje':
        if (!ev.carAlive || ev.bust <= 0) go('klid');
        else if (ev.carSpeed < CAR_STOPPED) {
          actions.push('vystup');
          s.officer = true;
          go('bezi');
        } else if (ev.bust > ARREST_SECONDS) go('zatceni');
        break;
      case 'bezi':
      case 'u hrace':
        if (ev.bust <= 0) go('navrat');
        else if (ev.bust > ARREST_SECONDS) go('zatceni');
        else if (s.state === 'bezi' && ev.officerAt) go('u hrace');
        else if (s.state === 'u hrace' && !ev.officerAt) go('bezi');
        break;
      case 'navrat':
        if (s.officer && growing && ev.carNear && ev.carAlive && ev.bust > 0) go('bezi');
        else if (ev.officerHome) {
          actions.push('nastup');
          s.officer = false;
          go('klid');
        } else if (!ev.carAlive || s.time > PATROL_WAIT) {
          actions.push('pesky');
          s.officer = false;
          go('klid');
        }
        break;
      case 'zatceni': {
        // hlídka zastavila až během scény: policista vystoupí teď
        if (!s.officer && !s.busted && !s.noOfficer && ev.carAlive && ev.carSpeed < CAR_STOPPED) {
          actions.push('vystup');
          s.officer = true;
        }
        if (s.arrived === null && (ev.officerAt || s.scene >= SCENE_WAIT || (!s.officer && s.noOfficer)))
          s.arrived = Math.min(s.scene, SCENE_WAIT);
        if (!s.busted && (ev.skip || s.scene >= darkStart(s.arrived) + FADE_TIME)) bust();
        else if (s.busted && ev.skip) s.after = FADE_TIME;
        if (s.busted && s.after >= FADE_TIME) {
          s.scene = 0;
          s.arrived = null;
          s.busted = false;
          s.after = 0;
          go('klid');
        }
        break;
      }
    }
    if (s.state === before) break;
  }
  // prezentace: zámek ovládání, čekání hlídky, ztmavení, ruce nahoru a stůj
  const inScene = s.state === 'zatceni';
  s.lock = inScene && !s.busted;
  s.hold = s.officer && (s.state !== 'navrat' || s.time <= PATROL_WAIT);
  if (!inScene) s.fade = 0;
  else if (s.busted) s.fade = Math.max(0, 1 - s.after / FADE_TIME);
  else s.fade = Math.min(1, Math.max(0, (s.scene - darkStart(s.arrived)) / FADE_TIME));
  const handsWanted = s.lock && s.arrived !== null;
  s.hands = s.busted || !inScene ? 0 : Math.min(1, Math.max(0, s.hands + (handsWanted ? dt : -dt) / HANDS_RISE));
  const stujWanted = s.officer && (s.state === 'u hrace' || (s.lock && ev.officerAt));
  s.stuj = Math.min(1, Math.max(0, s.stuj + (stujWanted ? dt : -dt) / STUJ_RISE));
  return actions;
}

/**
 * Místo u boku auta car (yaw, rozměry type.len a type.wid): side 1 = vlevo (dveře řidiče), -1 = vpravo,
 * ahead = posun dopředu od středu, gap = odstup od boku. Vlevo od směru (sin yaw, cos yaw) je (cos, -sin).
 */
export function carSidePoint(car, side, ahead, gap) {
  const fx = Math.sin(car.yaw),
    fz = Math.cos(car.yaw);
  const out = (car.type?.wid ?? 1.8) / 2 + gap;
  return { x: car.x + fx * ahead + fz * out * side, z: car.z + fz * ahead - fx * out * side };
}

/** Kde policista vystoupí: u levých předních dveří, jinak u pravých, jinak za autem (první volné). */
export function officerDoors(car) {
  const back = -((car.type?.len ?? 4.5) / 2 + DOOR_GAP);
  return [
    carSidePoint(car, 1, DOOR_AHEAD, DOOR_GAP),
    carSidePoint(car, -1, DOOR_AHEAD, DOOR_GAP),
    carSidePoint(car, 0, back, 0),
  ];
}

/** Kde se policista zastaví u pěšího hráče: STOP_GAP od něj na straně, odkud přibíhá. */
export function footStop(player, officer, fallback) {
  let dx = officer.x - player.x,
    dz = officer.z - player.z,
    d = Math.hypot(dx, dz);
  if (d < 1e-3) {
    dx = fallback.x - player.x;
    dz = fallback.z - player.z;
    d = Math.hypot(dx, dz) || 1;
  }
  return { x: player.x + (dx / d) * STOP_GAP, z: player.z + (dz / d) * STOP_GAP };
}

/** Policista podle čísla auta (stálý pro hlídku). */
export function officerProfession(car) {
  const ids = PROFESSION_ROLES.policie;
  return ids[Math.abs(Math.round(car?.id ?? 0)) % ids.length];
}

const _exit = { x: 0, y: 0, z: 0 };

/** Napojení scény na hru: výběr hlídky, policista mezi chodci, zámek ovládání, ztmavení a přeskočení. */
export class ArrestScene {
  constructor(game, mode = arrestMode((name) => PARAMS.get(name))) {
    this.game = game;
    this.mode = mode;
    this.s = newArrest();
    this.car = null;
    this.officer = null;
    this.skipRequested = false;
    this.curtain = null;
  }

  /** Hraje se scéna? (ne s ?zatykani=puvodni ani bez modelu profesí) */
  get enabled() {
    return this.mode !== 'puvodni' && professionsActive();
  }

  /** Je zamčené ovládání (scéna zatčení před Game._busted)? */
  get locked() {
    return this.s.lock;
  }

  get state() {
    return this.s.state;
  }

  /** Přeskočí scénu (klávesa, tlačítko ovladače nebo klepnutí). */
  skip() {
    if (this.s.state === 'zatceni') this.skipRequested = true;
  }

  /**
   * Zámek ovládání během scény: pohyb a akce se zahodí, menu (Esc) zůstane. Tlačítko ovladače scénu
   * přeskočí. Volá se po přečtení vstupu ve snímku.
   */
  lockInput(input, pad) {
    if (!this.s.lock) return;
    if (pad?.pressed) this.skip();
    input.moveX = input.moveY = 0;
    input.runAmount = 0;
    input.lift = 0;
    input.down = false;
    input.handbrake = this.game.mode === 'car';
    for (const action of [...input.pressed]) if (action !== 'menu') input.pressed.delete(action);
  }

  /** Krok scény po výpočtu doby zatýkání v Game._updateWanted (previous = doba v minulém kroku). */
  update(dt, previous, nearCar) {
    const g = this.game,
      s = this.s,
      focus = g.focus;
    if (s.state === 'klid' && !s.officer) this.car = nearCar;
    const car = this.car;
    const carAlive = !!car && car.mode === 'police' && car.health > 0 && g.vehicles.cars.includes(car);
    const o = this.officer;
    const goal = o ? this._goal(o) : null;
    const ev = {
      bust: g.bust,
      previous,
      carNear: carAlive && Math.hypot(car.x - focus.x, car.z - focus.z) < 9,
      carSpeed: car ? Math.hypot(car.vx || 0, car.vz || 0) : 0,
      carAlive,
      officerAt: !!(o && goal && s.state !== 'navrat' && Math.hypot(o.x - goal.x, o.z - goal.z) < AT_GOAL),
      officerHome: !!(o && goal && s.state === 'navrat' && Math.hypot(o.x - goal.x, o.z - goal.z) < 2 * AT_GOAL),
      officerDown: !!o && (o.removed || o.state === 'down' || g.falls.active.has(o)),
      skip: this.skipRequested,
    };
    this.skipRequested = false;
    if (s.officer && ev.officerDown) this._release(false);
    for (const action of stepArrest(s, ev, dt)) {
      if (action === 'vystup' && !this._spawn()) {
        s.officer = false;
        s.noOfficer = true;
        if (s.state !== 'zatceni') s.state = 'klid';
      } else if (action === 'zatkni') {
        this._removeOfficer();
        g._busted();
        g.player.handsUp = 0;
        g.peds.afterArrest?.(g.player);
      } else if (action === 'nastup') this._removeOfficer();
      else if (action === 'pesky') this._release(true);
    }
    if (car) car.arrestHold = s.hold && carAlive;
    const officer = this.officer;
    if (officer) {
      officer.arrestGoal = s.state === 'vystupuje' || s.state === 'klid' ? null : this._goal(officer);
      officer.arrestFace = s.state === 'navrat' ? null : focus;
      officer.stuj = s.stuj;
    }
    g.player.handsUp = g.mode === 'foot' ? s.hands : 0;
    this._present();
  }

  /** Cíl policisty: u hráče (pěšky STOP_GAP od něj, u auta dveře řidiče, u MHD přední dveře), při návratu dveře hlídky. */
  _goal(o) {
    const g = this.game;
    if (this.s.state === 'navrat') return this.car ? carSidePoint(this.car, 1, DOOR_AHEAD, DOOR_GAP) : null;
    if (g.mode === 'car' && g.car) return carSidePoint(g.car, 1, 0.35, 0.7);
    if (g.mode === 'transit' && g.ride) {
      const p = g.transit.exitPoint(g.ride, _exit);
      return { x: p.x, z: p.z };
    }
    return footStop(g.focus, o, this.car ?? o);
  }

  _spawn() {
    const g = this.game,
      w = g.world,
      car = this.car;
    const free = (p) => !w.blocked(p.x, p.z, 0.35) && w.buildingAt(p.x, p.z) < 0 && !w.isWater(p.x, p.z);
    const door = officerDoors(car).find(free);
    if (!door) return false;
    const mesh = makeProfessionMesh(officerProfession(car));
    if (!mesh) return false;
    g.peds.police ??= new PoliceWalkers(g.peds);
    const p = g.peds._person(door.x, door.z, mesh);
    p.police = officerProfession(car);
    p.arrest = true;
    p.speed = OFFICER_SPEED;
    p.yaw = Math.atan2(g.focus.x - door.x, g.focus.z - door.z);
    this.officer = p;
    return true;
  }

  _removeOfficer() {
    const o = this.officer;
    this.officer = null;
    if (!o) return;
    const i = this.game.peds.peds.indexOf(o);
    if (i >= 0) this.game.peds.remove(i);
  }

  /** Policista zůstane jako chodec (hlídka odjela nebo je vrak), nebo leží po srážce (walk = false). */
  _release(walk) {
    const o = this.officer;
    this.officer = null;
    if (!o) return;
    o.arrest = false;
    o.arrestGoal = o.arrestFace = null;
    o.stuj = 0;
    if (walk) this.game.peds.joinSidewalk?.(o);
  }

  /** Ztmavení a nápověda k přeskočení (jen v prohlížeči). */
  _present() {
    const s = this.s;
    if (!this.curtain && (s.fade > 0 || s.lock)) this._createCurtain();
    if (!this.curtain) return;
    const { curtain, hint } = this.curtain;
    curtain.hidden = !(s.fade > 0);
    curtain.style.opacity = String(s.fade);
    hint.hidden = !s.lock;
  }

  _createCurtain() {
    const canvas = globalThis.document?.getElementById('game');
    if (!canvas) return;
    const curtain = document.createElement('div'),
      hint = document.createElement('p');
    curtain.id = 'arrest-curtain';
    hint.id = 'arrest-skip';
    hint.textContent = 'Přeskočit: klávesa, tlačítko ovladače nebo klepnutí';
    curtain.hidden = hint.hidden = true;
    // za plátnem a před HUD, aby hláška o zatčení byla vidět i ve tmě
    canvas.after(curtain, hint);
    const skip = (event) => {
      if (event.code === 'Escape' || event.repeat) return;
      this.skip();
    };
    addEventListener('keydown', skip);
    addEventListener('pointerdown', skip);
    this.curtain = { curtain, hint };
  }
}
