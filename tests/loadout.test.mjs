import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadoutRules, encodeLoadout, weaponSlot } from '../source/equipment/loadout-data.mjs';

const read = async file => JSON.parse(await fs.readFile(new URL('../public/' + file, import.meta.url), 'utf8'));
const [gear, english, data, boosts] = await Promise.all([
  'equipment/equipment.json', 'en/equipment/equipment.json', 'equipment/loadout.json', 'flash-boosts/boosts.json',
].map(read));
const cn = loadoutRules(gear, data, boosts, 'cn');
const en = loadoutRules(english, data, boosts, 'en');

test('both editions preserve every implant tier in loadout links and use the corresponding game text', () => {
  const localized = new Map(english.items.map(item => [item.id, item]));
  for (const item of gear.items.filter(item => item.kind === 'implant')) {
    const other = localized.get(item.id);
    assert.equal(other.name, item.en);
    assert.equal(other.effect, item.effectEn);
    const slot = ['头部', '躯干', '腿部', '护盾'].indexOf(item.type);
    const hash = '#loadout=destroyer&implants=' + ','.repeat(slot) + item.id;
    assert.equal(encodeLoadout(cn.decode(hash)), hash);
    assert.equal(encodeLoadout(en.decode(hash)), hash);
  }
});

test('appearance selections follow shell and weapon frame, including separate styles on identical frames', async () => {
  const { build, styles } = await read('equipment/appearances.json');
  assert.equal(build, gear.build);
  assert.equal(styles.length, 145 + 277);
  const rules = loadoutRules(gear, data, boosts, 'cn', styles);
  const other = loadoutRules(english, data, boosts, 'en', styles);
  const base = '#loadout=destroyer&w1=DF4263CA&w2=6F95AD10,600C4B83';
  const hash = base + '&styles=0B9256A5,227879B0,EE39D6F6';
  const plan = rules.decode(hash);
  assert.equal(encodeLoadout(plan), hash);
  assert.deepEqual(other.decode(hash), plan);
  assert.equal(rules.styleFor(plan.shell, plan.shellStyle).title, '伏尔甘的骄傲');
  assert.equal(other.styleFor(plan.shell, plan.shellStyle).title, "Vulcan's Pride");
  assert.deepEqual(plan.weapons[0].mods, []);
  assert.deepEqual(rules.stats(plan), cn.stats(cn.decode(base)));
  assert.deepEqual(rules.equipped(plan), cn.equipped(cn.decode(base)));
  plan.weapons.forEach((slot, i) => assert.deepEqual(rules.panel(slot), cn.panel(cn.decode(base).weapons[i])));
  plan.weapons.reverse();
  assert.ok(encodeLoadout(plan).endsWith('&styles=0B9256A5,EE39D6F6,227879B0'));
  assert.equal(encodeLoadout(rules.decode(base + '&styles=BAD,0B9256A5,CB7BD3A7')), base);
  assert.equal(encodeLoadout(rules.decode(base + '&styles=,,EE39D6F6')), base + '&styles=,,EE39D6F6');
  assert.equal(rules.decode(hash.replace('destroyer', 'thief')).shellStyle, '');
  assert.equal(encodeLoadout(rules.decode('#loadout=destroyer&styles=,227879B0')), '#loadout=destroyer');
  for (const style of styles) {
    assert.ok(!!style.shell !== Number.isInteger(style.frame));
    assert.ok(style.shell ? style.shell === 'rook' || rules.shells.has(style.shell) : gear.frames[style.frame]);
    assert.ok(style.title.every(Boolean) && style.origin.every(Boolean));
    assert.ok(rules.styleFor(style.shell ?? style.frame, style.code));
  }
});

