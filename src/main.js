import { allowed } from './game/player-state.js';
// Start hry: načtení dat, menu a hlavní smyčka.
import { aboutHtml, helpHtml } from './game/about-text.js';
import packageInfo from '../package.json' with { type: 'json' };
import { initPhoneLocation } from './game/phone-location.js';
import { PhotoMode } from './game/photo-mode.js';
import { loadJolt } from './physics/jolt.js';
import { PhysicsWorld } from './physics/world.js';
import { warmup } from './game/warmup.js';
import { loadAll } from './data.js';
import { createSession } from './game/session.js';
import { Game } from './game/game.js';
import { initClockSettings, initSettings } from './game/settings-ui.js';
import { DEFAULT_CAMERA_LOOK } from './game/camera-look.js';
import { initInput, input } from './game/input.js';
import { initMenu } from './game/menu.js';
import { AreaMap } from './game/area-map.js';
import { initWorkUI } from './game/work-ui.js';
import { resultText } from './game/missions.js';
import { createGameLoop } from './game/game-loop.js';
import { createCrashGuard } from './game/crash-guard.js';
import { getRandomSeed, initializeRandom } from './game/random.js';
import { createFrameProfiler } from './game/frame-profiler.js';
import { installDebugApi } from './game/debug-api.js';
import { initPerfPanel } from './game/perf-panel.js';
import { IS_TOUCH, DEBUG, PARAMS, QUALITY, refreshSavedGraphics } from './config.js';
import { setupRenderer } from './game/renderer-setup.js';
import { enterFullscreen, fullscreenOnPlay } from './game/fullscreen.js';
import { createConfirmDialog } from './game/confirm-dialog.js';
import { startProfessions } from './game/professions.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const loadText = $('loadtext');
const bar = document.querySelector('#bar i');
initializeRandom(PARAMS.get('seed'));

const guard = createCrashGuard();
const confirmation = createConfirmDialog($('game-confirm'));
let startupFailed = false;
const session = createSession($, loadText, () => startupFailed);

function fail(error) {
  if (startupFailed) return;
  startupFailed = true;
  session.release();
  const entry = guard.record(error);
  console.error(entry.stack || entry.message);
  loadText.textContent = `Hru se nepodařilo spustit: ${entry.message}`;
  $('btn-transfer').hidden = true;
  $('menu-buttons').classList.add('hidden');
  $('loading').classList.remove('hidden');
}

function reportGlobalError(error) {
  if (!window.__ready) {
    fail(error);
    return;
  }
  const entry = guard.record(error);
  console.error(entry.stack || entry.message);
}

addEventListener('error', (event) => reportGlobalError(event.error ?? event.message));
addEventListener('unhandledrejection', (event) => reportGlobalError(event.reason));

const crashDialog = $('crash');
crashDialog.addEventListener('cancel', (event) => event.preventDefault());
$('crash-reload').addEventListener('click', () => location.reload());
if (DEBUG) {
  $('crash-copy').addEventListener('click', async () => {
    const status = $('crash-copy-status');
    try {
      await navigator.clipboard.writeText($('crash-errors').textContent);
      status.textContent = 'Zkopírováno.';
    } catch {
      status.textContent = 'Kopírování se nezdařilo. Text můžeš označit a zkopírovat ručně.';
    }
  });
}

function showCrash(errors) {
  confirmation.cancel();
  if (DEBUG) {
    $('crash-errors').textContent = [
      `Semínko ${getRandomSeed()}`,
      ...errors.map((error) => error.stack || error.message),
    ].join('\n\n');
    $('crash-details').hidden = false;
  }
  crashDialog.showModal();
}

function welcomePlayer(game) {
  if (!game.hasSave && !game.jobs.job && !game.shifts.active && !game.cabin) {
    game.hud.toast('Vítej v Plzni! Stojíš na náměstí Republiky.', 'big', 5000);
    setTimeout(
      () =>
        game.hud.toast(
          IS_TOUCH
            ? 'Tlačítkem F nastoupíš do auta, ✉ ti dá zakázku.'
            : 'Klávesou F nastoupíš do auta, J ti dá zakázku, M otevře mapu.',
          '',
          7000,
        ),
      1500,
    );
  } else if (game.activities.interrupted) {
    game.hud.toast(
      game.activities.interruptedGolf
        ? 'Minigolf byl při načtení přerušen.'
        : game.activities.interrupted.bowling
          ? 'Bowling byl při načtení přerušen.'
          : game.activities.interrupted.targets
            ? 'Po načtení jsi zpět u terčů v Lobzích.'
            : 'Zkušební trasa byla při načtení přerušena.',
      '',
      5800,
    );
  } else if (game.bikes.interrupted) {
    game.hud.toast('Půjčené elektrokolo se vrátilo na výchozí stanoviště.', '', 5800);
  } else if (game.shifts.last?.state === 'interrupted' && game.shifts.last.note === 'Načtení uložené hry') {
    game.hud.toast('Rozpracovaná směna byla při načtení přerušena.', 'bad', 5800);
  } else if (game.jobs.last?.state === 'interrupted' && game.jobs.last.note === 'Načtení uložené hry') {
    game.hud.toast(resultText(game.jobs.last), 'bad', 5800);
  }
}

