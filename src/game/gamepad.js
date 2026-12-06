import { clamp } from '../util/math.js';

export const PAD = {
  south: 1 << 0,
  east: 1 << 1,
  west: 1 << 2,
  north: 1 << 3,
  leftBumper: 1 << 4,
  rightBumper: 1 << 5,
  leftTrigger: 1 << 6,
  rightTrigger: 1 << 7,
  view: 1 << 8,
  menu: 1 << 9,
  leftStick: 1 << 10,
  rightStick: 1 << 11,
  up: 1 << 12,
  down: 1 << 13,
  left: 1 << 14,
  right: 1 << 15,
};
const dpad = PAD.up | PAD.down | PAD.left | PAD.right;
const move = 1 << 16;
const look = 1 << 17;
const brake = 1 << 18;
const gas = 1 << 19;
const noInput = { held: 0, pressed: 0, navigation: 0, x: 0, y: 0, rx: 0, ry: 0, lt: 0, rt: 0 };

function axis(raw) {
  return Number.isFinite(raw) ? clamp(raw, -1, 1) : 0;
}

export function radialStick(rawX, rawY, out = [0, 0]) {
  const x = axis(rawX),
    y = axis(rawY);
  const length = Math.hypot(x, y);
  const deadZone = 0.19;
  if (length <= deadZone) {
    out[0] = 0;
    out[1] = 0;
  } else {
    const scale = (Math.min(length, 1) - deadZone) / ((1 - deadZone) * length);
    out[0] = x * scale;
    out[1] = y * scale;
  }
  return out;
}

export function trigger(button) {
  const raw = Number.isFinite(button?.value) ? button.value : Number(Boolean(button?.pressed));
  return clamp((raw - 0.05) / 0.95, 0, 1);
}

function sample(pad, raw, stick) {
  let buttons = 0;
  for (let b = 0; b < 16; b++) {
    if (pad.buttons[b]?.pressed || pad.buttons[b]?.value >= 0.55) buttons |= 1 << b;
  }
  const [x, y] = radialStick(pad.axes[0], -pad.axes[1], stick);
  const [rx, ry] = radialStick(pad.axes[2], pad.axes[3], stick);
  const lt = trigger(pad.buttons[6]),
    rt = trigger(pad.buttons[7]);
  const motion = (x || y ? move : 0) | (rx || ry ? look : 0) | (lt ? brake : 0) | (rt ? gas : 0);
  // Páčka těsně za mrtvou zónou může řídit už vybraný ovladač, sama ho však nepřevezme.
  const intent =
    buttons |
    (Math.hypot(x, y) >= 0.13 ? move : 0) |
    (Math.hypot(rx, ry) >= 0.13 ? look : 0) |
    (lt >= 0.13 ? brake : 0) |
    (rt >= 0.13 ? gas : 0);
  raw.buttons = buttons;
  raw.motion = motion;
  raw.intent = intent;
  raw.x = x;
  raw.y = y;
  raw.rx = rx;
  raw.ry = ry;
  raw.lt = lt;
  raw.rt = rt;
}

export class GamepadReader {
  constructor() {
    this.devices = new Map();
    this.stick = [0, 0];
    this.repeat = new Map();
    this.active = undefined;
    this.context = undefined;
    this.frame = 0;
    this.rearm = false;
  }

  clear() {
    this.devices.clear();
    this.active = undefined;
    this.repeat.clear();
    this.rearm = true;
  }

  poll(pads, now, context) {
    this.frame++;
    const changed = this.context !== undefined && context !== this.context;
    this.context = context;
    let active;
    let candidate;
    let taken = false;
    for (const pad of pads) {
      if (!pad?.connected || pad.mapping !== 'standard') continue;
      const key = pad.index;
      let record = this.devices.get(key);
      if (record?.id !== pad.id) {
        record = { key, id: pad.id, buttons: 0, intent: 0, block: 0, raw: {} };
        this.devices.set(key, record);
      }
      const raw = record.raw;
      sample(pad, raw, this.stick);
      record.seen = this.frame;
      if (this.rearm || changed) record.block = raw.buttons | raw.motion;
      else record.block &= raw.buttons | raw.motion;
      const pressed = raw.buttons & ~record.buttons & ~record.block;
      record.newIntent = raw.intent & ~record.intent & ~record.block;
      if (!candidate && record.newIntent) candidate = record;
      record.intent = raw.intent;
      record.buttons = raw.buttons;
      record.pressed = pressed;
      if (this.active === record) active = record;
    }
    for (const [key, record] of this.devices) if (record.seen !== this.frame) this.devices.delete(key);
    if (this.active && !active) {
      // Při ztrátě ovladače musí i ostatní zařízení nechat držené ovladače vrátit do klidu.
      for (const record of this.devices.values()) record.block = record.raw.buttons | record.raw.motion;
      candidate = undefined;
    }
    if (candidate && (!active || !(active.raw.intent & ~active.block))) {
      taken = candidate !== active;
      active = candidate;
    }
    this.rearm = false;
    if (changed || taken || active !== this.active) this.repeat.clear();
    this.active = active;
    if (!active) return noInput;

    const { raw, pressed, block } = active;
    const held = raw.buttons & ~block;
    let navigation = pressed & dpad;
    for (const key of [PAD.up, PAD.down, PAD.left, PAD.right]) {
      if (!(held & key)) this.repeat.delete(key);
      else if (pressed & key) this.repeat.set(key, now + 330);
      else if (now >= (this.repeat.get(key) ?? Infinity)) {
        navigation |= key;
        this.repeat.set(key, now + 110);
      }
    }
    return {
      held,
      pressed,
      navigation,
      x: block & move ? 0 : raw.x,
      y: block & move ? 0 : raw.y,
      rx: block & look ? 0 : raw.rx,
      ry: block & look ? 0 : raw.ry,
      lt: block & brake ? 0 : raw.lt,
      rt: block & gas ? 0 : raw.rt,
    };
  }
}

export function browserGamepad(setPadActive) {
  const reader = new GamepadReader();
  let focused = true;
  let supported = typeof navigator.getGamepads === 'function';
  const reset = () => {
    reader.clear();
    setPadActive(false);
  };
  window.addEventListener('blur', () => {
    focused = false;
    reset();
  });
  window.addEventListener('focus', () => {
    focused = true;
  });
  window.addEventListener('gamepaddisconnected', (event) => {
    if (event.gamepad.index === reader.active?.key) reset();
  });
  document.addEventListener('visibilitychange', reset);
  return (now, context) => {
    if (!supported || !focused || document.hidden) return noInput;
    try {
      const previous = reader.active;
      const frame = reader.poll(navigator.getGamepads(), now, context);
      if (reader.active?.newIntent) setPadActive(true);
      else if (previous && !reader.active) setPadActive(false);
      return frame;
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      supported = false;
      reset();
      return noInput;
    }
  };
}
