import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { snapshot } from '../android/export.mjs';

const read = path => readFile(new URL('../public' + path, import.meta.url));

test('iPhone installation uses local icons and opens the selected language', async () => {
  for (const [start, lang] of [['/', 'zh'], ['/en/', 'en']]) {
    const html = (await read(start + 'index.html')).toString();
    assert.ok(html.includes('href="/app/' + lang + '.webmanifest"'));
    assert.match(html, /rel="apple-touch-icon".+icon-180\.png/);
    assert.match(html, /aria-controls="ios-guide"/);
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

test('the web reader includes all Android entries and self-contained item previews', async () => {
  const data = JSON.parse(await read('/offline/index.json'));
  assert.deepEqual(data.rows, JSON.parse(JSON.stringify(snapshot())));
  for (const row of data.rows) {
    for (const v of row.variants) if (v.image) assert.match(data.previews[v.image], /^data:image\/webp;base64,UklGR/);
  }
});

test('the offline worker leaves APKs, live assets and third-party requests alone', async () => {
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
  for (const path of ['/downloads/marathon.apk', '/contracts/comms/uesc.mp4', 'https://example.org/']) {
    assert.equal(request(path), undefined);
  }
  assert.equal(request('/', 'navigate', 'POST'), undefined);
  self.navigator.onLine = true;
  network = () => new Response('latest');
  assert.equal(await (await request('/')).text(), 'latest');
  network = () => { throw Error('no connection'); };
  assert.equal((await request('/equipment/')).headers.get('location'), origin + '/offline/');
});
