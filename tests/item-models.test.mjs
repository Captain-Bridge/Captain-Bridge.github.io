import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { itemModels } from '../source/equipment/item-models.mjs';
import { guideShellThumbnails } from '../editorial/beginner-guide.mjs';
import { escapeHtml } from '../source/js/archive-markdown.mjs';

const read = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
const catalog = await read('source/equipment/equipment.json');
const manifest = await read('tools/item-models.json');
const store = await read('source/store/content/modules/store.json');
const modules = 'source/marathon-lore/content/modules/';
const files = await readdir(new URL('../' + modules, import.meta.url));
const lore = await Promise.all(files.filter(f => f.endsWith('.json')).map(f => read(modules + f)));

function* entries(node, parent = '') {
  if (!node || typeof node !== 'object') return;
  const key = node.id ? [parent, node.id].filter(Boolean).join('/') : parent;
  if (node.id) yield [key, node];
  for (const [field, child] of Object.entries(node)) {
    if (field !== 'logs') yield* entries(child, key);
  }
}

const records = new Map(entries([...lore, store]));

test('showroom uses game art or renders and keeps reference captures out of the published site', async () => {
  const captures = [...records].filter(([, item]) => item.showroom || (item.shellArt && item.bodyFile));
  assert.equal(captures.filter(([path]) => !path.startsWith('store/')).length, 74);
  assert.equal(captures.length, 200);
  assert.equal(Object.keys(manifest.references).length, 168);
  assert.equal(store.items.filter(i => i.showroom && i.category.includes('疾行者外壳')).length, 2);
  assert.equal(store.items.filter(i => i.shellArt && i.origin === '商店').length, 39);
  assert.equal(store.items.filter(i => i.showroom && i.category.includes('武器风格')).length, 85);
  assert.equal(manifest.entries['activities/year_1/crew_up/successful_Robbery'], '3F2009C1');
  assert.equal(manifest.entries['store/Alatavectus_Recon'], 'D34B20FA');
  assert.equal(manifest.entries['store/Cyber_Red_Blade_retaliator_LMG'], '15E22ADB');
  for (const [path, item] of captures) {
    assert.equal(item.detailImage || item.image, item.shellArt ? `/store/assets/shells/${item.shellArt}.webp`
      : `/item-models/${manifest.entries[path]}.webp`, path);
    const src = manifest.references[manifest.entries[path]];
    if (path.startsWith('store/cosmetic_')) {
      assert.equal(item.id, 'cosmetic_' + manifest.entries[path]);
    } else {
      assert.match(src, /^\/(marathon-lore|store)\/content\/docs\/.+\.webp$/);
      assert.ok((await readFile(new URL('../source' + src, import.meta.url))).length > 0, path);
      assert.ok(!JSON.stringify(item).includes(src), path);
      await assert.rejects(readFile(new URL('../public' + src, import.meta.url)), { code: 'ENOENT' }, path);
    }
    if (!path.startsWith('store/')) {
      const url = new URL(`../public/marathon-lore/entry/${path}/index.html`, import.meta.url);
      const html = await readFile(url, 'utf8');
      assert.ok(html.includes(`src="${item.image}"`) && !html.includes(src), path);
    }
    if (item.category?.includes('武器风格')) {
      const body = await readFile(new URL('../source' + item.bodyFile, import.meta.url), 'utf8');
      const compact = s => s.toLowerCase().replace(/\s/g, '');
      const expected = compact(item.category.replace('武器风格', ''));
      assert.ok(compact(body.split('适配武器').at(-1)).includes(expected), path);
    }
  }
});

