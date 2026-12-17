import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const read = path => fs.readFile(new URL('../' + path, import.meta.url), 'utf8');
const { build, factions, materials, rewardImages } = JSON.parse(await read('source/factions/data.json'));
const all = factions.flatMap(f => f.nodes);

test('faction tabs reuse the encyclopedia emblems and the tree publishes its artwork', async () => {
  const { sections } = JSON.parse(await read('source/marathon-lore/content/modules/force.json'));
  assert.deepEqual(factions.map(f => f.icon), ['cyac', 'nv', 'terex', 'mida', 'arrchne', 'sekiguchi']
    .map(name => '/marathon-lore/assets/images/icons/' + name + '.svg'));
  for (const faction of factions) {
    assert.equal(faction.icon, sections.find(section => section.title === faction.name).icon);
    assert.ok((await read('public' + faction.icon)).includes('<svg'));
  }
  await fs.access(new URL('../public/factions/capstone.webp', import.meta.url));
  const icons = new Set(all.filter(node => node.icon).map(node => node.icon.split('/').at(-1)));
  assert.deepEqual(new Set(await fs.readdir(new URL('../public/factions/icons/', import.meta.url))), icons);
});

async function assertRender(file) {
  const image = await fs.readFile(new URL('../public' + file, import.meta.url));
  assert.deepEqual(image, await fs.readFile(new URL('../source' + file, import.meta.url)), file);
  assert.equal(image.toString('ascii', 8, 16), 'WEBPVP8L', file);
  assert.equal(image[20], 0x2f, file);
  // VP8L stores width-1, height-1 and the alpha flag in a single word.
  const header = image.readUInt32LE(21);
  assert.equal((header & 0x3fff) + 1, 128, file);
  assert.equal(((header >>> 14) & 0x3fff) + 1, 128, file);
  assert.ok(header & (1 << 28), file);
}

test('all faction costs use the published transparent 128px model renders', async () => {
  const costs = new Set(all.flatMap(n => n.levels.flatMap(l => (l.costs || []).map(c => c.name))));
  assert.equal(costs.size, 33);
  assert.deepEqual(new Set(Object.keys(materials)), costs);
  const published = [...new Set(Object.values(materials))];
  assert.equal(published.length, 26);
  for (const file of published) {
    assert.match(file, /^\/factions\/data\/[0-9A-F]{8}\.webp$/);
    await assertRender(file);
  }
  assert.deepEqual(new Set(await fs.readdir(new URL('../public/factions/data/', import.meta.url))),
    new Set(published.map(url => url.split('/').at(-1))));
});

test('only the seven matching material pairs share their rendered icon', () => {
  for (const [a, b] of [
    ['活性化合物', '易爆化合物'], ['皮肤化学包', '神经药剂包'], ['分形回路', '悖论回路'],
    ['无人机树脂', '生物质树脂'], ['火卫二金属棒', '天仓金属棒'], ['改造线缆', '异常线缆'],
    ['无人机节点', '生物质节点'],
  ]) {
    assert.ok(materials[a], a);
    assert.equal(materials[a], materials[b], b);
  }
  for (const [name, id, occurrences] of [
    ['信用点', 'A5997E86', 294],
    ['外壳ID', '7CF7C6E9', 12],
    ['UESC回声发射器', '6CC11BC1', 6],
    ['皮肤化学包', 'B3F488D3', 17],
  ]) {
    const path = '/factions/data/' + id + '.webp';
    assert.equal(materials[name], path);
    const uses = all.flatMap(node => node.levels).filter(level => level.costs?.some(item => item.name === name));
    assert.equal(uses.length, occurrences);
  }
});

test('all unlock items use their render or the corresponding equipment series, including pool rewards', async () => {
  const rewards = all.flatMap(n => n.levels.flatMap(l => l.rewards || []));
  const items = rewards.filter(r => r.id);
  const bonuses = rewards.filter(r => !r.id);
  assert.equal(items.length, 316);
  assert.equal(bonuses.length, 48);
  assert.ok(bonuses.every(bonus => bonus.value && !bonus.tier));
  assert.equal(new Set(items.map(item => item.name)).size, 94);
  assert.equal(Object.keys(rewardImages).length, 119);
  assert.deepEqual(new Set(Object.keys(rewardImages)), new Set(items.map(item => item.id)));
  assert.deepEqual(JSON.parse(await read('public/factions/data.json')).rewardImages, rewardImages);
  const catalog = JSON.parse(await read('source/equipment/equipment.json'));
  assert.equal(catalog.build, build);
  const weapons = catalog.items.filter(item => item.kind === 'weapon');
  const models = new Set(), renders = new Set();
  let uses = 0;
  for (const item of items) {
    const file = rewardImages[item.id];
    const weapon = weapons.find(w => w.id === item.id) || weapons.find(w => w.name === item.name);
    if (weapon) {
      assert.equal(item.name, weapon.name);
      assert.equal(file, '/equipment/models/' + catalog.frames[weapon.frame].model + '-small.webp');
      models.add(file);
      uses++;
    } else {
      assert.match(file, /^\/factions\/rewards\/[0-9A-F]{8}\.webp$/);
      renders.add(file);
    }
  }
  assert.equal(uses, 55);
  assert.equal(models.size, 16);
  for (const file of models) await fs.access(new URL('../public' + file, import.meta.url));
  assert.equal(renders.size, 68);
  for (const file of renders) await assertRender(file);
  assert.deepEqual(new Set(await fs.readdir(new URL('../public/factions/rewards/', import.meta.url))),
    new Set([...renders].map(url => url.split('/').at(-1))));
  const image = name => rewardImages[items.find(item => item.name === name).id];
  assert.equal(image('随机强化钥匙'), image('随机尊享钥匙'));
  assert.notEqual(image('修补包'), image('高级修补包'));
  assert.notEqual(image('冰雹风暴'), image('伏特汲取'));
  assert.notEqual(image('爆炸和近战抗性'), image('快肌纤维'));
});

