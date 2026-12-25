import fs from 'node:fs/promises';
import path from 'node:path';
import { buildTagIndex, collectLoreEntries, getNodeChildren, getSectionItems, isDetailNode, normalizeTagList, packTagIndex } from '../source/js/archive-data.mjs';
import { escapeHtml as esc, markdownToHtml, markdownToParagraphs, stripHtmlTags } from '../source/js/archive-markdown.mjs';

const siteUrl = 'https://marathon.uesc.top';

function bodyTags(text) {
  const lastLine = text.trimEnd().split(/\r?\n/).at(-1).trim();
  return normalizeTagList(lastLine.match(/^(?:标签：|標籤：|TAGS:\s*)(.+)$/i)?.[1].split(/[；;]/));
}

async function buildNodeMetadata(nodes, pathTags, readBody, english) {
  await Promise.all(nodes.map(async node => {
    if (isDetailNode(node)) {
      node.meta = normalizeTagList([...pathTags, ...bodyTags(await readBody(node.bodyFile))]);
      return;
    }
    const children = getNodeChildren(node);
    if (![node.children, node.nodes, node.entries].some(Array.isArray)) return;
    node.count = english ? String(children.length) : `${children.length} 项`;
    await buildNodeMetadata(children, [...pathTags, node.title], readBody, english);
  }));
}

// A recording has the same lines in all editions. Re-anchor sub-line highlights
// to the nearest punctuation in the Traditional transcript, keeping both clocks.
function traditionalCues(cues, body, file) {
  const lines = body.split(/^---$/m)[1]?.split('\n').map(s => s.trim()).filter(Boolean) || [];
  return cues.map(([row, end, , ...times], i) => {
    const line = lines[row];
    if (!line) throw new Error('Missing dialogue line in ' + file);
    const ends = cues.filter(c => c[0] === row);
    const last = ends.at(-1)[1];
    if (end === last) return [row, line.length, ...times];
    const target = line.length * end / last;
    const breaks = [...line.matchAll(/[。！？…；，、：,.!?]/g)].map(m => m.index + 1);
    const best = breaks.sort((a,b) => Math.abs(a-target) - Math.abs(b-target))[0];
    const marker = Math.abs(best - target) <= 4 ? best : Math.round(target);
    const next = cues.slice(i + 1).filter(c => c[0] === row).length;
    return [row, Math.min(line.length-next, Math.max(1, marker)), ...times];
  }).map((cue, i, rows) => {
    if (rows[i-1]?.[0] === cue[0]) cue[1] = Math.max(cue[1], rows[i-1][1]+1);
    return cue;
  });
}

