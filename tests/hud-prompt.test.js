import test from 'node:test';
import assert from 'node:assert/strict';
import { promptFor } from '../src/game/hud-prompt.js';

const ride = { stops: [[0, 'A & B']], stopIndex: 0, event: { trip: { exit: true } }, doorFraction: 1, canAlight: true };
for (const [name, state, html, actionLabel] of [
  ['chůze', { mode: 'foot', footAction: 'Vzít <kolo>' }, '<kbd>F</kbd>Vzít &lt;kolo&gt;', 'Vzít <kolo>'],
  [
    'akce na ovladači',
    { mode: 'foot', footAction: 'Nastoupit', gamepad: true },
    '<kbd>A / ✕</kbd>Nastoupit',
    'Nastoupit',
  ],
  [
    'směna na telefonu s ovladačem',
    { mode: 'transit', shift: true, touch: true, gamepad: true },
    'RT / R2 Plyn · LT / L2 Brzda · A / ✕ Dveře',
    'Obsloužit dveře',
  ],
  ['plavání', { mode: 'foot', swimming: true }, 'Plaveš…'],
  ['chůze bez akce', { mode: 'foot' }, ''],
  [
    'jízda na kole',
    { mode: 'bike', bike: 'Vrátit & zamknout' },
    '<kbd>F</kbd>Vrátit &amp; zamknout',
    'Vrátit & zamknout',
  ],
  ['směna na dotyku', { mode: 'transit', shift: true, touch: true }, '▲ Plyn · ▼ Brzda · F Dveře', 'Obsloužit dveře'],
  ['směna na klávesnici', { mode: 'transit', shift: true }, 'W Plyn · S Brzda · F Dveře', 'Obsloužit dveře'],
  [
    'zavřené dveře',
    { mode: 'transit', cabin: { action: 'Vystoupit' }, ride: { ...ride, doorFraction: 0.8 } },
    'Dveře jsou zavřené · A &amp; B · poslední zastávka na mapě',
    'Vystoupit',
  ],
  [
    'sedadlo',
    { mode: 'transit', cabin: { action: 'Sednout <sem>' }, ride },
    '<kbd>F</kbd>Sednout &lt;sem&gt; · A &amp; B · poslední zastávka na mapě',
    'Sednout <sem>',
  ],
  [
    'průchod',
    { mode: 'transit', cabin: {}, ride },
    'Přejdi k sedadlu nebo ke dveřím · A &amp; B · poslední zastávka na mapě',
  ],
  ['výstup', { mode: 'transit', ride }, '<kbd>F</kbd>Vystoupit · A &amp; B · poslední zastávka na mapě', 'Vystoupit'],
  [
    'příští zastávka',
    { mode: 'transit', ride: { ...ride, canAlight: false } },
    'Příští zastávka · A &amp; B · poslední zastávka na mapě',
  ],
  ['přistání', { mode: 'heli', heli: { landed: true, speed: 1 } }, '<kbd>F</kbd>Vystoupit', 'Vystoupit'],
  ['let', { mode: 'heli', heli: { landed: false, speed: 10 } }, '', 'Vystoupit'],
  ['auto', { mode: 'car' }, '', 'Vystoupit'],
])
  test('výzva · ' + name, () => assert.deepEqual(promptFor(state), { html, actionLabel }));
