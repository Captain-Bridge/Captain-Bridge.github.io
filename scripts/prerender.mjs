// SEO 构建时后处理：两件事
//   1. 把 JS 渲染模块的内容以 <noscript> 静态快照注入产物 HTML，让不执行 JS 的爬虫可读；
//   2. 为所有入口页补全 SEO meta（title/description/canonical/OG/Twitter/JSON-LD）。
//
// 设计原则：
//   1. 单一数据源 —— 只读取 source/ 下已有的 json/md，不复制、不硬编码内容。
//   2. 零前端回归 —— 只改动 public/ 产物，不碰任何 JS 渲染逻辑、不改 source/ 源码。
//   3. 合规 —— 用 <noscript> 而非隐藏文本（display:none/hidden 属于 cloaking 风险）。
//   4. 幂等 —— 重复构建时先移除旧注入，再写入新内容。
//
// 覆盖模块：
//   - /news/            新闻列表（60 条，带站内详情链接）
//   - /marathon-lore/   百科（6 模块 × 全部条目的标题 + 摘要 + 标签）
//   - /store/           商店目录摘要
//   - /Classic-marathon/ 经典终端目录摘要
//   - /news/articles/*/ 新闻详情页（SEO meta 增强）

import fs from 'node:fs/promises';
import { collectLoreEntries } from '../source/js/archive-data.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NOSCRIPT_OPEN = '<noscript class="seo-prerender">';
const NOSCRIPT_CLOSE = '</noscript>';
const SITE_URL = 'https://marathon.uesc.top';
const SITE_NAME = '《失落星船：马拉松》中文站';
const SITE_SHORT = '马拉松中文站';
const SEO_META_START = '<!-- seo-meta:start -->';
const SEO_META_END = '<!-- seo-meta:end -->';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

// 移除上一次构建注入的 noscript 块，保证幂等。
function stripExisting(html) {
  const re = new RegExp(
    `${NOSCRIPT_OPEN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${NOSCRIPT_CLOSE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?=<\\/body>)`,
    'g'
  );
  return html.replace(re, '');
}

