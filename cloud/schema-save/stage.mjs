// Build the portable page and a strictly allow-listed Worker Assets directory.
// No credentials or test fixtures are read from the user's browser.
import { readFile, writeFile, mkdir, readdir, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const here = import.meta.url;
const read = async path => (await readFile(new URL(path, here), 'utf8')).replaceAll('\r\n','\n');
const source = '../../source/';
const text = file => read(file).then(JSON.parse);
const preview = new URL('../../artifacts/schemas/', here);
const site = new URL('../../artifacts/schema-dev/site/', here);
const production = new URL('schemas/', site);

// Item groups drive models, stats and compatibility. Keep those intact and
// assign navigation separately from the game's ordered Armory display rows.
export function armoryOrder(list, { shelves, unlisted }) {
  const remaining = new Map(list.map(item => [item.id, item]));
  const result = [], families = new Set();
  for (const { tab, name, ids } of shelves) {
    const extras = unlisted.filter(id => tab === name && remaining.get(id)?.group === tab);
    let previous;
    for (const id of [...ids, ...extras]) {
      const item = remaining.get(id);
      if (!item) throw Error('Missing or repeated Armory schema ' + id);
      if (previous !== item.family && families.has(item.family)) throw Error('Split family ' + item.family);
      previous = item.family;
      families.add(previous);
      remaining.delete(id);
      result.push({ ...item, tab, shelf:name, unlisted:extras.includes(id) || undefined });
    }
  }
  if (result.length !== list.length || remaining.size) throw Error('Incomplete Armory order');
  return result;
}

export async function schemaPages() {
  const [catalog, pictures, factions, layout, panel, css, client, audit] = await Promise.all([
    text('catalog.json'), text('art.json'), text(source + 'factions/data.json'), read('layout.html'),
    read('panel.html'), read('cloud.css'), read('client.js'), read('audit.html')
  ]);
  catalog.list = armoryOrder(catalog.list, await text('armory.json'));
  const webp = async path => {
    if (!/^[a-zA-Z0-9_/-]+\.webp$/.test(path)) throw Error('Bad asset path');
    const bytes = await readFile(new URL(source + path, here));
    if (bytes.toString('ascii',8,12) !== 'WEBP') throw Error('Expected WebP');
    return bytes.toString('base64');
  };
  const keys = new Set(catalog.list.map(row => row.art));
  const ids = await text('ids.json');
  const current = new Set(catalog.list.map(row => row.id));
  if (current.size !== catalog.list.length || ids.length !== new Set(ids).size ||
      ids.some(id => !/^[0-9A-F]{8}$/.test(id)) || [...current].some(id => !ids.includes(id))) {
    throw Error('Invalid schema ID manifest');
  }
  catalog.archived = ids.filter(id => !current.has(id));
  const extra = [...audit.matchAll(/__ART\(([\w/-]+)\)__/g)].map(match => match[1]);
  const all = new Map(await Promise.all([...new Set([...keys,...extra])].map(async key => {
    const data = pictures.renders[key] || await webp(key.startsWith('reward/')
      ? 'factions/rewards/' + key.slice(7) + '.webp' : key + '-small.webp');
    return [key, data];
  })));
  const materialArt = {};
  for (const [name, [asset]] of Object.entries(catalog.materials)) {
    materialArt[asset] = await webp(factions.materials[name].replace(/^\//,''));
  }
  const art = Object.fromEntries([...keys].sort().map(key => [key, all.get(key)]));
  const data = JSON.stringify({ ...catalog, art, materialArt, lights: pictures.lights }).replaceAll('<','\\u003c');
  const main = layout.replace('__CLOUD_CSS__', () => css).replace('__CLOUD_PANEL__', () => panel)
    .replace('__CLOUD_JS__', () => client).replace('__COUNT__', catalog.list.length).replace('__DATA__', () => data);
  // Only the generated inline script can run. Hash the LF-normalized text.
  const code = main.match(/<script>([\s\S]+?)<\/script>/)[1];
  const digest = createHash('sha256').update(code).digest('base64');
  const html = main.replace('__SCRIPT_HASH__', 'sha256-' + digest);
  const check = audit.replace(/__ART\(([\w/-]+)\)__/g, (_, key) => 'data:image/webp;base64,' + all.get(key));
  if (/__[A-Z_]+__|file:\/\/|\\Users\\/i.test(html + check)) throw Error('Unexpected template content');
  return { html, check };
}
export async function stage() {
  const { html, check } = await schemaPages();
  await mkdir(preview, { recursive:true });
  await writeFile(new URL('方案速查.html', preview), html);
  await writeFile(new URL('方案核对.html', preview), check);
  await mkdir(new URL('audit/', production), { recursive:true });
  const allowed = ['schemas','schemas/index.html','schemas/audit','schemas/audit/index.html','_headers'];
  for (const file of await readdir(site, {recursive:true})) {
    if (!allowed.includes(file.replaceAll('\\','/')) || (await lstat(new URL(file.replaceAll('\\','/'), site))).isSymbolicLink()) {
      throw Error('Unexpected upload path: ' + file);
    }
  }
  await writeFile(new URL('index.html', production), html.replace('href="方案核对.html"', 'href="./audit/"'));
  await writeFile(new URL('audit/index.html', production), check.replaceAll('href="方案速查.html"', 'href="../"'));
  await writeFile(new URL('_headers', site), [
    '/schemas/*',
    '  Cache-Control: no-cache, no-transform',
    '  Content-Security-Policy: frame-ancestors \'none\'; object-src \'none\'; base-uri \'none\'',
    '  X-Frame-Options: DENY',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Cross-Origin-Opener-Policy: same-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()', ''
  ].join('\n'));
  console.log('Built schema lookup and audit, ' + Buffer.byteLength(html) + ' bytes for the portable page.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(here)) await stage();
