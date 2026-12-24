// Standalone, anonymous season saves. The only credential is a high-entropy
// recovery code. No cookies, no code in URLs and no cacheable API responses.
import ids from './ids.json' with { type: 'json' };

const prefix = '/schemas/api/v1/';
const origin = 'https://marathon.uesc.top';
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const allowed = new Set(ids);
const maxItems = allowed.size;
const maxBytes = 8192;
const seasons = new Set(['symbiosis']);
const authPattern = /^Bearer (SC1[0-9A-HJKMNP-TV-Z]{30})$/;

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(30));
  return 'SC1' + Array.from(bytes, n => alphabet[n & 31]).join('');
}

async function keyFor(code) {
  const data = new TextEncoder().encode('uesc/schema-save/v1/' + code);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

const validIds = ids => Array.isArray(ids) && ids.length <= maxItems &&
  ids.every(id => allowed.has(id)) && new Set(ids).size === ids.length;

async function readJson(request) {
  if (!request.body || Number(request.headers.get('Content-Length')) > maxBytes) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > maxBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
  } catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const supplied = request.headers.get('Origin');
    const headers = {
      'Cache-Control': 'private, no-store, max-age=0',
      'Content-Type': 'application/json; charset=utf-8',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Vary': 'Origin'
    };
    const reply = (payload, status = 200) => new Response(
      payload === null ? null : JSON.stringify(payload), { headers, status }
    );
    const failure = (status, error) => reply({ error }, status);
    if (!url.pathname.startsWith(prefix) || url.search) return failure(404, 'route');
    if (url.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(url.hostname)) return failure(403, 'https');
    const action = url.pathname.slice(prefix.length);
    if (!['create', 'read', 'write', 'delete'].includes(action)) return failure(404, 'route');
    // The existing offline HTML runs with a null origin. There are no ambient
    // credentials. All operations except creation need an explicit bearer.
    if (supplied !== null) {
      if (supplied !== origin && supplied !== url.origin && supplied !== 'null') return failure(403, 'origin');
      headers['Access-Control-Allow-Origin'] = supplied;
    }
    if (request.method === 'OPTIONS') {
      headers['Access-Control-Allow-Methods'] = 'POST';
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
      headers['Access-Control-Max-Age'] = '3600';
      return reply(null, 204);
    }
    if (request.method !== 'POST') return failure(405, 'method');
    if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') {
      return failure(415, 'json');
    }
    try {
      const limit = action === 'create' ? env.REGISTER : env.TRAFFIC;
      const { success } = await limit.limit({ key: request.headers.get('CF-Connecting-IP') || 'local' });
      if (!success) return failure(429, 'rate');
      const data = await readJson(request);
      if (!data || !seasons.has(data.season)) return failure(400, 'season');
      const season = data.season;
      const updated = Date.now();
      if (action === 'create') {
        if (!validIds(data.unlocked)) return failure(400, 'ids');
        const code = newCode();
        const unlocked = data.unlocked.sort();
        await env.DB.prepare(
          'INSERT INTO schema_progress(code_hash,season,rev,unlocked,updated) VALUES(?,?,1,?,?)'
        ).bind(await keyFor(code), season, JSON.stringify(unlocked), updated).run();
        return reply({ code, rev: 1, unlocked, updated }, 201);
      }
      const token = authPattern.exec(request.headers.get('Authorization') ?? '');
      if (!token) return failure(401, 'code');
      const hash = await keyFor(token[1]);
      const read = () => env.DB.prepare(
        'SELECT rev,unlocked,updated FROM schema_progress WHERE code_hash=? AND season=?'
      ).bind(hash, season).first();
      const snapshot = row => ({ rev: row.rev, updated: row.updated, unlocked: JSON.parse(row.unlocked) });
      const current = await read();
      if (!current) return failure(404, 'missing');
      if (action === 'read') return reply(snapshot(current));
      if (!Number.isSafeInteger(data.rev) || data.rev < 1) return failure(400, 'revision');
      if (data.rev !== current.rev) return reply(snapshot(current), 409);
      if (action === 'delete') {
        if (data.confirm !== 'delete') return failure(400, 'confirm');
        const res = await env.DB.prepare(
          'DELETE FROM schema_progress WHERE code_hash=? AND season=? AND rev=?'
        ).bind(hash, season, data.rev).run();
        return res.meta.changes === 1 ? reply(null, 204) : failure(409, 'changed');
      }
      const { add, remove } = data;
      if (!validIds(add) || !validIds(remove) || add.length + remove.length > maxItems ||
          !add.length && !remove.length) return failure(400, 'patch');
      const incoming = new Set(add);
      if (remove.some(id => incoming.has(id))) return failure(400, 'overlap');
      const progress = new Set(JSON.parse(current.unlocked));
      for (const id of add) progress.add(id);
      for (const id of remove) progress.delete(id);
      if (progress.size > maxItems) return failure(413, 'size');
      const unlocked = Array.from(progress).sort();
      const packed = JSON.stringify(unlocked);
      if (packed === current.unlocked) return reply(snapshot(current));
      // Compare-and-swap prevents a stale device from replacing another device's edits.
      const result = await env.DB.prepare(
        'UPDATE schema_progress SET rev=rev+1,unlocked=?,updated=? WHERE code_hash=? AND season=? AND rev=?'
      ).bind(packed, updated, hash, season, current.rev).run();
      if (result.meta.changes !== 1) {
        const fresh = await read();
        return fresh ? reply(snapshot(fresh), 409) : failure(404, 'missing');
      }
      return reply({ rev: current.rev + 1, updated, unlocked });
    } catch {
      return failure(503, 'unavailable');
    }
  }
};