test('the compiled planner resolves through both localized equipment modules', async () => {
  const { setupLoadout } = await import('../public/equipment/loadout.mjs');
  assert.equal(typeof setupLoadout, 'function');
  for (const prefix of ['', 'en/']) {
    const script = await fs.readFile(new URL('../public/' + prefix + 'equipment/equipment.js', import.meta.url), 'utf8');
    assert.match(script, /import \{ setupLoadout \} from '(?:\.|\/equipment)\/loadout\.mjs\?v=[a-f0-9]+'/);
  }
});

test('eight equipped shells have 13 game stats, the bound Thief and equivalent localized keys', async () => {
  assert.equal(cn.shells.size, 8);
  assert.ok(!cn.shells.has('rook'));
  assert.equal(data.attributes.length, 13);
  for (const [edition, column] of [[gear, 0], [english, 1]]) {
    assert.deepEqual(new Set(data.attributes.map(names => names[column])), new Set(edition.items.filter(item =>
      item.kind === 'implant').flatMap(item => Object.keys(item.stats || {}))));
  }
  for (const shell of cn.shells.values()) {
    assert.equal(shell.points.length, 13);
    assert.equal(gear.items.filter(i => i.shell === shell.id).length, 10);
    assert.equal(boosts.filter(i => i.shell?.toLowerCase() === shell.id).length, 2);
    assert.ok(shell.points.every(n => Number.isInteger(n) && n > 0));
    assert.match(shell.image, /^\/item-models\/[A-F0-9]+\.webp$/);
    await fs.access(new URL('../public' + shell.image, import.meta.url));
  }
  assert.equal(cn.stats(cn.decode('#loadout=thief')).find(x => x.name === '掠夺速度').base, 25);
  assert.equal(cn.stats(cn.decode('#loadout=sentinel')).find(x => x.name === '近战伤害').base, 20);
});

test('every compatible single mod reproduces its catalog preview, including in English', () => {
  for (const [rules, edition] of [[cn, gear], [en, english]]) {
    let count = 0;
    for (const item of edition.items.filter(item => item.pools)) {
      assert.ok(data.panels[item.id]);
      const slot = rules.weapon(item.id);
      assert.deepEqual(rules.panel(slot), item.panel);
      for (const [j, key] of item.pools.entries()) {
        for (const id of edition.pools[key]) {
          const mod = rules.index.get(id);
          slot.mods[j] = id;
          assert.equal(rules.weaponQuality(slot).score, [0, 17, 29, 44, 133][Object.keys(edition.colors).indexOf(mod.tier)]);
          assert.deepEqual(rules.panel(slot), { ...item.panel, ...mod.changes?.[item.id] }, item.id + '/' + id);
          count++;
        }
        slot.mods[j] = '';
      }
    }
    assert.equal(count, 2878);
  }
});

test('universal cores and new mod grades travel together without adding conditional bonuses to base stats', () => {
  const hash = '#loadout=destroyer&w1=F0F8B532,,48AF65EC&cores=A57AB18B,DDFE26F5';
  for (const rules of [cn, en]) {
    const plan = rules.decode(hash);
    assert.equal(encodeLoadout(plan), hash);
    assert.deepEqual(rules.stats(plan), rules.stats(rules.decode('#loadout=destroyer')));
    assert.deepEqual(rules.panel(plan.weapons[0]), {
      ...rules.index.get('F0F8B532').panel, ...rules.index.get('48AF65EC').changes.F0F8B532,
    });
  }
});

