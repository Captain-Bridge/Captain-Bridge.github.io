// Installed web app only. Content-addressed blocks are written before the
// directory referencing them. A failed update cannot replace a working group.
const library = (() => {
  const bucket = 'uesc-library-v1', directory = '/app/.directory';
  const essential = ['home', 'base'], automatic = [...essential, 'art'];
  const lazy = new Set(['looks','models','covers','stories','guides','points']);
  const types = { html:'text/html', css:'text/css', js:'text/javascript', mjs:'text/javascript',
    json:'application/json', md:'text/plain', txt:'text/plain', svg:'image/svg+xml', webp:'image/webp',
    png:'image/png', ico:'image/x-icon', otf:'font/otf', woff:'font/woff', woff2:'font/woff2', opus:'audio/ogg',
    mp4:'video/mp4', m4a:'audio/mp4', webmanifest:'application/manifest+json' };
  const memory = new Map(), seen = new Map();
  let loading, state, cache, routes, pending, running, stop, cancelled, failure = '', traffic = 'unknown';
  const block = hash => '/app/.blocks/' + hash;
  const versioned = part => Array.isArray(part[2]) ? '/app/packs/' + part[0] + '.bin'
    : part[2] + '?v=' + part[0].slice(0,12);
  const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    n => n.toString(16).padStart(2, '0')).join('');
  const normalize = path => decodeURIComponent(path).replace(/\/index\.html$/, '/');
  function rebuild() {
    const table = new Map();
    for (const group of Object.values(state.saved)) {
      for (const [key, size, file] of group.parts) {
        let start = 0;
        for (const [url, length] of typeof file === 'string' ? [[file,size]] : file) {
          table.set(url, {key, start, length});
          start += length;
        }
      }
    }
    const pictures = new Map();
    for (const group of state.groups) if (lazy.has(group.id) && !state.saved[group.id]) {
      for (const part of group.parts) pictures.set(part[2], part);
    }
    routes = { table, pictures };
  }
  async function init() {
    cache = await caches.open(bucket);
    const response = await cache.match(directory);
    state = response ? await response.json() : { saved:{}, groups:[], wifi:false, checked:0, release:'' };
    rebuild();
  }
  function ready() {
    if (!loading) loading = init().catch(error => {loading = null; throw error;});
    return loading;
  }
  // A Wi-Fi preference change can arrive while a group is finishing.
  let writes = Promise.resolve();
  function save(fields) {
    const write = writes.then(async()=>{
      const next = { ...state, ...fields };
      await cache.put(directory, new Response(JSON.stringify(next)));
      state = next;
      if (fields.saved || fields.groups) rebuild();
    });
    writes = write.catch(()=>{});
    return write;
  }
  async function downloadFile(url, digest, size, signal, encoding) {
    if (!/^[0-9a-f]{64}$/.test(digest) || !Number.isSafeInteger(size) || size <= 0 ||
        size > 64 * 1024 * 1024 || !/^\/[^/]/.test(url) || url.includes('\\')) throw Error('manifest');
    const res = await fetch(url,{cache:'no-store', redirect:'error', credentials:'omit', signal});
    if (res.status !== 200) throw Error('network');
    let bytes = await res.arrayBuffer();
    if (encoding === 'gzip' && bytes.byteLength !== size) {
      const reader = new Response(bytes).body.pipeThrough(new DecompressionStream('gzip')).getReader();
      const output = new Uint8Array(size);
      let pos = 0;
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        if (pos+value.length > size) { await reader.cancel(); throw Error('integrity'); }
        output.set(value,pos);
        pos += value.length;
      }
      if (pos !== size) throw Error('integrity');
      bytes = output.buffer;
    }
    if (bytes.byteLength !== size || await hash(bytes) !== digest) throw Error('integrity');
    return bytes;
  }
  async function refresh(signal) {
    const response = await fetch('/app/release.json?check=' + Date.now(), {cache:'no-store',redirect:'error',signal});
    if (!response.ok) throw Error('network');
    const meta = await response.json();
    if (meta.schema !== 1) throw Error('format');
    if (meta.hash === state.release) return;
    const data = await downloadFile('/app/library.json?v=' + meta.hash,meta.hash,meta.size,signal);
    const catalog = JSON.parse(new TextDecoder().decode(data));
    if (catalog.schema !== 1 || !Array.isArray(catalog.groups) || !catalog.groups.length) throw Error('format');
    await save({groups:catalog.groups, release:meta.hash});
  }
  function status() {
    return { checked:state.checked, wifi:state.wifi, network:traffic, busy:pending || null, error:failure,
      recent:[...seen.values()].reduce((n,s)=>n+s,0),
      groups:state.groups.map(({id,label,size,version})=>({
        id,label,size, saved:state.saved[id]?.size || 0, current:state.saved[id]?.version===version
      })) };
  }
  // A worker may be stopped between visits. Reconstruct the bounded browsing
  // cache from its own response headers, never from other apps' origin data.
  const picturesName = 'uesc-pictures-v1';
  let pictureCache;
  async function openPictures() {
    const c = await caches.open(picturesName);
    for (const req of await c.keys()) {
      const hash = req.url.split('/').pop();
      const n = Number(new URL(req.url).searchParams.get('n'));
      if (n > 0) seen.set(hash.split('?')[0], n);
    }
    return c;
  }
  const pictures = () => pictureCache ||= openPictures();
  const pictureKey = (hash,n) => block(hash) + '?n=' + n;
  async function rememberPicture(part, req) {
    const [key,size] = part, c = await pictures(), addr = pictureKey(key,size);
    const saved = await c.match(addr);
    if (saved) return saved;
    const res = await fetch(req).catch(()=>new Response(null,{status:503}));
    if (res.status === 200 && size <= 4*1024*1024) {
      try {
        const bytes = await res.clone().arrayBuffer();
        if (bytes.byteLength === size && await hash(bytes) === key) {
          await c.put(addr,new Response(bytes,{ headers:{'Content-Type':'image/webp'} }));
          seen.set(key,size);
          let total = status().recent;
          for (const [id,n] of seen) {
            if (total <= 48*1024*1024) break;
            seen.delete(id); total -= n; await c.delete(pictureKey(id,n));
          }
        }
      } catch { /* A storage limit should not break the online picture. */ }
    }
    return res;
  }
  async function collect() {
    const keep = new Set(Object.values(state.saved).flatMap(g=>g.parts.map(p=>p[0])));
    for (const req of await cache.keys()) {
      const path = new URL(req.url).pathname;
      if (path.startsWith('/app/.blocks/') && !keep.has(path.split('/').pop())) await cache.delete(req);
    }
    memory.clear();
  }
  async function installGroup(group, signal, automatic, stored) {
    if (state.saved[group.id]?.version === group.version &&
        (!stored || group.parts.every(([key])=>stored.has(block(key))))) return;
    pending = { id: group.id, done:0, size:group.size, automatic };
    const todo = group.parts.slice();
    async function next() {
      while (todo.length) {
        if (signal.aborted) throw Error('cancel');
        const part = todo.shift();
        const [key,n,file] = part;
        if (!await cache.match(block(key))) {
          const reused = typeof file === 'string' && seen.has(key) && await (await pictures()).match(pictureKey(key,n));
          const body = reused || new Response(await downloadFile(versioned(part), key,n,signal,part[3]));
          if (signal.aborted) throw Error('cancel');
          await cache.put(block(key), body);
        }
        pending.done += n;
      }
    }
    const jobs = Array.from({length:4},()=>next().catch(e=>{stop.abort(); throw e;}));
    const results = await Promise.allSettled(jobs);
    const failed = results.find(item=>item.status === 'rejected');
    if (failed || signal.aborted) throw failed?.reason || Error('cancel');
    await save({saved:{...state.saved,[group.id]:group}});
  }
  async function run(cmd) {
    const [op,id] = cmd.split(':');
    failure = '';
    if (op === 'remove' || op === 'clear') {
      const saved = {...state.saved};
      for (const key of Object.keys(saved)) {
        if (!essential.includes(key) && (op==='clear'||key===id)) delete saved[key];
      }
      await save({ saved, noArt:state.noArt || id==='art'||op==='clear' });
      if (op==='clear') {
        await caches.delete(picturesName); pictureCache=null; seen.clear();
      }
      return collect();
    }
    if (op==='auto' && (state.wifi && traffic!=='wifi' || Date.now()-state.checked < 30*60*1000)) return;
    if (self.navigator.onLine === false) {failure='offline';return;}
    cancelled = false;
    stop = new AbortController();
    const signal = stop.signal;
    pending={id:'check',done:0,size:0,automatic:op==='auto'};
    const timer=setTimeout(()=>stop.abort(),15*60*1000);
    try {
      await refresh(signal);
      const selected = state.groups.filter(g=>op==='get' ? g.id===id :
        !!state.saved[g.id] || automatic.includes(g.id) && !(g.id==='art' && state.noArt));
      // A manual check also repairs any files evicted by the operating system.
      const stored = op==='sync' ? new Set((await cache.keys()).map(r=>new URL(r.url).pathname)) : null;
      for (const g of selected) await installGroup(g,signal,op==='auto',stored);
      if (op !== 'get') {
        await finishReader();
        await save({checked:Date.now()});
      }
      else if (id==='art') await save({noArt:false});
      await collect();
    } finally {
      clearTimeout(timer);
      stop=null; pending=null;
    }
  }
  function message(event) {
    const {command,network} = event.data;
    if (network) traffic=network;
    const port=event.ports[0];
    const work = (async()=>{
      await ready();
      if (command==='status') await pictures();
      if (command==='cancel' && stop) { cancelled=true; stop.abort(); }
      if (command==='wifi:1' && pending?.automatic && traffic!=='wifi') {
        cancelled=true; stop.abort();
      }
      if (/^wifi:[01]$/.test(command)) await save({wifi:command==='wifi:1'});
      if (!running && /^(?:sync|auto|clear|(?:get|remove):[a-z-]+)$/.test(command)) {
        running = run(command).catch(e=>{
          failure=cancelled?'cancel':e.name==='QuotaExceededError'?'space':'failed';
        }).finally(()=>{running=null; pending=null;});
      }
      port?.postMessage(status());
      await running;
    })();
    event.waitUntil(work);
  }
  async function slice(entry, name, range) {
    let blob = memory.get(entry.key);
    if (!blob) {
      const response = await cache.match(block(entry.key));
      if (!response) return;
      blob = await response.blob();
      if (blob.size <= 4*1024*1024) {
        if (memory.size >= 8) memory.delete(memory.keys().next().value);
        memory.set(entry.key,blob);
      }
    }
    const type = types[name.endsWith('/')?'html':name.split('.').pop()] || 'application/octet-stream';
    const headers = {'Content-Type':type,'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'};
    if (name.startsWith('/schemas/')) {headers['X-Frame-Options']='DENY';headers['Referrer-Policy']='no-referrer';}
    let first=0,last=entry.length-1;
    if (range) {
      const parts=/^bytes=(\d*)-(\d*)$/.exec(range);
      if (!parts || (!parts[1]&&!parts[2])) return;
      first=parts[1]?Number(parts[1]):Math.max(0,entry.length-Number(parts[2]));
      if (parts[1]&&parts[2]) last=Math.min(last,Number(parts[2]));
      if (first>last) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+entry.length}});
      headers['Content-Range']='bytes '+first+'-'+last+'/'+entry.length;
    }
    headers['Content-Length']=String(last-first+1);
    return new Response(blob.slice(entry.start+first, entry.start+last+1,type),{status:range?206:200,headers});
  }
  async function respond(req,url) {
    try {
      await ready();
      const path=normalize(url.pathname);
      const entry=routes.table.get(path);
      if (entry && !url.searchParams.has('_uesc_refresh')) {
        const response = await slice(entry,path,req.headers.get('Range'));
        if (response) return response;
      }
      const part=routes.pictures.get(path);
      if (part && !req.headers.has('Range')) return await rememberPicture(part,req);
    } catch { /* Online pages and the independent reader remain usable. */ }
    return req.mode==='navigate' ? navigate(req) : fetch(req);
  }
  async function deferReader() {
    // Replacing the worker may happen before a client can report network type.
    // Preserve a saved reader on restricted networks until the next allowed sync.
    const data = await (await caches.open(bucket)).match(directory);
    return !!data && (await data.json()).wifi && self.navigator.connection?.type!=='wifi';
  }
  return {message,respond,deferReader};
})();
