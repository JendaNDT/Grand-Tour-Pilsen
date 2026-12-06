import { acquireSaveLock } from './save-session.js';

export function createSession($, loadText, startupFailed) {
  let departed = false;
  let canSave = true;
  let channel, unlock, onLockLost, leaveGame, stopGame;
  const release = () => {
    try {
      stopGame?.();
      stopGame = null;
    } finally {
      unlock?.();
    }
  };
  addEventListener('pagehide', () => {
    departed = true;
    try {
      leaveGame?.();
    } finally {
      release();
    }
  });
  addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });

  async function acquire() {
    const transfer = $('btn-transfer');
    channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('plzen-predani-hry') : null;
    transfer.onclick = () => channel?.postMessage('prevzit');
    try {
      unlock = await acquireSaveLock(
        () => {
          if (startupFailed()) return;
          loadText.textContent = 'Hra je otevřená v jiné kartě. Po jejím zavření zde načtu aktuální postup.';
          transfer.hidden = !channel;
        },
        () => {
          canSave = false;
          onLockLost?.();
        },
      );
    } catch {
      canSave = false;
    }
    if (departed || startupFailed()) {
      release();
      return false;
    }
    transfer.hidden = true;
    loadText.textContent = 'Načítám město…';
    return true;
  }

  function attach(game) {
    stopGame = () => game.stopSimulation();
    game.saveEnabled = canSave;
    onLockLost = () => {
      game.saveEnabled = false;
      $('save-status').textContent = 'Spojení s uloženým postupem se přerušilo. Obnov stránku pro nové načtení.';
    };
    if (!canSave) $('save-status').textContent = 'Prohlížeč nyní neumožňuje ukládání postupu.';
  }

  function bind(game, { hasPlayed, isRunning, photo, guard }) {
    leaveGame = () => {
      if (hasPlayed() && !guard.fatal) game.save();
      game.saveEnabled = false;
      channel?.close();
    };
    if (channel)
      channel.onmessage = ({ data }) => {
        if (data !== 'prevzit' || !game.saveEnabled || isRunning() || photo.active || game.graphicsBusy) return;
        if (hasPlayed() && !game.save()) return;
        // Čekající karta má požadavek ve frontě. Stará stránka už nesmí znovu zapsat.
        game.saveEnabled = false;
        location.reload();
      };
  }

  return {
    acquire,
    attach,
    bind,
    release,
    get departed() {
      return departed;
    },
  };
}
