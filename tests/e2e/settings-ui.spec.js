import { expect, test } from '@playwright/test';
import { gameUrl } from './game-url.js';
import { openPause, waitForGame } from './ready.js';

test('obnovení stránky zachová všechny volby v nastavení', async ({ page }, info) => {
  test.setTimeout(Math.max(info.timeout, process.env.CI ? 600_000 : 180_000));
  await page.goto(gameUrl('/?debug&view=300&adapt=0', { weather: null }));
  await waitForGame(page);
  await page.locator('#btn-settings').click();
  const expected = new Map();
  const sound = page.locator('#sound-enabled');
  await expect(sound).toBeChecked();
  await expect(page.locator('#camera-mouse')).toBeVisible();
  await expect(page.locator('#camera-touch')).toBeHidden();
  // Zkouška běží s adapt=0. Ukládání této volby se ověřuje samostatně v resolution-ui.spec.js.
  await expect(page.getByLabel('Dynamické rozlišení')).toBeDisabled();
  await expect(page.getByLabel('Dynamické rozlišení')).not.toBeChecked();
  for (const control of await page
    .locator('#panel-settings input[type=checkbox]:not(#adaptive-resolution, #sound-enabled)')
    .all()) {
    const id = await control.getAttribute('id');
    await expect(control).toBeEnabled();
    const next = !(await control.isChecked());
    await control.setChecked(next);
    expected.set(id, next);
  }
  const volumes = page.getByRole('group', { name: 'Zvuk', exact: true }).getByRole('slider');
  await expect(volumes).toHaveCount(5);
  const expectedVolumes = ['25', '40', '55', '70', '85'];
  for (const [index, volume] of (await volumes.all()).entries()) await volume.fill(expectedVolumes[index]);
  await sound.uncheck();
  expected.set('sound-enabled', false);
  for (const volume of await volumes.all()) await expect(volume).toBeDisabled();
  await expect(page.locator('#spatial-sound')).toBeDisabled();
  await expect(page.locator('#sound-options-note')).toBeVisible();
  const selects = ['steering', 'graphics-quality', 'weather-mode'];
  for (const id of selects) {
    const control = page.locator('#' + id);
    const current = await control.inputValue();
    const next =
      id === 'graphics-quality'
        ? 'low'
        : await control
            .locator('option')
            .evaluateAll((options, previous) => options.find((option) => option.value !== previous).value, current);
    await control.selectOption(next);
    if (id === 'graphics-quality') await page.waitForFunction(() => !window.__game.graphicsBusy);
    await expect(control).toBeEnabled();
    expected.set(id, next);
  }
  await page.locator('#game-time').fill('13:25');
  await page.locator('#clock-settings button[type=submit]').click();
  await page.reload();
  await waitForGame(page);
  await page.locator('#btn-settings').click();
  for (const [id, value] of expected) {
    const control = page.locator('#' + id);
    if (typeof value === 'boolean') await expect(control).toBeChecked({ checked: value });
    else await expect(control).toHaveValue(value);
  }
  for (const id of ['motion-blur', 'sun-beams', 'atmosphere-fx']) {
    await expect(page.locator('#' + id)).toBeDisabled();
    await expect(page.locator('#' + id + '-note')).toBeVisible();
  }
  for (const id of ['sun-flare', 'foliage-fx', 'particles-enabled', 'orthophoto-enabled'])
    await expect(page.locator('#' + id)).toBeEnabled();
  await expect(page.locator('#spatial-sound')).toBeDisabled();
  await sound.check();
  await expect(page.locator('#sound-options-note')).toBeHidden();
  await expect(page.locator('#spatial-sound')).toBeEnabled();
  for (const [index, volume] of (await volumes.all()).entries()) {
    await expect(volume).toBeEnabled();
    await expect(volume).toHaveValue(expectedVolumes[index]);
  }
  await expect(page.locator('#game-time')).toHaveValue('13:25');
});

test('změna počasí a částic v pauze překreslí scénu bez kroku hry', async ({ page }) => {
  await page.goto(gameUrl('/?debug&quality=low&view=300&adapt=0'));
  await waitForGame(page);
  await openPause(page);
  await page.locator('#btn-settings').click();
  const initialTime = await page.evaluate(() => {
    const game = window.__game;
    const { x, y, z } = game.focus;
    game.particles.emit('sparks', x, y + 1, z, 6);
    game.particles.update(0, [], game.focus);
    const render = game.render.bind(game);
    window.__previewFrames = 0;
    game.render = () => {
      window.__previewFrames++;
      render();
    };
    return game.particles.time;
  });
  const state = () =>
    page.evaluate(() => {
      const { particles, weather } = window.__game;
      return {
        drawn: window.__previewFrames,
        visible: particles.mesh.visible,
        time: particles.time,
        mode: weather.mode,
      };
    });
  const particles = page.locator('#particles-enabled');
  await particles.uncheck();
  expect(await state()).toMatchObject({ drawn: 1, visible: false, time: initialTime });
  await particles.check();
  expect(await state()).toMatchObject({ drawn: 2, visible: true, time: initialTime });
  await page.locator('#weather-mode').selectOption('variable');
  expect(await state()).toMatchObject({ drawn: 3, mode: 'variable', time: initialTime });
});

test.describe('Nastavení na dotykovém telefonu', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } });

  test('čtyři sekce se vejdou na displej a připojená myš zpřístupní svou citlivost', async ({ page }) => {
    await page.addInitScript(() => {
      const match = window.matchMedia.bind(window);
      const mouse = Object.assign(new EventTarget(), { matches: false });
      window.matchMedia = (query) => (query === '(any-pointer: fine)' ? mouse : match(query));
      window.__plugMouse = () => {
        mouse.matches = true;
        mouse.dispatchEvent(new Event('change'));
      };
    });
    await page.goto(gameUrl('/?debug&quality=low&view=300&adapt=0'));
    await waitForGame(page);
    await page.locator('#btn-settings').tap();
    const groups = page.locator('#panel-settings').getByRole('group');
    await expect(groups).toHaveCount(4);
    for (const [index, name] of ['Ovládání a kamera', 'Grafika a obraz', 'Svět a čas', 'Zvuk'].entries()) {
      await expect(groups.nth(index)).toHaveAccessibleName(name);
    }
    const graphics = page.getByRole('group', { name: 'Grafika a obraz' });
    await expect(graphics.getByRole('checkbox', { name: 'Letecké snímky krajiny' })).toBeVisible();
    expect(await groups.evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth))).toBe(true);
    await expect(page.locator('#camera-mouse')).toBeHidden();
    await expect(page.locator('#camera-touch')).toBeVisible();
    await page.evaluate(() => window.__plugMouse());
    await expect(page.locator('#camera-mouse')).toBeVisible();
    await expect(page.locator('#camera-touch')).toBeVisible();
  });
});