async function inject(publicFile, bodyHtml) {
  const file = path.resolve(publicFile);
  let html;
  try {
    html = await fs.readFile(file, 'utf8');
  } catch {
    return false;
  }
  if (!bodyHtml.trim()) {
    // 没有可注入的内容也要清理旧注入，避免残留过期数据。
    html = stripExisting(html);
  } else {
    html = stripExisting(html);
    const block = `${NOSCRIPT_OPEN}\n<div class="seo-static-content">\n${bodyHtml}\n</div>\n${NOSCRIPT_CLOSE}`;
    if (html.includes('</body>')) {
      html = html.replace('</body>', `${block}\n</body>`);
    } else {
      html += `\n${block}\n`;
    }
  }
  await fs.writeFile(file, html, 'utf8');
  return true;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function plainText(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function summarize(...values) {
  const candidates = values.map(plainText).filter(Boolean);
  const preferred = candidates.find((value) => value.length >= 80) || candidates[0] || '';
  return preferred.slice(0, 155);
}

// ---------------------------------------------------------------
// 1. 新闻列表 /news/
// ---------------------------------------------------------------
async function buildNews(sourceDir, english = false) {
  const data = await readJson(path.join(sourceDir, 'news/data/marathon-news.json'));
  const items = data && Array.isArray(data.items) ? data.items : [];
  if (!items.length) return '';

  const list = items
    .map((it) => {
      const zh = it?.content?.[english ? 'en' : 'zh'] || {};
      const title = zh.title || it?.content?.en?.title || it?.slug || '';
      const summary = zh.excerpt || zh.subtitle || zh.bodyText || '';
      const date = fmtDate(it?.publishedAt);
      const category = it?.category || '';
      const href = it?.localPath ? (english ? '/en' : '') + it.localPath : '';
      const meta = [category, date].filter(Boolean).join(' · ');
      const link = href ? `<a href="${esc(href)}">${esc(title)}</a>` : `<strong>${esc(title)}</strong>`;
      const tail = summary ? ` — ${esc(String(summary).slice(0, 160))}` : '';
      return `  <li>${link}${tail}${meta ? ` <small>（${esc(meta)}）</small>` : ''}</li>`;
    })
    .join('\n');

  const heading = english ? `Marathon news (${items.length})` : `Marathon 新闻归档（${items.length} 条）`;
  return `<h2>${heading}</h2>\n<ul>\n${list}\n</ul>`;
}

// ---------------------------------------------------------------
// 2. 百科 /marathon-lore/
// ---------------------------------------------------------------
// 遍历模块树，收集叶子条目（带 title + summary 或 bodyFile 的节点）。
async function buildLore(sourceDir, english = false) {
  const index = await readJson(path.join(sourceDir, 'marathon-lore/content/index.json'));
  const modules = Array.isArray(index) ? index : [];
  if (!modules.length) return '';

  const sections = [];
  for (const mod of modules) {
    const moduleRel = String(mod?.module || '').replace(/^\/(?:en\/)?marathon-lore\/content\//, '');
    if (!moduleRel) continue;
    const moduleData = await readJson(path.join(sourceDir, 'marathon-lore/content', moduleRel));
    const entries = moduleData ? collectLoreEntries(moduleData) : [];
    if (!entries.length) continue;

    const items = entries
      .map(({ entry: e, url }) => {
        const meta = Array.isArray(e.meta) && e.meta.length ? ` <small>（${e.meta.map(esc).join(' / ')}）</small>` : '';
        const summary = e.summary ? ` — ${esc(String(e.summary).slice(0, 160))}` : '';
        return `  <li><a href="${english ? '/en' : ''}${esc(url)}">${esc(e.title)}</a>${summary}${meta}</li>`;
      })
      .join('\n');

    sections.push(
      `<section>\n<h3>${esc(mod.title)}${english ? ` (${entries.length} entries)` : `（${entries.length} 项）`}</h3>\n<p>${esc(mod.summary || '')}</p>\n<ul>\n${items}\n</ul>\n</section>`
    );
  }

  if (!sections.length) return '';
  return `<h2>${english ? 'Codex index' : '百科条目总览'}</h2>\n${sections.join('\n')}`;
}

// ---------------------------------------------------------------
// 3. 商店目录 /store/
// ---------------------------------------------------------------
async function buildStore(sourceDir, english = false) {
  const data = await readJson(path.join(sourceDir, 'store/content/modules/store.json'));
  if (!data) return '';
  const items = Array.isArray(data.items) ? data.items : [];
  const catalogCount = items.filter(item => item.availability !== 'archive').length;
  const itemRows = items.map((item) => {
    const meta = [item.category, item.rarity, item.availability === 'archive' && (english ? 'Archived' : '历史收录')].filter(Boolean).join(' · ');
    return `  <li><strong>${esc(item.title)}</strong> — ${esc(meta)}</li>`;
  }).join('\n');
  return [
    english ? `<h2>Store (${catalogCount} cosmetics)</h2>` : `<h2>商店目录（${catalogCount} 件外观）</h2>`,
    `<p>${esc(data.summary)}</p>`,
    `<ul>\n${itemRows}\n</ul>`,
  ].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------
// 6. 经典 Marathon 终端目录 /Classic-marathon/
// ---------------------------------------------------------------
async function buildClassic(sourceDir, english = false) {
  const editions = [
    ['M1', 'Marathon 1'],
    ['M2', 'Marathon 2: Durandal'],
    ['M3', 'Marathon Infinity'],
  ];
  const sections = [];
  for (const [id, title] of editions) {
    const data = await readJson(path.join(sourceDir, 'Classic-marathon', id, 'terminals.json'));
    const levels = Array.isArray(data?.levels) ? data.levels : [];
    const terminalCount = levels.reduce((sum, level) => sum + (Array.isArray(level.terminals) ? level.terminals.length : 0), 0);
    const rows = levels.map((level) => {
      const count = Array.isArray(level.terminals) ? level.terminals.length : 0;
      if (english) return `  <li>${esc(level.name || level.id)} (${count})</li>`;
      return `  <li>${esc(level.name || level.id)}（${count} 个终端）</li>`;
    }).join('\n');
    sections.push(`<section><h3>${esc(title)}</h3><p>${english ? terminalCount + ' terminals' : `收录 ${terminalCount} 个终端。`}</p><ul>\n${rows}\n</ul></section>`);
  }
  if (english) return `<h2>Classic Marathon terminals</h2>\n${sections.join('\n')}`;
  return `<h2>经典 Marathon 终端中文资料</h2>\n<p>浏览原始三部曲的章节、终端文本和图像记录。</p>\n${sections.join('\n')}`;
}

// ---------------------------------------------------------------
// 7. 新闻文章页 SEO meta 增强
// ---------------------------------------------------------------
async function buildNewsIndex(sourceDir) {
  const data = await readJson(path.join(sourceDir, 'news/data/marathon-news.json'));
  const items = data && Array.isArray(data.items) ? data.items : [];
  const map = new Map();
  for (const item of items) {
    if (item.localPath) map.set(item.localPath, item);
  }
  return map;
}

function buildArticleMeta(item) {
  const zh = item?.content?.zh || {};
  const en = item?.content?.en || {};
  const title = zh.title || en.title || item?.slug || '';
  const desc = summarize(zh.excerpt, zh.bodyText, zh.subtitle, en.excerpt, en.bodyText, en.subtitle);
  const url = SITE_URL + (item?.localPath || '');
  const rawImage = item?.images?.primary?.url || '';
  const image = /^https?:\/\//i.test(rawImage) ? rawImage : `${SITE_URL}/images/share-card.webp`;
  const publishedAt = item?.publishedAt || '';
  const author = item?.author || 'Bungie';
  const pageTitle = title ? `${title} - ${SITE_SHORT}` : SITE_NAME;
  return { pageTitle, title, desc, url, image, publishedAt, author };
}

const LANDING_SEO = {
  '/': {
    title: '《失落星船：马拉松》中文站 - Escape Will Make Me God',
    description: '《失落星船：马拉松》中文资料站。查阅百科、互动地图、装备图鉴、阵营升级与合约、闪刷配装、商店外观、新闻、经典终端及社区内容。',
    type: 'WebSite',
  },
  '/news/': { title: '最新消息 - 《失落星船：马拉松》中文站', description: '按时间整理 Bungie Marathon 官方新闻、赛季更新、补丁说明与开发者消息。', type: 'CollectionPage' },
  '/marathon-lore/': { title: '百科 - 《失落星船：马拉松》中文站', description: '《失落星船：马拉松》中文百科，收录世界观、任务、收藏品、装备与赛季资料。', type: 'CollectionPage' },
  '/store/': { title: '商店 - 《失落星船：马拉松》中文站', description: '浏览《失落星船：马拉松》商店的疾行者外壳、武器风格、挂件、贴纸、档案徽标、背景和背包，按型号查找并收藏外观。', type: 'CollectionPage' },
  '/about/': { title: '社区内容 - 《失落星船：马拉松》中文站', description: '了解《失落星船：马拉松》中文站、官方入口、站点作者与推荐社区资源。', type: 'CollectionPage' },
  '/Classic-marathon/': { title: '经典 Marathon 终端中文资料 - 《失落星船：马拉松》中文站', description: '浏览 Marathon 1、Marathon 2 与 Marathon Infinity 的章节、终端文本和图像记录。', type: 'CollectionPage' },
};

function routeFromPublicFile(publicDir, file) {
  const rel = path.relative(publicDir, file).replaceAll(path.sep, '/');
  return rel === 'index.html' ? '/' : `/${rel.replace(/index\.html$/, '')}`;
}

function readTag(html, pattern) {
  return html.match(pattern)?.[1]?.trim() || '';
}

function pageSeoFor(route, html) {
  const explicit = LANDING_SEO[route] || {};
  const title = explicit.title || readTag(html, /<title[^>]*>([\s\S]*?)<\/title>/i) || '《失落星船：马拉松》中文站';
  const description = explicit.description || readTag(html, /<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i) || `${title}，马拉松中文资料与社区内容。`;
  return {
    title,
    description,
    type: explicit.type || 'CollectionPage',
    noindex: Boolean(explicit.noindex),
    canonical: explicit.canonical || route,
  };
}

function buildLandingHeadBlock(meta, url) {
  const absoluteUrl = SITE_URL + (meta.canonical || url);
  const jsonLd = meta.type === 'WebSite'
    ? {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: meta.title,
      description: meta.description,
      url: absoluteUrl,
      inLanguage: 'zh-CN',
    }
    : {
      '@context': 'https://schema.org',
      '@type': meta.type,
      name: meta.title,
      description: meta.description,
      url: absoluteUrl,
      isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL + '/' },
      inLanguage: 'zh-CN',
    };
  return [
    `<link rel="canonical" href="${esc(absoluteUrl)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:locale" content="zh_CN">`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:title" content="${esc(meta.title)}">`,
    `<meta property="og:description" content="${esc(meta.description)}">`,
    `<meta property="og:url" content="${esc(absoluteUrl)}">`,
    `<meta property="og:image" content="${SITE_URL}/images/share-card.webp">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(SITE_NAME)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(meta.title)}">`,
    `<meta name="twitter:description" content="${esc(meta.description)}">`,
    `<meta name="twitter:image" content="${SITE_URL}/images/share-card.webp">`,
    meta.noindex ? '<meta name="robots" content="noindex,follow">' : '',
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean).join('\n');
}

async function enhanceLandingPages(publicDir) {
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(file);
        continue;
      }
      if (!entry.name.toLowerCase().endsWith('.html')) continue;
      const route = routeFromPublicFile(publicDir, file);
      if (route.startsWith('/en/') || route.startsWith('/news/articles/') || route.startsWith('/marathon-lore/entry/')) continue;
      let html = await fs.readFile(file, 'utf8');
      const meta = pageSeoFor(route, html);
      html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(meta.title)}</title>`);
      if (/<meta\s+name=["']description["']/i.test(html)) {
        html = html.replace(/<meta\s+name=["']description["']\s+content=["'][^"']*["']/i, `<meta name="description" content="${esc(meta.description)}"`);
      } else {
        html = html.replace('</head>', `<meta name="description" content="${esc(meta.description)}">\n</head>`);
      }
      html = html
        .replace(/\s*<link\s+rel=["']canonical["'][^>]*>/gi, '')
        .replace(/\s*<meta\s+property=["']og:[^>]*>/gi, '')
        .replace(/\s*<meta\s+name=["']twitter:[^>]*>/gi, '')
        .replace(/\s*<meta\s+name=["']robots["'][^>]*>/gi, '')
        .replace(new RegExp(`${SEO_META_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${SEO_META_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`, 'g'), '');
      const block = `${SEO_META_START}\n${buildLandingHeadBlock(meta, route)}\n${SEO_META_END}`;
      html = html.replace('</head>', `${block}\n</head>`);
      await fs.writeFile(file, html, 'utf8');
    }
  }
  await walk(publicDir);
}

function buildHeadBlock(meta) {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: meta.title,
    description: meta.desc,
    image: meta.image,
    datePublished: meta.publishedAt,
    author: { '@type': 'Organization', name: meta.author },
    publisher: { '@type': 'Organization', name: SITE_NAME },
    mainEntityOfPage: { '@type': 'WebPage', '@id': meta.url },
    inLanguage: 'zh-CN',
  };
  const jsonLdStr = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  return [
    `<link rel="canonical" href="${esc(meta.url)}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:locale" content="zh_CN">`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:title" content="${esc(meta.pageTitle)}">`,
    `<meta property="og:description" content="${esc(meta.desc)}">`,
    `<meta property="og:url" content="${esc(meta.url)}">`,
    `<meta property="og:image" content="${esc(meta.image)}">`,
    `<meta property="article:published_time" content="${esc(meta.publishedAt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(meta.pageTitle)}">`,
    `<meta name="twitter:description" content="${esc(meta.desc)}">`,
    `<meta name="twitter:image" content="${esc(meta.image)}">`,
    `<script type="application/ld+json">${jsonLdStr}</script>`,
  ].join('\n');
}

async function enhanceArticle(publicFile, meta) {
  const file = path.resolve(publicFile);
  let html;
  try {
    html = await fs.readFile(file, 'utf8');
  } catch {
    return false;
  }
  // 替换 <title>
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(meta.pageTitle)}</title>`);
  // 替换 description（存在则替换，不存在则插入）
  if (/<meta name="description"/.test(html)) {
    html = html.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(meta.desc)}">`);
  } else {
    html = html.replace('</head>', `<meta name="description" content="${esc(meta.desc)}">\n</head>`);
  }
  // 移除旧注入（幂等）
  html = html.replace(new RegExp(`${SEO_META_START}[\\s\\S]*?${SEO_META_END}\\s*`), '');
  // 插入新块到 </head> 前
  const block = `${SEO_META_START}\n${buildHeadBlock(meta)}\n${SEO_META_END}`;
  html = html.replace('</head>', `${block}\n</head>`);
  await fs.writeFile(file, html, 'utf8');
  return true;
}