test('world collectibles use the correct models and keep their log illustrations separate', async () => {
  const counts = new Map();
  const images = new Set();
  let logs = 0;
  for (const [key, entry] of records) {
    for (const log of entry.logs || []) {
      logs++;
      assert.ok(!log.image?.startsWith('/item-models/'), key);
    }
    const [section, area, group, id] = key.split('/');
    if (section !== 'world' || !group?.includes('collection') || !id) continue;
    counts.set(area, (counts.get(area) || 0) + 1);
    const hash = manifest.entries[key];
    assert.match(hash, /^[A-F0-9]{8}$/, key);
    assert.equal(entry.image, `/item-models/${hash}.webp`, key);
    assert.equal(entry.iconImage, `/item-models/${hash}-small.webp`, key);
    const html = await readFile(new URL(`../public/marathon-lore/entry/${key}/index.html`, import.meta.url), 'utf8');
    assert.ok(html.includes(`src="${entry.image}"`), key);
    const capture = entry.bodyFile.replace(/\.md$/, '.webp');
    assert.ok(!html.includes(capture), key);
    await assert.rejects(readFile(new URL('../public' + capture, import.meta.url)), { code: 'ENOENT' }, key);
    images.add(entry.image);
  }
  assert.deepEqual(Object.fromEntries(counts), {
    perimeter: 13, dire_marsh: 9, dire_marsh_night: 10, out_post: 10, cryo_archive: 9
  });
  assert.equal(images.size, 51);
  assert.equal(logs, 486);
  const night = 'world/dire_marsh_night/dmn_collection/';
  assert.equal(manifest.entries[night + 'arachne_requiem'], '05E382BB');
  assert.equal(manifest.entries[night + 'dead_end'], '62B4F821');
  assert.equal(manifest.entries[night + 'col_anomalous_research'], 'B80E0755');
  assert.equal(manifest.entries[night + 'UESC_anomalous_research'], 'B80E0754');
});

test('core finishes follow the shell and implant markings follow the item across tiers', async () => {
  const byFinish = new Map();
  for (const item of catalog.items.filter(i => ['core', 'implant'].includes(i.kind))) {
    const finish = item.kind === 'core' ? item.shell || 'universal' :
      item.type === '护盾' ? (item.name.startsWith('加固护盾') ? 'reinforced' : 'shield') :
        item.type + '/' + item.name;
    const key = itemModels[item.id];
    assert.ok(key, item.name);
    if (byFinish.has(finish)) assert.equal(key, byFinish.get(finish), item.name);
    byFinish.set(finish, key);
  }
  // Three pairs of implants use the same inventory preview in the game.
  assert.equal(byFinish.size, 9 + 97 + 2);
  const models = new Set(byFinish.values());
  assert.equal(models.size, 9 + 94 + 2);
  for (const [a, b] of [['头部/近身骇入', '头部/明目张胆'], ['腿部/热量虹吸', '腿部/肾上腺转换器'],
    ['躯干/冰冷切断', '躯干/增幅完成']]) {
    assert.ok(byFinish.has(a));
    assert.equal(byFinish.get(a), byFinish.get(b));
  }
  const images = await Promise.all([...models].map(async key => {
    const file = 'item-models/' + key + '.webp';
    const bytes = await readFile(new URL('../source/' + file, import.meta.url));
    assert.deepEqual(await readFile(new URL('../public/' + file, import.meta.url)), bytes);
    return bytes.toString('base64');
  }));
  assert.equal(new Set(images).size, models.size);
});

test('archive, store and equipment reference complete pairs of published renders', async () => {
  assert.equal(manifest.build, catalog.build);
  const gear = catalog.items.filter(item => item.kind !== 'weapon');
  assert.deepEqual(new Set(Object.keys(itemModels)), new Set(gear.map(item => item.id)));
  const models = new Set(Object.values(itemModels));
  for (const key of Object.keys(manifest.entries)) {
    const item = records.get(key);
    assert.ok(item, key);
    if (item.shellArt) {
      assert.equal(item.code, manifest.entries[key]);
      continue;
    }
    const detail = item.detailImage || item.image;
    assert.match(detail, /^\/item-models\/[0-9A-F]{8}\.webp$/, key);
    assert.equal(item.iconImage, detail.replace('.webp', '-small.webp'), key);
    if (item.coverImage) assert.equal(item.coverImage, detail, key);
    models.add(detail.split('/').pop().slice(0, 8));
  }
  for (const item of store.items) {
    if (item.bodyFile && /挂件|武器风格|疾行者外壳|背包外观/.test(item.category)) {
      assert.equal(item.code, manifest.entries['store/' + item.id], item.id);
    }
    if (item.detailImage.startsWith('/item-models/')) models.add(item.code);
  }
  const published = new Set(await readdir(new URL('../public/item-models/', import.meta.url)));
  const expected = new Set([...models].flatMap(id => [id + '.webp', id + '-small.webp']));
  for (const url of guideShellThumbnails) expected.add(url.split('/').pop());
  assert.deepEqual(published, expected);
});

