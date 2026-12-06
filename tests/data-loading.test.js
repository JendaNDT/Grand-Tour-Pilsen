import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fetchBuffer, loadAll, loadCanopy } from '../src/data.js';
import { World } from '../src/world/world.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));
const LIMITS = { idle: 12_000, total: 90_000 };

/** Odpověď, do které test sype data po kouskách; zrušení signálu čtení přeruší jako skutečný fetch. */
function slowResponse(signal, headers = {}) {
  const queue = [];
  let waiting = null;
  signal.addEventListener('abort', () => waiting?.reject(signal.reason));
  return {
    push(bytes) {
      const item = { done: false, value: Uint8Array.from(bytes) };
      if (waiting) waiting.resolve(item);
      else queue.push(item);
      waiting = null;
    },
    end() {
      if (waiting) waiting.resolve({ done: true });
      else queue.push({ done: true });
      waiting = null;
    },
    response: {
      ok: true,
      headers: new Headers(headers),
      body: {
        getReader: () => ({
          read() {
            if (signal.aborted) return Promise.reject(signal.reason);
            if (queue.length) return Promise.resolve(queue.shift());
            return new Promise((resolve, reject) => {
              waiting = { resolve, reject };
            });
          },
        }),
      },
    },
  };
}

const bytesOf = (buffer) => [...new Uint8Array(buffer)];

test('stažení s Content-Length vrátí přesně přijatá data, i když hlavička neodpovídá', async () => {
  const body = [1, 2, 3, 4, 5, 6, 7, 8];
  const make = (headers) => async () => new Response(Uint8Array.from(body), { headers });
  for (const length of [8, 5, 20]) {
    const got = await fetchBuffer('x', null, undefined, make({ 'content-length': String(length) }));
    assert.deepEqual(bytesOf(got), body, `Content-Length ${length}`);
    assert.equal(got.byteLength, body.length);
  }
  // Komprimovaná odpověď má délku před rozbalením, ta se nesmí použít.
  const zip = await fetchBuffer('x', null, undefined, make({ 'content-length': '3', 'content-encoding': 'gzip' }));
  assert.deepEqual(bytesOf(zip), body);
});

test('stažení bez těla, s kousky i s hlášením průběhu', async () => {
  const noBody = async () => ({ ok: true, arrayBuffer: async () => Uint8Array.of(9, 9).buffer });
  assert.deepEqual(bytesOf(await fetchBuffer('x', null, LIMITS, noBody)), [9, 9]);
  const seen = [];
  const request = async (url, { signal }) => {
    const slow = slowResponse(signal);
    slow.push([1, 2]);
    slow.push([3]);
    slow.end();
    return slow.response;
  };
  assert.deepEqual(bytesOf(await fetchBuffer('x', (n) => seen.push(n), LIMITS, request)), [1, 2, 3]);
  assert.deepEqual(seen, [2, 1]);
  await assert.rejects(
    fetchBuffer('x', null, undefined, async () => new Response('nic', { status: 404 })),
    /\(404\)/,
  );
});

test('volitelná vrstva se vzdá až po 12 s bez dat, ne po 12 s celkem', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let slow;
  const request = async (url, { signal }) => (slow = slowResponse(signal)).response;
  const stalled = fetchBuffer('data/x.bin', null, LIMITS, request);
  stalled.catch(() => {});
  await flush();
  t.mock.timers.tick(11_999);
  await flush();
  slow.push([1]);
  await flush();
  // Dorazila data, čekání začíná znovu: soubor smí stahovat 30 s, když data stále přicházejí.
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(5_000);
    await flush();
    slow.push([2]);
    await flush();
  }
  slow.end();
  assert.deepEqual(bytesOf(await stalled), [1, 2, 2, 2, 2, 2]);

  const silent = fetchBuffer('data/y.bin', null, LIMITS, request);
  silent.catch(() => {});
  await flush();
  t.mock.timers.tick(12_000);
  await assert.rejects(silent, /data\/y\.bin: 12 s bez dat/);
});

test('pomalé kapání po bajtu se po 90 s vzdá, aby nezdrželo start', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let slow;
  const request = async (url, { signal }) => (slow = slowResponse(signal)).response;
  const trickle = fetchBuffer('data/z.bin', null, LIMITS, request);
  trickle.catch(() => {});
  await flush();
  for (let i = 0; i < 9; i++) {
    t.mock.timers.tick(10_000);
    await flush();
    slow.push([1]);
    await flush();
  }
  t.mock.timers.tick(10_000);
  await assert.rejects(trickle, /přes 90 s/);
});

