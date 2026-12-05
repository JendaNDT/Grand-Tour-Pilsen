import { DEBUG, PARAMS } from '../config.js';
import { input } from './input.js';
import { browserGamepad, PAD } from './gamepad.js';
import { currentActivity } from './player-state.js';

export function createGameLoop(
  state,
  { game, guard, openMenu, openPhoto, padMenu, resize, syncMouseLock, showCrash, confirmation },
) {
  const { photo, perf } = state;
  const readGamepad = browserGamepad((active) => document.body.classList.toggle('using-gamepad', active));
  let testCrash = DEBUG ? PARAMS.get('chyba') : null;
  let displayScale = devicePixelRatio;
  const frame = (now) => {
    // Při přesunu mezi displeji se může změnit hustota pixelů i při stejné velikosti okna.
    if (devicePixelRatio !== displayScale) {
      displayScale = devicePixelRatio;
      resize();
    }
    if (confirmation.open) {
      state.last = now;
      input.pressed.clear();
      confirmation.updatePad(readGamepad(now, 'confirmation'));
      return;
    }
    const gameContext = currentActivity({ game, photo });
    let screen = gameContext;
    if (gameContext === 'menu') screen = 'menu/' + padMenu.context();
    if (gameContext === 'bowling' && !game.activities.bowling.modes.hidden) screen = 'bowling/modes';
    if (gameContext === 'targets' && game.activities.targets.round.finished) screen = 'targets/result';
    const pad = readGamepad(now, screen);
    const elapsed = Math.max(0, (now - state.last) / 1000);
    const dt = Math.min(0.05, elapsed);
    if (photo.active) {
      state.last = now;
      photo.update(dt, pad);
      return;
    }
    if (gameContext === 'map') game.areaMap.updatePad(pad, dt);
    if (!state.running) {
      state.last = now;
      if (gameContext === 'menu') padMenu.update(pad);
      // Při ručním krokování v ladicím režimu přečte stisk až následující krok.
      if (!input.enabled) input.pressed.clear();
      return;
    }
    const playing = gameContext !== 'map' && gameContext !== 'graphics';
    if (playing && pad.pressed & PAD.menu) input.pressed.add('menu');
    if (playing && pad.pressed & PAD.up && !['golf', 'pool', 'bowling', 'targets'].includes(gameContext)) {
      input.pressed.add('photo');
    }
    if (input.pressed.delete('photo')) {
      openPhoto();
      if (photo.active) return;
    }
    state.last = now;
    if (game.graphicsBusy) return;
    if (testCrash === 'jednorazova') {
      testCrash = null;
      throw new Error('Zkušební jednorázová chyba');
    }
    if (testCrash === 'trvala' && now - state.playStartedAt >= 3000) {
      throw new Error('Zkušební trvalá chyba');
    }
    if (input.pressed.has('menu')) {
      input.pressed.delete('menu');
      if (game.mapOpen) game.toggleMap(false);
      else {
        openMenu();
        return;
      }
    }
    game.padFrame = playing ? pad : null;
    try {
      if (perf) {
        perf.frame(dt, elapsed);
      } else {
        game.update(dt, elapsed);
        game.render();
      }
    } finally {
      game.padFrame = null;
    }
    syncMouseLock();
    if (perf) game.adapt(elapsed, perf.summary);
  };

  function stopAfterCrash() {
    game.saveEnabled = false;
    state.running = false;
    game.paused = true;
    input.enabled = false;
    input.pressed.clear();
    photo.active = false;
    void game.renderer.setAnimationLoop(null).catch(console.error);
    showCrash(guard.errors);
    syncMouseLock();
    game.audio.suspend();
  }

  return (now) => {
    if (guard.fatal || guard.run(frame, now)) return;
    const error = guard.errors.at(-1);
    console.error(error.stack || error.message);
    if (guard.fatal) stopAfterCrash();
  };
}
