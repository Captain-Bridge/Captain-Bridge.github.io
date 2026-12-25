// One manifest for the signed WebView and the installed web app. Small files
// share immutable blocks, so opening the Codex never requires 900 requests.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { schemaPages } from '../cloud/schema-save/stage.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const MB = 1024 * 1024;
export const lanes = {
  home: ['首页与导航', 'Home & navigation'],
  base: ['常用资料与配装', 'Reference & loadouts'],
  art: ['百科配图', 'Codex illustrations'],
  'map-perimeter': ['外围区域', 'Perimeter'],
  'map-dire-marsh': ['恐怖沼泽 · 昼夜', 'Dire Marsh · Day & night'],
  'map-outpost': ['前哨', 'Outpost'],
  'map-cryo-archive': ['低温档案室', 'Cryo Archive'],
  'map-limbo': ['间域', 'Limbo'],
  'lore-zh': ['百科语音 · 中文', 'Codex · Chinese'],
  'lore-en': ['百科语音 · 英文', 'Codex · English'],
  'intro-zh': ['开局通讯 · 中文', 'Intros · Chinese'],
  'intro-en': ['开局通讯 · 英文', 'Intros · English'],
  'contracts-zh': ['合约语音 · 中文', 'Contracts · Chinese'],
  'contracts-en': ['合约语音 · 英文', 'Contracts · English'],
  video: ['合约视频', 'Contract videos'],
  looks: ['外观图集', 'Cosmetics'],
  covers: ['新闻与经典终端配图', 'News & terminal art'],
  models: ['装备大图', 'Gear artwork'],
  stories: ['合约剧情配图', 'Contract artwork'],
  guides: ['合约攻略实景', 'Guide images'],
  points: ['地图点位实景', 'Map locations'],
};
function group(url, home) {
  if (home.has(url)) return 'home';
  const p = url.replace(/^\/(?:en|zh-hant)\//, '/');
  if (p === '/sw.js' || /^\/(?:offline|downloads|marathon-lore\/entry)\//.test(p)) return;
  if (p.endsWith('.opus')) return p.includes('/audio/en/') ? 'lore-en' : 'lore-zh';
  if (/^\/(?:Classic-marathon|news)\/.*\.webp$/i.test(p)) return 'covers';
  if (p.endsWith('.mp4')) return p.startsWith('/contracts/comms/') ? 'video' : undefined;
  if (p.endsWith('.m4a')) {
    if (p.startsWith('/map/atlas/intro/')) return p.includes('/intro/en/') ? 'intro-en' : 'intro-zh';
    if (p.startsWith('/contracts/')) return url.startsWith('/en/') ? 'contracts-en' : 'contracts-zh';
    return;
  }
  const map = /^\/map\/atlas\/([a-z-]+)\..*\.(?:bin|webp|gz)$/.exec(p);
  if (map) return 'map-' + map[1].replace('-night','');
  if (/^\/contracts\/views\//.test(p)) return 'guides';
  if (/^\/map\/views\//.test(p)) return 'points';
  if (/^\/contracts\/story-art\//.test(p)) return 'stories';
  if (/^\/marathon-lore\/content\/docs\/.*\.webp$/i.test(p)) return 'art';
  if (/^\/(?:cosmetics|store\/assets)\/.+\.webp$/i.test(p)) return 'looks';
  if (/^\/item-models\/.*\.webp$/i.test(p) && !p.endsWith('-small.webp')) return 'models';
  if (/^\/news\/articles\//.test(p) && !p.includes('symbiosis-beginner-guide')) return;
  if (/^\/images\/(?:lobby|share-card|friends)/.test(p)) return;
  if (/\.(?:html|js|mjs|css|webmanifest|svg|woff2?|otf|md|json|webp|png|ico)$/i.test(p) ||
      /^\/Classic-marathon\/.*\.txt$/.test(p)) return 'base';
}

export async function buildLibrary(dir, files) {
  const folder = path.join(dir, 'app/packs');
  await mkdir(folder, { recursive:true });
  const pages = await schemaPages();
  const virtual = new Map([
    ['/schemas/index.html', Buffer.from(pages.html.replace('href="方案核对.html"', 'href="./audit/"'))],
    ['/schemas/audit/index.html', Buffer.from(pages.check.replaceAll('href="方案速查.html"', 'href="../"'))]
  ]);
  const home = new Set(['/index.html','/en/index.html','/zh-hant/index.html','/images/sections.svg','/css/english.css','/app/install.js',
    '/app/zh.webmanifest','/app/en.webmanifest','/images/archive-hero-800.webp','/images/archive-hero-1600.webp']);
  for (const m of (await readFile(path.join(dir,'css/shared.css'),'utf8')).matchAll(/url\("?(\/news\/assets\/covers\/[^"]+\.webp)"?\)/g)) {
    home.add(m[1]);
  }
  for (const url of ['/index.html','/en/index.html','/zh-hant/index.html']) {
    const html = await readFile(path.join(dir, url),'utf8');
    for (const m of html.matchAll(/(?:href|src)="(\/[^"?]+\.(?:webp|css|js|svg|otf|png|webmanifest))(?=[?"])/g)) home.add(m[1]);
  }
  const groups = Object.entries(lanes).map(([id, label]) => ({ id, label, parts:[] }));
  const buckets = new Map();
  const paths = files.map(file => '/' + path.relative(dir, file).replaceAll('\\','/')).concat([...virtual.keys()]).sort();
  for (const url of paths) {
    const id = group(url, home);
    if (!id) continue;
    if (!lanes[id]) throw Error('Missing cache group ' + id);
    // Stable buckets keep an insert in one section from shifting every later block.
    const locale = url.match(/^\/(en|zh-hant)\//)?.[1];
    const section = url.split('/')[locale ? 2 : 1];
    const key = id === 'base' ? id + ':' + section + ':' + (locale || 'shared') : id;
    if (!buckets.has(key)) buckets.set(key, { id, urls:[] });
    buckets.get(key).urls.push(url);
  }
  for (const { id, urls } of buckets.values()) {
    const parts = groups.find(g => g.id === id).parts;
    const packed = ['home','base','art'].includes(id);
    let chunks = [], rows = [], size = 0;
    const flush = async () => {
      if (!size) return;
      const bytes = Buffer.concat(chunks);
      const hash = digest(bytes);
      // The hash and offsets always describe the original bytes. Only the
      // transport is compressed. Skip images that already compress well.
      const zipped = gzipSync(bytes);
      const compress = zipped.length < bytes.length * 0.9;
      await writeFile(path.join(folder, hash + '.bin'), compress ? zipped : bytes);
      parts.push(compress ? [hash, size, rows, 'gzip'] : [hash, size, rows]);
      chunks = []; rows = []; size = 0;
    };
    for (const url of urls) {
      const bytes = virtual.get(url) || await readFile(path.join(dir, url));
      if (!bytes.length) continue;
      if (!packed || (url.endsWith('.webp') && bytes.length >= 180 * 1024) || url.endsWith('.woff2')) {
        parts.push([digest(bytes), bytes.length, url]);
        continue;
      }
      if (size + bytes.length > 1.5 * MB) await flush();
      chunks.push(bytes);
      rows.push([url.replace(/\/index\.html$/, '/'), bytes.length]);
      size += bytes.length;
    }
    await flush();
  }
  for (const g of groups) {
    if (!g.parts.length) throw Error('Empty resource group ' + g.id);
    g.size = g.parts.reduce((n,p) => n + p[1], 0);
    g.version = digest(JSON.stringify(g.parts));
  }
  const catalog = Buffer.from(JSON.stringify({ schema:1, groups }));
  await writeFile(path.join(dir,'app/library.json'), catalog);
  await writeFile(path.join(dir,'app/release.json'), JSON.stringify({ schema:1, hash:digest(catalog), size:catalog.length }));
  console.log('App packs (MiB)', groups.slice(0,3).map(g => g.id + ' ' + (g.size / MB).toFixed(1)).join(' / '));
}
