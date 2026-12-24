import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import worker from '../cloud/schema-save/worker.mjs';
import ids from '../cloud/schema-save/ids.json' with { type: 'json' };

const root = new URL('../cloud/schema-save/', import.meta.url);
const origin = 'https://marathon.uesc.top';
const season = 'symbiosis';
const migration = await readFile(new URL('migrations/0001_progress.sql', root), 'utf8');
const [a,b,c] = ids;
const allow = { limit: async () => ({ success: true }) };
const deny = { limit: async () => ({ success: false }) };

function fixture(t) {
  const store = new DatabaseSync(':memory:');
  t.after(() => store.close());
  store.exec(migration);
  const env = { REGISTER: allow, TRAFFIC: allow, DB: {
    prepare(sql) {
      const stmt = store.prepare(sql);
      return { bind: (...args) => ({
        first: async () => stmt.get(...args),
        run: async () => ({ meta: stmt.run(...args) }),
      }) };
    }
  }};
  async function call(action, body = {}, code, options = {}) {
    const headers = new Headers({'content-type':'application/json', origin, ...options.headers});
    if (code) headers.set('Authorization','Bearer ' + code);
    const method = options.method || 'POST';
    const req = new Request(origin + '/schemas/api/v1/' + action, {
      method, headers, body: method === 'POST' ? JSON.stringify({season,...body}) : null,
    });
    const res = await worker.fetch(req, env);
    assert.match(res.headers.get('Cache-Control'), /no-store/);
    return { status: res.status, headers: res.headers, data: res.status === 204 ? null : await res.json() };
  }
  return { store, env, call };
}

test('schema saves reject unexpected origins, credential URLs, invalid IDs, oversize data and rate-limited traffic', async t => {
  const { env, call, store } = fixture(t);
  const make = {unlocked:[a]};
  const blocked = await call('create', make, null, {headers:{origin:'https://example.org'}});
  assert.equal(blocked.status,403);
  assert.equal(blocked.headers.has('Access-Control-Allow-Origin'),false);
  const localFile = await call('read', {}, null, {method:'OPTIONS',headers:{origin:'null'}});
  assert.equal(localFile.status,204);
  assert.equal(localFile.headers.get('Access-Control-Allow-Origin'),'null');
  assert.equal(localFile.headers.has('Access-Control-Allow-Credentials'),false);
  assert.equal((await call('read?code=invalid')).status,404);
  assert.equal((await call('read', {}, null, {method:'GET'})).status,405);
  assert.equal((await call('read')).status,401);
  assert.equal((await call('create', make, null, {headers:{'content-type':'text/plain'}})).status,415);
  for (const bad of [{unlocked:[a,a]}, {unlocked:['FFFFFFFF']}, {unlocked:[123]},
    {season:'other',...make}, {unlocked:[], filler:'x'.repeat(8192)}]) {
    assert.equal((await call('create',bad)).status,400);
  }
  env.REGISTER=deny;
  assert.equal((await call('create',make)).status,429);
  assert.equal(store.prepare('SELECT count(*) AS n FROM schema_progress').get().n,0);
  env.TRAFFIC=deny;
  assert.equal((await call('read')).status,429);
});

test('recovery codes isolate saves, stay out of D1, and never appear in read responses', async t => {
  const {call,store,env}=fixture(t);
  const first = await call('create',{unlocked:[a]});
  const second = await call('create',{unlocked:[b]});
  assert.equal(first.status,201);
  const {code} = first.data;
  assert.ok(/^SC1[0-9A-HJKMNP-TV-Z]{30}$/.test(code) && second.data.code !== code);
  const stored = store.prepare('SELECT * FROM schema_progress').all();
  assert.ok(stored.every(row => /^[0-9a-f]{64}$/.test(row.code_hash)));
  assert.ok(!JSON.stringify(stored).includes(code));
  const res = await call('read',{},code);
  assert.deepEqual(res.data.unlocked,[a]);
  assert.ok(!JSON.stringify(res.data).includes(code));
  assert.equal((await call('read',{},'SC1'+'0'.repeat(30))).status,404);
  assert.equal((await call('write',{rev:1,add:[b],remove:[b]},code)).status,400);
  assert.equal((await call('delete',{rev:1},code)).status,400);
  assert.equal((await call('delete',{rev:1,confirm:'delete'},code)).status,204);
  assert.equal((await call('read',{},code)).status,404);
  assert.deepEqual((await call('read',{},second.data.code)).data.unlocked,[b]);
  env.DB=null;
  assert.equal((await call('read',{},second.data.code)).status,503);
});

test('conflicting devices rebase only their edits and stale requests cannot delete a newer save', async t => {
  const {call}=fixture(t);
  const {code}= (await call('create',{unlocked:[a]})).data;
  const patch=(rev,add,remove=[])=>call('write',{rev,add,remove},code);
  const one=await patch(1,[b]);
  assert.equal(one.data.rev,2);
  const two=await patch(1,[c],[a]);
  assert.equal(two.status,409);
  assert.deepEqual(two.data,one.data);
  assert.equal((await call('delete',{rev:1,confirm:'delete'},code)).status,409);
  assert.deepEqual((await patch(2,[c],[a])).data.unlocked,[b,c]);
  assert.equal((await patch(3,[c],[a])).data.rev,3);
  assert.equal((await patch(3,ids.filter(id=>id!==b&&id!==c))).data.unlocked.length,ids.length);
});
