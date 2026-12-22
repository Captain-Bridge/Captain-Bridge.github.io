import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const path = file => new URL('../' + file, import.meta.url);
const read = async file => JSON.parse(await fs.readFile(path(file), 'utf8'));
const projection = await fs.readFile(path('public/contracts/positions.js'));
const { project } = await import('data:text/javascript;base64,' + projection.toString('base64'));
const dataset = await read('source/contracts/data.json');
const { factions, items, maps } = dataset;
const kinds = ['priority', 'standard', 'target', 'vip'];
const groups = factions.flatMap(f => kinds.flatMap(type => f[type]));
const contracts = groups.flat();
const tasks = contracts.flatMap(c => c.objectives);
const step = t => tasks.find(a => a.track === t);
const contract = id => contracts.find(c => c.id === id);

test('contract transmissions keep the game phase, speaker order and timed Chinese lines', async () => {
  const index = await read('public/contracts/comms.json');
  const entries = Object.entries(index.contracts);
  const agents = factions.map(f => f.id);
  assert.equal(index.build, dataset.build);
  assert.deepEqual(Object.keys(index.intro).sort(), agents.toSorted());
  assert.equal(entries.length, 93);
  assert.equal(entries.filter(([, c]) => c.accept).length, 27);
  assert.equal(entries.filter(([, c]) => c.complete).length, 87);
  const scenes = Object.values(index.intro);
  for (const [id, phases] of entries) {
    assert.ok(contract(id));
    assert.ok(Object.keys(phases).every(key => ['accept', 'complete'].includes(key)));
    scenes.push(...Object.values(phases));
  }
  for (const f of factions) {
    assert.ok(index.intro[f.id].cues.every(([, speaker]) => speaker === f.id));
    for (const c of [...f.vip.flat(), ...f.standard.flat()]) assert.equal(index.contracts[c.id], undefined);
  }
  assert.equal(new Set(scenes.map(s => s.id)).size, 120);
  assert.equal(scenes.flatMap(s => s.cues).length, 665);
  const movies = new Set();
  const audio = [];
  for (const { id, duration, cues } of scenes) {
    assert.match(id, /^[A-F0-9]{8}$/);
    assert.ok(cues.length > 0);
    audio.push(id + '.m4a');
    let last = -1;
    for (const [ms, speaker, text] of cues) {
      assert.ok(Number.isInteger(ms) && ms > last && ms < duration, id);
      assert.ok(text.trim() && [...agents, 'uesc'].includes(speaker));
      last = ms;
      movies.add(speaker + '.mp4');
    }
  }
  assert.equal(movies.size, 7);
  const files = [...audio, ...movies].sort();
  assert.deepEqual((await fs.readdir(path('public/contracts/comms'))).sort(), files);
  for (const file of files) assert.ok((await fs.stat(path('public/contracts/comms/' + file))).size > 1024);
  const first = index.contracts['24126DC2'];
  assert.match(first.accept.cues[0][2], /农业设施/);
  assert.match(first.complete.cues[1][2], /你带回来的数据/);
  assert.deepEqual(Object.keys(index.contracts.E0DF57ED), ['complete']);
  const handoff = index.contracts['3D0BF738'].complete.cues;
  assert.deepEqual(handoff.filter((x, i) => x[1] !== handoff[i - 1]?.[1]).map(x => x[1]), ['cyac', 'uesc', 'cyac']);
});

