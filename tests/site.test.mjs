import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkContent } from '../tools/check-content.mjs';
import { checkLinks } from '../tools/check-links.mjs';
import { buildTagIndex, codexDocuments, searchCodex, normalizeTagList, packTagIndex, unpackTagIndex, collectLoreEntries, getNodeChildren, getSectionItems, isDetailNode } from '../source/js/archive-data.mjs';
import { markdownToHtml, escapeHtml } from '../source/js/archive-markdown.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = async relative => JSON.parse(await fs.readFile(path.join(root, relative), 'utf8'));

test('community pages link to source, feedback and separate code, content and third-party terms', async () => {
  const repo = 'https://github.com/Captain-Bridge/Captain-Bridge.github.io';
  for (const lang of ['', 'en']) {
    const page = await fs.readFile(path.join(root, 'public', lang, 'about/index.html'), 'utf8');
    for (const name of ['Steam / 白枭', 'Bilibili / 告知幸运的白枭']) {
      assert.ok(page.includes(`translate="no">${name}</strong>`), name);
    }
    for (const href of [repo, repo + '/issues', '/LICENSE.txt', repo + '/blob/master/CONTENT_LICENSE.md',
      repo + '/blob/master/THIRD_PARTY_NOTICES.md']) {
      assert.ok(page.includes(`href="${href}" target="_blank" rel="noopener noreferrer"`), href);
    }
    assert.ok(page.includes(lang ? 'Marathon Archive on GitHub' : '本站 GitHub 仓库'));
    assert.ok(page.includes(lang ? 'Original content · CC BY-NC-SA 4.0' : '原创内容 · CC BY-NC-SA 4.0'));
    assert.ok(page.includes(lang ? 'Third-party notices' : '第三方声明'));
  }
});

