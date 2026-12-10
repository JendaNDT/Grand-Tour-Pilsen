// Klávesnice, myš, dotyk a ovladač používají společný stav vstupu.
import { IS_TOUCH } from '../config.js';
import { cameraLookDelta, DEFAULT_CAMERA_LOOK } from './camera-look.js';
import { cameraTapSequence } from './camera-taps.js';
import { clearPadFocus } from './gamepad-ui.js';

const touch = { x: 0, y: 0, gas: false, brake: false, hand: false, active: false };
let resetTouchUi = null;

export function createHoldTracker(onChange) {
  const ids = new Set();
  const sync = () => onChange(ids.size > 0);
  return {
    start(touches) {
      for (const t of touches) ids.add(t.identifier);
      sync();
    },
    end(touches) {
      for (const t of touches) ids.delete(t.identifier);
      sync();
    },
    reset() {
      ids.clear();
      sync();
    },
    get active() {
      return ids.size > 0;
    },
  };
}

export const input = {
  moveX: 0, // -1 vlevo … 1 vpravo
  moveY: 0, // -1 vzad … 1 vpřed
  runAmount: 0,
  handbrake: false, // mezerník (ruční brzda / skok / stoupání)
  lift: 0,
  down: false, // Shift ve vrtulníku = klesání
  freeLooking: false,
  lookDX: 0,
  lookDY: 0,
  zoom: 0,
  pressed: new Set(),
  enabled: false,
  usedTouch: false,
  resetTouch() {
    Object.assign(touch, { x: 0, y: 0, active: false, gas: false, brake: false, hand: false });
    resetTouchUi?.();
    this.moveX = 0;
    this.moveY = 0;
    this.runAmount = 0;
    this.handbrake = false;
    this.lift = 0;
    this.lookDX = 0;
    this.lookDY = 0;
    this.zoom = 0;
  },
};

const keys = new Set();
const KEYMAP = {
  KeyF: 'action',
  KeyE: 'action',
  Enter: 'action',
  KeyJ: 'job',
  KeyM: 'map',
  KeyC: 'camera',
  KeyV: 'recenterCamera',
  KeyH: 'horn',
  KeyL: 'beams',
  KeyO: 'photo',
  KeyR: 'reset',
  Escape: 'menu',
  KeyP: 'menu',
  KeyN: 'time',
};

function refreshKeys() {
  let x = 0,
    y = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
  kb.x = x;
  kb.y = y;
  kb.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  kb.space = keys.has('Space');
}
const kb = { x: 0, y: 0, run: false, space: false };

export function initInput(
  canvas,
  allowFreeLook,
  allowCameraGesture = () => true,
  cameraLook = () => DEFAULT_CAMERA_LOOK,
) {
  let dragging = false;
  const mouseTaps = cameraTapSequence(8);
  const canLook = () => input.enabled && allowCameraGesture();
  const look = (dx, dy, device) => {
    const change = cameraLookDelta(dx, dy, device, cameraLook());
    input.lookDX += change.dx;
    input.lookDY += change.dy;
  };
  const locked = () => document.pointerLockElement === canvas;
  const release = () => {
    dragging = false;
    mouseTaps.cancel();
    input.pressed.delete('recenterCamera');
    input.lookDX = input.lookDY = 0;
    if (locked()) document.exitPointerLock();
  };
  addEventListener('pointerdown', clearPadFocus, true);
  addEventListener('keydown', clearPadFocus, true);
  addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && locked()) {
      e.preventDefault();
      release();
      return;
    }
    if (!input.enabled) {
      if (e.code === 'Escape') input.pressed.add('menu');
      return;
    }
    if (
      e.target instanceof HTMLElement &&
      e.target.closest(':is(#minigolf-panel, #bowling-panel) :is(input, button)') &&
      (e.code === 'Space' || e.code === 'Enter' || (e.target instanceof HTMLInputElement && e.code.startsWith('Arrow')))
    )
      return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (!e.repeat && KEYMAP[e.code]) input.pressed.add(KEYMAP[e.code]);
    keys.add(e.code);
    refreshKeys();
  });
  addEventListener('keyup', (e) => {
    keys.delete(e.code);
    refreshKeys();
  });
  addEventListener('blur', () => {
    keys.clear();
    refreshKeys();
    release();
  });

  // myš: tažením se otáčí kamera, kolečkem se přibližuje
  canvas.addEventListener('pointerdown', async (e) => {
    if (e.pointerType !== 'mouse' || !canLook()) return;
    dragging = true;
    if (e.button === 0) mouseTaps.start(e.clientX, e.clientY, e.timeStamp);
    else mouseTaps.cancel();
    if (e.button === 0 && allowFreeLook() && !locked() && canvas.requestPointerLock) {
      try {
        await canvas.requestPointerLock();
      } catch {
        // Prohlížeč může zámek odmítnout. Kamera se pak stále ovládá tažením.
      }
    }
  });
  document.addEventListener('pointerlockchange', () => {
    input.freeLooking = locked() && allowFreeLook();
    dragging = false;
    if (!locked()) mouseTaps.cancel();
    input.lookDX = input.lookDY = 0;
    if (locked() && !allowFreeLook()) release();
  });
  addEventListener('mouseup', (e) => {
    dragging = false;
    if (e.button === 0 && canLook() && mouseTaps.end(e.timeStamp)) input.pressed.add('recenterCamera');
  });
  addEventListener('mousemove', (e) => {
    if (canLook() && (locked() ? allowFreeLook() : dragging)) {
      mouseTaps.move(e.movementX, e.movementY);
      look(e.movementX, e.movementY, 'mouse');
    }
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (canLook()) input.zoom += Math.sign(e.deltaY) * Math.log(1.12);
      e.preventDefault();
    },
    { passive: false },
  );
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  const cancelTouchLook = IS_TOUCH ? initTouch(canvas, canLook, look) : null;
  return () => {
    if (locked() && !allowFreeLook()) release();
    if (!canLook()) {
      dragging = false;
      mouseTaps.cancel();
      input.pressed.delete('recenterCamera');
      cancelTouchLook?.();
    }
  };
}