test('matching weapon meshes keep the shop framing in the Codex, gallery and loadout', async () => {
  const weapons = new Map(store.items.filter(item => item.frame).map(item => [item.code, item]));
  const aspect = async url => {
    const data = await readFile(new URL('../public' + url, import.meta.url));
    assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8X', url);
    return (1 + data.readUIntLE(24, 3)) / (1 + data.readUIntLE(27, 3));
  };
  // Only compare matching silhouettes. Some skins have their own body or barrel.
  for (const [ref, code] of [
    ['EE39D6F6', '82FE2BC6'], ['AEA8DE76', 'FFC5B246'], ['D7FD9049', '9566FB61'],
    ['635D22A6', '9B17F636'], ['2027255D', '6534FFCB'], ['5730D153', '6A8F3AFD'],
  ]) {
    const shop = weapons.get(ref);
    const skin = weapons.get(code);
    assert.ok(shop.showroom && shop.frame === skin.frame, code);
    const model = catalog.frames[shop.frame].model;
    const target = await aspect(shop.detailImage);
    for (const url of [skin.detailImage, skin.iconImage, '/equipment/models/' + model + '.webp',
      '/equipment/models/' + model + '-small.webp']) {
      assert.ok(Math.abs(await aspect(url) - target) < 0.04, url);
    }
  }
});

test('shell plates use a unique, full-resolution texture and all other styles resolve to their own inventory previews', async () => {
  const plates = new Set();
  const published = { shells: new Set(), looks: new Set() };
  for (const item of store.items) {
    if (item.shellArt) {
      assert.ok(item.shell && !item.showroom && !plates.has(item.shellArt), item.id);
      plates.add(item.shellArt);
      assert.equal(item.detailImage, '/store/assets/shells/' + item.shellArt + '.webp');
      assert.equal(item.coverImage, item.iconImage);
      assert.equal(item.iconImage, item.detailImage.replace('.webp', '-small.webp'));
      for (const url of [item.detailImage, item.iconImage]) {
        const bytes = await readFile(new URL('../public' + url, import.meta.url));
        const size = bytes.toString('ascii', 12, 16) === 'VP8X'
          ? [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1]
          : [bytes.readUInt16LE(26), bytes.readUInt16LE(28)];
        assert.deepEqual(size, url === item.detailImage ? [2856, 1896] : [672, 446], url);
      }
    } else if (!item.bodyFile) {
      assert.equal(item.detailImage.split('/').pop(), item.code + '.webp', item.id);
      assert.equal(item.iconImage, item.category === '武器贴纸' ? item.detailImage :
        item.detailImage.replace('.webp', '-small.webp'));
    }
    for (const path of [item.iconImage, item.detailImage]) {
      if (path.startsWith('/store/assets/')) published[path.split('/')[3]].add(path.split('/').pop());
    }
  }
  assert.equal(plates.size, 55);
  assert.equal(store.items.find(i => i.code === '0B9256A5').shellArt, '80A84BA2');
  assert.equal(store.items.find(i => i.code === '863AEB93').detailImage, '/item-models/863AEB93.webp');
  for (const [folder, expected] of Object.entries(published)) {
    assert.deepEqual(new Set(await readdir(new URL('../public/store/assets/' + folder, import.meta.url))), expected);
  }
});

test('store models keep separate transparent previews and matching thumbnails', async () => {
  const images = new Map();
  for (const item of store.items) {
    const code = manifest.entries['store/' + item.id];
    if (!code || item.shellArt) continue;
    assert.equal(item.detailImage, `/item-models/${code}.webp`, item.id);
    const dimensions = [];
    for (const url of [item.detailImage, item.iconImage]) {
      const data = await readFile(new URL('../public' + url, import.meta.url));
      assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8X', url);
      assert.ok(data[20] & 0x10, `Missing alpha channel in ${url}`);
      const digest = createHash('sha256').update(data).digest('hex');
      assert.ok(!images.has(digest), `${url} duplicates ${images.get(digest)}`);
      images.set(digest, url);
      dimensions.push([data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1]);
    }
    const [[w, h], [tw, th]] = dimensions;
    assert.ok(tw <= 224 && th <= 192, item.id);
    const scale = Math.min(224 / w, 192 / h);
    assert.ok(Math.abs(tw - w * scale) <= 1 && Math.abs(th - h * scale) <= 1, item.id);
    if (item.showroom) assert.ok(Math.max(w, h) >= 1024, item.id);
  }
  assert.equal(images.size, (164 - 39) * 2);
});

