import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { encodeSnapshot, snapshot } from '../android/export.mjs';

const read = path => readFile(new URL('../public' + path, import.meta.url));

test('iPhone installation uses local icons and opens the selected language', async () => {
  for (const [start, lang] of [['/', 'zh'], ['/en/', 'en']]) {
    const html = (await read(start + 'index.html')).toString();
    assert.ok(html.includes('href="/app/' + lang + '.webmanifest"'));
    assert.match(html, /rel="apple-touch-icon".+icon-180\.png/);
    const manifest = JSON.parse(await read('/app/' + lang + '.webmanifest'));
    assert.equal(manifest.start_url, start);
    assert.equal(manifest.scope, '/');
    assert.equal(manifest.display, 'standalone');
    for (const i of [...manifest.icons, { src: '/app/icon-180.png', sizes: '180x180' }]) {
      const icon = await read(i.src);
      assert.equal(icon.readUInt32BE(0), 0x89504e47);
      assert.equal(icon.readUInt32BE(16) + 'x' + icon.readUInt32BE(20), i.sizes);
    }
  }
});

test('the home page only enables cache management for installed clients', async () => {
  const code = (await read('/app/install.js')).toString();
  for (const [userAgent, standalone, enabled] of [
    ['Browser', false, false], ['UESCArchive/1.1', false, false],
    ['UESCArchive/1.2.0', false, true], ['Safari', true, true]
  ]) {
    const links = { hidden: true };
    const document = {
      documentElement: { lang: 'zh-CN' },
      querySelector: selector => selector === '.installed-links' ? links : null,
      getElementById: () => null
    };
    vm.runInNewContext(code, {
      document, navigator: { userAgent, standalone }, matchMedia: () => ({ matches: false })
    });
    assert.equal(!links.hidden, enabled, userAgent);
  }
});

test('the web reader includes all Android entries and self-contained item previews', async () => {
  const bytes = await read('/offline/index.json');
  const data = JSON.parse(bytes);
  const version = JSON.parse(await read('/offline/version.json'));
  assert.equal(version.size, bytes.length);
  assert.equal(version.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(data.revision, version.revision);
  assert.equal(data.schema, 1);
  assert.ok((await read('/sw.js')).includes(version.revision));
  assert.deepEqual(data.rows, JSON.parse(JSON.stringify(snapshot())));
  for (const row of data.rows) {
    for (const v of row.variants) if (v.image) assert.match(data.previews[v.image], /^data:image\/webp;base64,UklGR/);
  }
});

test('a new build date alone never triggers an archive download', () => {
  const make = (date, title, preview) => encodeSnapshot([{ title }], { cover: preview }, date).version;
  const version = make('2026-01-01', '资料', 'a');
  assert.equal(make('2026-01-02', '资料', 'a').revision, version.revision);
  assert.notEqual(make('2026-01-01', '新资料', 'a').revision, version.revision);
  assert.notEqual(make('2026-01-01', '资料', 'b').revision, version.revision);
});

test('the reader switches caches only after a verified download and reuses unchanged data', async () => {
  const bytes = await read('/offline/index.json');
  const version = JSON.parse(await read('/offline/version.json'));
  const origin = 'https://marathon.uesc.top';
  const previous = 'uesc-reader-v1';
  const stores = new Map([[previous, new Map()], ['another-cache', new Map()]]);
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async key => stores.delete(key),
    match: async (url, { cacheName }) => stores.get(cacheName)?.get(url)?.clone(),
    open: async key => {
      if (!stores.has(key)) stores.set(key, new Map());
      return {
        addAll: async () => { if (outOfSpace) throw Error('quota exceeded'); },
        put: async (url, res) => stores.get(key).set(url, res)
      };
    }
  };
  let outOfSpace = false, content = Buffer.from(bytes), activated = false;
  content[content.length - 2] ^= 1;
  const calls = [];
  const fetch = async url => {
    calls.push(url);
    return new Response(url.startsWith('/offline/version.json?') ? JSON.stringify(version) : content);
  };
  function worker(code) {
    const handlers = {};
    const self = {
      addEventListener: (event, fn) => { handlers[event] = fn; },
      skipWaiting: async () => { activated = true; }, clients: { claim() {} }
    };
    class SiteRequest extends Request {
      constructor(url, options) { super(new URL(url, origin), options); }
    }
    vm.runInNewContext(code, { self, caches, fetch, crypto: webcrypto, Response, Request: SiteRequest, TextDecoder });
    return event => handlers[event]({ waitUntil: promise => promise });
  }
  const code = (await read('/sw.js')).toString();
  const run = worker(code);
  await assert.rejects(run('install'), /Incomplete offline data/);
  assert.equal(activated, false);
  content = bytes;
  outOfSpace = true;
  await assert.rejects(run('install'), /quota exceeded/);
  assert.deepEqual(await caches.keys(), [previous, 'another-cache']);
  outOfSpace = false;
  await run('install');
  assert.ok(activated && stores.has(previous));
  assert.equal(calls.at(-1), '/offline/index.json?v=' + version.sha256);
  await run('activate');
  assert.ok(!stores.has(previous) && stores.has('another-cache'));
  calls.length = 0;
  const next = worker(code.replace('const name = prefix +', "const name = prefix + 'new-' +"));
  await next('install');
  await next('activate');
  assert.deepEqual(calls, []);
  const saved = [...stores.keys()].find(k => k.startsWith('uesc-reader-'));
  assert.deepEqual(Buffer.from(await stores.get(saved).get('/offline/index.json').arrayBuffer()), bytes);
});

test('the offline worker leaves APKs, saves and third-party requests alone', async () => {
  const handlers = {};
  const origin = 'https://marathon.uesc.top';
  const self = { location: { origin }, navigator: { onLine: false }, addEventListener: (k, fn) => { handlers[k] = fn; } };
  const cache = { match: async key => 'saved ' + key };
  let network;
  vm.runInNewContext((await read('/sw.js')).toString(), {
    self, URL, Response, caches: { open: async () => cache }, fetch: async () => network()
  });
  function request(path, mode = 'navigate', method = 'GET') {
    let result;
    handlers.fetch({ request: { method, mode, url: new URL(path, origin).href }, respondWith: p => { result = p; } });
    return result;
  }
  assert.equal(await request('/offline/'), 'saved /offline/');
  assert.equal(await request('/offline/index.json', 'cors'), 'saved /offline/index.json');
  assert.equal((await request('/en/')).headers.get('location'), origin + '/en/offline/');
  for (const path of ['/downloads/marathon.apk', '/schemas/api/v1/save/', 'https://example.org/']) {
    assert.equal(request(path), undefined);
  }
  assert.equal(request('/', 'navigate', 'POST'), undefined);
  self.navigator.onLine = true;
  network = () => new Response('latest');
  assert.equal(await (await request('/contracts/comms/uesc.mp4','cors')).text(), 'latest');
  assert.equal(await (await request('/')).text(), 'latest');
  network = () => { throw Error('no connection'); };
  assert.equal((await request('/equipment/')).headers.get('location'), origin + '/offline/');
});
