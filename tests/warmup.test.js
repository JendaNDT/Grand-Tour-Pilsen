import test from 'node:test';
import assert from 'node:assert/strict';
import { applyQualityProfile, QUALITY } from '../src/config.js';
import { warmup } from '../src/game/warmup.js';

test('načítání oznámí stejnou vzdálenost, jakou připravuje každá předvolba', async () => {
  const previous = QUALITY.name;
  try {
    for (const [profile, metres] of Object.entries({ low: 620, medium: 1100, high: 1600, ultra: 1600 })) {
      applyQualityProfile(profile);
      const loadText = {};
      let prepared;
      const chunks = {
        prepareStart(_focus, view) {
          prepared = view;
        },
      };
      await warmup({ chunks }, null, null, loadText, null, () => true);
      assert.equal(prepared, metres);
      assert.equal(loadText.textContent, `Připravuji okolí do ${metres.toLocaleString('cs-CZ')} m…`);
    }
  } finally {
    applyQualityProfile(previous);
  }
});