export async function buildLore(root, locale = '') {
  const english = locale === 'en', traditional = locale === 'zh-hant';
  const output = path.join(root, 'public', locale);
  const source = locale ? output : path.join(root, 'source');
  const timings = JSON.parse(await fs.readFile(path.join(root, 'tools/lore-voice/cues.json'), 'utf8'));
  const bodies = new Map();
  function readBody(file) {
    if (!file) return '';
    if (!bodies.has(file)) bodies.set(file, fs.readFile(path.join(source, file), 'utf8'));
    return bodies.get(file);
  }
  const index = JSON.parse(await fs.readFile(path.join(source, 'marathon-lore/content/index.json'), 'utf8'));
  const modules = await Promise.all(index.map(async item => {
    const data = JSON.parse(await fs.readFile(path.join(source, item.module), 'utf8'));
    const voiceCues = {};
    const category = { ...item, ...data, voiceCues };
    const entries = collectLoreEntries(category);
    for (const { entry } of entries) {
      for (const log of entry.logs || []) {
        const cues = timings[log.audio?.record];
        if (!cues) continue;
        // Each edition needs only its own text offsets, but both dubs' times.
        voiceCues[log.audio.record] = traditional
          ? traditionalCues(cues, await readBody(log.bodyFile), log.bodyFile)
          : cues.map(([row, zh, en, ...times]) => [row, english ? en : zh, ...times]);
      }
    }
    const count = english ? String(entries.length) : `${entries.length} 条`;
    for (const section of category.sections || []) {
      const sectionEntries = entries.filter(record => record.section === section);
      section.count = english ? String(sectionEntries.length) : `${sectionEntries.length} 条`;
      await buildNodeMetadata(getSectionItems(section), [category.title, section.title], readBody, english);
    }
    await fs.writeFile(path.join(output, item.module), JSON.stringify({ ...data, count, voiceCues }));
    return { indexItem: { ...item, count }, category, entries };
  }));
  const tags = buildTagIndex(modules.map(({ category }) => category));
  const packed = packTagIndex(tags);
  await fs.writeFile(path.join(output, 'marathon-lore/content/tag-index.json'), JSON.stringify(packed));
  await fs.writeFile(path.join(output, 'marathon-lore/content/index.json'), JSON.stringify(modules.map(({ indexItem }) => indexItem)));
  const entries = modules.flatMap(module => module.entries);
  // Keep the text out of the home page search and the tag browser. Its order
  // matches the deduplicated record table, including distinct logs per entry.
  const byPath = new Map(entries.map(({ category, section, nodePath, entry }) =>
    [[category.id, section.id, ...nodePath].join('/'), entry]));
  const texts = await Promise.all(packed.records.map(async record => {
    const entry = byPath.get([record.categoryId, record.sectionId, ...record.nodePath].join('/'));
    const doc = record.logId ? entry.logs.find(log => log.id === record.logId) : entry;
    const markdown = (await readBody(doc.bodyFile)).trimEnd().replace(/(?:^|\n)\s*(?:标签：|標籤：|TAGS?:)[^\n]*$/i, '');
    const html = /\.txt$/i.test(doc.bodyFile || '') ? esc(markdown)
      : record.logId ? markdownToParagraphs(markdown).join('\n') : markdownToHtml(markdown);
    // Keep literal angle brackets, underscores and ASCII drawings in logs.
    const body = html.replace(/<\/?(?:span|b|i|em|strong|a|code|mark|u)\b[^>]*>/gi, '')
      .replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, key) =>
        ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[key]);
    return [stripHtmlTags(doc.summary), body].join(' ').replace(/\s+/g, ' ').trim();
  }));
  await fs.writeFile(path.join(output, 'marathon-lore/content/search-text.json'), JSON.stringify(texts));
  for (const record of entries) {
    const { category, section, entry, nodePath, url } = record;
    async function body(file, terminal = false, voiceCues) {
      if (!file) return '';
      const text = await readBody(file);
      if (/\.txt$/i.test(file)) return `<pre>${esc(text)}</pre>`;
      if (!terminal) return markdownToHtml(text);
      const html = markdownToParagraphs(text, voiceCues).join('\n');
      if (voiceCues && html.split('data-voice-cue=').length - 1 !== voiceCues.length) {
        throw new Error(`Outdated voice cues for ${file}`);
      }
      return html;
    }
    function image(item) {
      if (!item.image) return '';
      const image = `<img class="lore-article-image${item.showroom ? ' showroom' : ''}" src="${esc(item.image)}" alt="${esc(item.title || entry.title)}" loading="lazy" decoding="async">`;
      if (!item.cosmeticType) return image;
      const banner = item.bannerImage ? `<img src="${esc(item.bannerImage)}" alt="横版档案背景" loading="lazy">` : '';
      return `<figure class="profile-art ${esc(item.cosmeticType)}">${image}${banner}</figure>`;
    }
    function audio(item) {
      const media = item.audio;
      if (!media) return '';
      const sources = Array.isArray(media.sources) ? media.sources : [media];
      const tags = sources.map(value => {
        const src = typeof value === 'string' ? value : value.src || value.url;
        return src && (/^https?:\/\//i.test(src) || src.startsWith('/')) ? `<source src="${esc(src)}">` : '';
      }).filter(Boolean).join('');
      return tags ? `<div class="detail-audio" data-audio-control="true"><audio controls preload="none" data-audio-element="true" aria-label="${esc(item.title || entry.title)}" data-voice-en="${esc(media.en || '')}">${tags}</audio></div>` : '';
    }
    const logs = await Promise.all((entry.logs || []).map(async log => {
      const transcript = await body(log.bodyFile, true, category.voiceCues[log.audio?.record]);
      return `<section class="lore-log"><h2>${esc(log.title || entry.title)}</h2>${log.summary ? `<p>${esc(log.summary)}</p>` : ''}${image(log)}${audio(log)}${transcript}</section>`;
    }));
    const description = stripHtmlTags(entry.summary || entry.note || `${category.title} / ${section.title} / ${entry.title}`).slice(0, 155);
    const interactive = '/marathon-lore/#marathon-lore/' + [category.id, section.id, ...nodePath].map(encodeURIComponent).join('/');
    const title = `${entry.title} - 马拉松中文百科`;
    const canonical = siteUrl + (locale ? '/' + locale : '') + url;
    const jsonLd = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: entry.title, description, url: canonical, inLanguage: 'zh-CN', isPartOf: { '@type': 'WebSite', name: '马拉松中文站', url: siteUrl } }).replaceAll('<', '\\u003c');
    const html = `<!DOCTYPE html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<link rel="icon" href="/marathon-lore/assets/images/icons/marathon-icon.jpg">
<link rel="stylesheet" href="/css/community-theme.css"><link rel="stylesheet" href="/css/lore-article.css">
${entry.logs?.some(log => log.audio) ? '<link rel="stylesheet" href="/css/lore-audio.css"><script type="module" src="/js/lore-audio.mjs"></script>' : ''}
<meta property="og:type" content="article"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${siteUrl}/images/share-card.webp">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}"><meta name="twitter:image" content="${siteUrl}/images/share-card.webp">
<script type="application/ld+json">${jsonLd}</script>
</head><body class="lore-article-page">
<nav class="community-nav" aria-label="站点导航"><a href="/">首页</a><a href="/news/">最近消息</a><a href="/store/">外观</a><a class="active" href="/marathon-lore/">百科</a><a href="/Classic-marathon/">经典终端</a></nav>
<main class="lore-article"><nav aria-label="面包屑"><a href="/marathon-lore/">百科</a> / <a href="${esc('/marathon-lore/#marathon-lore/' + encodeURIComponent(category.id))}">${esc(category.title)}</a> / ${esc(section.title)}</nav>
<article><header><!-- node-label --><h1>${esc(entry.title)}</h1>${entry.summary ? `<p>${esc(entry.summary)}</p>` : ''}<a class="article-interactive-link" href="${esc(interactive)}">在百科中浏览</a></header>
${image(entry)}${await body(entry.bodyFile)}${entry.note ? `<p>${esc(entry.note)}</p>` : ''}${logs.join('\n')}
</article><footer><a href="/marathon-lore/entries/">全部百科条目</a></footer></main></body></html>`;
    // URL segments are encoded for links, decoded for filesystem paths served by Pages.
    const dir = path.join(output, decodeURIComponent(url));
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'index.html'), html);
  }
  // The regular directory opens the interactive Codex. The sitemap and
  // non-script fallback still expose the original stand-alone documents.
  const jumpLinks = modules.map(({ category, entries }) =>
    `<a href="#list-${esc(category.id)}">${esc(category.title)} <small>${entries.length}</small></a>`).join('');
  const catalog = `<nav class="directory-jumps" aria-label="跳至百科分类">${jumpLinks}</nav>` +
    modules.map(({ category, entries }) => `<section id="list-${esc(category.id)}">
      <h2>${esc(category.title)} <a href="#site-main">回到目录 ↑</a></h2>
      <ol>${entries.map(({ viewUrl, entry }) => `<li><a href="${esc(viewUrl)}">${esc(entry.title)}</a></li>`).join('')}</ol>
    </section>`).join('');
  const dir = path.join(output, 'marathon-lore/entries');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'index.html'), `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>百科条目目录 - 马拉松中文站</title><meta name="description" content="浏览全部马拉松中文百科条目及日志正文。"><link rel="stylesheet" href="/css/community-theme.css"><link rel="stylesheet" href="/css/lore-article.css"></head><body class="lore-article-page"><main class="lore-article"><a href="/marathon-lore/">返回互动百科</a><h1>百科条目目录</h1>${catalog}</main></body></html>`);
  console.log(`Lore: ${entries.length} static entry pages and ${tags.length} tags.`);
}
