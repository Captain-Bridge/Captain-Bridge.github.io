import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { collectLoreEntries, unpackTagIndex, getTagKey, normalizeTagList, hasVariantBData } from '../source/js/archive-data.mjs';
import { catalogRows } from '../source/js/archive-store.mjs';
import { equipmentDirectory } from '../source/equipment/archive-equipment.mjs';
import { equipmentDirectory as englishDirectory } from '../public/en/equipment/archive-equipment.mjs';

const dir = fileURLToPath(new URL('../public/', import.meta.url));
const read = file => fs.readFile(path.join(dir, file), 'utf8');
const data = async file => JSON.parse(await read(file));
const paired = file => Promise.all([data(file), data('en/' + file)]);
const noHan = value => assert.doesNotMatch(value, /\p{Script=Han}/u);

test('language links open the matching content, with interactive destinations for legacy lore pages', async () => {
  const tree = new Set((await fs.readdir(dir, { recursive: true })).map(name => name.replaceAll('\\', '/')));
  const pages = [...tree].filter(file => file.endsWith('index.html') && !file.startsWith('en/') && !file.startsWith('zh-hant/'));
  assert.equal(pages.length, [...tree].filter(file => file.endsWith('index.html') && file.startsWith('en/')).length);
  for (const file of pages) {
    const page = '/' + encodeURI(file.slice(0, -10));
    const [zh, en] = (await Promise.all([read(file), read('en/' + file)])).map(page => page.replaceAll('&#39;', "'"));
    const destination = page.startsWith('/marathon-lore/entry/')
      ? page.replace('/marathon-lore/entry/', '/marathon-lore/#marathon-lore/').replace(/\/$/, '')
      : page;
    assert.ok(zh.includes('class="site-language" href="/en' + destination + '"'), file);
    assert.ok(en.includes('class="site-language" href="' + destination + '"'), file);
    assert.match(en, /<html lang="en"/);
    assert.ok(en.includes('rel="canonical" href="https://marathon.uesc.top/en' + page + '"'), file);
    for (const html of [zh, en]) {
      assert.ok(html.includes('hreflang="zh-CN" href="https://marathon.uesc.top' + page + '"'), file);
      assert.ok(html.includes('hreflang="en" href="https://marathon.uesc.top/en' + page + '"'), file);
    }
    for (const match of en.matchAll(/<a\s[^>]*?\bhref="(\/(?!\/)[^"]*)"/g)) {
      if (match[0].includes('site-language')) continue;
      const route = decodeURIComponent(match[1].split(/[?#]/)[0]);
      if (!route.endsWith('/')) continue;
      assert.ok(route.startsWith('/en/') && tree.has(route.slice(1) + 'index.html'), file + ' → ' + route);
    }
    if (file.startsWith('news/articles/')) {
      assert.match(en, /lang="en" data-lang-panel="en"/);
      assert.match(en, /hidden data-lang-panel="zh"/);
      assert.match(en, /setLanguage\("en"\)/);
    }
  }
});

test('the English search index preserves every address and covers the same entries', async () => {
  const [zh, en] = await paired('site-search.json');
  assert.deepEqual(en.map(row => row[2]), zh.map(row => '/en' + row[2]));
  for (const [title, group] of en) noHan(title + group);
  for (const page of ['store', 'news', 'marathon-lore', 'Classic-marathon']) {
    assert.match(await read('en/' + page + '/index.html'), /class="seo-static-content"/);
  }
});

test('每个中英文标签只收录对应的条目或日志一次，并能切换到另一种语言', async () => {
  const [zh, en] = await paired('marathon-lore/content/tag-index.json');
  for (const [prefix, index, other] of [['', zh, en], ['en/', en, zh]]) {
    const html = await read(prefix + 'marathon-lore/index.html');
    const links = JSON.parse(html.match(/id="tag-links">([^<]+)</)[1]);
    const pairs = prefix ? links.zh : links.en;
    const otherTags = new Set(other.groups.map(group => getTagKey(group.tag)));
    const key = (...parts) => JSON.stringify(parts);
    const expected = new Set();
    for (const { module } of await data(prefix + 'marathon-lore/content/index.json')) {
      for (const { category, section, entry, nodePath } of collectLoreEntries(await data(module))) {
        const docs = [...(entry.logs || [])];
        if (hasVariantBData(entry)) docs.push(entry);
        for (const doc of docs) {
          for (const tag of normalizeTagList(doc.meta)) {
            expected.add(key(getTagKey(tag), category.id, section.id, nodePath, doc === entry ? null : doc.id));
          }
        }
      }
    }
    for (const { tag, items } of unpackTagIndex(index)) {
      const label = getTagKey(tag);
      assert.ok(otherTags.has(getTagKey(pairs[label] || tag)), tag);
      for (const item of items) {
        const route = key(label, item.categoryId, item.sectionId, item.nodePath, item.logId);
        assert.ok(expected.delete(route), route);
        assert.equal(item.entryVariant, item.logId ? 'a' : 'b');
        assert.equal(item.resultKind, item.logId ? 'log' : 'entry');
      }
    }
    assert.equal(expected.size, 0, [...expected][0]);
  }
});

test('Codex and store documents retain their identities, images and log associations', async () => {
  const [index, english] = await paired('marathon-lore/content/index.json');
  for (const [i, section] of index.entries()) {
    const zh = collectLoreEntries(await data(section.module));
    const en = collectLoreEntries(await data(english[i].module));
    assert.deepEqual(en.map(row => row.url), zh.map(row => row.url));
    const docs = entry => [entry, ...(entry.logs || [])];
    for (const [j, { entry }] of zh.entries()) {
      const translated = docs(en[j].entry);
      assert.equal(translated.length, docs(entry).length);
      for (const [k, item] of docs(entry).entries()) {
        const other = translated[k];
        assert.equal(item.id, other.id);
        assert.equal(item.image, other.image);
        assert.deepEqual(item.audio, other.audio, item.id);
        noHan(other.title || '');
        if (item.bodyFile) {
          assert.equal(other.bodyFile, '/en' + item.bodyFile);
          noHan(await read(other.bodyFile));
        }
      }
    }
  }
  const [zhShop, enShop] = await paired('store/content/modules/store.json');
  const directory = shop => catalogRows(shop).map(({ item, group }) =>
    [item.id, item.code, group, item.detailImage, item.iconImage, item.shell, item.frame]);
  assert.deepEqual(directory(enShop), directory(zhShop));
  for (const item of enShop.items) {
    noHan([item.title, item.origin, item.challenge, item.category].join(' '));
    noHan(item.bodyFile ? await read(item.bodyFile) : item.description);
  }
});

test('Codex recordings offer the same verified voice pair in both editions and article views', async () => {
  const records = new Set(), englishClips = new Set(), shared = [];
  for (const { module } of await data('marathon-lore/content/index.json')) {
    for (const { entry, url } of collectLoreEntries(await data(module))) {
      const logs = (entry.logs || []).filter(log => log.audio);
      if (!logs.length) continue;
      const file = decodeURIComponent(url) + 'index.html';
      const articles = await Promise.all([read(file), read('/en' + file)]);
      for (const html of articles) {
        assert.match(html, /src="\/js\/lore-audio\.mjs\?v=/);
        assert.match(html, /href="\/css\/lore-audio\.css\?v=/);
        assert.equal((html.match(/<audio controls preload="none"/g) || []).length, logs.length);
      }
      for (const { id, audio } of logs) {
        assert.match(audio.record, /^[A-F0-9]{8}$/);
        assert.ok(!records.has(audio.record), id);
        records.add(audio.record);
        for (const html of articles) {
          assert.ok(html.includes('data-voice-en="' + audio.en + '"'), id);
          assert.ok(html.includes('<source src="' + audio.src + '"'), id);
        }
        if (audio.en === audio.src) shared.push(id);
        else {
          assert.match(audio.en, /^\/marathon-lore\/assets\/audio\/en\/[A-F0-9]{8}\.opus$/);
          englishClips.add(path.basename(audio.en));
        }
      }
    }
  }
  assert.equal(records.size, 111);
  assert.deepEqual(shared.sort(), ['mycelial_fragments_05', 'soundscape']);
  assert.equal(englishClips.size, 109);
  const folder = path.join(dir, 'marathon-lore/assets/audio/en');
  assert.deepEqual(new Set(await fs.readdir(folder)), englishClips);
  for (const name of englishClips) {
    const bytes = await fs.readFile(path.join(folder, name));
    assert.equal(bytes.toString('ascii', 0, 4), 'OggS', name);
    assert.ok(bytes.subarray(0, 64).includes('OpusHead'), name);
  }
});

test('gear variants, map points, textures and contract targets remain aligned', async () => {
  const [gear, translated] = await paired('equipment/equipment.json');
  const zh = equipmentDirectory(gear.items);
  const en = englishDirectory(translated.items);
  const groups = map => [...map.values()].map(items => items.map(item => item.id));
  for (const category of ['weapons', 'implants', 'mods']) assert.deepEqual(groups(en[category]), groups(zh[category]));
  const [map, english] = await paired('map/atlas/zones.json');
  const coordinates = atlas => atlas.zones.map(z => [z.slug, z.points.map(p => [p.id, p.xyz, p.kind])]);
  assert.deepEqual(coordinates(map), coordinates(english));
  assert.deepEqual(map.files, english.files);
  const [contracts, localized] = await paired('contracts/data.json');
  const list = dataset => dataset.factions.flatMap(f => ['priority', 'standard', 'target', 'vip']
    .flatMap(type => f[type].flat()).map(c => [c.id, c.objectives.map(o => [o.track, o.count, o.zones]), c.log]));
  assert.deepEqual(list(localized), list(contracts).map(([id, steps, log]) => [id, steps, log ? '/en' + log : log]));
});

test('English transmissions use their own timed audio and share the video files', async () => {
  const [zh, en] = await paired('contracts/comms.json');
  assert.deepEqual(Object.keys(en.files).sort(), Object.keys(zh.files).sort());
  assert.deepEqual(Object.keys(en.contracts).sort(), Object.keys(zh.contracts).sort());
  for (const [file, { size, sha256 }] of Object.entries(en.files)) {
    if (file.endsWith('.mp4')) {
      assert.deepEqual(en.files[file], zh.files[file]);
      continue;
    }
    const bytes = await fs.readFile(path.join(dir, 'en/contracts/comms', file));
    assert.equal(bytes.length, size);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256);
    assert.notEqual(zh.files[file].sha256, sha256);
  }
  for (const scene of [...Object.values(en.intro), ...Object.values(en.contracts).flatMap(Object.values)]) {
    assert.ok(en.files[scene.id + '.m4a']);
    for (const [i, [start, , line]] of scene.cues.entries()) {
      assert.ok(start >= (scene.cues[i - 1]?.[0] || 0) && start < scene.duration);
      noHan(line);
    }
  }
});

test('either contract page can play every other-language track with its own cue times', async () => {
  const editions = await paired('contracts/comms.json');
  for (const [i, page] of editions.entries()) {
    const other = editions[1 - i];
    const check = (scene, dub) => {
      assert.equal(scene.id, dub.id);
      assert.deepEqual(scene.cues.map(cue => cue[1]), dub.cues.map(cue => cue[1]));
      assert.deepEqual(scene.alternate, {
        file: other.files[dub.id + '.m4a'],
        duration: dub.duration,
        starts: dub.cues.map(cue => cue[0]),
      });
      const starts = [...scene.alternate.starts, scene.alternate.duration];
      assert.ok(starts.every((ms, j) => ms > (starts[j - 1] ?? -1)), scene.id);
    };
    for (const [faction, scene] of Object.entries(page.intro)) check(scene, other.intro[faction]);
    for (const [id, phases] of Object.entries(page.contracts)) {
      for (const [phase, scene] of Object.entries(phases)) check(scene, other.contracts[id][phase]);
    }
  }
});

test('classic terminals have English text at each original level, state and page', async () => {
  const paths = async prefix => (await fs.readdir(path.join(dir, prefix, 'Classic-marathon'), { recursive: true }))
    .filter(file => file.endsWith('.txt')).sort();
  const files = await paths('');
  assert.deepEqual(await paths('en'), files);
  for (const file of files) noHan(await read('en/Classic-marathon/' + file));
});
