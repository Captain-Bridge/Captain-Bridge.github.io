import { traditionalPage, traditionalTag } from './traditional.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildLore } from './build-lore.mjs';
import { buildNewsIndex } from './build-news-index.mjs';
import { buildSearch } from './build-search.mjs';
import { interactiveLoreUrl } from '../source/js/archive-data.mjs';
import { catalogRows } from '../source/js/archive-store.mjs';
import { escapeHtml as esc } from '../source/js/archive-markdown.mjs';

const base = 'https://marathon.uesc.top';
const read = file => fs.readFile(file, 'utf8');
const json = async file => JSON.parse(await read(file));
const locale = file => json(new URL('../locales/en/' + file + '.json', import.meta.url));
const [messages, tags, prologues] = await Promise.all(['interface', 'tags', 'prologues'].map(locale));
const tagLinks = { en: {}, zh: {}, tw: {}, cn: {} };
const tagOrigins = {};

// Only static UI templates pass through this compiler. Game strings are looked
// up as whole records below. Never translate a visitor's query or rendered DOM.
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phrases = new RegExp(Object.keys(messages).sort((a, b) => b.length - a.length).map(escaped).join('|'), 'gu');
function translate(template) {
  return template.replace(phrases, key => messages[key]);
}

const scripts = [
  'js/site-ui.js', 'js/archive-app.js', 'js/archive-data.mjs', 'js/archive-markdown.mjs',
  'js/archive-store.mjs', 'js/store.js', 'news/news-list.js', 'equipment/equipment.js',
  'equipment/archive-equipment.mjs', 'factions/factions.js', 'contracts/comms.js',
  'contracts/contracts.js', 'contracts/positions.js', 'map/atlas/atlas.js', 'map/atlas/terrain.js',
  'map/atlas/mesh-worker.js', 'map/atlas/structure.js', 'map/atlas/routes.js', 'map/atlas/pins.js',
];
const styles = ['equipment/equipment.css', 'factions/factions.css', 'css/store.css', 'contracts/contracts.css'];
const localizedData = ['equipment/equipment.json', 'map/atlas/zones.json', 'map/atlas/surfaces.json', 'contracts/data.json',
  'factions/data.json', 'store/content/modules/store.json', 'marathon-lore/content/index.json'];
const resources = new Set([...scripts, ...localizedData, 'contracts/comms.json', 'news/data/news-index.json',
  'site-search.json', 'marathon-lore/content/tag-index.json', 'marathon-lore/content/search-text.json']);
