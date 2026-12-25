import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { itemModels } from '../source/equipment/item-models.mjs';

// Each entry uses its own script query for these requests. Include the data
// in the version even on releases where only the JSON changes.
const pageData = {
  '/js/archive-app.js': ['/marathon-lore/content/index.json'],
  '/js/store.js': ['/store/content/modules/store.json'],
  '/news/news-list.js': ['/news/data/news-index.json'],
  '/equipment/equipment.js': ['/equipment/equipment.json'],
  '/contracts/contracts.js': ['/contracts/data.json', '/contracts/comms.json'],
  '/factions/factions.js': ['/factions/data.json'],
  '/flash-boosts/flash-boosts.js': ['/flash-boosts/boosts.json'],
  '/map/atlas/atlas.js': ['/map/atlas/zones.json', '/map/atlas/surfaces.json'],
  '/map/intros/archive.mjs': ['/map/atlas/intros.json'],
};

// Keep the short cache keys, but verify downloads against the full digest
// from the same-origin index. No extra manifest request on either page.
async function fingerprints(folder, pattern) {
  const files = {};
  for (const name of (await fs.readdir(folder)).sort()) {
    if (!pattern.test(name)) continue;
    const bytes = await fs.readFile(path.join(folder, name));
    files[name] = { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  return files;
}

export async function writeAtlasIndex(dir, atlas) {
  const folder = path.join(dir, 'map/atlas');
  const files = await fingerprints(folder, /\.(?:bin|gz|webp)$/);
  const assets = Object.fromEntries(Object.entries(files).map(([name, file]) => [name, file.sha256.slice(0, 12)]));
  // Only index a view from the same scene and placement. Day and night share IDs.
  const zones = await Promise.all(atlas.zones.map(async zone => {
    const views = new Map();
    for (const section of ['contracts', 'map']) {
      const base = `/${section}/views/${zone.slug}`;
      const names = await fs.readdir(path.join(dir, base)).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const name of names) {
        const id = /^[mpn]-(.+)\.webp$/.exec(name)?.[1];
        if (!id) continue;
        if (views.has(id)) throw new Error(`Duplicate view for ${zone.slug}/${id}`);
        views.set(id, base + '/' + name);
      }
    }
    const points = zone.points.map(point => {
      const view = views.get(point.id);
      if (!view) throw new Error(`Missing view for ${zone.slug}/${point.id}`);
      return { ...point, view };
    });
    return { ...zone, points };
  }));
  await fs.writeFile(path.join(folder, 'zones.json'), JSON.stringify({ ...atlas, zones, assets, files }));
}

export async function writeCommsIndex(dir) {
  const videos = await fingerprints(path.join(dir, 'contracts/comms'), /\.mp4$/);
  const editions = await Promise.all(['', 'en'].map(async prefix => {
    const folder = path.join(dir, prefix, 'contracts');
    const index = path.join(folder, 'comms.json');
    const data = JSON.parse(await fs.readFile(index, 'utf8'));
    data.files = { ...videos, ...await fingerprints(path.join(folder, 'comms'), /\.m4a$/) };
    const scenes = new Map(Object.entries(data.intro));
    for (const [contract, phases] of Object.entries(data.contracts)) {
      for (const [phase, scene] of Object.entries(phases)) scenes.set(contract + '/' + phase, scene);
    }
    return { index, data, scenes };
  }));
  // Keep the page's captions. Only ship the other recording's clock and
  // fingerprint, so switching never needs a second manifest or a second video.
  for (const [i, { data, scenes }] of editions.entries()) {
    const other = editions[1 - i];
    if (data.build !== other.data.build) throw new Error('Contract voice builds do not match');
    for (const [key, scene] of scenes) {
      const dub = other.scenes.get(key);
      const file = other.data.files[scene.id + '.m4a'];
      if (!file || dub?.id !== scene.id || dub.cues.length !== scene.cues.length ||
          dub.cues.some(([, speaker], j) => speaker !== scene.cues[j][1])) {
        throw new Error('Mismatched contract voice: ' + key);
      }
      scene.alternate = { file, duration: dub.duration, starts: dub.cues.map(([ms]) => ms) };
    }
  }
  for (const { index, data } of editions) await fs.writeFile(index, JSON.stringify(data));
}

export async function buildAssets(dir, files) {
  const read = url => fs.readFile(path.join(dir, url), 'utf8');
  const shared = '/css/shared.css';
  // Keep the cascade and relative URL base intact. These sheets are
  // always used together, and stay cached across section changes.
  const styles = await Promise.all(['/css/mobile.css', '/css/site.css', '/css/navigation.css', '/css/choices.css'].map(read));
  await fs.writeFile(path.join(dir, shared), styles.join('\n'));

  const paths = files.map(file => '/' + path.relative(dir, file).replaceAll(path.sep, '/')).sort();
  const lazyData = {
    // A new camera angle changes the WebPs without changing their inventory IDs.
    '/equipment/item-models.mjs': [
      ...paths.filter(url => url.startsWith('/equipment/models/') && url.endsWith('.webp')),
      ...[...new Set(Object.values(itemModels))].sort().flatMap(key =>
        [`/item-models/${key}.webp`, `/item-models/${key}-small.webp`]),
    ],
    '/equipment/loadout.mjs': ['/equipment/loadout.json', '/flash-boosts/boosts.json', '/equipment/appearances.json'],
    '/js/site-ui.js': ['/site-search.json'],
    '/js/archive-app.js': paths.filter(url => /^\/marathon-lore\/content\/(modules\/.*|tag-index|search-text)\.json$/.test(url)),
    '/js/lore-audio.mjs': paths.filter(url => url.startsWith('/marathon-lore/assets/audio/') && url.endsWith('.opus')),
    '/map/intros/voice.mjs': paths.filter(url => url.startsWith('/map/atlas/intro/') && url.endsWith('.m4a')),
    '/map/atlas/atlas.js': ['/contracts/data.json', '/map/atlas/mesh-worker.js', '/map/atlas/intros.json'],
  };
  const initialData = { ...pageData };
  for (const table of [initialData, lazyData]) {
    for (const [entry, inputs] of Object.entries(table)) {
      for (const prefix of ['/en', '/zh-hant']) {
        if (!paths.includes(prefix + entry)) continue;
        table[prefix + entry] = inputs.map(input => paths.includes(prefix + input) ? prefix + input : input);
      }
    }
  }
  const assets = new Map();
  for (const url of [shared, ...paths.filter(url => /\.(?:css|m?js)$/.test(url))]) {
    assets.set(url, { text: await read(url), imports: new Set() });
  }
  const inputs = new Set([...Object.values(initialData).flat(), ...Object.values(lazyData).flat()]);
  const hashes = new Map();
  for (const url of inputs) {
    const bytes = await fs.readFile(path.join(dir, url));
    hashes.set(url, createHash('sha256').update(bytes).digest('hex'));
  }

  // These are static local ES module imports. Resolve dependencies first so
  // a changed leaf also changes the URL of each script importing it.
  function compile(url) {
    const asset = assets.get(url);
    if (!asset) throw new Error(`Missing local asset: ${url}`);
    if (asset.version) return asset;
    if (asset.compiling) throw new Error(`Circular static import: ${url}`);
    asset.compiling = true;
    if (url.endsWith('js')) {
      asset.output = asset.text.replace(/^(\s*import\s+[^;'"]*?\bfrom\s*['"])(\.{0,2}\/[\w./-]+\.m?js)(['"])/gm,
        (_, prefix, specifier, quote) => {
          const child = path.posix.resolve(path.posix.dirname(url), specifier);
          const dependency = compile(child);
          asset.imports.add(child + dependency.version);
          for (const nested of dependency.imports) asset.imports.add(nested);
          return prefix + specifier + dependency.version + quote;
        });
    }
    const hash = createHash('sha256').update(asset.output ?? asset.text);
    for (const input of [...(initialData[url] || []), ...(lazyData[url] || [])]) {
      hash.update(input).update(hashes.get(input));
    }
    asset.version = '?v=' + hash.digest('hex').slice(0, 12);
    return asset;
  }
  for (const url of assets.keys()) {
    const { output, text } = compile(url);
    if (output && output !== text) await fs.writeFile(path.join(dir, url), output);
  }

  return function preparePage(html) {
    const hints = new Set();
    html = html.replace(/((?:src|href)=["'])(\/(?!\/)[^"']+?\.(?:css|m?js))(?:\?[^"']*)?(["'])/g,
      (_, attr, url, quote) => {
        const { version, imports } = compile(url);
        for (const dependency of imports) hints.add(`<link rel="modulepreload" fetchpriority="low" href="${dependency}">`);
        for (const data of initialData[url] || []) {
          hints.add(`<link rel="preload" as="fetch" fetchpriority="low" crossorigin media="(scripting: enabled)" href="${data}${version}">`);
        }
        return attr + url + version + quote;
      });
    if (!html.includes('href="/fonts/Maratype.otf"')) {
      hints.add('<link rel="preload" href="/fonts/Maratype.otf" as="font" type="font/otf" crossorigin>');
    }
    return html.replace('</head>', [...hints, '</head>'].join('\n'));
  };
}
