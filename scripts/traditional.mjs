import { lanes } from './app-library.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Converter } from 'opencc-js';
import { buildLore } from './build-lore.mjs';
import { collectLoreEntries } from '../source/js/archive-data.mjs';
import { buildSearch } from './build-search.mjs';
import { catalogRows } from '../source/js/archive-store.mjs';

const read = file => fs.readFile(file, 'utf8');
const json = async file => JSON.parse(await read(file));
const locale = name => json(new URL('../locales/zh-Hant/' + name + '.json', import.meta.url));
const [game, logs, captions] = await Promise.all(['game', 'logs', 'subtitles'].map(locale));
const convert = Converter({ from: 'cn', to: 'tw' });
const prefix = '/zh-hant';
const domain = 'https://marathon.uesc.top';
const scripts = new Set();
const data = new Set(['site-search.json', 'marathon-lore/content/index.json', 'marathon-lore/content/tag-index.json',
  'marathon-lore/content/search-text.json', 'store/content/modules/store.json', 'equipment/equipment.json',
  'equipment/loadout.json', 'equipment/appearances.json', 'contracts/data.json', 'contracts/comms.json',
  'factions/data.json', 'map/atlas/zones.json', 'map/atlas/surfaces.json', 'map/atlas/intros.json', 'news/data/news-index.json']);

// Labels that double as filter keys must be identical in templates, scripts and data.
// Never run a conversion on user input, IDs, asset paths or an existing transcript.
const terms = {
  '白枭': '白枭', '章节配图': '章节配图', '闪刷加成': '閃現增幅', '闪刷': '閃現增幅',
  '简体中文': '簡體中文', '简中': '簡中', '植入物': '植體', '方案速查': '基模速查',
  '武器挂坠': '武器飾物', '武器挂件': '武器飾物', '芯片': '晶片', '配装': '配裝',
  '瞄具': '瞄具', '弹匣与电池': '彈匣與電池', '头部': '頭部', '腿部': '腿部', '身体': '身體',
  '标准': '標準', '独特': '獨特', '基础型': '基礎型', '外壳': '軀殼', '档案徽标': '檔案徽章',
  '鼠标': '滑鼠', '视频': '影片', '音频': '音訊', '缓存': '快取', '链接': '連結',
  '搜索': '搜尋', '加载': '載入', '默认': '預設', '网络': '網路', '服务器': '伺服器',
  '点击': '點選', '信息': '資訊', '文件夹': '資料夾', '屏幕': '螢幕', '数据': '資料',
};
for (const k of ('强化 豪华 卓越 尊享 秘藏 外围区域 低温档案室 恐怖沼泽 前哨 间域 赛博艾克米 纽卡洛里 特莱克斯 阿拉克尼 米达 ' +
  '毁灭者 救援 哨兵 暴徒 毕肖 鲁克 盗贼 刺客 侦察 轻型弹药 重型弹药 弹道抗性 突击步枪 狙击步枪 精密步枪 电磁炮').split(' ')) {
  if (game[k]) terms[k] = game[k];
}
const loadout = await json(new URL('../source/equipment/loadout.json', import.meta.url));
for (const [k] of loadout.attributes) if (game[k]) terms[k] = game[k];
const equipment = await json(new URL('../source/equipment/equipment.json', import.meta.url));
for (const k of Object.keys(equipment.units)) if (game[k]) terms[k] = game[k];
const keys = new RegExp('(' + Object.keys(terms).sort((a,b) => b.length-a.length).join('|') + ')', 'g');
const cache = new Map();
function text(value) {
  return value.replace(/\p{Script=Han}+/gu, part => {
    if (!cache.has(part)) cache.set(part, part.split(keys).map(s => terms[s] || convert(s)).join(''));
    return cache.get(part);
  });
}
export function traditionalTag(tag) {
  return terms[tag] || game[tag] || text(tag);
}

const preserve = new Set(['id', 'keyId', 'slug', 'bodyFile', 'module', 'code', 'clip', 'image', 'path',
  'view', 'en', 'effectEn', 'speakerEn', 'record', 'author', 'src', 'url', 'texture', 'modelId']);