test('contract pools keep faction identities, assignments and standard levels separate', async () => {
  const tree = await read('source/factions/data.json');
  assert.equal(dataset.build, String(tree.build));
  assert.deepEqual(factions.map(f => [f.id, f.icon]), tree.factions.map(f => [f.id, f.icon]));
  assert.deepEqual(factions.map(f => f.agent), ['ONI', '盖乌斯', '伏尔甘', '甘特里', '查特', '诺娜']);
  const logs = contracts.filter(c => c.log).map(c => c.log);
  assert.equal(logs.length, 53);
  const targets = new Set((await read('public/site-search.json')).map(row => row[2]));
  for (const link of [...logs, ...factions.map(f => f.contact)]) {
    assert.match(link, /^\/marathon-lore\/#marathon-lore\/force\/.+\/__variant_a\/[^/]+$/);
    assert.ok(targets.has(link), link);
  }
  assert.deepEqual(factions.map(f => kinds.map(k => f[k].flat().length)), [
    [8, 36, 14, 5], [13, 30, 5, 5], [15, 48, 19, 5], [18, 49, 19, 5], [11, 56, 0, 5], [11, 33, 5, 5],
  ]);
  assert.equal(groups.length, 256);
  assert.equal(contracts.length, 420);
  assert.equal(new Set(contracts.map(c => c.id)).size, contracts.length);
  assert.equal(tasks.length, 848);
  assert.equal(factions.flatMap(f => f.standard).length, 88);
  for (const f of factions) {
    for (const variants of [...f.priority, ...f.target, ...f.vip]) assert.equal(variants.length, 1);
    for (const variants of f.standard) {
      if (variants.length > 1) assert.deepEqual(variants.map(v => v.level),
        variants[0].special === '死斗' ? ['每日首次', '常规'] : ['I', 'II', 'III']);
    }
  }
  const nv = factions.find(f => f.id === 'nv');
  assert.deepEqual(nv.standard[0].map(v => v.name), ['纳米指标I', '纳米指数II', '纳米指数III']);
  assert.deepEqual(nv.standard[0].map(v => v.objectives[0].count), [4, 4, 6]);
  assert.equal(nv.standard.find(g => g[0].name === '产物思维I')[1].name, '古怪产物II');
  assert.equal(contracts.some(c => c.name.includes('赛博艾克米指引')), false);
  assert.equal(contracts.filter(c => c.special === '死斗').length, 4);
  for (const c of contracts.filter(c => c.special === '死斗')) {
    assert.ok([8, 11].includes(c.objectives[0].options.length));
    assert.equal(c.objectives.length, 1);
  }
});

test('weekly VIP contracts have their own category, stable IDs and complete guides', () => {
  const vip = factions.flatMap(f => f.vip.flat());
  assert.equal(vip.length, 30);
  assert.deepEqual(vip, contracts.filter(c => c.special === 'VIP'));
  assert.equal(vip.flatMap(c => c.objectives).length, 71);
  assert.equal(vip.flatMap(c => c.objectives).filter(a => a.locations).length, 53);
  for (const c of vip) assert.match(c.description, /VIP合约每周重置/);
  assert.equal(factions[0].vip[0][0].id, '010FBCDF');
  assert.equal(contract('B16F946E').name, 'VIP：【隐藏】');
  assert.deepEqual(contract('B16F946E').objectives.map(o => o.track), [962, 963, 964]);
});

test('contract stories match the in-game story panel, including rank-specific English copy', async () => {
  const localized = await read('public/en/contracts/data.json');
  const english = new Map(localized.factions.flatMap(f => kinds.flatMap(k => f[k].flat().map(c => [c.id, c]))));
  for (const c of contracts) {
    assert.ok(c.brief.trim() && english.get(c.id)?.brief.trim(), c.id);
    assert.notEqual(c.brief, c.description, c.id);
    assert.equal(english.get(c.id).storyImage, c.storyImage, c.id);
  }
  const sample = contract('EFD844CD');
  assert.equal(sample.name, '宇宙语言[2/5]');
  assert.equal(sample.brief, '断绝并非仅仅意味着超越死亡，而是成为伟大循环不可或缺的一部分。带着目的去杀戮；延续这个循环。');
  assert.equal(contract('CD7C6E9D').brief, contract('FE9983A3').brief);
  assert.match(english.get('CD7C6E9D').brief, /Including Tau Ceti IV\.$/);
  assert.match(english.get('FE9983A3').brief, /Including on Tau Ceti IV\.$/);
  assert.match(english.get('C6A81DEC').description, /^Skilled Runners can defeat hostiles/);
  assert.match(english.get('14DA7793').description, /^Skilled Runners can eliminate hostiles/);
});

test('contract banners use the game texture shared by each display slot, without placeholders', async () => {
  const files = new Set();
  for (const kind of kinds) {
    for (const c of factions.flatMap(f => f[kind].flat())) {
      if (kind === 'standard') {
        assert.equal(c.storyImage, undefined, c.id);
        continue;
      }
      assert.match(c.storyImage, /^\/contracts\/story-art\/[0-9A-F]{8}\.webp$/, c.id);
      files.add(c.storyImage);
    }
  }
  assert.equal(contract('EFD844CD').storyImage, '/contracts/story-art/80ACC15F.webp');
  assert.equal(contract('52C2AC51').storyImage, contract('ACDE84FA').storyImage);
  assert.equal(contract('010FBCDF').storyImage, '/contracts/story-art/80ACC17B.webp');
  assert.equal(files.size, 94);
  for (const file of files) {
    const image = await fs.readFile(path('public' + file));
    assert.equal(image.toString('ascii', 8, 16), 'WEBPVP8L', file);
    const size = image.readUInt32LE(21);
    assert.equal(1 + (size & 0x3fff), 944, file);
    assert.equal(1 + ((size >>> 14) & 0x3fff), 340, file);
  }
});

test('descriptions, game reward overrides, known reputation and XP availability are preserved', async () => {
  for (const c of contracts) {
    assert.match(c.id, /^[0-9A-F]{8}$/);
    assert.ok(c.name && c.brief && c.description && c.objectives.length);
    assert.ok(['listed', 'rule', 'unlisted'].includes(c.cradle));
    assert.ok(c.rewards.length || c.cradle === 'listed');
    assert.ok(c.reputation || c.objectives.some(a => a.reputation));
    for (const r of c.rewards) {
      assert.ok(items[r.item].name);
      assert.ok(r.count == null || (r.count > 0 && r.count < 0xffffffff));
      if (r.name) assert.ok(r.note);
    }
  }
  const first = contract('24126DC2');
  assert.equal(first.name, '数据重构[1/3]');
  assert.equal(first.objectives.reduce((rep, o) => rep + o.reputation, first.reputation), 350);
  assert.equal(items[first.rewards[1].item].name, '复仇者轻机枪');
  assert.equal(first.rewards[1].tier, '标准');
  assert.equal(contract('FE9983A3').rewards[0].name, '随机豪华护盾植入物');
  assert.equal(contracts.flatMap(c => c.rewards).filter(r => r.name).length, 63);
  for (const v of Object.values(items)) if (v.image) await fs.access(path('public' + v.image));
  assert.deepEqual(await read('public/contracts/data.json'), dataset);
});

test('each guide has instructions, valid projection and links into its own game map', async () => {
  const { zones } = await read('source/map/atlas/zones.json');
  const names = new Set();
  for (const [slug, map] of Object.entries(maps)) {
    const zone = zones.find(z => z.slug === slug);
    assert.deepEqual(zone.bounds, map.bounds);
    await fs.access(path('public/map/' + slug + '/index.html'));
    const image = await fs.readFile(path('public/contracts/' + slug + '.webp'));
    assert.equal(image.subarray(8, 12).toString(), 'WEBP');
    for (const [id, p] of Object.entries(map.points)) {
      assert.ok(p.name && p.xyz.length === 3 && p.xyz.every(Number.isFinite));
      assert.ok(project(slug, map.bounds, p.xyz).every(n => n >= 0 && n <= 1), slug + id);
      if (!id.startsWith('ct-')) assert.deepEqual(p.xyz, zone.points.find(pt => pt.id === id).xyz);
      else assert.match(id, /^ct-\d+-[a-f0-9]{8}-\d+$/);
      names.add(slug + id);
    }
  }
  for (const a of tasks) {
    assert.ok(a.text && a.count > 0 && (a.tip || a.hints?.some(h => h && h !== a.text)));
    for (const id of a.examples || []) assert.ok(items[id]);
    if (a.text.includes('DCON')) assert.equal(a.locations[0].type, 'delivery');
    for (const group of a.locations || []) {
      assert.ok(group.ids.length);
      if (a.suggested || a.zones) assert.ok((a.suggested || a.zones).includes(group.zone));
      for (const id of group.ids) {
        const p = maps[group.zone].points[id];
        assert.ok(p, group.zone + id);
        if (group.type === 'object') assert.equal(p.name, a.text);
        if (group.type === 'interaction') {
          assert.ok(group.title && id.startsWith('ct-' + a.track + '-'));
          assert.equal(p.device, group.title);
          assert.equal(p.name, a.text);
        }
        if (group.type === 'delivery') assert.equal(p.name, 'DCON');
        names.delete(group.zone + id);
      }
    }
  }
  assert.equal(names.size, 0);
  assert.equal(tasks.filter(o => o.locations?.some(l => l.type === 'object')).length, 167);
  assert.equal(tasks.filter(o => o.locations?.[0].type === 'interaction').length, 41);
  assert.equal(tasks.filter(o => o.locations).length, 492);
  assert.deepEqual(project('perimeter', [[0,0], [10,10]], [1,2]), [.9,.2]);
  assert.deepEqual(project('cryo-archive', [[0,0], [10,10]], [1,2]), [.8,.9]);
});

test('first-person contract views match the map, placement and published files', async () => {
  const eligible = new Set();
  let count = 0;
  for (const o of tasks) {
    const layers = o.locations?.filter(l => ['interaction', 'object', 'facility', 'delivery', 'exit'].includes(l.type));
    if (!layers?.length) continue;
    count++;
    for (const l of layers) for (const id of l.ids) eligible.add(l.zone + '/' + id);
    assert.ok(layers.some(l => l.ids.some(id => maps[l.zone].points[id].view)), o.text);
  }
  assert.equal(count, 409);
  const published = await read('public/contracts/data.json');
  assert.deepEqual(published.maps, maps);
  for (const [zone, map] of Object.entries(maps)) {
    const folder = 'public/contracts/views/' + zone + '/';
    const files = new Set();
    for (const [key, point] of Object.entries(map.points)) {
      if (!point.view) continue;
      assert.ok(eligible.has(zone + '/' + key), key);
      assert.match(point.view, /^[mp]-[0-9a-f]{8}-\d+\.webp$/);
      assert.equal(point.view.slice(2, -5), key.split('-').slice(-2).join('-'));
      files.add(point.view);
    }
    assert.ok([...files].some(f => f.startsWith('p-')));
    assert.deepEqual((await fs.readdir(path(folder))).sort(), [...files].sort());
    for (const file of files) {
      const bytes = await fs.readFile(path(folder + file));
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, file);
      assert.equal(bytes.toString('ascii', 8, 16), 'WEBPVP8 ');
      assert.equal(bytes.readUInt16LE(26), 912, file);
      assert.equal(bytes.readUInt16LE(28), 600, file);
    }
  }
  for (const t of [1995, 1996, 1997, 709, 52]) {
    const { ids, zone } = step(t).locations[0];
    for (const id of ids) assert.match(maps[zone].points[id].view, /^m-/);
  }
  for (const l of tasks.flatMap(o => o.locations || []).filter(l => l.type === 'delivery')) {
    for (const id of l.ids) assert.match(maps[l.zone].points[id].view, /^m-/);
  }
});

