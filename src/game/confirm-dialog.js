import { PAD } from './gamepad.js';
import { markPadFocus, navigatePad } from './gamepad-ui.js';

export function createConfirmDialog(dialog) {
  const title = dialog.querySelector('h2');
  const message = dialog.querySelector('p');
  const accept = dialog.querySelector('[data-accept]');
  const cancel = dialog.querySelector('[data-cancel]');
  let pending;

  function finish(accepted) {
    if (!pending) return;
    const { resolve, trigger } = pending;
    pending = null;
    dialog.close();
    trigger?.focus({ preventScroll: true });
    resolve(accepted);
  }

  accept.addEventListener('click', () => finish(true));
  cancel.addEventListener('click', () => finish(false));
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    finish(false);
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) finish(false);
  });
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      (dialog.ownerDocument.activeElement === accept && !cancel.hidden ? cancel : accept).focus();
    } else if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
    }
  });

  return {
    get open() {
      return dialog.open;
    },
    ask(heading, text, { acceptLabel = 'Pokračovat', notice = false, trigger } = {}) {
      if (pending || dialog.open) return Promise.resolve(false);
      title.textContent = heading;
      message.textContent = text;
      accept.textContent = notice ? 'Rozumím' : acceptLabel;
      cancel.hidden = notice;
      const previous = trigger ?? dialog.ownerDocument.activeElement;
      dialog.showModal();
      (notice ? accept : cancel).focus();
      return new Promise((resolve) => {
        pending = { resolve, trigger: previous };
      });
    },
    cancel: () => finish(false),
    updatePad(pad) {
      if (pad.pressed & PAD.east) {
        markPadFocus();
        finish(false);
      } else {
        navigatePad(dialog, pad);
      }
    },
  };
}