test('profile art and sticker exports preserve the inventory mapping on all archive and store surfaces', async () => {
  const art = await read('tools/store-art.json');
  assert.equal(art.build, catalog.build);
  assert.equal(art.build, store.build);
  const codes = Object.values(art.entries);
  assert.equal(codes.length, 208);
  assert.equal(new Set(codes).size, 208);
  const published = new Set(await readdir(new URL('../public/cosmetics/', import.meta.url)));
  const expected = new Set();
  const counts = { archive: {}, store: {} };
  const categories = { '档案背景': 'background', '档案徽标': 'emblem', '武器贴纸': 'sticker' };
  for (const [key, node] of records) {
    const shop = key.startsWith('store/');
    if (shop && !node.bodyFile) continue; // New styles are checked by inventory code below.
    const type = shop ? categories[node.category] : node.cosmeticType;
    if (!type) continue;
    const group = shop ? counts.store : counts.archive;
    group[type] = (group[type] || 0) + 1;
    const hash = art.entries[key];
    assert.match(hash, /^[A-F0-9]{8}$/, key);
    const detail = `/cosmetics/${hash}.webp`;
    const banner = type === 'background' ? `/cosmetics/${hash}-wide.webp` : undefined;
    assert.equal(node.image || node.detailImage, detail, key);
    assert.equal(node.bannerImage, banner, key);
    assert.equal(node.iconImage, banner ? `/cosmetics/${hash}-small.webp` : detail, key);
    if (shop) {
      assert.equal(node.coverImage, banner || detail, key);
    } else {
      const page = await readFile(new URL(`../public/marathon-lore/entry/${key}/index.html`, import.meta.url), 'utf8');
      assert.ok(page.includes(`src="${detail}"`), key);
      if (banner) assert.ok(page.includes(`src="${banner}"`), key);
      assert.ok((node.logs || []).every(log => !log.image?.startsWith('/cosmetics/')), key);
    }
    for (const path of [detail, node.iconImage, banner].filter(Boolean)) expected.add(path.split('/').pop());
  }
  assert.deepEqual(counts.archive, { background: 50, emblem: 64, sticker: 23 });
  assert.deepEqual(counts.store, { background: 21, emblem: 21, sticker: 29 });
  assert.deepEqual(published, expected);
  assert.equal(art.entries['runner/rook/welcome_center/rook_extraction'], 'A13E7180');
  assert.equal(art.entries['runner/rook/welcome_center/mainly_rook'], '3A077DA0');
  assert.equal(art.entries['season/rating/emblem/silver'], '0ECCC9D1');
  assert.equal(art.entries['season/rating/emblem/s2_silver'], '21A191D4');
  assert.equal(art.entries['season/rating/emblem/symbiosis_silver'], '5E02DB13');
  assert.equal(art.entries['world/threats/Tauceti_animal/tick_queen'], '8DF03CEB');
  assert.equal(art.entries['career/mode/Expedition/vault_breaker'], 'D32C0C7E');
  assert.equal(art.entries['world/out_post/out_post_explore/cow'], '2D0EDA88');
  assert.equal(art.entries['career/season-rank/achievements/symbisis-accomplisher'], '8DF03CE8');
  assert.equal(art.entries['career/titles/spy_master/seven_colum'], 'A1D062C9');
  assert.equal(art.entries['career/titles/regional_warden/all_for_nothing'], '2D0EDA8F');
  assert.equal(Object.keys(art.references).length, 171);
  for (const src of new Set(Object.values(art.references).flat())) {
    await assert.rejects(readFile(new URL('../public' + src, import.meta.url)), { code: 'ENOENT' }, src);
  }
});

