// Only public, versioned data is eligible. HTML, code and the manifests that
// authorize the bytes always come from the original site.
const main = 'https://marathon.uesc.top';
const edge = 'https://asia.uesc.top';
const files = /^\/(?:map\/atlas\/[a-z0-9-]+\.(?:[a-z]+\.)?(?:bin|webp)|(?:en\/)?contracts\/comms\/[0-9A-F]{8}\.m4a)\?v=[0-9a-f]{12}$/;
const movies = /^\/contracts\/comms\/[a-z]+\.mp4\?v=[0-9a-f]{12}$/;
const key = 'uesc.asset-route.v1';
const minute = 60000;

function valid(path, file, pattern) {
  return pattern.test(path) && Number.isSafeInteger(file?.size) && file.size > 0 &&
    /^[0-9a-f]{64}$/.test(file.sha256) && path.endsWith('?v=' + file.sha256.slice(0, 12));
}

export function createDelivery(env = globalThis) {
  let saved, probe;
  const active = new Set();
  const network = env.navigator?.connection;
  const allowed = () => env.location?.origin === main && env.crypto?.subtle && !network?.saveData;
  const networkId = () => network?.type || 'default';
  function local(path) {
    if (env.navigator?.onLine === false) return true;
    try {
      const groups = JSON.parse(env.localStorage?.getItem('uesc.local.packs') || '[]');
      const map = path.match(/^\/map\/atlas\/([a-z-]+)\./);
      const group = map ? 'map-' + map[1].replace('-night','') : path.includes('.mp4?') ? 'video' :
        path.startsWith('/en/') ? 'contracts-en' : 'contracts-zh';
      return groups.includes(group);
    } catch { return false; }
  }

  try {
    saved = JSON.parse(env.sessionStorage.getItem(key));
  } catch { /* Storage may be disabled. Keep the choice in this tab's memory. */ }

  function preference() {
    if (!allowed()) return 'main';
    if (saved?.network === networkId() && saved.until > Date.now()) return saved.route;
  }

  function remember(route) {
    saved = { route, network: networkId(), until: Date.now() + (route === 'down' ? 30 : 10) * minute };
    try { env.sessionStorage.setItem(key, JSON.stringify(saved)); } catch { /* private browsing */ }
  }

  // Stop sibling requests as well. A dead domain must not cost one timeout
  // per mesh, material or subsequent speaker.
  function failed() {
    remember('down');
    for (const controller of active) controller.abort();
  }

  async function verified(path, file, alternate, signal, testing = false) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.addEventListener('abort', stop, { once: true });
    if (alternate) active.add(controller);
    let idle, limit;
    const watch = () => {
      clearTimeout(idle);
      idle = setTimeout(stop, 4500);
    };
    if (alternate) {
      watch();
      limit = setTimeout(stop, testing ? 4500 : 30000);
    }
    try {
      signal.throwIfAborted();
      const response = await env.fetch(alternate ? edge + path : path, {
        signal: controller.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      if (response.status !== 200 || !response.body) throw new Error('资源不可用');
      const reader = response.body.getReader();
      const bytes = new Uint8Array(file.size);
      let offset = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (alternate) watch();
        if (offset + value.length > bytes.length) throw new Error('资源过大');
        bytes.set(value, offset);
        offset += value.length;
      }
      if (offset !== file.size) throw new Error('资源不完整');
      const digest = new Uint8Array(await env.crypto.subtle.digest('SHA-256', bytes));
      const hash = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
      if (hash !== file.sha256) throw new Error('资源版本不匹配');
      controller.signal.throwIfAborted();
      const type = path.includes('.webp?') ? 'image/webp' : path.includes('.m4a?') ? 'audio/mp4' : 'application/octet-stream';
      return new Blob([bytes], { type });
    } finally {
      clearTimeout(idle);
      clearTimeout(limit);
      signal.removeEventListener('abort', stop);
      active.delete(controller);
      stop();
    }
  }

  // Race one real small file per cold session. Reuse its bytes and let
  // concurrent consumers join the decision, never the winning file.
  async function measure(path, file, signal) {
    const race = new AbortController();
    const cancel = () => race.abort();
    signal.addEventListener('abort', cancel, { once: true });
    let release;
    const current = probe = { signal, ready: new Promise(resolve => { release = resolve; }) };
    function decide(route) {
      if (probe === current) {
        probe = null;
        if (!signal.aborted) remember(route);
      }
      release();
    }
    try {
      const local = verified(path, file, false, race.signal, true).then(blob => ({ blob, route: 'main' }));
      const remote = verified(path, file, true, race.signal, true).then(
        blob => ({ blob, route: 'edge' }),
        error => {
          // An unavailable ESA must not serialize the remaining main-site downloads.
          if (!race.signal.aborted) decide('down');
          throw error;
        }
      );
      const winner = await Promise.any([local, remote]);
      signal.throwIfAborted();
      decide(winner.route);
      return winner.blob;
    } catch (error) {
      // Promise.any wraps a cancelled pair in an AggregateError. Keep the
      // original AbortError so a previous map cannot replace the new UI.
      signal.throwIfAborted();
      throw error;
    } finally {
      cancel();
      signal.removeEventListener('abort', cancel);
      decide('down');
    }
  }

  // A relative URL leaves the existing same-origin streaming path intact.
  // A Blob has already passed the same-origin manifest's hash and size checks.
  async function source(path, file, signal) {
    signal.throwIfAborted();
    if (!allowed() || !valid(path, file, files) || local(path)) return path;
    if (probe && !probe.signal.aborted) await probe.ready;
    signal.throwIfAborted();
    const route = preference();
    if (!route) return measure(path, file, signal);
    if (route !== 'edge') return path;
    try {
      return await verified(path, file, true, signal);
    } catch {
      signal.throwIfAborted();
      failed();
      return path;
    }
  }

  // Native video retains Range streaming. The player handles errors and stalls.
  async function video(path, file) {
    if (local(path)) return path;
    if (probe && !probe.signal.aborted) await probe.ready;
    return preference() === 'edge' && valid(path, file, movies) ? edge + path : path;
  }

  return { source, video, failed };
}
