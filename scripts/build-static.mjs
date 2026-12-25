import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkContent } from '../tools/check-content.mjs';
import { buildAssets, writeAtlasIndex, writeCommsIndex } from './build-assets.mjs';
import { buildNewsIndex } from './build-news-index.mjs';
import { buildLore } from './build-lore.mjs';
import { buildSearch } from './build-search.mjs';
import { prerender } from './prerender.mjs';
import { applySiteShell } from './site-shell.mjs';
import { buildEnglish, localizePage } from './english.mjs';
import { buildTraditional } from './traditional.mjs';
import { buildWebApp, webAppHead } from './web-app.mjs';
import { buildLibrary } from './app-library.mjs';
import { itemModels } from '../source/equipment/item-models.mjs';
import { guideShellThumbnails } from '../editorial/beginner-guide.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sourceDir = path.join(root, 'source');
const publicDir = path.join(root, 'public');
const siteUrl = 'https://marathon.uesc.top';
const gaMeasurementId = 'G-NX8R0D0494';
const newsCovers = await fs.readFile(path.join(sourceDir, 'news/assets/cover-index.json'), 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return {};
  throw error;
});

// Validate before replacing the previous build, including Linux-sensitive paths.
execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-B','tools/media-packs.py'], { cwd: root, stdio: 'inherit' });
await checkContent();
if (path.dirname(publicDir) !== root || path.basename(publicDir) !== 'public') throw new Error('Invalid build output directory');
await fs.rm(publicDir, { recursive: true, force: true });
const atlas = JSON.parse(await fs.readFile(path.join(sourceDir, 'map/atlas/zones.json'), 'utf8'));
const factionData = JSON.parse(await fs.readFile(path.join(sourceDir, 'factions/data.json'), 'utf8'));
const factionArt = new Set([...Object.values(factionData.materials), ...Object.values(factionData.rewardImages)]);
// Keep the original screenshots available in source, but only ship the artwork
// referenced by live archive modules, including nested logs.
const archiveArt = new Set(guideShellThumbnails);
const storeDocs = new Set();
for (const model of Object.values(itemModels)) {
  archiveArt.add('/item-models/' + model + '.webp');
  archiveArt.add('/item-models/' + model + '-small.webp');
}
for (const section of ['marathon-lore', 'store']) {
  const dir = path.join(sourceDir, section, 'content/modules');
  for (const file of await fs.readdir(dir)) {
    if (!file.endsWith('.json')) continue;
    JSON.parse(await fs.readFile(path.join(dir, file), 'utf8'), (key, value) => {
      if (section === 'store' && key === 'bodyFile') storeDocs.add(value);
      if (typeof value === 'string' && value.endsWith('.webp')) archiveArt.add(value);
      return value;
    });
  }
}
const SOURCE_ONLY_PATHS = new Set([
  'images/laxury_coin.svg',
  'factions/factions', // 第二赛季手工配置
  // 经典终端使用独立的文本和插图，整页截图、原始包和维护文件留在源码中。
  'Classic-marathon/M3/M3.zip',
  'Classic-marathon/M3/renders',
  'Classic-marathon/AO 文本渲染指示.md',
  'Classic-marathon/M1/M1章节配图/说明.txt',
  'Classic-marathon/M2/M2章节配图/说明.txt',
  'Classic-marathon/M1/text/_scan_pairs.py',
  'Classic-marathon/M1/text/_scan_result.txt',
  // site-shell.mjs 已移除旧版背景视频。
  'images/marathon-bg.mp4',
  'images/marathon-poster.jpg',
  'images/marathon-home-full-bg.mp4',
  'images/marathon-home-full-poster.jpg',
  // 新闻构建直接读取 source/，页面使用生成的 news-index.json 和文章 HTML。
  'news/data/marathon-news.json',
  'news/data/marathon-news.en.json',
  'news/assets/cover-index.json',
]);
await fs.cp(sourceDir, publicDir, {
  recursive: true,
  filter: async file => {
    const name = path.basename(file);
    const relative = path.relative(sourceDir, file).replaceAll(path.sep, '/');
    if (SOURCE_ONLY_PATHS.has(relative) || /\.apk$/i.test(name)) return false;
    if (relative.startsWith('store/content/docs/') && name.endsWith('.md') && !storeDocs.has('/' + relative)) return false;
    // Retain the old 2D sources for comparison without shipping the old tiles or scripts.
    if (relative.startsWith('map/') && !/^map\/(?:index\.html$|(?:atlas|intros|views)(?:\/|$))/.test(relative)) return false;
    // Only publish cost and reward thumbnails used by the current upgrade tree.
    if (/^factions\/(data|rewards)\//.test(relative) && !factionArt.has('/' + relative)) return false;
    if (/^((marathon-lore|store)\/content\/docs|store\/assets\/(shells|looks)|item-models|cosmetics)\/.*\.webp$/i.test(relative) && !archiveArt.has('/' + relative)) return false;
    if (/\.bmp$/i.test(name) && await fs.stat(file.replace(/\.bmp$/i, '.webp')).then(() => true, () => false)) return false;
    return !(/^README(?:\.|$)/i.test(name) || name.endsWith('.sync-report.json') || name === '_data' || name === 'templete.json');
  },
});
await fs.copyFile(path.join(root, 'LICENSE'), path.join(publicDir, 'LICENSE.txt'));
await writeAtlasIndex(publicDir, atlas);
await buildNewsIndex(root);
await buildLore(root);
await buildSearch(publicDir);

// The original map links and direct links to individual zones open the same viewer.
for (const zone of atlas.zones) {
  if (!/^[a-z0-9-]+$/.test(zone.slug)) throw new Error('Invalid zone slug');
  const dir = path.join(publicDir, 'map', zone.slug);
  await fs.mkdir(dir, { recursive: true });
  const page = await fs.readFile(path.join(publicDir, 'map/index.html'), 'utf8');
  await fs.writeFile(path.join(dir, 'index.html'), page.replace('<title>', '<title>' + zone.name + ' · '));
}
async function listFiles(dir, result = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await listFiles(file, result);
    else result.push(file);
  }
  return result;
}
await buildEnglish(root);
// The loadout only needs compatible styles and previews, without the gallery's story text.
const [looks, englishLooks] = await Promise.all(['', 'en'].map(async locale =>
  JSON.parse(await fs.readFile(path.join(publicDir, locale, 'store/content/modules/store.json'), 'utf8'))));
