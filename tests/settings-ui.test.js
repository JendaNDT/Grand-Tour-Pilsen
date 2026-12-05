import assert from 'node:assert/strict';
import test from 'node:test';
import { bindCheckboxes } from '../src/game/settings-ui.js';
import { Particles } from '../src/fx/particles.js';

test('přepínače uloží volbu jednou, překreslí optiku v pauze a uplatní vedlejší účinky', () => {
  const controls = new Map();
  function element(id) {
    if (!controls.has(id))
      controls.set(id, {
        addEventListener(name, handler) {
          this[name] = handler;
        },
      });
    return controls.get(id);
  }
  let running = false,
    saves = 0,
    renders = 0,
    optics = 0,
    cleared = 0,
    limit;
  const game = {
    flareEnabled: false,
    foliageFxEnabled: true,
    sunBeamsEnabled: true,
    atmosphereFxEnabled: true,
    audio: { muted: true },
    cameraOcclusionEnabled: true,
    camInfo: {},
    chunks: { cameraFades: { clear: () => cleared++ } },
    particles: { enabled: true, mesh: { visible: true }, time: 0, last: 2, setEnabled: Particles.prototype.setEnabled },
    falls: {
      enabled: true,
      limit(value) {
        limit = value;
      },
    },
    save() {
      saves++;
    },
    render() {
      renders++;
    },
    applyOptics() {
      optics++;
    },
  };
  bindCheckboxes(element, game, () => running);
  const toggle = (id) => {
    const control = element(id);
    control.checked = !control.checked;
    control.change();
  };
  assert.equal(element('sound-enabled').checked, false);
  assert.equal(element('orthophoto-enabled').checked, false);
  assert.equal(element('foliage-fx').checked, true);
  assert.equal(element('sun-beams').checked, true);
  assert.equal(element('atmosphere-fx').checked, true);
  toggle('sun-flare');
  assert.deepEqual([game.flareEnabled, saves, renders, optics], [true, 1, 1, 1]);
  toggle('foliage-fx');
  assert.deepEqual([game.foliageFxEnabled, saves, renders, optics], [false, 2, 2, 2]);
  toggle('sun-beams');
  assert.deepEqual([game.sunBeamsEnabled, saves, renders, optics], [false, 3, 3, 3]);
  toggle('atmosphere-fx');
  assert.deepEqual([game.atmosphereFxEnabled, saves, renders, optics], [false, 4, 4, 4]);
  running = true;
  toggle('sun-flare');
  assert.deepEqual([game.flareEnabled, saves, renders, optics], [false, 5, 4, 5]);
  toggle('particles-enabled');
  toggle('falls-enabled');
  assert.deepEqual(
    [game.particles.mesh.visible, game.particles.enabled, game.falls.enabled, limit, saves],
    [false, false, false, 0, 7],
  );
  running = false;
  assert.equal(element('camera-occlusion').checked, true);
  toggle('camera-occlusion');
  assert.deepEqual([game.cameraOcclusionEnabled, cleared, saves, renders], [false, 1, 8, 5]);
  toggle('particles-enabled');
  assert.deepEqual([game.particles.mesh.visible, game.particles.enabled, saves, renders], [true, true, 9, 6]);
  game.particles.time = game.particles.last;
  toggle('particles-enabled');
  toggle('particles-enabled');
  assert.deepEqual([game.particles.mesh.visible, game.particles.enabled, saves, renders], [false, true, 11, 8]);
});
