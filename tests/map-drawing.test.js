import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelWidth, makeLabelPlacer, visibleLand } from '../src/game/map-drawing.js';

/** Plátno, které si pamatuje, kolikrát se měřil text, nastavovalo písmo a co se nakreslilo. */
function fakeCanvas() {
  const g = {
    measured: 0,
    fonts: 0,
    drawn: [],
    measureText(text) {
      g.measured++;
      return { width: text.length * 6 };
    },
    strokeText() {},
    fillText(text, x, y) {
      g.drawn.push([text, x, y, g.currentFont]);
    },
  };
  let font = '';
  Object.defineProperty(g, 'font', {
    get: () => font,
    set(value) {
      font = value;
      g.currentFont = value;
      g.fonts++;
    },
  });
  return g;
}

const view = { width: 400, height: 300, screen: (x, z) => [x, z] };

test('plochy viditelných dlaždic jsou seřazené, bez duplicit a při stejném rozsahu se nepočítají znovu', () => {
  const tiles = { cols: 3, rows: 2, land: [[0, 5], [2, 5], undefined, [9, 1], [], [7]] };
  const first = visibleLand(tiles, 0, 1, 0, 1);
  assert.deepEqual(first, [0, 1, 2, 5, 9]);
  assert.equal(visibleLand(tiles, 0, 1, 0, 1), first, 'stejný rozsah dá stejné pole');
  assert.deepEqual(visibleLand(tiles, 1, 2, 1, 1), [7]);
  assert.deepEqual(visibleLand(tiles, 0, 1, 0, 1), first);
  const other = { cols: 3, rows: 2, land: [[4], [], [], [], [], []] };
  assert.deepEqual(visibleLand(other, 0, 1, 0, 1), [4], 'každá mapa má vlastní paměť');
  assert.deepEqual(visibleLand(tiles, 0, 1, 0, 1), first);
});

test('šířka popisku se změří jednou pro každé písmo a text', () => {
  const g = fakeCanvas();
  assert.equal(labelWidth(g, '600 11px system-ui', 'Americká'), 48);
  assert.equal(labelWidth(g, '600 11px system-ui', 'Americká'), 48);
  assert.equal(g.measured, 1);
  assert.equal(labelWidth(g, '600 16px system-ui', 'Americká'), 48, 'jiná velikost se měří zvlášť');
  assert.equal(g.measured, 2);
});

function paint(g) {
  const label = makeLabelPlacer(g, view);
  label(100, 100, 'Americká třída', 11, '#fff', 4);
  label(110, 100, 'Americká třída', 11, '#fff', 4); // překrývá první, zamítne se
  label(300, 200, 'Klatovská', 16, '#fff', -8);
  label(-5, 50, 'mimo mapu', 11, '#fff'); // vlevo mimo plátno, bez měření
  label(2, 150, 'na kraji plátna', 11, '#fff', 4); // přesahuje okraj, zamítne se
}

test('popisky vyjdou při opakování stejně a bez nového měření textu', () => {
  const g = fakeCanvas();
  paint(g);
  const first = g.drawn.map((row) => row.join('|'));
  assert.equal(first.length, 2);
  assert.ok(first[0].startsWith('Americká třída|100|104|600 11px'));
  assert.ok(first[1].startsWith('Klatovská|300|192|600 16px'));
  const measured = g.measured;
  const fonts = g.fonts;
  g.drawn.length = 0;
  paint(g);
  assert.deepEqual(
    g.drawn.map((row) => row.join('|')),
    first,
  );
  assert.equal(g.measured, measured, 'druhý snímek už nic neměří');
  assert.equal(g.fonts - fonts, 2, 'písmo se nastaví jen u dvou nakreslených popisků');
});