const englishByCode = new Map(englishLooks.items.map(item => [item.code, item]));
const styles = looks.items.filter(item => (item.shell || item.frame != null) && item.availability !== 'archive')
  .map(({ code, shell, frame, title, origin, iconImage, detailImage, shellArt }) => {
    const en = englishByCode.get(code);
    return { code, shell, frame, title: [title, en.title], origin: [origin, en.origin], iconImage, detailImage, shellArt };
  });
await fs.writeFile(path.join(publicDir, 'equipment/appearances.json'), JSON.stringify({ build: looks.build, styles }));
await writeCommsIndex(publicDir);
await buildTraditional(root, await listFiles(publicDir));
const files = await listFiles(publicDir);
const htmlFiles = files.filter(file => file.endsWith('.html'));
const preparePage = await buildAssets(publicDir, files);
// Queue the original page view immediately. Fetch the third-party library
// only after the page has loaded, even if the analytics host is unreachable.
const analytics = `<script>
window.dataLayer=window.dataLayer||[];
function gtag(){dataLayer.push(arguments);}
gtag('js',new Date());gtag('config','${gaMeasurementId}');
window.addEventListener('load',function(){
  const tag=document.createElement('script');
  tag.async=true;
  tag.fetchPriority='low';
  tag.src='https://www.googletagmanager.com/gtag/js?id=${gaMeasurementId}';
  document.head.appendChild(tag);
},{once:true});
</script>`;
for (const file of htmlFiles) {
  let html = await fs.readFile(file, 'utf8');
  html = html.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  html = html.replace(/<img\b[^>]*>/gi, tag => {
    const src = tag.match(/\bsrc=["']([^"']+)["']/)?.[1];
    const cover = newsCovers[src];
    if (!cover) return tag;
    let updated = tag.replace(src, cover.path);
    if (!/\bwidth=/.test(updated)) updated = updated.replace('<img', `<img width="${cover.width}" height="${cover.height}"`);
    return updated;
  });
  const icon = '<link rel="icon" type="image/webp" href="/marathon-lore/assets/images/icons/marathon-brand-mark.webp">';
  const iconTag = /<link\b[^>]*rel=["'](?:shortcut )?icon["'][^>]*>/i;
  html = iconTag.test(html) ? html.replace(iconTag, icon) : html.replace('</head>', icon + '\n</head>');
  // data-src keeps decoration out of the preload scanner on mobile.
  html = html.replace(/<video\b[^>]*>[\s\S]*?<\/video>/gi, video => {
    if (!/class=["'][^"']*(?:page-bg-video|viewport-bg-video)/i.test(video)) return video;
    return video.replace(/\sautoplay\b/gi, '')
      .replace(/\bpreload=["'][^"']*["']/gi, 'preload="none"')
      .replace(/\bsrc=/gi, 'data-src=')
      .replace('<video', '<video data-background-video');
  });
  const relative = path.relative(publicDir, file).replaceAll(path.sep, '/');
  const route = relative === 'index.html' ? '/' : '/' + relative.replace(/index\.html$/, '');
  const english = route.startsWith('/en/');
  const traditional = route.startsWith('/zh-hant/');
  const baseRoute = route.replace(/^\/(?:en|zh-hant)(?=\/)/, '');
  html = applySiteShell(html, baseRoute, english);
  html = localizePage(html, baseRoute, english, traditional);
  html = html.replace('</head>', webAppHead(english, traditional) + '\n</head>');
  if (html.includes('data-background-video')) {
    html = html.replace('</head>', '<script src="/js/site-media.js" defer></script>\n</head>');
  }
  html = preparePage(html);
  if (!html.includes(`googletagmanager.com/gtag/js?id=${gaMeasurementId}`)) html = html.replace('</head>', analytics + '\n</head>');
  await fs.writeFile(file, html);
}
await prerender(root);
await buildWebApp(root, publicDir);
// Include the shared CSS, generated navigation, search indexes and manifests.
await buildLibrary(publicDir, await listFiles(publicDir));
await checkContent(publicDir);

// Build-output mtimes describe a build, not a content modification. Omit lastmod
// until a reliable editorial modification date is available.
const urls = htmlFiles.map(file => path.relative(publicDir, file).replaceAll(path.sep, '/'))
  .filter(file => !/(^|\/)404\.html$/.test(file))
  .map(file => file === 'index.html' ? '/' : '/' + file.replace(/index\.html$/, ''));
const xmlEscape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(url => `  <url><loc>${xmlEscape(siteUrl + url.split('/').map(encodeURIComponent).join('/'))}</loc></url>`).join('\n')}\n</urlset>\n`;
await fs.writeFile(path.join(publicDir, 'sitemap.xml'), sitemap);
await fs.writeFile(path.join(publicDir, '.nojekyll'), '');
console.log(`Built ${htmlFiles.length} HTML files into public/`);
