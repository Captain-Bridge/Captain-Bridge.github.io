import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { collectLoreEntries } from '../source/js/archive-data.mjs';
import { equipmentDirectory } from '../source/equipment/archive-equipment.mjs';
import { equipmentDirectory as twDirectory } from '../public/zh-hant/equipment/archive-equipment.mjs';
import { loadoutRules } from '../source/equipment/loadout-data.mjs';
import { loadoutRules as twRules } from '../public/zh-hant/equipment/loadout-data.mjs';

const read = path => readFile('public/' + path, 'utf8');
const data = async path => JSON.parse(await read(path));
const pair = path => Promise.all([data(path), data('zh-hant/' + path)]);

test('Traditional edition shares assets, search destinations, tags and deep links', async () => {
  const paths = (await readdir('public/zh-hant', { recursive: true })).map(p => p.replaceAll('\\','/'));
  assert.deepEqual(paths.filter(p => /\.(opus|mp4|m4a|webp|bin|woff2|png)$/i.test(p)), []);
  const pages = paths.filter(p => p.endsWith('index.html'));
  for (const p of pages) {
    const html = await read('zh-hant/' + p);
    const route = '/' + encodeURI(p.slice(0,-10));
    assert.match(html, /<html lang="zh-Hant"/);
    assert.ok(html.includes('rel="canonical" href="https://marathon.uesc.top/zh-hant' + route + '"'), p);
    assert.equal((html.match(/class="site-language"/g) || []).length, 2, p);
    for (const m of html.matchAll(/<a\s[^>]*?\bhref="(\/(?!\/)[^"]*)"/g)) {
      const href = m[1].split(/[?#]/)[0];
      if (m[0].includes('site-language') || !href.endsWith('/')) continue;
      assert.ok(href.startsWith('/zh-hant/'), p + ' → ' + href);
    }
  }
  const [a,b] = await pair('site-search.json');
  assert.deepEqual(b.map(r => r[2]),a.map(r => '/zh-hant' + r[2]));
  const tags = await data('zh-hant/marathon-lore/content/tag-index.json');
  const names = new Set(tags.groups.map(row => row.tag.toLowerCase()));
  const html = await read('zh-hant/marathon-lore/index.html');
  const aliases = JSON.parse(html.match(/id="tag-links">([^<]+)</)[1]);
  for (const label of Object.values(aliases.tw)) assert.ok(names.has(label.toLowerCase()), label);
});

test('Traditional game logs match their titles, body files, recordings and both cue clocks', async () => {
  const logs = JSON.parse(await readFile('locales/zh-Hant/logs.json','utf8'));
  const records = new Set();
  for (const {module} of await data('zh-hant/marathon-lore/content/index.json')) {
    const localized = await data(module);
    const source = await data(module.replace('/zh-hant/', ''));
    for (const [id,cues] of Object.entries(localized.voiceCues)) {
      const clocks = rows => rows.map(([row,,...ms])=>[row,...ms]);
      assert.deepEqual(clocks(cues), clocks(source.voiceCues[id]));
    }
    const all = category => collectLoreEntries(category).flatMap(({entry}) => entry.logs || []);
    const cn = all(source);
    for (const [i,log] of all(localized).entries()) {
      assert.equal(log.id, cn[i].id);
      assert.deepEqual(log.audio,cn[i].audio);
      assert.equal(log.bodyFile, '/zh-hant' + cn[i].bodyFile);
      const reference = logs[cn[i].bodyFile];
      assert.equal(log.title, reference.title);
      assert.equal(await read(log.bodyFile),reference.body);
      records.add(log.bodyFile);
    }
  }
  assert.equal(records.size,486);
  const [source, translated] = await pair('contracts/comms.json');
  const list = o => [...Object.values(o.intro), ...Object.values(o.contracts).flatMap(Object.values)];
  const captions = JSON.parse(await readFile('locales/zh-Hant/subtitles.json','utf8'));
  assert.deepEqual(translated.files, source.files);
  let count = 0;
  for (const [i, scene] of list(translated).entries()) {
    const original = list(source)[i];
    assert.equal(scene.id, original.id);
    assert.deepEqual(scene.alternate, original.alternate);
    assert.deepEqual(scene.cues.map(c => c[2]), captions[scene.id]);
    count += scene.cues.length;
  }
  assert.equal(count,665);
  const [intro, localized] = await pair('map/atlas/intros.json');
  const clips = rows => rows.flatMap(item => [...item.lines, ...(item.override || [])].map(line => line.clip));
  assert.deepEqual(clips(localized),clips(intro));
  assert.equal(new Set(clips(localized)).size,303);
  const game = JSON.parse(await readFile('locales/zh-Hant/game.json','utf8'));
  for (const row of intro) {
    for (const line of [...row.lines, ...(row.override || [])]) {
      const other = localized.flatMap(g => [...g.lines, ...(g.override || [])]).find(l => l.clip === line.clip);
      assert.equal(other.zh,game[line.zh],line.clip);
    }
  }
});

test('gear grouping, every implant modifier, shell and zone remain equivalent across scripts', async () => {
  const [cn, tw] = await pair('equipment/equipment.json');
  const [base, gear] = await pair('equipment/loadout.json');
  const groups = items => [...items.values()].map(group => group.map(item => item.id));
  for (const name of ['weapons','implants','mods']) {
    assert.deepEqual(groups(twDirectory(tw.items)[name]), groups(equipmentDirectory(cn.items)[name]),name);
  }
  const a = loadoutRules(cn,base,[],'cn'), b = twRules(tw,gear,[],'cn');
  for (const item of cn.items.filter(i => i.kind === 'implant')) {
    const plan = { shell:base.shells[0].id, implants:[item.id] };
    assert.deepEqual(b.stats(plan).map(s => s.delta),a.stats(plan).map(s => s.delta), item.id);
  }
  assert.deepEqual(tw.items.map(i => i.id),cn.items.map(i => i.id));
  const [zones, maps] = await pair('map/atlas/zones.json');
  const structure = data => data.zones.map(z => [z.slug,z.points.map(p => [p.id, p.xyz, p.view])]);
  assert.deepEqual(structure(maps),structure(zones));
  assert.equal(maps.zones.find(z => z.slug === 'cryo-archive').name,'低溫檔案庫');
});

test('the published media and offline manifest still match all pinned release bytes', async () => {
  const packs = JSON.parse(await readFile('tools/media-packs.json','utf8'));
  const catalog = await data('app/library.json');
  let count = 0;
  for (const [group, spec] of Object.entries(packs.groups)) {
    const parts = catalog.groups.find(g => g.id === group).parts;
    assert.equal(parts.length,Object.keys(spec.files).length);
    for (const [hash,size,url] of parts) {
      const bytes = await readFile('public' + url);
      assert.equal(hash,spec.files[url.split('/').at(-1)],url);
      assert.equal(bytes.length,size);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),hash);
      count++;
    }
  }
  assert.equal(count,1073);
  const files = catalog.groups.flatMap(g => g.parts.flatMap(([,n,p])=> typeof p === 'string' ? [p] : p.map(([url])=>url)));
  for (const url of ['/zh-hant/', '/zh-hant/marathon-lore/', '/zh-hant/contracts/comms.json', '/zh-hant/map/atlas/intros.json',
    '/zh-hant/equipment/loadout.json','/zh-hant/site-search.json']) assert.ok(files.includes(url),url);
});