test('NuCaloric key override agrees with the in-game fourth-tier screen', () => {
  const key = factions.find(f => f.id === 'nv').nodes.find(n => n.id === '187387ED');
  assert.deepEqual([key.kind, key.row, key.col, key.type], ['override', 1, 5, '纽卡洛里配装']);
  const tier = key.levels[3];
  assert.deepEqual([tier.title, tier.vip, tier.rank], ['钥匙覆盖', true, 9]);
  assert.deepEqual(tier.costs.map(c => [c.name, c.count]), [['信用点', 10000], ['外壳ID', 10]]);
});

test('the faction release contains only the current six trees and their reachable upgrades', () => {
  assert.equal(build, '27320986');
  assert.deepEqual(factions.map(f => f.name), ['赛博艾克米', '纽卡洛里', '特莱克斯', '米达', '阿拉克尼', '关口']);
  assert.equal(new Set(all.map(n => n.id)).size, 137);
  assert.equal(all.length, 137);
  assert.equal(all.filter(n => n.kind === 'permanent').length, 53);
  assert.equal(all.flatMap(n => n.parents || []).length, 45);
  assert.equal(all.flatMap(n => n.levels).length, 336);
  for (const faction of factions) {
    const { nodes } = faction;
    const ids = new Map(nodes.map(n => [n.id, n]));
    const slots = new Set();
    function visit(node, ancestors) {
      assert.ok(node && !ancestors.includes(node.id), faction.id + ' invalid prerequisite');
      for (const id of node.parents) visit(ids.get(id), [...ancestors, node.id]);
    }
    for (const node of nodes.filter(n => n.kind !== 'capstone')) {
      assert.match(node.icon, /^\/factions\/icons\/[0-9A-F]{8}\.webp$/);
      assert.ok(node.row >= 0 && node.row < 4 && node.col >= 0 && node.col < 6);
      const slot = node.row * 6 + node.col;
      assert.ok(!slots.has(slot));
      slots.add(slot);
      visit(node, []);
      for (const id of node.parents) {
        const parent = ids.get(id);
        assert.ok(parent.row === node.row && Math.abs(parent.col - node.col) === 1 ||
          parent.col === node.col && node.row > parent.row);
      }
    }
    const peaks = nodes.filter(n => n.kind === 'capstone');
    assert.deepEqual(peaks.map(n => n.order), [1,2,3,4,5,6]);
    assert.equal(nodes.filter(n => n.kind === 'override').length, 8);
    const permanent = nodes.filter(n => n.kind === 'permanent').flatMap(n => n.levels);
    assert.equal(peaks.at(-1).levels[0].required, permanent.filter(l => !l.finalCapstone).length);
  }
});

test('all faction tiers have localized effects, rewards, and consistent costs or thresholds', () => {
  for (const node of all) {
    assert.ok(node.levels.length);
    for (const level of node.levels) {
      assert.ok(level.title && level.summary);
      assert.doesNotMatch(level.summary, /：\/$|[\uE000-\uF8FF]/u);
      for (const reward of level.rewards || []) {
        assert.ok(reward.name && (reward.tier || reward.value));
        if (reward.value) assert.match(reward.value, /^\+\d/);
        if ('count' in reward) assert.ok(reward.count > 0);
      }
      if (node.kind === 'capstone') {
        assert.ok(level.required > 0 && !level.costs && !level.rank);
      } else {
        assert.ok(level.rank >= 1 && level.rank <= 30 && level.costs.length);
        assert.equal(Boolean(level.vip), Boolean(level.finalCapstone));
        for (const item of level.costs) {
          assert.ok(item.name && item.tier && Number.isInteger(item.count) && item.count > 0);
          if (item.discounted) {
            assert.equal(level.title, '弹药覆盖');
            assert.equal(item.discounted, item.count * .75);
          }
        }
      }
    }
  }
  const expansion = all.find(n => n.id === 'A25B9120');
  assert.deepEqual(expansion.levels.map(l => l.rank), [8,14,18,24,30]);
  assert.equal(expansion.levels[0].costs[0].count, 4000);
  assert.deepEqual(all.find(n => n.id === '9D6A904F').parents, ['4C7AB3F3','DB1EF4AB']);
  for (const faction of factions) {
    const peaks = faction.nodes.filter(n => n.kind === 'capstone');
    assert.deepEqual([peaks[2],peaks[4]].map(n => n.levels[0].rewards[0].value), ['+20%', '+30%']);
  }
});

test('factions are reachable in the build without the old hand-written trees or unused backgrounds', async () => {
  assert.match(await read('public/index.html'), /class="node-link"[^>]*href="\/factions\/"[^>]*>[\s\S]*?<strong>阵营升级<\/strong>/);
  assert.match(await read('public/factions/index.html'), /href="\/factions\/" class="is-current"/);
  assert.deepEqual(JSON.parse(await read('public/factions/data.json')).factions, factions);
  for (const path of ['factions/factions/cyac.json', 'factions/data/background/cyac_bg.webp', 'map/tiles/perimeter/full.webp']) {
    await assert.rejects(read('public/' + path), { code: 'ENOENT' });
  }
});
