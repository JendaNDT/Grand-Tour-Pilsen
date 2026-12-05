import assert from 'node:assert/strict';
import test from 'node:test';
import { createConfirmDialog } from '../src/game/confirm-dialog.js';

function dialogFixture() {
  const document = { activeElement: null };
  class Control extends EventTarget {
    focus() {
      document.activeElement = this;
    }

    click() {
      this.dispatchEvent(new Event('click'));
    }
  }
  const dialog = new Control();
  const accept = new Control();
  const cancel = new Control();
  const trigger = new Control();
  const heading = {};
  const message = {};
  const selectors = { h2: heading, p: message, '[data-accept]': accept, '[data-cancel]': cancel };
  dialog.ownerDocument = document;
  dialog.open = false;
  dialog.querySelector = (selector) => selectors[selector];
  dialog.showModal = () => {
    dialog.open = true;
  };
  dialog.close = () => {
    if (!dialog.open) return;
    dialog.open = false;
    dialog.dispatchEvent(new Event('close'));
  };
  trigger.focus();
  return { dialog, document, accept, cancel, trigger, heading, message };
}

test('potvrzení má bezpečný výchozí výběr, odmítne druhý dotaz a vrací zaměření', async () => {
  const { dialog, document, accept, cancel, trigger, heading, message } = dialogFixture();
  const confirmation = createConfirmDialog(dialog);
  const first = confirmation.ask('Změnit čas?', 'Přeruší se směna.', { acceptLabel: 'Změnit čas' });
  assert.equal(confirmation.open, true);
  assert.equal(document.activeElement, cancel);
  assert.equal(await confirmation.ask('Přesunout se?', 'Přeruší se jízda.'), false);
  assert.deepEqual(
    [heading.textContent, message.textContent, accept.textContent],
    ['Změnit čas?', 'Přeruší se směna.', 'Změnit čas'],
  );
  accept.click();
  assert.equal(await first, true);
  assert.equal(confirmation.open, false);
  assert.equal(document.activeElement, trigger);
});

test('zrušení a vnější zavření vrací false a informační hláška má jediné tlačítko', async () => {
  const { dialog, document, accept, cancel, trigger } = dialogFixture();
  const confirmation = createConfirmDialog(dialog);
  const first = confirmation.ask('Začít znovu?', 'Smaže se postup.');
  const cancelEvent = new Event('cancel', { cancelable: true });
  dialog.dispatchEvent(cancelEvent);
  assert.equal(cancelEvent.defaultPrevented, true);
  assert.equal(await first, false);

  const second = confirmation.ask('Chyba ukládání', 'Zkus to znovu.', { notice: true });
  assert.equal(cancel.hidden, true);
  assert.equal(accept.textContent, 'Rozumím');
  assert.equal(document.activeElement, accept);
  dialog.close();
  assert.equal(await second, false);
  assert.equal(document.activeElement, trigger);
  const third = confirmation.ask('Začít znovu?', 'Smaže se postup.');
  assert.equal(cancel.hidden, false);
  confirmation.cancel();
  assert.equal(await third, false);
});