test('weapon tiers use the equipped gun’s breakpoints internally and expose only the current rating', () => {
  const guns = gear.items.filter(item => item.pools);
  assert.equal(guns.length, 32);
  assert.deepEqual(Object.keys(data.rarity.thresholds).sort(), guns.map(item => item.id).sort());
  for (const gun of guns) {
    const empty = cn.weaponQuality(cn.weapon(gun.id));
    assert.deepEqual(empty, { tier: '标准', score: 0 });
    assert.deepEqual(data.rarity.thresholds[gun.id], {
      1: [17, 29, 44], 3: [34, 58, 88, 138], 4: [46, 72, 117, 177],
    }[gun.pools.length]);
    const best = gun.pools.map(pool => gear.pools[pool].map(id => cn.index.get(id))
      .sort((a, b) => cn.modPoints(b) - cn.modPoints(a))[0].id);
    const top = cn.weaponQuality(cn.weapon(gun.id, best));
    assert.equal(top.tier, gun.id === '9A4D51C9' ? '卓越' : '尊享');
  }
  const blue = cn.weaponQuality(cn.weapon('6F95AD10', ['600C4B83', '5899D3E0']));
  const green = cn.weaponQuality(cn.weapon('202E5843', ['600C4B83', 'DA90E6C5']));
  assert.deepEqual([blue.score, blue.tier, green.score, green.tier], [58, '豪华', 58, '强化']);
});

test('removing, replacing and swapping mods recomputes each copy without changing catalog or shared IDs', () => {
  const hash = '#loadout=destroyer&w1=202E5843,940D5DE2,DA90E6C6,8254A2BB,3CD90533&w2=202E5843,940D5DE2,E975A689';
  const plan = cn.decode(hash);
  const [first, second] = plan.weapons;
  const purple = cn.weaponQuality(first);
  assert.deepEqual(purple, { tier: '卓越', score: 176 });
  assert.deepEqual(plan.weapons.map(slot => en.weaponQuality(slot).tier), ['Superior', 'Prestige']);
  assert.equal(cn.weaponQuality(second).score, 177);
  assert.equal(encodeLoadout(plan), hash);
  second.mods[0] = '';
  assert.equal(cn.weaponQuality(second).tier, '卓越');
  second.mods[1] = 'DA90E6C5';
  assert.equal(cn.weaponQuality(second).tier, '标准');
  assert.deepEqual(cn.weaponQuality(first), purple);
  plan.weapons.reverse();
  const restored = en.decode(encodeLoadout(plan));
  assert.deepEqual(restored.weapons.map(slot => en.weaponQuality(slot).score), [29, 176]);
  assert.equal(cn.index.get(first.id).tier, '基础型');
  assert.equal(cn.weaponQuality(cn.decode('#loadout=destroyer&w1=202E5843,E975A689').weapons[0]).score, 0);
});

test('fixed weapons use complete presets, and special weapons retain their own labels', () => {
  const unique = gear.items.filter(item => item.rarity && item.kind === 'weapon');
  assert.equal(unique.length, 60);
  assert.deepEqual(Object.keys(data.rarity.fixed).sort(), unique.map(item => item.id).sort());
  for (const item of unique) {
    const rating = cn.weaponQuality(cn.weapon(item.id, ['600C4B83']));
    assert.equal(rating.tier, item.rarity);
    assert.ok(rating.score > 0);
  }
  assert.deepEqual(cn.weaponQuality(cn.weapon('BA191C63')), { tier: '卓越', score: 176 });
  assert.deepEqual(en.weaponQuality(en.weapon('B6A84A1E')), { tier: 'Superior', score: 107 });
  for (const id of ['A3DF1228', '01AD1959']) {
    const rating = cn.weaponQuality(cn.weapon(id));
    assert.equal(rating.tier, cn.index.get(id).tier);
    assert.equal(rating.score, undefined);
  }
  assert.equal(cn.weaponQuality(cn.weapon('4CFFAFDC')), null);
});

