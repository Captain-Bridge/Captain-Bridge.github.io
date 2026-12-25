import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import vm from 'node:vm';

const read = file => readFile(new URL('../public' + file,import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');

test('the app catalog is internally consistent, covers both languages and contains only public files',async()=>{
  const manifest = await read('/app/library.json');
  assert.deepEqual(JSON.parse(await read('/app/release.json')),{schema:1,hash:hash(manifest),size:manifest.length});
  const routes = new Map();
  for (const g of JSON.parse(manifest).groups) {
    assert.equal(g.version,hash(JSON.stringify(g.parts)));
    assert.equal(g.size,g.parts.reduce((n,p)=>n+p[1],0));
    assert.match(g.id,/^[a-z-]+$/);
    for (const [digest, size, file, compression] of g.parts) {
      if (typeof file !== 'string') {
        const raw = await read('/app/packs/'+digest+'.bin');
        const bytes = compression==='gzip' ? gunzipSync(raw) : raw;
        assert.equal(hash(bytes),digest);
        assert.equal(bytes.length,size);
        assert.equal(file.reduce((n,p)=>n+p[1],0),size);
      }
      for (const [url] of typeof file === 'string' ? [[file]] : file) {
        assert.ok(!routes.has(url),'Duplicate asset '+url);
        assert.doesNotMatch(url,/^\/(?:downloads\/|offline\/|schemas\/api\/|sw\.js|app\/(?:packs|library|release))/);
        routes.set(url,g.id);
      }
    }
  }
  for (const url of ['/','/en/','/js/site-ui.js','/css/shared.css','/css/home.css','/app/install.js']) assert.equal(routes.get(url),'home',url);
  for (const url of ['/equipment/','/en/equipment/','/contracts/','/marathon-lore/','/schemas/','/factions/','/flash-boosts/']) assert.equal(routes.get(url),'base',url);
  assert.equal(routes.get('/map/atlas/dire-marsh-night.detail.bin'),'map-dire-marsh');
  assert.equal(routes.get('/contracts/comms/uesc.mp4'),'video');
});

test('installed app updates only changed blocks, survives a bad download and retains local data on cleanup',async()=>{
  const origin = 'https://marathon.uesc.top';
  const absolute = key => new URL(key.url||key,origin).href;
  const stores = new Map();
  const caches = {
    delete: async name=>stores.delete(name),
    open: async name=>{
      if (!stores.has(name)) stores.set(name,new Map());
      const store=stores.get(name);
      return {
        put: async (key,res)=>store.set(absolute(key),res.clone()),
        match: async key=>store.get(absolute(key))?.clone(),
        delete: async key=>store.delete(absolute(key)),
        keys: async ()=>[...store.keys()].map(url=>new Request(url))
      };
    }
  };
  const files = new Map();
  const group=(id,parts)=>({id,label:[id,id],version:hash(JSON.stringify(parts)),parts,size:parts.reduce((s,p)=>s+p[1],0)});
  function pack(...entries) {
    const bytes = Buffer.from(entries.map(row=>row[1]).join(''));
    const key=hash(bytes);
    files.set('/app/packs/'+key+'.bin',gzipSync(bytes));
    return [key,bytes.length,entries.map(([path,body])=>[path,Buffer.byteLength(body)]),'gzip'];
  }
  const stable=pack(['/css/home.css','style']);
  function release(title) {
    const home = pack(['/en/','English'],['/',title]);
    const groups = [
      group('home',[stable,home]),group('base',[pack(['/equipment/','装备'])]),
      group('art',[pack(['/image.webp','image'])]),
      group('video',[[hash('012345'),6,'/contracts/comms/test.mp4']]),
      group('looks',[[hash('model'),5,'/store/assets/model.webp']])
    ];
    const bytes = Buffer.from(JSON.stringify({schema:1,groups}));
    files.set('/app/release.json',JSON.stringify({schema:1,hash:hash(bytes),size:bytes.length}));
    files.set('/app/library.json',bytes);
    files.set('/contracts/comms/test.mp4','012345');
    files.set('/store/assets/model.webp','model');
    return '/app/packs/'+home[0]+'.bin';
  }
  const calls=[];
  let corrupt='';
  const code = (await read('/sw.js')).toString();
  const network = {onLine:true};
  function boot() {
    const events = {};
    const self = {navigator:network,location:{origin},addEventListener:(name,fn)=>events[name]=fn};
    vm.runInNewContext(code,{self,caches,crypto:webcrypto,TextDecoder,URL,Request,Response,AbortController,
      setTimeout,clearTimeout,DecompressionStream,fetch:async key=>{
        const name = new URL(absolute(key)).pathname;
        calls.push(name);
        if (!network.onLine) throw Error('offline');
        assert.ok(files.has(name),'Unexpected download '+name);
        return new Response(name===corrupt?gzipSync('tampered'):files.get(name));
      }
    });
    return {
      async send(command,network='wifi'){
        let work,answer;
        events.message({data:{type:'uesc-library',command,network},ports:[{postMessage:s=>answer=s}],waitUntil:p=>work=p});
        await work;
        return answer;
      },
      request(path,range) {
        let result;
        events.fetch({request:new Request(origin+path,{headers:range?{Range:range}:{}}),respondWith:p=>result=p});
        return result;
      }
    };
  }
  release('首页');
  let app = boot();
  await app.send('wifi:1');
  await app.send('auto','unknown');
  assert.equal(calls.length,0);
  await app.send('auto');
  assert.equal(await (await app.request('/?lang=zh')).text(),'首页');
  assert.equal(await (await app.request('/en/index.html')).text(),'English');
  assert.equal((await app.send('status')).error,'');
  calls.length=0;
  await app.send('sync');
  assert.deepEqual(calls,['/app/release.json']);
  // Individual files can disappear under OS storage pressure. A manual
  // check must repair them even if the catalog version has not changed.
  const evicted='/app/.blocks/'+stable[0];
  await (await caches.open('uesc-library-v1')).delete(evicted);
  calls.length=0;
  await app.send('sync');
  assert.deepEqual(calls,['/app/release.json','/app/packs/'+stable[0]+'.bin']);
  assert.equal(await (await app.request('/css/home.css')).text(),'style');
  corrupt=release('second');
  calls.length=0;
  await app.send('sync');
  assert.equal((await app.send('status')).error,'failed');
  assert.equal(await (await app.request('/')).text(),'首页');
  assert.deepEqual(calls,['/app/release.json','/app/library.json',corrupt]);
  corrupt='';
  await app.send('sync');
  assert.equal(await (await app.request('/')).text(),'second');
  await app.send('get:video');
  assert.equal(await (await app.request('/store/assets/model.webp')).text(),'model');
  await (await caches.open('unrelated')).put('/private',new Response('kept'));
  network.onLine=false;
  app=boot();
  assert.equal(await (await app.request('/equipment/')).text(),'装备');
  assert.equal(await (await app.request('/store/assets/model.webp')).text(),'model');
  const video='/contracts/comms/test.mp4?v=123';
  const part=await app.request(video,'bytes=1-3');
  assert.equal(part.status,206);
  assert.equal(part.headers.get('Content-Range'),'bytes 1-3/6');
  assert.equal(await part.text(),'123');
  assert.equal(await (await app.request(video,'bytes=-2')).text(),'45');
  assert.equal((await app.request(video,'bytes=6-')).status,416);
  await app.send('clear');
  const s=await app.send('status');
  assert.equal(s.recent,0);
  assert.equal(s.groups.filter(g=>g.saved).map(g=>g.id).join(','),'home,base');
  assert.equal(await (await (await caches.open('unrelated')).match('/private')).text(),'kept');
  network.onLine=true;
  await app.send('sync');
  assert.equal((await app.send('status')).groups.find(g=>g.id==='art').saved,0);
});