test('store publishes individual cosmetics, their own renders and only the referenced documents', async () => {
  const { storeGroup, storeDescription, shopMarkup, catalogRows } = await import('../source/js/archive-store.mjs');
  const byId = new Map(store.items.map(item => [item.id, item]));
  const active = store.items.filter(i => i.availability !== 'archive');
  assert.equal(active.length, 652);
  assert.equal(byId.size, 653);
  assert.equal(new Set(store.items.map(i => i.code)).size, byId.size);
  assert.equal(new Set(store.items.map(i => i.detailImage)).size, byId.size);
  assert.equal(active.filter(i => i.origin === '商店').length, 234);
  assert.ok(active.every(i => i.origin && /^[A-F0-9]{8}$/.test(i.code)));
  assert.equal(store.items.length, byId.size);
  assert.equal(active.filter(i => i.bodyFile && i.id.startsWith('cosmetic_')).length, 64);
  assert.ok(active.every(i => i.title && storeGroup(i) !== 'other' && i.detailImage && i.iconImage && i.coverImage));
  assert.ok(byId.has('white_rabbit_recon_bundle_Unrestrained'));
  assert.deepEqual(await read('public/store/content/modules/store.json'), store);
  assert.doesNotMatch(JSON.stringify(store), /"(?:price|acquisition|bundles|itemIds|rotation)"\s*:/);
  assert.ok(store.spotlight.length > 0);
  for (const id of [...store.highlights, ...store.spotlight.map(pick => pick.id)]) {
    assert.ok(active.includes(byId.get(id)), id);
  }
  const html = await readFile(new URL('../public/store/index.html', import.meta.url), 'utf8');
  const main = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html + main + shopMarkup(catalogRows(store)), /组合包|参考价|售价|laxury_coin|store-price/);
  const root = new URL('../public/store/content/docs/', import.meta.url);
  const published = (await readdir(root, { recursive: true })).filter(name => name.endsWith('.md'));
  assert.equal(published.length, store.items.filter(i => i.bodyFile).length);
  await Promise.all(store.items.map(async item => {
    assert.ok(html.includes(`<strong>${escapeHtml(item.title)}</strong> — ${escapeHtml(item.category)} · ${item.rarity}`), item.id);
    assert.match(item.detailImage, /^\/(?:item-models|cosmetics|store\/assets\/(?:shells|looks))\//);
    if (!item.bodyFile) assert.equal(item.id, 'cosmetic_' + item.code);
    const source = item.description || await readFile(new URL('../public' + item.bodyFile, import.meta.url), 'utf8');
    const prose = storeDescription(source);
    assert.ok(prose.trim(), item.id);
    assert.doesNotMatch(prose, /<h[12]>|组合包|参考价|售价/);
  }));
});

test('store filters combine type, model, rarity, favorites and normalized search', async () => {
  const { catalogRows, filterRows } = await import('../source/js/archive-store.mjs');
  const rows = catalogRows(store);
  const archive = rows.find(r => r.item.availability === 'archive');
  const saved = new Set([archive.item.id, 'cosmetic_863AEB93']);
  const list = filters => filterRows(rows, { group: 'all', query: '', ...filters }, saved);
  assert.equal(list({}).length, 652);
  assert.equal(list({ group: 'weapon' }).length, 277);
  assert.equal(list({ group: 'weapon', model: 'V75 SCAR' }).length, 7);
  assert.equal(list({ group: 'shell' }).length, 145);
  assert.equal(list({ group: 'shell', model: '暴徒' }).length, 20);
  assert.equal(list({ group: 'shell', model: '暴徒', origin: '商店' }).length, 6);
  assert.equal(list({ group: 'sticker' }).length, 109);
  assert.equal(list({ group: 'charm', query: '挂坠' }).length, 78);
  assert.equal(list({ group: 'shell', query: '斯费特杀手', origin: '百科' })[0].item.code, 'E1A1B051');
  assert.deepEqual(list({ query: 'Ｍ１Ｔ 酸蚀' }), [archive]);
  assert.deepEqual(list({ query: '白兔 v-2', group: 'shell', model: '暴徒', rarity: '卓越' }).map(r => r.item.id), ['cosmetic_863AEB93']);
  assert.equal(list({ query: '白兔v2', rarity: '尊享' }).length, 0);
  assert.equal(list({ saved: true }).length, 2);
  assert.deepEqual(list({ saved: true, group: 'weapon' }), [archive]);
});
