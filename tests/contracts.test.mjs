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

test('contract pools keep faction identities, assignments and standard levels separate', async () => {
  const tree = await read('source/factions/data.json');
  assert.equal(dataset.build, String(tree.build));
  assert.deepEqual(factions.map(f => [f.id, f.icon]), tree.factions.map(f => [f.id, f.icon]));
  assert.deepEqual(factions.map(f => f.agent), ['ONI', '盖乌斯', '伏尔甘', '甘特里', '查特', '诺娜']);
  const logs = contracts.filter(c => c.log).map(c => c.log);
  assert.equal(logs.length, 53);
  for (const link of [...logs, ...factions.map(f => f.contact)]) await fs.access(path('public' + link + 'index.html'));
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
    if (a.text.includes('DCON')) assert.ok(a.locations.some(l => l.type === 'delivery'));
    for (const group of a.locations || []) {
      assert.ok(group.ids.length);
      if (a.suggested || a.zones) assert.ok((a.suggested || a.zones).includes(group.zone));
      for (const id of group.ids) {
        const p = maps[group.zone].points[id];
        assert.ok(p, group.zone + id);
        if (group.type === 'object') assert.equal(p.name, a.text);
        if (group.type === 'delivery') assert.equal(p.name, 'DCON');
        names.delete(group.zone + id);
      }
    }
  }
  assert.equal(names.size, 0);
  assert.equal(tasks.filter(o => o.locations?.some(l => l.type === 'object')).length, 171);
  assert.equal(tasks.filter(o => o.locations).length, 492);
  assert.deepEqual(project('perimeter', [[0,0], [10,10]], [1,2]), [.9,.2]);
  assert.deepEqual(project('cryo-archive', [[0,0], [10,10]], [1,2]), [.8,.9]);
});

test('pickup, use, sample collection and delivery point to the correct stages', () => {
  const ids = t => step(t).locations[0].ids.map(id => id.split('-').slice(2).join('-'));
  for (const [a, b] of [[714,715], [836,837], [842,843], [860,861], [874,875], [963,964]]) {
    assert.ok(!ids(a).some(id => ids(b).includes(id)));
  }
  assert.deepEqual([1995, 1996, 1997, 708, 709, 968, 969].map(t => ids(t).length), [1,3,1,2,2,6,6]);
  assert.deepEqual(step(759).locations.map(g => [g.type, g.ids.length]), [['object',1], ['delivery',4]]);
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