function bindPauseMap(game, state, menu, navigation, play, hasPlayed, cancelLocation) {
  let mapFromPause = false;
  const openMap = () => {
    if (!allowed(game, 'updateCity')) return;
    cancelLocation();
    mapFromPause = true;
    menu.classList.add('hidden');
    game.toggleMap(true);
    $('bigmap-canvas').focus({ preventScroll: true });
  };
  $('btn-map').onclick = openMap;
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || guard.fatal) return;
    if (event.code !== 'Escape' && !(mapFromPause && event.code === 'KeyM')) return;
    if (menu.classList.contains('hidden') && !mapFromPause) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    input.pressed.clear();
    if (mapFromPause) game.toggleMap(false);
    else if (!navigation.back() && hasPlayed()) play();
  });
  game.areaMap = new AreaMap(
    game,
    () => {
      const resume = Boolean(game._resumeAfterMap);
      game._resumeAfterMap = false;
      if (!mapFromPause) return;
      mapFromPause = false;
      if (resume) {
        play();
        return;
      }
      menu.classList.remove('hidden');
      navigation.show(true);
      $('btn-map').focus({ preventScroll: true });
    },
    confirmation.ask,
  );
  $('minimap').addEventListener('click', () => {
    if (state.running && allowed(game, 'openMap')) game.toggleMap(true);
  });
  return openMap;
}

async function resetProgress(game, trigger) {
  const confirmed = await confirmation.ask(
    'Začít od začátku?',
    'Smaže se celý uložený postup včetně peněz, auta, zakázek a objevených památek.',
    { acceptLabel: 'Smazat postup', trigger },
  );
  if (!confirmed) return;
  if (game.clearSave()) location.reload();
  else await confirmation.ask('Postup se nepodařilo smazat', 'Zkus to znovu.', { notice: true, trigger });
}

function bindPlayControls(game, state, rendering, syncMouseLock, initialCamera) {
  const { perf } = state;
  let firstPlay = true;
  const perfPanel = DEBUG ? initPerfPanel(perf, rendering, game, () => state.running && !game.mapOpen) : null;
  const menu = $('menu');
  const showClock = initClockSettings($, game, confirmation.ask, () => {
    updateWork();
    navigation.refresh();
  });
  const controls = { game, guard };
  const openMenu = () => {
    if (!allowed(controls, 'openMenu')) return;
    confirmation.cancel();
    if (game.mapOpen) game.toggleMap(false);
    if (game.activities.playingTargets) game.activities.targets.hide();
    state.running = false;
    input.enabled = false;
    input.resetTouch();
    game.paused = true;
    syncMouseLock();
    perfPanel?.close();
    menu.classList.remove('hidden');
    game.hud.show(false);
    const cityAllowed = allowed(game, 'updateCity');
    for (const id of ['btn-photo', 'btn-map', 'btn-jobs', 'btn-here-now']) $(id).disabled = !cityAllowed;
    game.audio.suspend();
    game.save();
    input.pressed.clear();
    navigation.show(true);
  };
  const play = () => {
    if (guard.fatal) return;
    cancelLocation();
    // Prohlížeč dovolí celou obrazovku jen hned po kliknutí, proto dřív než cokoli dalšího.
    if (fullscreenOnPlay(game.fullscreenEnabled)) void enterFullscreen();
    menu.classList.add('hidden');
    game.hud.show(true);
    state.running = true;
    input.enabled = true;
    game.paused = false;
    state.last = performance.now();
    perf?.reset();
    game.audio.start();
    game.audio.resume();
    if (game.activities.playingTargets) game.activities.targets.show();
    if (firstPlay) {
      state.playStartedAt = state.last;
      if (initialCamera && !game.cabin) {
        game.camera.position.copy(initialCamera.position);
        game.camera.quaternion.copy(initialCamera.rotation);
        game.postfx?.resetHistory();
      }
      firstPlay = false;
      welcomePlayer(game);
    }
  };
  let photoFromPlay = false;
  const photo = new PhotoMode(game, canvas, () => {
    photo.close();
    if (photoFromPlay) play();
    else {
      menu.classList.remove('hidden');
      game.render();
      navigation.show(!firstPlay);
      $('btn-photo').focus();
    }
  });
  const openPhoto = () => {
    if (!allowed(controls, 'openPhoto')) return;
    cancelLocation();
    photoFromPlay = state.running;
    state.running = false;
    input.enabled = false;
    input.resetTouch();
    game.paused = true;
    syncMouseLock();
    input.pressed.clear();
    game.audio.suspend();
    game.hud.show(false);
    menu.classList.add('hidden');
    photo.open();
    state.last = performance.now();
  };
  $('btn-photo').addEventListener('click', openPhoto);
  $('btn-play').addEventListener('click', play);
  const updateWork = initWorkUI(game, play, () => navigation.refresh());
  updateWork();
  const cancelLocation = initPhoneLocation(game, {
    button: $('btn-here-now'),
    status: $('here-status'),
    active: () => !guard.fatal && !firstPlay && game.paused && !menu.classList.contains('hidden') && !game.mapOpen,
    canUse: () => allowed(game, 'updateCity'),
    play,
    openMap: () => openMap(),
    showClock,
    ask: confirmation.ask,
  });
  window.addEventListener('pagehide', () => {
    cancelLocation();
    confirmation.cancel();
  });
  const navigation = initMenu(game, updateWork, showClock, cancelLocation);
  navigation.show(false);
  $('btn-garage').onclick = () => {
    if (!game.mapOpen || !game.garage.near) return;
    openMenu();
    navigation.openGarage();
  };
  const openMap = bindPauseMap(game, state, menu, navigation, play, () => !firstPlay, cancelLocation);
  initSettings($, game, canvas, perf, () => state.running);
  showClock();
  $('btn-reset').addEventListener('click', (event) => resetProgress(game, event.currentTarget));
  $('btn-menu').addEventListener('click', openMenu);
  const resize = () => {
    if (guard.fatal) return;
    game.resize();
    if (!state.running && !game.graphicsBusy) game.render();
  };
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.running) openMenu();
  });
  state.photo = photo;
  session.bind(game, { hasPlayed: () => !firstPlay, isRunning: () => state.running, photo, guard });

  const padMenu = {
    context: navigation.padContext,
    update(pad) {
      if (!menu.classList.contains('hidden')) {
        navigation.padInput(pad, () => {
          if (!firstPlay) play();
        });
      }
    },
  };
  return { play, openMenu, openPhoto, padMenu, resize };
}