test('pickup, use, sample collection and delivery point to the correct stages', () => {
  const ids = t => step(t).locations[0].ids.map(id => id.split('-').slice(2).join('-'));
  for (const [a, b] of [[714,715], [836,837], [842,843], [860,861], [874,875], [963,964]]) {
    assert.ok(!ids(a).some(id => ids(b).includes(id)));
  }
  assert.deepEqual([1995, 1996, 1997, 708, 709, 968, 969].map(t => ids(t).length), [1,3,1,2,2,6,6]);
  assert.deepEqual(step(759).locations.map(g => [g.type, g.ids.length]), [['delivery',4], ['object',1]]);
  assert.deepEqual(contract('FE9983A3').objectives[0].locations.map(g => g.zone), ['outpost']);
  assert.deepEqual(step(709).locations[0].ids.map(id => maps.perimeter.points[id].near).sort(), ['北中继站','南中继站']);
  assert.deepEqual(contract('6DFB41BB').objectives.map(a => a.count), [3,3,6]);
  // Both final chapters say “在恐怖沼泽的交汇点激活skywriter.exe”, on different floors.
  assert.equal(step(996).text, step(1006).text);
  assert.deepEqual([996, 1006].map(t => maps['dire-marsh'].points[step(t).locations[0].ids[0]].xyz),
    [[220.86,-2.54,13.96], [245.85,23.83,9.83]]);
  assert.ok(!step(986).locations && !step(1007).locations);
  assert.ok(!step(812).locations);
});

