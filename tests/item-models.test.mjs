import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { itemModels } from '../source/equipment/item-models.mjs';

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

test('showroom uses renders only and keeps reference captures out of the published site', async () => {
  const captures = [...records].filter(([, item]) => item.showroom);
  assert.equal(captures.filter(([path]) => !path.startsWith('store/')).length, 74);
  assert.equal(captures.length, 200);
  assert.equal(Object.keys(manifest.references).length, 168);
  assert.equal(store.items.filter(i => i.showroom && i.category.includes('疾行者外壳')).length, 41);
  assert.equal(store.items.filter(i => i.showroom && i.category.includes('武器风格')).length, 85);
  assert.equal(manifest.entries['activities/year_1/crew_up/successful_Robbery'], '3F2009C1');
  assert.equal(manifest.entries['store/Alatavectus_Recon'], 'D34B20FA');
  assert.equal(manifest.entries['store/Cyber_Red_Blade_retaliator_LMG'], '15E22ADB');
  for (const [path, item] of captures) {
    assert.equal(item.detailImage || item.image, `/item-models/${manifest.entries[path]}.webp`, path);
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

test('world collectibles use the correct models and keep their log illustrations separate', () => {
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
    // 超越计划 and 个人日志：里德将军 both use geometry resource 80A875F0.
    const model = hash === 'BC6C83E6' ? '9E3A6378' : hash;
    assert.equal(entry.image, `/item-models/${model}.webp`);
    assert.equal(entry.iconImage, `/item-models/${model}-small.webp`);
    images.add(entry.image);
  }
  assert.deepEqual(Object.fromEntries(counts), {
    perimeter: 13, dire_marsh: 9, dire_marsh_night: 10, out_post: 10, cryo_archive: 9
  });
  assert.equal(images.size, 50);
  assert.equal(logs, 486);
  const night = 'world/dire_marsh_night/dmn_collection/';
  assert.equal(manifest.entries[night + 'col_anomalous_research'], 'B80E0755');
  assert.equal(manifest.entries[night + 'UESC_anomalous_research'], 'B80E0754');
});

test('archive, store and equipment reference complete pairs of published renders', async () => {
  assert.equal(manifest.build, catalog.build);
  const gear = catalog.items.filter(item => item.kind !== 'weapon');
  assert.deepEqual(new Set(Object.keys(itemModels)), new Set(gear.map(item => item.id)));
  const models = new Set(Object.values(itemModels));
  for (const key of Object.keys(manifest.entries)) {
    const item = records.get(key);
    assert.ok(item, key);
    const detail = item.detailImage || item.image;
    assert.match(detail, /^\/item-models\/[0-9A-F]{8}\.webp$/, key);
    assert.equal(item.iconImage, detail.replace('.webp', '-small.webp'), key);
    if (item.coverImage) assert.equal(item.coverImage, detail, key);
    models.add(detail.split('/').pop().slice(0, 8));
  }
  for (const item of store.items) {
    if (/挂件|武器风格|疾行者外壳/.test(item.category)) assert.ok(manifest.entries['store/' + item.id], item.id);
  }
  assert.ok(store.bundles.every(bundle => !bundle.coverImage.startsWith('/item-models/')));
  const published = new Set(await readdir(new URL('../public/item-models/', import.meta.url)));
  assert.deepEqual(published, new Set([...models].flatMap(id => [id + '.webp', id + '-small.webp'])));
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

test('store catalog keeps unpriced records distinct from bundle-only rewards', async () => {
  const { storePriceMarkup, storeGroup } = await import('../source/js/archive-store.mjs');
  assert.equal(storePriceMarkup('', '未标价'), '');
  assert.equal(storePriceMarkup(undefined, '未标价'), '');
  assert.match(storePriceMarkup('1,100', '外观'), /1,100/);
  const byId = new Map(store.items.map(item => [item.id, item]));
  const active = store.items.filter(i => i.availability !== 'archive');
  assert.equal(active.length, 234);
  assert.equal(byId.size, store.items.length);
  assert.ok(active.every(i => i.title && storeGroup(i) !== 'other' && i.detailImage && i.iconImage && i.coverImage));
  assert.equal(active.filter(i => i.acquisition === 'bundle-only').length, 10);
  const additions = active.filter(i => i.id.startsWith('cosmetic_'));
  assert.equal(additions.length, 64);
  assert.ok(additions.every(i => Object.hasOwn(i, 'price') && i.acquisition !== 'bundle-only'));
  for (const id of [...store.highlights, ...store.bundles.flatMap(b => b.itemIds)]) assert.ok(byId.has(id), id);
  for (const id of store.rotation) assert.ok(byId.has(id) || store.bundles.some(b => b.id === id), id);
  assert.equal(storeGroup(byId.get(store.spotlight.background)), 'background');
  assert.equal(storeGroup(byId.get(store.spotlight.emblem)), 'emblem');
  assert.ok(store.spotlight.stickers.every(id => storeGroup(byId.get(id)) === 'sticker'));
  const html = await readFile(new URL('../public/store/index.html', import.meta.url), 'utf8');
  for (const item of additions.filter(i => !i.price)) {
    assert.ok(html.includes(`<strong>${item.title}</strong> — ${item.category}</li>`), item.id);
  }
});