async function boot() {
  if (!(await session.acquire())) return;
  const stopped = () => startupFailed || session.departed;
  refreshSavedGraphics();
  const graphics = await setupRenderer(canvas, stopped);
  if (!graphics || stopped()) return;
  const { renderer, rendering } = graphics;
  const [data, jolt] = await Promise.all([
    loadAll(
      (p) => {
        bar.style.width = `${Math.round(p * 75)}%`;
      },
      undefined,
      // Nízká předvolba stromy podle výšky nepoužije, tak se jejich 2,3 MB nestahují (E130).
      { canopy: QUALITY.canopyPerChunk > 0 },
    ),
    loadJolt(),
  ]);
  if (stopped()) return;
  bar.style.width = '80%';
  loadText.textContent = 'Stavím město…';
  await new Promise((r) => setTimeout(r, 30));
  if (stopped()) return;
  const physics = new PhysicsWorld(jolt);
  const game = new Game(renderer, data, physics);
  session.attach(game);
  const perf = DEBUG || PARAMS.get('adapt') !== '0' ? createFrameProfiler(game, { sampleEvery: DEBUG ? 1 : 16 }) : null;
  const controls = { game, input };
  const syncMouseLock = initInput(
    canvas,
    () => allowed(controls, 'mouseLock'),
    () => allowed(game, 'cameraGesture'),
    () => (game.cabin ? DEFAULT_CAMERA_LOOK : game.cameraLook),
  );
  if (PARAMS.has('hour') || PARAMS.has('date')) {
    game.setClock(PARAMS.get('date'), PARAMS.has('hour') ? +PARAMS.get('hour') : game.hour);
  }

  const initialCamera = await warmup(game, renderer, canvas, loadText, bar, stopped);
  if (stopped()) return;
  // Model profesí (E145) se stahuje až po startu, start hry nezdrží (?profese=0 nic nestahuje).
  startProfessions(game);
  canvas.style.visibility = '';
  $('loading').classList.add('hidden');
  $('menu-buttons').classList.remove('hidden');
  $('panel-help').innerHTML = helpHtml({ touch: IS_TOUCH, debug: DEBUG });
  $('panel-about').innerHTML = aboutHtml(data.meta, rendering, packageInfo.version);
  if (IS_TOUCH) $('touch').classList.remove('hidden');

  const state = { running: false, last: 0, playStartedAt: 0, perf, photo: null };
  const { play, openMenu, openPhoto, padMenu, resize } = bindPlayControls(
    game,
    state,
    rendering,
    syncMouseLock,
    initialCamera,
  );
  const loop = createGameLoop(state, {
    game,
    guard,
    openMenu,
    openPhoto,
    padMenu,
    resize,
    syncMouseLock,
    showCrash,
    confirmation,
  });
  await renderer.setAnimationLoop(loop);
  if (stopped()) {
    game.saveEnabled = false;
    await renderer.setAnimationLoop(null);
    return;
  }

  if (DEBUG)
    installDebugApi({
      game,
      perf,
      play,
      setRunning: (value) => {
        state.running = value;
      },
    });
  window.__ready = true;
  if (PARAMS.has('autoplay')) play();
}

boot().catch(fail);
