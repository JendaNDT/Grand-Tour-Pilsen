import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearLandmarkTextures,
  flushLandmarkTextures,
  GRACE_MS,
  landmarkTexture,
  landmarkTextureCount,
  landmarkTextureOwner,
  releaseLandmarkTexture,
} from '../src/world/landmark-materials.js';

function loader() {
  const loaded = [];
  const load = (url) => {
    const map = {
      url,
      disposed: 0,
      dispose() {
        this.disposed++;
      },
    };
    loaded.push(map);
    return map;
  };
  return { load, loaded };
}

test('textura památky se sdílí, dokud ji používá aspoň jedna dlaždice, a po odchodu poslední chvíli čeká', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  clearLandmarkTextures();
  const { load, loaded } = loader();
  const first = landmarkTexture('katedrala.svg', 4, load);
  const second = landmarkTexture('katedrala.svg', 4, load);
  assert.equal(first, second);
  assert.equal(loaded.length, 1, 'obrázek se dekóduje jednou');
  assert.equal(first.anisotropy, 4);
  assert.equal(landmarkTextureCount(), 1);
  releaseLandmarkTexture(first);
  t.mock.timers.tick(GRACE_MS * 2);
  assert.equal(first.disposed, 0, 'druhý uživatel ji pořád drží');
  releaseLandmarkTexture(second);
  t.mock.timers.tick(GRACE_MS - 1);
  assert.equal(first.disposed, 0, 'po odchodu čeká na návrat');
  // Návrat do dlaždice v pauze textuře zachová i její dekódování.
  assert.equal(landmarkTexture('katedrala.svg', 4, load), first);
  assert.equal(loaded.length, 1);
  t.mock.timers.tick(GRACE_MS * 3);
  assert.equal(first.disposed, 0, 'použitá textura se po návratu neuvolní');
  releaseLandmarkTexture(first);
  t.mock.timers.tick(GRACE_MS);
  assert.equal(first.disposed, 1, 'nepoužitá textura se po čekání uvolní');
  assert.equal(landmarkTextureCount(), 0);
  assert.notEqual(landmarkTexture('katedrala.svg', 4, load), first, 'po uvolnění se načte znovu');
  clearLandmarkTextures();
});

test('textury s jiným stupněm anizotropie jsou samostatné a úklid uvolní všechny', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  clearLandmarkTextures();
  const { load, loaded } = loader();
  const near = landmarkTexture('bory.svg', 4, load);
  const far = landmarkTexture('bory.svg', 2, load);
  assert.notEqual(near, far);
  assert.equal(far.anisotropy, 2);
  assert.equal(loaded.length, 2);
  clearLandmarkTextures();
  assert.equal(near.disposed + far.disposed, 2);
  assert.equal(landmarkTextureCount(), 0);
  // Opožděné uvolnění po úklidu ani nesprávně dvojí uvolnění nic nerozbije.
  releaseLandmarkTexture(near);
  t.mock.timers.tick(GRACE_MS * 2);
  assert.equal(near.disposed, 1);
});

test('předmět dlaždice při zániku texturu jen uvolní ze sdílení, nezničí ji', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  clearLandmarkTextures();
  const { load } = loader();
  const map = landmarkTexture('radnice.svg', 4, load);
  landmarkTexture('radnice.svg', 4, load);
  const owner = landmarkTextureOwner(map);
  owner.dispose();
  owner.dispose();
  t.mock.timers.tick(GRACE_MS * 2);
  assert.equal(map.disposed, 0, 'druhý uživatel ji pořád drží');
  landmarkTextureOwner(map).dispose();
  t.mock.timers.tick(GRACE_MS);
  assert.equal(map.disposed, 1);
});

test('vyprázdnění uvolní jen nepoužívané textury a nečeká na lhůtu', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  clearLandmarkTextures();
  const { load } = loader();
  const used = landmarkTexture('muzeum.svg', 4, load);
  const left = landmarkTexture('divadlo.svg', 4, load);
  releaseLandmarkTexture(left);
  flushLandmarkTextures();
  assert.equal(left.disposed, 1, 'opuštěná textura se uvolní hned');
  assert.equal(used.disposed, 0, 'používaná zůstane');
  assert.equal(landmarkTextureCount(), 1);
  // Zrušená lhůta opuštěné textury nesmí uvolnit nic podruhé.
  t.mock.timers.tick(GRACE_MS * 2);
  assert.equal(left.disposed, 1);
  clearLandmarkTextures();
  assert.equal(used.disposed, 1);
});