// ---------------------------------------------------------------
// 入口
// ---------------------------------------------------------------
export async function prerender(root) {
  const sourceDir = path.join(root, 'source');
  const publicDir = path.join(root, 'public');

  const tasks = [];

  // 1. 新闻列表
  tasks.push(
    (async () => {
      const body = await buildNews(sourceDir);
      return inject(path.join(publicDir, 'news/index.html'), body);
    })()
  );

  // 2. 百科
  tasks.push(
    (async () => {
      const body = await buildLore(publicDir);
      return inject(path.join(publicDir, 'marathon-lore/index.html'), body);
    })()
  );

  // 3. 商店和经典终端目录
  tasks.push((async () => inject(path.join(publicDir, 'store/index.html'), await buildStore(sourceDir)))());
  tasks.push((async () => inject(path.join(publicDir, 'Classic-marathon/index.html'), await buildClassic(sourceDir)))());

  const english = path.join(publicDir, 'en');
  for (const [section, body] of [
    ['news', buildNews(sourceDir, true)], ['marathon-lore', buildLore(english, true)],
    ['store', buildStore(english, true)], ['Classic-marathon', buildClassic(sourceDir, true)],
  ]) tasks.push(body.then(html => inject(path.join(english, section, 'index.html'), html)));

  const results = await Promise.all(tasks);
  const injected = results.filter(Boolean).length;

  // 6. 新闻文章页 meta 增强
  let articleCount = 0;
  try {
    const newsIndex = await buildNewsIndex(sourceDir);
    const articlesDir = path.join(publicDir, 'news/articles');
    const entries = await fs.readdir(articlesDir, { withFileTypes: true });
    const articleTasks = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const localPath = `/news/articles/${entry.name}/`;
      const item = newsIndex.get(localPath);
      if (!item) continue;
      articleTasks.push(enhanceArticle(path.join(articlesDir, entry.name, 'index.html'), buildArticleMeta(item)));
    }
    const articleResults = await Promise.all(articleTasks);
    articleCount = articleResults.filter(Boolean).length;
  } catch {
    articleCount = 0;
  }

  // 7. 所有非文章入口页统一元数据。
  await enhanceLandingPages(publicDir);

  console.log(`[prerender] 注入 noscript 静态快照：${injected}/${results.length} 个页面；增强文章 meta：${articleCount} 篇；入口页元数据已统一`);
  return injected;
}

// 支持直接运行：node scripts/prerender.mjs
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  await prerender(root);
}