const routeLink = /(<a\s[^>]*?\bhref=["'])(\/(?=["'#?]|(?:marathon-lore|news|map|equipment|factions|contracts|flash-boosts|store|Classic-marathon|about|offline)\/))/g;
function englishLinks(html) {
  return html.replace(routeLink, (_, attr, route) => attr + '/en' + route);
}

function compileScript(file, source) {
  // Keep unmodified modules and large immutable assets shared between languages.
  const code = source.replace(/( from ['"])(\.[./\w-]+\.m?js)(['"])/g, (_, before, ref, after) => {
    const target = path.posix.join(path.posix.dirname(file), ref);
    return before + (resources.has(target) ? ref : '/' + target) + after;
  }).replace(/(["'])\/([\w./-]+\.(?:json|mjs))\1/g, (match, quote, url) =>
    resources.has(url) ? quote + '/en/' + url + quote : match);
  return englishLinks(translate(code))
    .replaceAll("'/map/'", "'/en/map/'")
    .replace("location.href = '/'", "location.href = '/en/'")
    .replace("fetch('/map/atlas/' + name + '.json'", "fetch('/en/map/atlas/' + name + '.json'")
    .replace("'/marathon-lore/entry/'", "'/en/marathon-lore/entry/'")
    .replaceAll("'zh-Hans-CN'", "'en'").replaceAll("'zh-CN'", "'en-US'").replaceAll('"zh-CN"', '"en-US"')
    .replaceAll('、', ', ').replaceAll('，', ', ').replaceAll('。', '.').replaceAll('：', ': ')
    .replaceAll('（', ' (').replaceAll('）', ')');
}

async function write(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
}

export async function buildEnglish(root) {
  const dir = path.join(root, 'public');
  const output = path.join(dir, 'en');
  const source = path.join(root, 'source');
  const [catalog, logs, docs] = await Promise.all(['catalog', 'logs', 'descriptions'].map(locale));
  const translateData = (value, field = '') => {
    if (Array.isArray(value)) return value.map(item => translateData(item, field));
    if (value === null || typeof value !== 'object') {
      if (typeof value !== 'string' || field === 'id') return value;
      if (value.startsWith('/marathon-lore/#marathon-lore/')) return '/en' + value;
      if (value.startsWith('/') || !/\p{Script=Han}/u.test(value)) return value;
      if (field === 'meta' && tags[value]) return tags[value];
      if (Object.hasOwn(catalog, value)) return catalog[value];
      if (field === 'count' && /^\d+ [项条]$/.test(value)) return value.split(' ')[0];
      throw new Error('English translation missing for ' + field + ' ' + value.slice(0, 100));
    }
    const record = {};
    for (const [key, text] of Object.entries(value)) {
      const dest = translateData(key);
      if (Object.hasOwn(record, dest)) throw new Error('Conflicting English field ' + dest);
      record[dest] = key === 'title' && logs[value.bodyFile] ? logs[value.bodyFile].title : translateData(text, key);
    }
    return record;
  };

  await fs.mkdir(path.join(output, 'news/data'), { recursive: true });
  for (const file of styles) {
    await write(path.join(output, file), translate(await read(path.join(source, file))));
  }
  for (const file of scripts) {
    const raw = await read(path.join(source, file));
    await write(path.join(output, file), compileScript(file, raw));
  }
  for (const folder of ['', 'about', 'equipment', 'news', 'marathon-lore', 'factions',
    'contracts', 'store', 'flash-boosts', 'Classic-marathon', 'map', 'map/intros']) {
    await write(path.join(output, folder, 'index.html'), await read(path.join(source, folder, 'index.html')));
  }
  const index = await json(path.join(source, 'marathon-lore/content/index.json'));
  const modules = index.map(category => category.module.slice(1));
  for (const file of [...localizedData, ...modules]) {
    const input = await json(path.join(dir, file));
    // Labels may be shared by several different styles. Match the in-game
    // English descriptions by item, keeping the original for category lookup.
    const appearances = file === 'store/content/modules/store.json' ? await locale('appearances') : null;
    let records = input;
    if (appearances) {
      records = { ...input, items: input.items.map(item => ({ ...item, ...appearances[item.id] })) };
    } else if (file === 'equipment/equipment.json') {
      // Use each item's localized perk before dictionary lookup. Identical Chinese
      // names can refer to different effects on implants, cores and boosts.
      records = { ...input, items: input.items.map(item => ({
        ...item, name: item.en || item.name, effect: item.effectEn || item.effect
      })) };
    }
    const data = translateData(records);
    if (file === 'equipment/equipment.json') {
      for (const [i, item] of data.items.entries()) {
        item.alias = input.items[i].name;
        if (item.effectEn) item.effectEn = '';
      }
      for (const [id, frame] of Object.entries(data.frames)) {
        const base = data.items.find(item => String(item.frame) === id && item.kind === 'weapon' && item.tier === 'Base');
        if (base) frame.name = base.name;
      }
    }
    if (file === 'contracts/data.json') {
      const variants = await locale('contract-variants');
      for (const faction of data.factions) {
        for (const type of ['priority', 'standard', 'target', 'vip']) {
          for (const contract of faction[type].flat()) {
            contract.name = contract.en || contract.name;
            // Some ranks have the same Chinese text but different in-game English.
            const variant = variants[contract.id];
            if (variant?.brief) contract.brief = variant.brief;
            if (variant?.description) contract.description = variant.description;
          }
        }
      }
    }
    if (file === 'store/content/modules/store.json') {
      const categories = new Map(catalogRows(input).map(row => [row.item.id, row.group]));
      for (const item of data.items) {
        item.group = categories.get(item.id);
        if (['shell', 'weapon'].includes(item.group)) item.model = item.category.replace(/ (Runner Shell|Weapon Style)$/, '');
      }
    }
    if (file === 'map/atlas/zones.json') {
      for (const zone of data.zones) {
        const page = await read(path.join(output, 'map/index.html'));
        await write(path.join(output, 'map', zone.slug, 'index.html'), page.replace('<title>', '<title>' + zone.name + ' · '));
      }
    }
    await write(path.join(output, file), data);
  }
  for (const [file, text] of Object.entries({ ...docs, ...logs })) {
    if (!/^\/(?:marathon-lore|store)\/content\/docs\//.test(file) || file.includes('..')) throw new Error(file);
    await write(path.join(output, file), text.body ?? text);
  }
  await fs.cp(path.join(root, 'locales/en/contracts'), path.join(output, 'contracts'), { recursive: true });
  await buildLore(root, 'en');
  await buildNewsIndex(root, true);
  await buildSearch(output, translate);

  // Build-time readers use the same relative document structure in both trees.
  // Browser URLs include the locale, while artwork and videos keep the shared URL.
  for (const file of ['marathon-lore/content/index.json', ...modules, 'store/content/modules/store.json']) {
    const target = path.join(output, file);
    const records = await json(target);
    await write(target, JSON.stringify(records, (key, value) =>
      (key === 'module' || key === 'bodyFile') && value ? '/en' + value : value));
  }
  await buildNews(source, output);

  // Tags are the only Codex fragment with a translated name instead of an ID.
  const valid = async folder => (await json(path.join(folder, 'marathon-lore/content/tag-index.json'))).groups;
  const enTags = new Map((await valid(output)).map(({ tag }) => [tag.toLowerCase(), tag]));
  for (const { tag } of await valid(dir)) {
    const tw = traditionalTag(tag);
    tagLinks.tw[tag.toLowerCase()] = tw;
    tagLinks.cn[tw.toLowerCase()] ??= tag;
    const counterpart = enTags.get((tags[tag] ?? catalog[tag] ?? tag).toLowerCase());
    if (counterpart && counterpart !== tag) {
      tagLinks.en[tag.toLowerCase()] = counterpart;
      // Some translations cover several Chinese labels. Groups are sorted
      // by hit count, so keep the broadest match instead of the last one.
      const key = counterpart.toLowerCase();
      tagLinks.zh[key] ??= tag;
      if (tagLinks.zh[key] !== tag) tagOrigins[tag] = key;
    }
  }
  const terminalTexts = await locale('terminals');
  for (const [file, text] of Object.entries(terminalTexts)) {
    if (!/^Classic-marathon\/M[123]\/text\/[^/]+\/Terminal_\d+\/[\w]+\.txt$/.test(file)) throw new Error(file);
    await write(path.join(output, file), text);
  }
}

async function buildNews(source, output) {
  const { items } = await json(path.join(source, 'news/data/marathon-news.json'));
  for (const item of items) {
    const page = path.join(item.localPath, 'index.html');
    const article = item.content.en;
    const story = (await read(path.join(source, page)))
      .replace('hidden data-lang-panel="en"', 'lang="en" data-lang-panel="en"')
      .replace('data-lang-panel="zh"', 'lang="zh-CN" hidden data-lang-panel="zh"')
      .replace('data-lang="en" aria-pressed="false"', 'data-lang="en" aria-pressed="true"')
      .replace('data-lang="zh" aria-pressed="true"', 'data-lang="zh" aria-pressed="false"')
      .replace(/setLanguage\("zh"\);/, 'setLanguage("en");')
      .replace(/(<h1 class="story-title"[^>]*>)[\s\S]*?<\/h1>/, (_, start) => start + esc(article.title) + '</h1>')
      .replace(/(<p class="story-subtitle"[^>]*>)[\s\S]*?<\/p>/, (_, start) => start + esc(article.subtitle || '') + '</p>')
      .replace(/<meta name="description"[^>]*>/g, '')
      .replace('</head>', `<meta name="description" content="${esc((article.excerpt || article.subtitle || article.title).slice(0, 180))}"></head>`);
    await write(path.join(output, page), story);
  }
}

function englishPage(html, route) {
  // Preserve both original language panels and their text attributes. The
  // article-local toggle remains independent of site navigation.
  const keep = [];
  const protect = block => `<!--original-${keep.push(block) - 1}-->`;
  if (route.startsWith('/marathon-lore/entry/')) {
    // The body is already rendered from English game text, including deliberate
    // spacing, control strings and punctuation. Translate only its outer UI.
    html = html.replace(/(<article>[\s\S]*?<\/header>)([\s\S]*?)(<\/article>)/,
      (_, start, body, end) => start + protect(body.replaceAll('alt="横版档案背景"', 'alt="Profile banner"')) + end);
  }
  if (route.startsWith('/news/articles/')) {
    html = html.replace(/<article class="run-guide">[\s\S]*?<\/article>/, protect)
      .replace(/<section class="story-header">[\s\S]*?<aside\b/, protect)
      .replace(/&#(\d+);/g, (entity, number) => Number(number) >= 0x3400 && Number(number) <= 0x9fff ? String.fromCodePoint(number) : entity);
  }
  if (route === '/Classic-marathon/') {
    html = html.replace(/(m[12]): `[\s\S]*?`/g, (_, key) => protect(key + ': ' + JSON.stringify(prologues[key])))
      .replace("'Classic-marathon', classic.path, 'text'", "'en/Classic-marathon', classic.path, 'text'")
      .replace("location.href = '/'", "location.href = '/en/'").replaceAll('章节配图', protect('章节配图'));
  }
  html = englishLinks(translate(html))
    .replaceAll('、VIP', ' VIP').replaceAll('、', ', ').replaceAll('。', '. ')
    .replaceAll('「', ' “').replaceAll('」', '” ').replaceAll('III .', 'III.')
    .replaceAll(/ +([,.])/g, '$1')
    .replace(/<html lang="[^"]+"/, '<html lang="en"')
    .replaceAll('"inLanguage":"zh-CN"', '"inLanguage":"en"')
    .replace(/href="\/([\w./-]+\.css)"/g, (href, file) => styles.includes(file) ? `href="/en/${file}"` : href)
    .replace(/src="\/([\w./-]+\.js)(?:\?[^"]*)?"/g, (src, file) => resources.has(file) ? `src="/en/${file}"` : src)
    .replace('</head>', '<link rel="stylesheet" href="/css/english.css">\n</head>')
    .replace(/<!--original-(\d+)-->/g, (_, index) => keep[index]);
  const url = base + '/en' + encodeURI(route);
  if (!html.includes('rel="canonical"')) {
    const title = html.match(/<title>(.*?)<\/title>/)?.[1] || 'Marathon Archive';
    const description = html.match(/name="description" content="([^"]*)"/)?.[1] || title;
    const meta = `<link rel="canonical" href="${esc(url)}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:url" content="${esc(url)}"><meta property="og:locale" content="en_US">
<meta property="og:type" content="${route.startsWith('/news/articles/') ? 'article' : 'website'}">
<meta property="og:image" content="${base}/images/share-card.webp"><meta name="twitter:card" content="summary_large_image">`;
    html = html.replace('</head>', () => meta + '\n</head>');
  }
  return html;
}

export function localizePage(html, route, english, traditional = false) {
  const href = encodeURI(route);
  if (english) html = englishPage(html, route);
  if (traditional) html = traditionalPage(html, route);
  if (route === '/marathon-lore/') {
    const safe = value => JSON.stringify(value).replaceAll('<', '\\u003c');
    html = html.replace('</head>', () => '<script type="application/json" id="tag-links">' +
      safe(tagLinks) + '</script><script type="application/json" id="tag-origins">' +
      safe(tagOrigins) + '</script></head>');
  }
  const destination = route.startsWith('/marathon-lore/entry/') ? interactiveLoreUrl(href) : href;
  const versions = [
    ['zh-CN', '', '简', '简体中文'],
    ['zh-Hant', '/zh-hant', '繁', '繁體中文'],
    ['en', '/en', 'EN', 'English'],
  ];
  const current = english ? 'en' : traditional ? 'zh-Hant' : 'zh-CN';
  const controls = versions.filter(([lang]) => lang !== current).reverse().map(([lang, prefix, title, label]) =>
    '<a class="site-language" href="' + prefix + destination + '" lang="' + lang + '" hreflang="' + lang +
    '" aria-label="' + label + '" title="' + label + '">' + title + '</a>');
  if (english) controls.reverse();
  const links = versions.map(([lang, prefix]) =>
    '<link rel="alternate" hreflang="' + lang + '" href="' + base + prefix + href + '">');
  links.push('<link rel="alternate" hreflang="x-default" href="' + base + href + '">');
  return html.replace('<!-- language-switch -->', controls.join(''))
    .replace('</head>', links.join('\n') + '\n</head>');
}