let updateTouchLabels;
function initTouch(canvas, canLook, look) {
  const gas = document.getElementById('tb-gas'),
    brake = document.getElementById('tb-brake');
  const hand = document.getElementById('tb-hand');
  let shownMode;
  updateTouchLabels = (mode) => {
    if (mode === shownMode) return;
    shownMode = mode;
    gas.setAttribute(
      'aria-label',
      mode === 'heli' ? 'Stoupat' : mode === 'foot' ? 'Jít vpřed' : mode === 'bike' ? 'Šlapat' : 'Plyn',
    );
    brake.setAttribute('aria-label', mode === 'heli' ? 'Klesat' : mode === 'foot' ? 'Jít vzad' : 'Brzdit');
    hand.setAttribute(
      'aria-label',
      mode === 'heli' ? 'Stoupat' : mode === 'foot' ? 'Skočit' : mode === 'bike' ? 'Brzda elektrokola' : 'Ruční brzda',
    );
  };
  updateTouchLabels('foot');
  document.body.classList.add('touch');
  const stick = document.getElementById('stick');
  const knob = stick.querySelector('i');
  let stickId = null;
  const cameraTouches = new Map();
  const touchTaps = cameraTapSequence(12);
  const cancelLook = () => {
    cameraTouches.clear();
    touchTaps.cancel();
    input.pressed.delete('recenterCamera');
    input.lookDX = input.lookDY = input.zoom = 0;
  };
  const setStick = (t) => {
    const r = stick.getBoundingClientRect();
    let dx = (t.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let dy = (t.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(dx, dy);
    if (l > 1) {
      dx /= l;
      dy /= l;
    }
    touch.x = dx;
    touch.y = -dy;
    touch.active = true;
    knob.style.transform = `translate(${dx * 36}px, ${dy * 36}px)`;
  };
  stick.addEventListener(
    'touchstart',
    (e) => {
      const t = e.changedTouches[0];
      stickId = t.identifier;
      setStick(t);
      input.usedTouch = true;
      e.preventDefault();
    },
    { passive: false },
  );
  stick.addEventListener(
    'touchmove',
    (e) => {
      for (const t of e.changedTouches) if (t.identifier === stickId) setStick(t);
      e.preventDefault();
    },
    { passive: false },
  );
  const endStick = (e) => {
    for (const t of e.changedTouches)
      if (t.identifier === stickId) {
        stickId = null;
        touch.x = touch.y = 0;
        touch.active = false;
        knob.style.transform = '';
      }
  };
  stick.addEventListener('touchend', endStick);
  stick.addEventListener('touchcancel', endStick);

  const holdTrackers = [];
  const hold = (id, prop) => {
    const el = document.getElementById(id);
    const tracker = createHoldTracker((active) => {
      touch[prop] = active;
      el.classList.toggle('on', active);
    });
    holdTrackers.push(tracker);
    const on = (e) => {
      tracker.start(e.changedTouches);
      input.usedTouch = true;
      e.preventDefault();
    };
    const off = (e) => {
      tracker.end(e.changedTouches);
      e.preventDefault();
    };
    el.addEventListener('touchstart', on, { passive: false });
    el.addEventListener('touchend', off, { passive: false });
    el.addEventListener('touchcancel', off, { passive: false });
  };
  resetTouchUi = () => {
    stickId = null;
    cancelLook();
    knob.style.transform = '';
    for (const tracker of holdTrackers) tracker.reset();
  };
  window.addEventListener('blur', () => input.resetTouch());
  hold('tb-gas', 'gas');
  hold('tb-brake', 'brake');
  hold('tb-hand', 'hand');
  const tap = (id, action, available = () => true) => {
    const button = document.getElementById(id);
    const press = () => {
      if (!input.enabled || button.hidden || !available()) return false;
      input.pressed.add(action);
      return true;
    };
    button.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (press()) input.usedTouch = true;
      },
      { passive: false },
    );
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.stopPropagation();
      if (event.repeat) event.preventDefault();
    });
    button.addEventListener('click', press);
  };
  tap('tb-act', 'action');
  tap('tb-job', 'job');
  tap('tb-map', 'map');
  tap('tb-camera', 'camera', canLook);
  tap('tb-reset', 'recoverCar');
  tap('tb-wave', 'horn');

  const distance = () => {
    if (cameraTouches.size !== 2) return 0;
    const [a, b] = cameraTouches.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  // Evidujeme jen prsty položené přímo na herní obraz, ne na páčku nebo pedály.
  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (canLook()) {
        const beginning = cameraTouches.size === 0 && e.changedTouches.length === 1;
        for (const t of e.changedTouches) cameraTouches.set(t.identifier, t);
        if (beginning) {
          const t = e.changedTouches[0];
          touchTaps.start(t.clientX, t.clientY, e.timeStamp);
        } else {
          touchTaps.cancel();
          input.lookDX = input.lookDY = 0;
        }
      }
      e.preventDefault();
    },
    { passive: false },
  );
  canvas.addEventListener(
    'touchmove',
    (e) => {
      if (!canLook()) cancelLook();
      const before = distance();
      for (const t of e.changedTouches) {
        const prev = cameraTouches.get(t.identifier);
        if (!prev) continue;
        if (cameraTouches.size === 1) {
          const dx = t.clientX - prev.clientX;
          const dy = t.clientY - prev.clientY;
          touchTaps.move(dx, dy);
          look(dx, dy, 'touch');
        }
        cameraTouches.set(t.identifier, t);
      }
      const after = distance();
      if (before > 1 && after > 1) input.zoom += Math.log(before / after);
      e.preventDefault();
    },
    { passive: false },
  );
  const endLook = (e) => {
    for (const t of e.changedTouches) {
      const prev = cameraTouches.get(t.identifier);
      if (!prev) continue;
      cameraTouches.delete(t.identifier);
      touchTaps.move(t.clientX - prev.clientX, t.clientY - prev.clientY);
      if (canLook() && touchTaps.end(e.timeStamp)) input.pressed.add('recenterCamera');
    }
  };
  canvas.addEventListener('touchend', endLook);
  canvas.addEventListener('touchcancel', cancelLook);
  return cancelLook;
}