function mockFiles(t, { failing = [] } = {}) {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    if (failing.some((part) => url.includes(part))) throw new TypeError('síť nedostupná');
    return new Response(await readFile('public' + url));
  });
  return urls;
}

test('nízká předvolba nestahuje stromy podle výšky a nabídne jejich dotažení', async (t) => {
  const urls = mockFiles(t);
  const progress = [];
  const low = await loadAll((p) => progress.push(p), undefined, { canopy: false });
  assert.ok(!urls.some((url) => url.includes('canopy-trees.bin')));
  assert.equal(low.canopyTrees, undefined);
  assert.equal(typeof low.canopyLoader, 'function');
  assert.ok(progress.at(-1) > 0.99, 'ukazatel dojde skoro do konce i bez vynechané vrstvy');
  const pack = await low.canopyLoader();
  assert.ok(urls.some((url) => url.includes('canopy-trees.bin')));
  assert.ok(pack.header.count > 0);
  // Vyšší předvolba dostane stejná data, jako kdyby je načetla hned.
  const high = await loadAll(() => {});
  assert.equal(high.canopyLoader, undefined);
  assert.equal(high.canopyTrees.header.count, pack.header.count);
  assert.deepEqual(high.canopyTrees.height, pack.height);
});

test('?stromy=puvodni vrstvu nestahuje ani neodkládá', async (t) => {
  const urls = mockFiles(t);
  globalThis.location = { search: '?stromy=puvodni' };
  t.after(() => delete globalThis.location);
  for (const options of [undefined, { canopy: false }]) {
    const city = await loadAll(() => {}, undefined, options);
    assert.equal(city.canopyTrees, undefined);
    assert.equal(city.canopyLoader, undefined);
  }
  assert.ok(!urls.some((url) => url.includes('canopy-trees.bin')));
});

test('dotažení stromů při výpadku sítě nebo se špatnými daty nevyhodí chybu', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let mode = 'ok';
  const request = async (url) => {
    if (mode === 'offline' && url.includes('canopy-trees.bin')) throw new TypeError('síť nedostupná');
    if (mode === 'garbage' && url.includes('canopy-trees.bin')) return new Response('neplatná data');
    return new Response(await readFile('public' + url));
  };
  const low = await loadAll(() => {}, request, { canopy: false });
  // assert.ok místo equal: při neshodě by se vypisovala celá vrstva stromů.
  mode = 'offline';
  assert.ok((await low.canopyLoader()) === null);
  mode = 'garbage';
  assert.ok((await low.canopyLoader()) === null);
  mode = 'ok';
  // Stromy z jiné verze budov nebo země by neseděly na mapu.
  assert.ok((await loadCanopy(1, { trees: 'a', buildings: 'b', land: 'c' }, request)) === null);
  assert.ok((await low.canopyLoader())?.header.count > 0, 'po obnovení sítě to příště vyjde');
});

test('ensureCanopy dotáhne vrstvu jednou, souběžná volání sdílí a při chybě ji zkusí znovu', async () => {
  const ensure = World.prototype.ensureCanopy;
  let calls = 0;
  let result = null;
  const world = {
    canopy: null,
    canopyLoading: null,
    _canopyIndex: (pack) => ({ pack }),
    canopyLoader: async () => {
      calls++;
      await flush();
      if (result instanceof Error) throw result;
      return result;
    },
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await ensure.call(world), false, 'chybějící data');
    result = new Error('síť');
    assert.equal(await ensure.call(world), false, 'chyba nevyletí ven');
    assert.ok(world.canopyLoader, 'loader zůstal pro další pokus');
    result = { header: 1 };
    const [first, second] = await Promise.all([ensure.call(world), ensure.call(world)]);
    assert.deepEqual([first, second], [true, true]);
    assert.equal(calls, 3, 'souběžná volání stáhla vrstvu jen jednou');
    assert.deepEqual(world.canopy, { pack: result });
    assert.equal(world.canopyLoader, null);
    assert.equal(await ensure.call(world), true);
    assert.equal(calls, 3);
  } finally {
    console.warn = warn;
  }
});

test('přepnutí na vyšší předvolbu dotáhne stromy před přestavbou, nízká nic netahá', async () => {
  const { rebuildGraphics } = await import('../src/game/game-renderer.js');
  for (const [profile, expected] of [
    ['low', 0],
    ['medium', 1],
    ['high', 1],
  ]) {
    let ensured = 0;
    const game = {
      world: {
        ensureCanopy: async () => {
          ensured++;
        },
      },
      postfx: null,
      env: {
        dispose() {
          throw new Error('stop');
        },
      },
    };
    await assert.rejects(rebuildGraphics(game, profile), /stop/);
    assert.equal(ensured, expected, profile);
  }
});