test('published code and bundled fonts ship with their own license texts', async () => {
  const read = file => fs.readFile(path.join(root, file), 'utf8');
  assert.equal(await read('public/LICENSE.txt'), await read('LICENSE'));
  for (const notice of ['marathon-lore/assets/fonts/OFL.txt', 'fonts/READ_ME_BEFORE_USE.txt']) {
    assert.equal(await read('public/' + notice), await read('source/' + notice));
  }
  assert.match(await read('LICENSE'), /^Mozilla Public License Version 2\.0/);
  assert.match(await read('source/marathon-lore/assets/fonts/OFL.txt'), /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(await read('source/fonts/READ_ME_BEFORE_USE.txt'), /designer: imago\?#6712/);
});

test('shared choice menus reach both languages, dynamic pages and the offline web reader', async () => {
  const built = file => fs.readFile(path.join(root, 'public', file), 'utf8');
  for (const lang of ['', 'en/']) {
    for (const route of ['equipment', 'flash-boosts', 'contracts', 'store', 'map', 'map/intros', 'map/perimeter']) {
      const page = await built(lang + route + '/index.html');
      assert.match(page, /src="\/js\/choices\.js\?v=[a-f0-9]+"/, lang + route);
    }
  }
  for (const ext of ['css', 'js']) {
    const shared = await built(ext + '/choices.' + ext);
    assert.ok((await built('offline/reader.' + ext)).includes(shared));
  }
});

test('homepage and header share every destination, with original quotations and local game sources', async () => {
  const home = await fs.readFile(path.join(root, 'public/index.html'), 'utf8');
  const baseline = await json('tests/fixtures/home-copy.json');
  const nav = home.match(/<nav id="site-navigation"[^>]*>(.*?)<\/nav>/s)[1];
  const cards = [...home.matchAll(/<a class="node-link"[^>]*href="([^"]+)"[^>]*>.*?<\/a>/gs)];
  const destinations = baseline.cards.map(card => card.href);
  const marks = await fs.readFile(path.join(root, 'public/images/sections.svg'), 'utf8');
  const symbols = [...marks.matchAll(/<symbol id="([^"]+)"/g)].map(match => match[1]);
  const glyphs = cards.map(card => card[0].match(/<use href="\/images\/sections.svg#([^"]+)"/)?.[1]);
  assert.equal(new Set(glyphs).size, destinations.length);
  for (const glyph of glyphs) assert.ok(symbols.includes(glyph), glyph);
  assert.deepEqual(cards.map(card => card[1]), destinations);
  assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(match => match[1]), ['/', ...destinations]);
  const normalize = text => text.replace(/[\s，。]/g, '');
  for (const [i, { href, title, paragraphs, source, hint }] of baseline.cards.entries()) {
    const html = cards[i][0];
    assert.ok(html.includes(`<strong>${title}</strong>`), href);
    if (hint) assert.ok(html.includes(`title="${hint}"`), href);
    for (const text of paragraphs) {
      assert.ok(html.includes(`<span>${text}</span>`), text);
      if (source) {
        const original = await fs.readFile(path.join(root, 'source/marathon-lore/content/docs', source), 'utf8');
        assert.ok(normalize(original).includes(normalize(text)), source);
      }
    }
  }
  for (const text of baseline.quote) assert.ok(home.includes(text), text);
});

test('the landing page uses local covers and only requests essential scripts and styles', async () => {
  const home = await fs.readFile(path.join(root, 'public/index.html'), 'utf8');
  assert.doesNotMatch(home, /<script[^>]*\bsrc="https?:|as="fetch"|site-media\.js/);
  assert.equal(home.match(/rel="stylesheet"/g).length, 2);
  assert.match(home, /rel="icon"[^>]*marathon-brand-mark\.webp/);
  const news = await json('public/news/data/news-index.json');
  const covers = await json('source/news/assets/cover-index.json');
  const original = await json('source/news/data/marathon-news.json');
  const published = new Map(news.items.map(item => [item.localPath, item]));
  for (const item of original.items) {
    const cover = covers[item.images?.primary?.url];
    if (!cover) continue;
    assert.equal(published.get(item.localPath).image, cover.path);
    await fs.access(path.join(root, 'public', cover.path));
  }
  for (const item of news.items.slice(0, 3)) assert.ok(home.includes(`src="${item.image}"`));
});

test('data preloads match their entry version and leave on-demand content alone', async () => {
  for (const [page, entry, data] of [
    ['store', 'js/store', ['store/content/modules/store']],
    ['marathon-lore', 'js/archive-app', ['marathon-lore/content/index']],
    ['news', 'news/news-list', ['news/data/news-index']],
    ['equipment', 'equipment/equipment', ['equipment/equipment']],
    ['contracts', 'contracts/contracts', ['contracts/data', 'contracts/comms']],
    ['factions', 'factions/factions', ['factions/data']],
    ['flash-boosts', 'flash-boosts/flash-boosts', ['flash-boosts/boosts']],
    ['map', 'map/atlas/atlas', ['map/atlas/zones', 'map/atlas/surfaces']],
  ]) {
    const html = await fs.readFile(path.join(root, 'public', page, 'index.html'), 'utf8');
    const version = html.split(`src="/${entry}.js?v=`)[1]?.split('"')[0];
    assert.match(version, /^[a-f0-9]{12}$/);
    const hints = [...html.matchAll(/<link [^>]*as="fetch"[^>]*href="([^"]+)"/g)];
    assert.deepEqual(hints.map(match => match[1]), data.map(url => `/${url}.json?v=${version}`));
    assert.ok(hints.every(hint => hint[0].includes('crossorigin')));
    assert.equal(html.includes('site-media.js'), html.includes('data-background-video'));
  }
  const shop = await fs.readFile(path.join(root, 'public/store/index.html'), 'utf8');
  const markdown = (await fs.readFile(path.join(root, 'public/js/archive-store.mjs'), 'utf8'))
    .match(/from '\.\/(archive-markdown\.mjs\?v=[a-f0-9]+)'/)[1];
  assert.ok(shop.includes(`href="/js/${markdown}"`));
});

test('every encyclopedia directory jump reaches a section with the advertised entry count', async () => {
  const index = await fs.readFile(path.join(root, 'public/marathon-lore/entries/index.html'), 'utf8');
  const jumps = [...index.matchAll(/<a href="#(list-[^"]+)">[^<]+<small>(\d+)<\/small>/g)];
  const sections = [...index.matchAll(/<section id="(list-[^"]+)">(.*?)<\/section>/gs)];
  assert.ok(jumps.length > 1);
  assert.equal(new Set(jumps.map(j => j[1])).size, jumps.length);
  assert.deepEqual(jumps.map(j => [j[1], Number(j[2])]), sections.map(section =>
    [section[1], (section[2].match(/<li><a href="\/marathon-lore\/#marathon-lore\//g) || []).length]));
});

test('search leads to every individual log and the correct item panel in both editions', async () => {
  for (const prefix of ['', '/en']) {
    const rows = await json('public' + prefix + '/site-search.json');
    const targets = new Map(rows.map(([name, group, url]) => [url, { name, group }]));
    assert.ok(!rows.some(row => row[2].includes('/marathon-lore/entry/')));
    for (const category of await json('public' + prefix + '/marathon-lore/content/index.json')) {
      for (const { entry, section, nodePath } of collectLoreEntries(await json('public' + category.module))) {
        const path = [category.id, section.id, ...nodePath].map(encodeURIComponent).join('/');
        const base = prefix + '/marathon-lore/#marathon-lore/' + path;
        const mixed = entry.logs?.length && (entry.image || entry.iconImage || entry.bodyFile);
        assert.equal(targets.get(base + (mixed ? '/__variant_b' : ''))?.name, entry.title, base);
        for (const [i, log] of (entry.logs || []).entries()) {
          const result = targets.get(base + '/__variant_a/' + encodeURIComponent(log.id));
          assert.equal(result?.name, log.title, log.id);
          assert.ok(result.group.includes(entry.title), result.group);
          if (entry.logs.length > 1) assert.ok(result.group.endsWith(`${i + 1}/${entry.logs.length}`));
        }
      }
    }
    const contracts = await json('public' + prefix + '/contracts/data.json');
    for (const f of contracts.factions) {
      const contracts = ['priority', 'standard', 'target', 'vip'].flatMap(type => f[type].flat());
      for (const link of [f.contact, ...contracts.map(c => c.log).filter(Boolean)]) {
        assert.ok(link.includes('/__variant_a/') && targets.has(link), link);
      }
    }
  }
});

test('lazy title search has unique internal destinations and a small index', async () => {
  const rows = await json('public/site-search.json');
  assert.ok(Buffer.byteLength(JSON.stringify(rows)) < 400 * 1024);
  const links = new Set();
  const pages = new Set();
  for (const [title, section, url] of rows) {
    assert.ok(title && section && !section.includes('undefined'));
    assert.match(url, /^\/[^/]/);
    assert.ok(!links.has(url), url);
    links.add(url);
    pages.add(decodeURIComponent(url.split(/[?#]/, 1)[0]));
  }
  for (const page of pages) await fs.access(path.join(root, 'public', page, page.endsWith('/') ? 'index.html' : ''));
  for (const section of ['marathon-lore', 'news', 'map', 'equipment', 'contracts', 'factions', 'flash-boosts', 'store']) {
    assert.ok(rows.some(row => row[2].startsWith('/' + section + '/')), section);
  }
});

test('built HTML links and asset URLs resolve with exact filename case', async () => {
  await checkLinks(path.join(root, 'public'));
});

test('Pages omits offline material and keeps shared faction assets and live content', async () => {
  const output = path.join(root, 'public');
  for (const relative of [
    'Classic-marathon/M3/M3.zip', 'Classic-marathon/M3/renders',
    'Classic-marathon/AO 文本渲染指示.md', 'Classic-marathon/M1/text/_scan_pairs.py',
    'Classic-marathon/M1/text/_scan_result.txt', 'Classic-marathon/M1/M1章节配图/说明.txt',
    'Classic-marathon/M2/M2章节配图/说明.txt',
    'images/marathon-bg.mp4', 'images/marathon-poster.jpg',
    'images/marathon-home-full-bg.mp4', 'images/marathon-home-full-poster.jpg',
    'news/data/marathon-news.json', 'news/data/marathon-news.en.json', 'news/assets/cover-index.json',
  ]) {
    await assert.rejects(fs.access(path.join(output, relative)), { code: 'ENOENT' }, relative);
  }
  for (const relative of [
    'images/lobby.webp', 'js/community-timestamp.js', 'news/data/news-index.json',
    'Classic-marathon/M3/terminals.json', 'Classic-marathon/M3/picts/01600.webp',
  ]) {
    await fs.access(path.join(output, relative));
  }
});

test('compact tag index preserves every tag, result and its ordering', async () => {
  const index = await json('public/marathon-lore/content/index.json');
  const categories = await Promise.all(index.map(category => json('public' + category.module)));
  const tags = buildTagIndex(categories);
  const compact = packTagIndex(tags);
  assert.deepEqual(unpackTagIndex(compact), tags);
  assert.deepEqual(await json('public/marathon-lore/content/tag-index.json'), compact);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(tags).length * 0.6);
  const urls = categories.flatMap(collectLoreEntries).map(entry => entry.url);
  assert.equal(new Set(urls).size, urls.length, 'Entry routes must be unique');
});

test('百科全文搜索汇总标题、标签和正文，保留对应日志且同一文档只列一次', async () => {
  assert.deepEqual(normalizeTagList([' 狂暴', '狂暴', '', 'AI', 'ai']), ['狂暴', 'AI']);
  for (const prefix of ['', '/en']) {
    const base = 'public' + prefix + '/marathon-lore/content/';
    const index = await json(base + 'tag-index.json');
    const docs = codexDocuments(index, await json(base + 'search-text.json'));
    const term = prefix ? 'inside a MOON' : '一颗卫星内';
    const [matches] = searchCodex(docs, term);
    assert.ok(matches.items.some(hit => hit.bodyFile?.endsWith('/On_AI/log3.md') &&
      hit.logId && hit.excerpt[1].toLowerCase() === term.toLowerCase()));
    assert.equal(docs.filter(doc => doc.record.logId && doc.text).length, 486);
    const name = prefix ? 'Arachne' : '阿拉克尼';
    const [all, first] = searchCodex(docs, name);
    assert.equal(first.tag.toLowerCase(), name.toLowerCase());
    assert.equal(first.items.length, index.groups.find(g => g.tag.toLowerCase() === name.toLowerCase()).items.length);
    const paths = all.items.map(item => [item.categoryId, item.sectionId, ...item.nodePath, item.logId].join('/'));
    assert.equal(paths.length, new Set(paths).size);
    assert.deepEqual(searchCodex(docs, 'missing.test.zz_no_hit'), []);
  }
});

test('Markdown keeps supported formatting and rejects executable link/image URLs', () => {
  const html = markdownToHtml('## 秘藏\n\n**正文** <span style="color:red; background-image:url(bad)">中文</span>\n\n[阅读](/news/)\n\n[危险](javascript:alert)\n\n![危险](data:image/svg+xml,bad)');
  assert.match(html, /<strong>正文<\/strong>/);
  assert.match(html, /color: red/);
  assert.match(html, /href="\/news\/"/);
  assert.doesNotMatch(html, /href="javascript:|src="data:|background-image/);
  assert.doesNotMatch(markdownToHtml('[危险](java&#x73;cript:alert)'), /<a /);
});

test('content validator rejects Windows-only case matches and missing assets', async () => {
  const fixtures = path.join(root, 'artifacts/content-check');
  await fs.mkdir(fixtures, { recursive: true });
  await fs.writeFile(path.join(fixtures, 'Image.webp'), 'fixture');
  await fs.writeFile(path.join(fixtures, 'index.json'), JSON.stringify({ image: '/image.webp', bodyFile: '/missing.md' }));
  await assert.rejects(checkContent(fixtures), error => error.message.includes('case mismatch') && error.message.includes('missing /missing.md'));
  await fs.writeFile(path.join(fixtures, 'index.json'), JSON.stringify({ image: '/Image.webp' }));
  await checkContent(fixtures);
});

test('built news list stays small and contains no complete article bodies', async () => {
  const source = await json('source/news/data/marathon-news.json');
  const index = await json('public/news/data/news-index.json');
  assert.equal(index.items.length, source.items.length + 1);
  assert.equal(index.count, index.items.length);
  assert.equal(new Set(index.items.map(item => item.localPath)).size, index.count);
  assert.ok(index.items.every((item, i) => !i || Date.parse(item.publishedAt) <= Date.parse(index.items[i-1].publishedAt)));
  assert.ok(Buffer.byteLength(JSON.stringify(index)) < 120 * 1024);
  for (const item of index.items) {
    assert.ok(item.title && item.localPath);
    assert.equal(item.content, undefined);
    assert.equal(item.bodyHtml, undefined);
    assert.equal(item.bodyText, undefined);
    assert.ok(item.preview.length <= 180);
  }
});

test('首页轮播使用对应的外壳、合约日志和经典终端原图，闪刷归入装备图鉴', async () => {
  const home = await fs.readFile(path.join(root, 'public/index.html'), 'utf8');
  const slides = [...home.matchAll(/<a class="plate" href="([^"]+)"[^>]*>\s*<img [^>]*?src="([^"]+)"[^>]*>\s*<span>([^<]+)</g)];
  assert.deepEqual(slides.map(m => m[3].trim()), ['百科', '三维地图', '入门必看', '装备图鉴', '合约攻略', '外观', '阵营升级', '经典终端']);
  const store = await json('public/store/content/modules/store.json');
  const shell = store.items.find(item => item.shell === 'destroyer' && item.title === '伏尔甘的骄傲');
  assert.equal(slides[5][2], shell.detailImage);
  assert.equal(store.spotlight[1].id, 'Holy_Seal_triage');
  assert.ok(store.highlights.includes('Holy_Seal_triage'));
  assert.ok(store.items.some(item => item.title === '白兔V2'));
  assert.match(slides[4][2], /\/forces\/sekiguchi\/contract\/sekiguchi_contract\.webp$/);
  assert.match(slides[7][2], /\/Classic-marathon\/M2\/M2章节配图\/01525\.webp$/);
  for (const prefix of ['', '/en']) {
    const gear = await fs.readFile(path.join(root, 'public' + prefix, 'equipment/index.html'), 'utf8');
    const boost = await fs.readFile(path.join(root, 'public' + prefix, 'flash-boosts/index.html'), 'utf8');
    const search = await json('public' + prefix + '/site-search.json');
    assert.equal(search.find(([name]) => name === (prefix ? 'Flash Boosts' : '闪刷加成'))[2], prefix + '/flash-boosts/');
    assert.ok(gear.includes(`href="${prefix}/flash-boosts/"`));
    for (const page of [gear, boost]) assert.ok(page.includes('href="https://marathon.uesc.top/schemas/"'));
    for (const kind of ['weapon', 'implant', 'core', 'mod']) {
      assert.ok(boost.includes(`href="${prefix}/equipment/?kind=${kind}"`));
    }
  }
});

test('the third home plate and recent news point to the same original bilingual starter guide', async () => {
  for (const prefix of ['', '/en']) {
    const base = 'public' + prefix;
    const route = prefix + '/news/articles/symbiosis-beginner-guide/';
    const home = await fs.readFile(path.join(root, base, 'index.html'), 'utf8');
    const plates = [...home.matchAll(/<a class="plate" href="([^"]+)"/g)];
    assert.equal(plates[2][1], route);
    const news = await json(base + '/news/data/news-index.json');
    const item = news.items.find(entry => entry.localPath === route);
    assert.equal(item.author, '白枭');
    assert.equal(item.articleUrl, undefined);
    assert.ok(news.items.some(entry => entry.localPath === prefix + '/news/articles/marathon-starter-tips/'));
    const listing = await fs.readFile(path.join(root, base, 'news/index.html'), 'utf8');
    assert.ok(listing.includes(`href="${route}"`));
    assert.ok((await json(base + '/site-search.json')).some(row => row[2] === route));
    const html = await fs.readFile(path.join(root, 'public', route, 'index.html'), 'utf8');
    assert.ok(html.includes('<meta name="author" content="白枭">'));
    assert.equal(html.match(/class="rg-view"/g).length, 12);
    assert.equal(html.match(/data-run="\d"/g).length, 10);
    const world = await json(base + '/marathon-lore/content/modules/world.json');
    const collectibles = world.sections.find(s => s.id === 'perimeter').nodes.find(n => n.id === 'perimeter_collection');
    for (const lang of ['zh', 'en']) {
      assert.ok(html.includes(`href="#${lang}-codex"`));
      const codex = html.split(`id="${lang}-codex"`)[1].split(`id="${lang}-02"`)[0];
      for (const target of ['/contracts/#3D0BF73B', '/marathon-lore/#marathon-lore/career/mastery/welcome-center/welcome_to_tau_ceti_2',
        '/contracts/#24126DC2', '/marathon-lore/#marathon-lore/force/nv/contract/data_reconstruct_1/__variant_a/agricultural_inspection']) {
        assert.ok(codex.includes(`href="${prefix}${target}"`), target);
      }
      const cargo = codex.split('class="rg-cargo"')[1].split('</details>')[0];
      for (const { id, iconImage, logs } of collectibles.children) {
        assert.ok(cargo.includes(`href="${prefix}/marathon-lore/#marathon-lore/world/perimeter/perimeter_collection/${id}/__variant_a/${logs[0].id}"`), id);
        assert.ok(cargo.includes(`src="${iconImage}"`), iconImage);
      }
    }
    for (const [, anchor] of html.matchAll(/href="#((?:zh|en)-[^"]+)"/g)) {
      assert.ok(html.includes(`id="${anchor}"`), anchor);
    }
  }
});

test('built lore pages include full readable content, links and sitemap entries', async () => {
  const index = await json('source/marathon-lore/content/index.json');
  const sitemap = await fs.readFile(path.join(root, 'public/sitemap.xml'), 'utf8');
  const directory = await fs.readFile(path.join(root, 'public/marathon-lore/entries/index.html'), 'utf8');
  let count = 0;
  for (const category of await Promise.all(index.map(category => json('source' + category.module)))) {
    for (const { url, viewUrl, entry } of collectLoreEntries(category)) {
      const html = await fs.readFile(path.join(root, 'public', decodeURIComponent(url), 'index.html'), 'utf8');
      assert.ok(html.includes(escapeHtml(entry.title)));
      assert.ok(html.includes('<article>') && html.includes('rel="canonical"'));
      assert.ok(directory.includes(escapeHtml(viewUrl)));
      assert.ok(sitemap.includes(url.replaceAll("'", '&apos;')) || sitemap.includes(url));
      count++;
    }
  }
  assert.ok(count > 500);
  assert.doesNotMatch(sitemap, /<lastmod>/, 'Build timestamps must not masquerade as content dates');
});

test('built lore counts follow the content tree and preserve leaf metadata', async () => {
  const index = await json('public/marathon-lore/content/index.json');

  function checkNodes(sourceNodes, builtNodes) {
    assert.equal(builtNodes.length, sourceNodes.length);
    for (const [i, node] of sourceNodes.entries()) {
      const built = builtNodes[i];
      const children = getNodeChildren(node);
      if (!children.length) {
        const emptyFolder = !isDetailNode(node) && [node.children, node.nodes, node.entries].some(Array.isArray);
        assert.equal(built.count, emptyFolder ? '0 项' : node.count, node.id);
        assert.deepEqual(built.logs, node.logs, node.id);
        continue;
      }
      assert.equal(built.count, `${children.length} 项`, node.id);
      checkNodes(children, getNodeChildren(built));
    }
  }

  for (const item of index) {
    const [source, built] = await Promise.all([json('source' + item.module), json('public' + item.module)]);
    const entries = collectLoreEntries(source);
    assert.equal(item.count, `${entries.length} 条`, item.id);
    assert.equal(built.count, item.count, item.id);
    assert.equal(built.sections.length, source.sections.length);
    for (const [i, section] of source.sections.entries()) {
      const sectionEntries = entries.filter(record => record.section === section);
      assert.equal(built.sections[i].count, `${sectionEntries.length} 条`, section.id);
      checkNodes(getSectionItems(section), getSectionItems(built.sections[i]));
    }
  }
});

test('built lore tags use the content sources and keep log results separate', async () => {
  const career = await json('public/marathon-lore/content/modules/career.json');
  const title = collectLoreEntries(career).find(({ entry }) => entry.id === 'masterpiece').entry;
  assert.deepEqual(title.meta, ['生涯', '称号', '侦察大师']);

  for (const [module, id, expected] of [
    ['season', 'season-level-five', ['赛季', '疾行者等级', '当前版本']],
    ['force', 'cyac_randal', ['阵营', '赛博艾克米', '阵营配装']],
    ['force', 'Universal_Language_1', ['阵营', '阿拉克尼', '目标合约']],
    ['loot', 'biotoxic_disinjector', ['掠夺', '武器', '秘藏']],
  ]) {
    const category = await json(`public/marathon-lore/content/modules/${module}.json`);
    const record = collectLoreEntries(category).find(({ entry }) => entry.id === id);
    assert.deepEqual(record.entry.meta, expected);
  }

  const tags = buildTagIndex([career]);
  const details = tags.find(group => group.tag === '生涯').items;
  assert.ok(details.some(item => item.entryId === 'escape_make_me' && item.entryVariant === 'b'));
  const logs = tags.find(group => group.tag === '疾行者指南').items;
  assert.ok(logs.some(item => item.entryId === 'escape_make_me' && item.entryVariant === 'a'));
});

test('decorative video never creates an eager media request', async () => {
  for (const route of ['index.html', 'marathon-lore/index.html', 'store/index.html']) {
    const html = await fs.readFile(path.join(root, 'public', route), 'utf8');
    const video = html.match(/<video\b[\s\S]*?<\/video>/)?.[0];
    if (video) {
      assert.ok(video.includes('data-background-video'));
      assert.doesNotMatch(video, /\sautoplay\b|\ssrc=/);
      assert.match(video, /data-src=/);
    }
  }
});