test('mod previews use the current build for swaps and an empty slot when inspecting installed parts', () => {
  const slot = cn.weapon('6F95AD10', ['', '244177BC', '02C8A91C']);
  const original = structuredClone(slot);
  const active = cn.previewMod(slot, 1, '244177BC');
  assert.equal(active.replacing, false);
  assert.deepEqual(active.changes.find(x => x.name === '后坐力'),
    { name: '后坐力', before: '84.0', after: '60.0', delta: -24 });
  const swap = cn.previewMod(slot, 1, '8E4C08BC');
  assert.equal(swap.replacing, true);
  assert.deepEqual(swap.grades, ['卓越', '尊享']);
  assert.deepEqual(swap.changes.map(x => x.delta), [-0.14, 24, 0.05, -0.5, -3, 9]);
  assert.deepEqual(en.previewMod(slot, 1, '8E4C08BC').changes.map(x => x.delta), swap.changes.map(x => x.delta));
  assert.deepEqual(slot, original);
  for (const slot of [cn.weapon('6F95AD10'), cn.weapon('6F95AD10', ['', '', '02C8A91C'])]) {
    assert.equal(cn.previewMod(slot, 1, '244177BC').replacing, false);
  }
});

test('two guns retain independent compatible mods. Multiple bonuses use curves and presets stay fixed', () => {
  const plan = cn.decode('#loadout=vandal&w1=6F95AD10,,244177BC,02C8A91C&w2=6F95AD10,,8E4C08BC');
  const [first, second] = plan.weapons;
  assert.equal(cn.panel(first).后坐力, '60.0'); // Both separately give 84.0 from 114.0.
  assert.equal(cn.panel(second).后坐力, '114.0');
  assert.equal(cn.panel(second).弹匣, '42');
  assert.equal(cn.panel(first).弹匣, '33');
  const unique = cn.weapon('DF4263CA', ['600C4B83']);
  assert.deepEqual(unique.mods, []);
  assert.equal(cn.panel(unique).弹匣, '48');
  assert.deepEqual(cn.equipped(cn.decode('#loadout=vandal&w1=DF4263CA')).map(i => i.id), ['DF4263CA']);
  assert.equal(gear.items.filter(weaponSlot).length, 94);
});

test('links retain all slots, boost tiers and flat deltas when switching languages', () => {
  const hash = '#loadout=vandal&w1=6F95AD10,600C4B83,8E4C08BC,64E323A6&w2=DF4263CA' +
    '&implants=263F683D,F9CCF4EB,70392146,A0F202E5&cores=EEA159B8,D124CDAD&build=primed-backup:4,thermal-energizer';
  const plan = cn.decode(hash);
  assert.equal(encodeLoadout(plan), hash);
  assert.deepEqual(en.decode(hash), plan);
  assert.deepEqual(cn.stats(plan).map(s => s.total), en.stats(plan).map(s => s.total));
  assert.deepEqual(cn.stats(plan)[0], { name: '耐热性', base: 25, delta: 35, total: 60 });
  assert.equal(cn.stats(plan)[1].delta, -5);
  const next = cn.decode(encodeLoadout({ ...plan, shell: 'triage' }));
  assert.deepEqual(next.cores, ['', 'D124CDAD']);
  assert.deepEqual([...next.boosts], [['primed-backup', 4]]);
  assert.deepEqual(next.weapons, plan.weapons);
  assert.deepEqual(next.implants, plan.implants);
});

test('imports preserve compatible equipment, reject invalid slots and bound flash ranks', () => {
  const hash = '#loadout=destroyer&w1=6F95AD10,02C8A91C&w2=BAD&implants=A0F202E5,,,A0F202E5&cores=D124CDAD,D124CDAD';
  assert.equal(encodeLoadout(cn.decode(hash)), '#loadout=destroyer&w1=6F95AD10&implants=,,,A0F202E5&cores=D124CDAD');
  const { plan, removed } = cn.transfer('#loadout&build=stopping-power,thermal-energizer,primed-backup:99,missing', hash);
  assert.equal(plan.shell, 'sentinel');
  assert.equal(plan.weapons[0].id, '6F95AD10');
  assert.deepEqual(removed.map(i => i.slug), ['thermal-energizer']);
  assert.deepEqual([...plan.boosts], [['stopping-power', 1], ['primed-backup', 4]]);
  const many = boosts.filter(b => !b.shell).map(b => b.slug).join(',');
  assert.equal(cn.decode('#loadout=vandal&build=' + many).boosts.size, 6);
});