test('carried items target the recipe device in the right building and time of day', () => {
  const checkMachine = (track, name, ref) => {
    const layers = step(track).locations;
    assert.equal(layers[0].type, 'interaction');
    for (const layer of layers.filter(l => l.type === 'interaction')) {
      assert.equal(layer.title, name);
      assert.deepEqual(layer.ids, ['ct-' + track + '-' + ref]);
      assert.equal(maps[layer.zone].points[layer.ids[0]].view, 'm-' + ref + '.webp');
    }
  };
  const [extract, combine] = contract('ACDE84FE').objectives;
  assert.deepEqual([extract.track, combine.track], [933, 934]);
  for (const [s, xyz] of [[extract, [-38.31,-185.61,7.98]], [combine, [500.76,124.49,6.05]]]) {
    assert.deepEqual(s.locations.map(l => l.zone), ['dire-marsh', 'dire-marsh-night']);
    for (const {zone, ids} of s.locations) assert.deepEqual(maps[zone].points[ids[0]].xyz, xyz);
  }
  for (const t of [744, 928, 933, 939]) checkMachine(t, '提取机', '80b700bc-48');
  for (const t of [929, 940, 946, 949]) checkMachine(t, '材料合成仪', '80b70018-48');
  assert.deepEqual(step(929).locations.map(l => l.type), ['interaction', 'interaction', 'exit', 'exit']);
  checkMachine(931, '合成丝绸提取设备', '80b7153e-48');
  checkMachine(934, '材料合成仪', '80b6d2cb-48');
  checkMachine(748, '冷冻柜', '80b32f65-48');
  assert.deepEqual(step(963).locations.map(l => l.title), ['材料合成仪', '合成丝绸提取设备']);
  assert.equal(step(2002).locations[0].ids.length, 5);
  for (const t of [531, 746, 884, 889]) {
    const layer = step(t).locations[0];
    assert.equal(layer.title, '焚烧炉');
    assert.equal(layer.ids.length, 5);
    assert.ok(layer.ids.every(id => id.includes('-80b700')));
  }
  assert.ok(step(747).locations[0].ids.every(id => id.includes('-80b6ff')));
  for (const t of [53, 54, 55]) {
    const costs = Object.fromEntries(step(t).locations.map(l => [l.title, l.ids.length]));
    assert.deepEqual(costs, {网络终端: 7, 撤离终端: 5, 'T1 锁箱': 94, 'T2 锁箱': 54, 'T3 锁箱': 21});
  }
});
