import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash, webcrypto } from 'node:crypto';

const read = file => readFile(new URL('../public/' + file, import.meta.url));
const moduleBytes = await read('js/asset-delivery.js');
const { createDelivery } = await import('data:text/javascript;base64,' + moduleBytes.toString('base64'));
const host = 'https://marathon.uesc.top', edge = 'https://asia.uesc.top';
const describe = bytes => ({ size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
const bytes = Buffer.from('test-data');
const file = describe(bytes);
const version = '?v=' + file.sha256.slice(0, 12);
const base = '/map/atlas/perimeter.base.bin' + version;
const scene = '/map/atlas/perimeter.scene.bin' + version;
const texture = '/map/atlas/dire-marsh.land.webp' + version;
const sound = '/contracts/comms/8226BCA3.m4a' + version;
const movie = '/contracts/comms/uesc.mp4' + version;
const ok = () => new Response(bytes);
const pending = signal => new Promise((resolve, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});
function setup(fast = edge) {
  const storage = new Map(), calls = [];
  const env = {
    location: { origin: host }, crypto: webcrypto, navigator: { connection: { type: 'wifi' } },
    sessionStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    fetch(url, { signal, credentials, redirect, referrerPolicy }) {
      calls.push({ url, signal, credentials, redirect, referrerPolicy });
      return new URL(url, host).origin === fast ? ok() : pending(signal);
    },
  };
  return { env, calls, route: createDelivery(env), signal: new AbortController().signal };
}

test('published asset indexes carry matching hashes and do not move scripts or initial data off-site', async () => {
  for (const [dir, index] of [['map/atlas/', 'map/atlas/zones.json'], ['contracts/comms/', 'contracts/comms.json']]) {
    const data = JSON.parse(await read(index));
    const files = (await readdir(new URL('../public/' + dir, import.meta.url))).filter(f => /\.(bin|webp|m4a|mp4)$/.test(f));
    const { route, signal } = setup();
    for (const name of files) {
      const info = data.files[name];
      assert.deepEqual(info, describe(await read(dir + name)), name);
      if (data.assets) assert.equal(data.assets[name], info.sha256.slice(0, 12));
    }
    await route.source(sound, file, signal);
    const videos = files.filter(f => f.endsWith('.mp4'));
    for (const name of videos) {
      const info = data.files[name];
      const url = '/' + dir + name + '?v=' + info.sha256.slice(0, 12);
      assert.equal(await route.video(url, info), edge + url);
    }
  }
  for (const page of ['index.html', 'map/index.html', 'contracts/index.html']) {
    const html = String(await read(page));
    assert.doesNotMatch(html, /asia\.uesc\.top/);
    if (page === 'index.html') assert.doesNotMatch(html, /asset-delivery/);
    else assert.match(html, /href="\/js\/asset-delivery\.js\?v=[a-f0-9]{12}"/);
  }
});

test('one real race, loser cancelled, verified bytes reused and shared across pages', async () => {
  const { env, calls, signal, route } = setup();
  const jobs = [base, scene, texture, sound].map(url => route.source(url, file, signal));
  const loop = route.video(movie, file);
  assert.deepEqual(calls.map(c => c.url), [base, edge + base]);
  const blobs = await Promise.all(jobs);
  assert.equal(await loop, edge + movie);
  assert.equal(calls[0].signal.aborted, true);
  assert.deepEqual(calls.slice(2).map(c => c.url), [edge + scene, edge + texture, edge + sound]);
  for (const call of calls) {
    assert.equal(call.credentials, 'omit');
    assert.equal(call.redirect, 'error');
    assert.equal(call.referrerPolicy, 'no-referrer');
  }
  for (const blob of blobs) assert.equal(await blob.text(), 'test-data');
  assert.equal(blobs[2].type, 'image/webp');
  assert.equal(blobs[3].type, 'audio/mp4');
  const otherPage = createDelivery(env);
  assert.equal(await otherPage.video(movie, file), edge + movie);
  await otherPage.source(sound, file, signal);
  assert.equal(calls.length, 6);
  env.navigator.connection.type = 'cellular';
  await otherPage.source(sound, file, signal);
  assert.equal(calls.length, 8);
});

test('main-site winner, development hosts, missing hashes and data saving avoid further ESA requests', async () => {
  const { env, route, signal, calls } = setup(host);
  for (const origin of ['http://localhost:4173', edge, 'https://unrelated.example']) {
    env.location.origin = origin;
    assert.equal(await route.source(base, file, signal), base);
  }
  env.location.origin = host;
  env.navigator.connection.saveData = true;
  assert.equal(await route.source(base, file, signal), base);
  env.navigator.connection.saveData = false;
  assert.equal(await route.source(base, undefined, signal), base);
  for (const path of [base + 'x', movie, '/map/atlas/a.routes.gz' + version, '//other.example/' + version, '/js/home.js' + version]) {
    assert.equal(await route.source(path, file, signal), path);
  }
  assert.equal(calls.length, 0);
  const result = await route.source(sound, file, signal);
  assert.equal(result.type, 'audio/mp4');
  assert(calls[1].signal.aborted);
  assert.equal(await route.source(scene, file, signal), scene);
  assert.equal(await route.video(movie, file), movie);
  assert.equal(calls.length, 2);
});

test('an expired domain, redirects, bad status, truncated and stale data all fall back once and cool down', async () => {
  for (const response of [
    () => { throw new TypeError('DNS, TLS, CORS or redirect error'); },
    () => new Response('expired', { status: 403 }),
    () => new Response(bytes, { status: 206 }),
    () => new Response('partial'),
    () => new Response('a long HTML error document'),
    () => new Response('bad-bytes'),
    () => new Response(new ReadableStream({ start(c) { c.error(new Error('connection closed')); } })),
  ]) {
    const { env, signal, route } = setup();
    await route.source(base, file, signal);
    let attempts = 0;
    env.fetch = () => { attempts++; return response(); };
    assert.equal(await route.source(scene, file, signal), scene);
    assert.equal(await route.source(texture, file, signal), texture);
    assert.equal(await createDelivery(env).source(sound, file, signal), sound);
    assert.equal(await route.video(movie, file), movie);
    assert.equal(attempts, 1);
  }
});

test('a failed cold probe immediately releases other files even before the main response finishes', async () => {
  const { env, signal, route } = setup();
  const { promise, resolve } = Promise.withResolvers();
  env.fetch = url => url.startsWith(edge) ? Promise.reject(new TypeError('offline')) : promise;
  const first = route.source(base, file, signal);
  assert.equal(await route.source(scene, file, signal), scene);
  assert.equal(await route.video(movie, file), movie);
  resolve(ok());
  assert.equal(await (await first).text(), 'test-data');
});

test('blocked storage keeps selection in memory and a playback failure disables the mirror for later files', async () => {
  const { env, calls, signal } = setup();
  Object.defineProperty(env, 'sessionStorage', { get() { throw new Error('access denied'); } });
  const route = createDelivery(env);
  await route.source(sound, file, signal);
  assert.equal(await route.video(movie, file), edge + movie);
  assert.equal(await route.video('/contracts/comms/uesc.mp4?v=000000000000', file),
    '/contracts/comms/uesc.mp4?v=000000000000');
  route.failed();
  assert.equal(await route.video(movie, file), movie);
  assert.equal(await route.source(sound, file, signal), sound);
  assert.equal(calls.length, 2);
});

test('zone changes and dialog close abort an in-flight race without poisoning the next selection', async () => {
  const { env, signal, route } = setup();
  const old = new AbortController();
  const good = env.fetch;
  env.fetch = (_, { signal }) => pending(signal);
  const first = route.source(base, file, old.signal);
  const second = route.source(scene, file, old.signal);
  old.abort();
  env.fetch = good;
  const next = route.source(sound, file, signal);
  for (const aborted of [first, second]) await assert.rejects(aborted, { name: 'AbortError' });
  assert.equal((await next).type, 'audio/mp4');
  assert.equal(await route.video(movie, file), edge + movie);
  const c = new AbortController();
  env.fetch = (_, { signal }) => pending(signal);
  const late = route.source(texture, file, c.signal);
  c.abort();
  await assert.rejects(late, { name: 'AbortError' });
  assert.equal(await route.video(movie, file), edge + movie);
});

test('a stalled download releases the whole batch and an expired cooldown allows one new test', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
  const { env, signal, route, calls } = setup();
  await route.source(base, file, signal);
  const good = env.fetch;
  env.fetch = (_, { signal }) => pending(signal);
  const one = route.source(scene, file, signal);
  t.mock.timers.tick(1000);
  const two = route.source(texture, file, signal);
  t.mock.timers.tick(3500);
  assert.deepEqual(await Promise.all([one, two]), [scene, texture]);
  assert.equal(await route.video(movie, file), movie);
  env.fetch = good;
  t.mock.timers.tick(29*60000);
  assert.equal(await route.source(sound, file, signal), sound);
  t.mock.timers.tick(2*60000);
  assert.equal(await (await route.source(sound, file, signal)).type, 'audio/mp4');
  assert.equal(calls.length, 4);
  t.mock.timers.tick(11*60000);
  await route.source(base, file, signal);
  assert.equal(calls.length, 6);
});