const labelFields = new Set(['type', 'kind', 'tier', 'slot', 'rarity', 'quality', 'grade', 'unit', 'stat', 'key', 'category']);
export function translateData(o, field = '') {
  if (Array.isArray(o)) return o.map(v => translateData(v, field));
  if (typeof o === 'string') {
    if (field === 'localPath' || o.startsWith('/marathon-lore/#')) return prefix + o;
    if (o.startsWith('/') || preserve.has(field) || !/\p{Script=Han}/u.test(o)) return o;
    if (labelFields.has(field)) return text(o);
    if (field === 'meta') return traditionalTag(o);
    return game[o] || text(o);
  }
  if (!o || typeof o !== 'object') return o;
  const translated = {};
  for (const [k, v] of Object.entries(o)) {
    const dest = text(k);
    if (Object.hasOwn(translated, dest)) throw Error('Conflicting zh-Hant field ' + dest);
    translated[dest] = k === 'title' && logs[o.bodyFile] ? logs[o.bodyFile].title : translateData(v, k);
  }
  return translated;
}

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
}
function localLinks(html) {
  return html.replace(/(<a\s[^>]*?\bhref=["'])(\/(?=["'#?]|(?:marathon-lore|news|map|equipment|factions|contracts|flash-boosts|store|Classic-marathon|about|offline)\/))/g,
    (_, attr, link) => attr + prefix + link);
}
function assets(code) {
  return code.replace(/(["'])(\/[\w./-]+\.(?:m?js|json))(?:\?[^'"<>]*)?\1/g, (value, quote, url) =>
    scripts.has(url.slice(1)) || data.has(url.slice(1)) ? quote + prefix + url + quote : value);
}
function compile(file, code) {
  if (file === 'app/install.js') {
    // Group names are provided by the shared two-language manifest.
    const names = Object.fromEntries(Object.entries(lanes).map(([id, [label]]) => [id, text(label)]));
    code = code.replaceAll('g.label[Number(english)]', 'packName(g)').replaceAll('selected.label[Number(english)]', 'packName(selected)');
    code = 'const packName = group => (' + JSON.stringify(names) + ')[group.id] || group.label[0];\n' + code;
  }
  code = code.replace(/( from ['"])(\.[./\w-]+\.m?js)(['"])/g, (_, start, ref, end) => {
    const to = path.posix.join(path.posix.dirname(file), ref);
    const shared = path.posix.relative(path.posix.join('zh-hant', path.posix.dirname(file)), to);
    return start + (scripts.has(to) ? ref : shared) + end;
  });
  return assets(localLinks(text(code)))
    .replaceAll("'/map/'", "'/zh-hant/map/'")
    .replace("fetch('/map/atlas/' + name + '.json'", "fetch('/zh-hant/map/atlas/' + name + '.json'")
    .replace("location.href = '/'", "location.href = '/zh-hant/'")
    .replaceAll("'/flash-boosts/'", "'/zh-hant/flash-boosts/'")
    .replaceAll("'/marathon-lore/entry/'", "'/zh-hant/marathon-lore/entry/'")
    .replaceAll("'/marathon-lore/#marathon-lore/'", "'/zh-hant/marathon-lore/#marathon-lore/'")
    .replaceAll("'zh-Hans-CN'", "'zh-Hant-TW'").replaceAll("'zh-CN'", "'zh-TW'");
}
export function traditionalPage(html, route) {
  // Articles and local news include external URLs and sometimes numeric entities.
  const keep = [];
  const protect = v => '<!--preserve-' + (keep.push(v)-1) + '-->';
  if (route.startsWith('/marathon-lore/entry/')) {
    html = html.replace(/<article>[\s\S]*?<\/article>/, protect);
  }
  html = html.replace(/&#(\d+);/g, (raw,n) => n >= 0x3400 && n <= 0x9fff ? String.fromCodePoint(n) : raw);
  html = text(html).replace(/<!--preserve-(\d+)-->/g, (_,i) => keep[i]);
  html = assets(localLinks(html)).replace(/<html lang="[^"]+"/, '<html lang="zh-Hant"')
    .replaceAll('"inLanguage":"zh-CN"', '"inLanguage":"zh-Hant"')
    .replaceAll('lang="zh-CN"', 'lang="zh-Hant"')
    .replaceAll('content="zh_CN"', 'content="zh_TW"')
    .replaceAll(/(<meta property="og:url" content="|<link rel="canonical" href=")[^"]+"/g,
      (_, start) => start + domain + prefix + encodeURI(route) + '"')
    .replace("'Classic-marathon', classic.path, 'text'", "'zh-hant/Classic-marathon', classic.path, 'text'")
    .replace("fetch('/Classic-marathon/' + path", "fetch('/zh-hant/Classic-marathon/' + path")
    .replace("location.href = '/'", "location.href = '/zh-hant/'");
  if (route === '/flash-boosts/') {
    html = html.replace('data-lang="cn" aria-pressed="true" lang="zh-Hant"', 'data-lang="cn" aria-pressed="false" lang="zh-CN"')
      .replace('data-lang="tw" aria-pressed="false"', 'data-lang="tw" aria-pressed="true"');
  }
  if (!html.includes('rel="canonical"')) {
    html = html.replace('</head>', '<link rel="canonical" href="' + domain + prefix + encodeURI(route) + '">\n</head>');
  }
  return html;
}

export async function buildTraditional(root, paths) {
  const dir = path.join(root, 'public'), out = path.join(dir, 'zh-hant');
  const files = paths.map(p => path.relative(dir,p).replaceAll('\\','/')).filter(p => !p.startsWith('en/'));
  // Use the original assets and their existing byte-range URLs in every language.
  for (const f of files) {
    if (/^(?:js|map\/(?:atlas|intros)|factions|contracts|equipment|news)\/[\w-]+\.m?js$/.test(f)
        && !['js/asset-delivery.js','js/site-media.js','js/choices.js','equipment/item-models.mjs'].includes(f)) scripts.add(f);
  }
  scripts.add('app/install.js');
  for (const f of scripts) await write(path.join(out, f), compile(f, await read(path.join(dir, f))));
  const modules = (await json(path.join(dir, 'marathon-lore/content/index.json'))).map(c => c.module.slice(1));
  for (const file of [...data, ...modules]) {
    if (/\/(?:search-text|tag-index)\.json$|^site-search/.test(file)) continue;
    const raw = await json(path.join(dir, file));
    const translated = translateData(raw);
    if (file === 'contracts/comms.json') {
      const scenes = [...Object.values(translated.intro), ...Object.values(translated.contracts).flatMap(Object.values)];
      for (const scene of scenes) {
        const lines = captions[scene.id];
        if (!lines || lines.length !== scene.cues.length) throw new Error('Invalid captions ' + scene.id);
        scene.cues.forEach((cue, i) => { cue[2] = lines[i]; });
      }
    }
    if (file === 'store/content/modules/store.json') {
      const rows = new Map(catalogRows(raw).map(row => [row.item.id, row]));
      for (const item of translated.items) {
        const row = rows.get(item.id);
        item.group = row.group;
        item.model = translateData(row.model);
      }
    }
    if (file === 'equipment/equipment.json') {
      translated.items.forEach((item,i) => { item.alias = raw.items[i].name; });
    }
    await write(path.join(out,file), translated);
  }
  for (const file of files) {
    if (/^marathon-lore\/entr(?:y|ies)\//.test(file)) continue;
    if (file.endsWith('.html')) await write(path.join(out,file), await read(path.join(dir,file)));
    if (/^Classic-marathon\/M[123]\/(?:text\/.*\.txt|terminals\.json)$/.test(file)) {
      await write(path.join(out, file), text(await read(path.join(dir,file))));
    }
    if (/^(marathon-lore|store)\/content\/docs\/.+\.(md|txt)$/.test(file)) {
      const log = logs['/' + file];
      const body = log ? log.body : (await read(path.join(dir,file))).replace(/^(#* *)(.+)$/gm,
        (_, lead, value) => lead + (game[value.trim()] || text(value)));
      await write(path.join(out,file), body);
    }
  }
  await buildLore(root, 'zh-hant');
  await buildSearch(out, null, true);
  const rows = await json(path.join(out,'site-search.json'));
  const names = new Map((await json(path.join(dir,'site-search.json'))).map(row => [row[2],row[0]]));
  for (const row of rows) {
    const url = row[2].replace(/^\/zh-hant\//, '/');
    if (!names.has(url)) throw new Error('Unpaired traditional search result ' + url);
    row[2] = prefix + url;
    row[1] = text(row[1]);
    row[3] = [row[3],names.get(url) !== row[0] ? names.get(url) : ''].filter(Boolean).join(' ');
  }
  await write(path.join(out,'site-search.json'),rows);
  for (const file of ['marathon-lore/content/index.json', ...modules, 'store/content/modules/store.json']) {
    const target = path.join(out,file);
    await write(target,JSON.stringify(await json(target), (key,value) =>
      (key === 'module' || key === 'bodyFile') && value ? prefix + value : value));
  }
}

// The fallback reader retains the original row order and link keys for bookmarks.
// Only the text is localized here; the preview images live in the shared snapshot.
export async function traditionalReader(dir, out) {
  const { rows } = await json(path.join(out, 'index.json'));
  const folder = path.join(dir, 'zh-hant/offline');
  const modules = await json(path.join(dir,'zh-hant/marathon-lore/content/index.json'));
  const titles = new Map();
  for (const ref of modules) {
    for (const { entry, section, nodePath } of collectLoreEntries(await json(path.join(dir,ref.module)))) {
      for (const log of entry.logs || []) {
        const key = [ref.id, section.id, ...nodePath, '__variant_a', log.id].map(encodeURIComponent).join('/');
        titles.set('/marathon-lore/#marathon-lore/' + key, logs[log.bodyFile.slice(prefix.length)]);
      }
    }
  }
  const records = rows.map(row => {
    const converted = translateData(row);
    row.variants.forEach((v,i) => { converted.variants[i].link = v.link; });
    if (row.group === '日志') {
      const log = titles.get(row.variants[0].link);
      if (!log) throw Error('Missing reader transcript ' + row.title);
      converted.title = log.title;
      converted.variants[0].sections = [log.body.replace(/<\/?span\b[^>]*>/g, '').replace(/^---$/gm, '').trim()];
    }
    return converted;
  });
  await write(path.join(folder,'rows.json'),records);
  const reader = text(await read(path.join(out,'reader.js')))
    .replace("web ? (en ? '/en' : '')", "web ? '/zh-hant'")
    .replace('const next = snapshot.rows;', "const next = await fetch('/zh-hant/offline/rows.json').then(r => r.json());");
  await write(path.join(folder,'reader.js'),reader);
}