/** Sjednotí držení kláves, dotyk i páčky ovladače pro aktuální režim. */
export function pollInput(mode, pad) {
  updateTouchLabels?.(mode);
  let x = kb.x,
    y = kb.y;
  if (touch.active) {
    x = touch.x;
    y = touch.y;
  }
  if (mode !== 'heli') {
    if (touch.gas) y = 1;
    if (touch.brake) y = -1;
  }
  input.moveX = Math.abs(x) < 0.12 ? 0 : x;
  input.moveY = Math.abs(y) < 0.12 ? 0 : y;
  const sprint = touch.active ? Math.max(0, Math.min(1, (Math.hypot(touch.x, touch.y) - 0.7) / 0.3)) : 0;
  input.runAmount = kb.run ? 1 : sprint * sprint * (3 - 2 * sprint);
  input.handbrake = kb.space || touch.hand;
  input.down = kb.run;
  input.lift = Number(input.handbrake || touch.gas) - Number(input.down || touch.brake);
  if (pad && !touch.active && !touch.gas && !touch.brake && !touch.hand) {
    // Ve vozidle lze zatáčet klávesou a dávkovat plyn spouští. Pěší směr má vždy jediný zdroj.
    if (!kb.x && (pad.driving || !kb.y)) input.moveX = pad.x;
    if (!kb.y && (pad.driving || !kb.x)) input.moveY = pad.y;
    if (pad.run && !kb.x && !kb.y) input.runAmount = 1;
    input.handbrake ||= pad.handbrake;
    if (mode === 'heli' && !kb.space && !kb.run) input.lift = pad.lift;
  }
  if (input.debugSteer !== undefined) {
    input.moveX = input.debugSteer;
    input.moveY = input.debugThr;
  }
}

export function endFrame() {
  input.pressed.clear();
  input.lookDX = 0;
  input.lookDY = 0;
  input.zoom = 0;
}

export function simulateKey(code, down) {
  if (down) {
    keys.add(code);
    if (KEYMAP[code]) input.pressed.add(KEYMAP[code]);
  } else keys.delete(code);
  refreshKeys();
}
