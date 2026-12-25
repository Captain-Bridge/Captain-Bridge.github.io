import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { checkEquipment } from '../tools/check-content.mjs';
import { directoryRows, equipmentDirectory, implantKey, modKey, modLevel, modName, quality } from '../source/equipment/archive-equipment.mjs';

const source = new URL('../source/', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('equipment/equipment.json', source), 'utf8'));
const { items, frames, pools, units, colors } = catalog;
const release = JSON.parse(await readFile(new URL('../tools/equipment-live.json', source), 'utf8'));
const index = new Map(items.map(item => [item.id, item]));

test('weapon series stay contiguous and follow increasing rarity in the directory and related links', () => {
  const { categories, weapons } = equipmentDirectory(items);
  const original = items.filter(i => i.kind === 'weapon');
  assert.deepEqual([...weapons.keys()], [...new Set(original.map(i => i.frame))]);
  assert.equal(weapons.size, 35);
  const ranks = ['基础型', '标准', '强化', '豪华', '卓越', '尊享', '秘藏', '特殊', '弹药受限'];
  const expected = [...weapons.keys()].flatMap(frame => {
    const series = original.filter(i => i.frame === frame);
    const ordered = ranks.flatMap(tier => series.filter(i => quality(i) === tier));
    assert.deepEqual(weapons.get(frame), ordered);
    return ordered;
  });
  assert.deepEqual(categories.get('weapon'), expected);
  assert.equal(expected.length, original.length);
  assert.deepEqual(weapons.get(49).map(i => i.name), ['M77突击步枪', 'M77暴动者', 'M77全向器']);
  assert.deepEqual(weapons.get(81).map(quality), ['基础型', '豪华', '豪华', '卓越', '弹药受限']);
  assert.deepEqual(categories.get('core'), items.filter(i => i.kind === 'core'));
});

test('implant rows group matching grades by name and slot without losing a shareable id', () => {
  const { categories, implants } = equipmentDirectory(items);
  const all = categories.get('implant');
  const rows = directoryRows('implant', all);
  assert.equal(rows.length, 103);
  assert.deepEqual(rows, [...implants.values()]);
  assert.deepEqual(new Set(rows.flat().map(i => i.id)), new Set(items.filter(i => i.kind === 'implant').map(i => i.id)));
  for (const variants of rows) {
    assert.ok(variants.every(i => implantKey(i) === implantKey(variants[0])));
    const grades = variants.map(quality);
    assert.deepEqual(grades, ['标准', '强化', '豪华', '卓越', '尊享'].filter(g => grades.includes(g)));
  }
  const tox = implants.get('头部/毒素注射');
  assert.equal(directoryRows('implant', tox.filter(i => i.tier === '尊享'))[0][0].id, '7ED391CA');
  const filtered = directoryRows('implant', tox.filter(i => i.stats['耐热性'] != null));
  assert.deepEqual(filtered[0].map(quality), ['强化', '豪华', '卓越', '尊享']);
  assert.equal(tox[0].tier, '标准');
  assert.equal(directoryRows('implant', [...tox, { ...tox[0], type: '腿部' }]).length, 2);
});

test('additional implant variants retain their own slot, grade and inventory id', () => {
  const added = release.groups.catalogImplants.ids.map(id => index.get(id));
  assert.equal(added.length, 132);
  assert.ok(added.every(item => item.kind === 'implant' && item.type !== '护盾'));
  const { implants } = equipmentDirectory(items);
  const names = new Set(added.map(implantKey));
  assert.equal(names.size, 44);
  assert.deepEqual(implants.get('头部/明目张胆').map(quality), ['豪华', '卓越', '尊享']);
  assert.deepEqual(implants.get('头部/末班外训').map(quality), ['标准', '强化', '豪华', '卓越', '尊享']);
  assert.deepEqual(implants.get(implantKey(index.get('7FEE01DB'))).map(quality), ['强化', '豪华', '卓越', '尊享']);
});

test('mod rows retain every id, compatible weapon and grade in ascending order', () => {
  const { categories, mods } = equipmentDirectory(items);
  const original = items.filter(i => i.kind === 'mod');
  const all = categories.get('mod');
  const rows = directoryRows('mod', all);
  assert.equal(rows.length, 190);
  assert.equal(rows.filter(row => row.length > 1).length, 95);
  assert.deepEqual(rows, [...mods.values()]);
  assert.deepEqual(rows.flat().map(i => i.id).sort(), original.map(i => i.id).sort());
  assert.deepEqual(rows.map(row => modName(row[0])), [...new Set(original.map(modName))]);
  const poolKeys = item => Object.keys(pools).filter(code => pools[code].includes(item.id));
  for (const variants of rows) {
    const grades = variants.map(quality);
    assert.deepEqual(grades, ['标准', '强化', '豪华', '卓越', '尊享'].filter(g => grades.includes(g)));
    for (const item of variants.slice(1)) {
      assert.deepEqual(poolKeys(item), poolKeys(variants[0]), item.name);
    }
  }
  const hollow = all.filter(i => i.name === '空心子弹');
  assert.deepEqual(directoryRows('mod', hollow).map(row => row.map(i => i.id)), [['5899D3E1', '5899D3E0', '5899D3E3']]);
  assert.deepEqual(directoryRows('mod', hollow.filter(i => i.tier === '豪华')), [[index.get('5899D3E0')]]);
  const varying = rows.filter(row => !modLevel(row[0]) &&
    new Set(row.map(i => Object.keys(i.stats || {}).sort().join())).size > 1);
  assert.equal(varying.length, 17);
  const steady = mods.get(modKey(index.get('34510FAC')));
  assert.deepEqual(steady.map(i => i.stats), [
    { 稳定性: 30 }, { 稳定性: 50, 操控性: 20 }, { 稳定性: 90, 操控性: 45, 移动精准度: 90 },
  ]);
});

test('Roman grades combine only within the matching mod series and preserve optic magnification', () => {
  const { mods, implants } = equipmentDirectory(items);
  const numbered = [...mods.values()].filter(row => modLevel(row[0]));
  assert.deepEqual(numbered.map(row => modName(row[0])), [
    '增容弹匣', '速填弹匣', '分舱弹匣', '顺滑弹匣', '测距仪瞄具1.3x', '瞄具1.4x', '远程瞄准镜',
  ]);
  for (const row of numbered) {
    assert.deepEqual(row.map(modLevel), ['I', 'II', 'III']);
    assert.deepEqual(row.map(quality), ['强化', '豪华', '卓越']);
  }
  const base = index.get('29B6E7A6');
  assert.equal(modKey({ ...base, name: '测距仪瞄具1.3x Ⅲ', en: 'Rangefinder Optic 1.3x III' }), modKey(base));
  assert.notEqual(modKey({ ...base, name: '测距仪瞄具1.4x I' }), modKey(base));
  assert.notEqual(modKey({ ...base, type: '芯片' }), modKey(base));
  assert.equal(modName({ name: 'AI' }), 'AI');
  assert.equal([...implants.values()].filter(row => row[0].type === '护盾').length, 6);
});

test('static builds reject an unreviewed build, an extra record or a leaked reference', () => {
  assert.doesNotThrow(() => checkEquipment(catalog, release));
  assert.throws(() => checkEquipment({ ...catalog, build: 'next' }, release), /reviewed release/);
  assert.throws(() => checkEquipment({ ...catalog, items: [...items, { id: '6DEE2549' }] }, release), /reviewed release/);
  const leaked = { ...catalog, pools: { ...pools, removed: ['5BB8598D'] } };
  assert.throws(() => checkEquipment(leaked, release), /Invalid equipment mod reference/);
  const conflict = { ...release, excluded: { ...release.excluded, conflict: ['57C39911'] } };
  assert.throws(() => checkEquipment(catalog, conflict), /reviewed release/);
});

test('only approved ids for this build are in the public catalog', () => {
  const approved = Object.values(release.groups).flatMap(group => group.ids);
  assert.equal(catalog.build, release.build);
  assert.equal(catalog.checked, release.checked);
  assert.equal(approved.length, new Set(approved).size);
  assert.deepEqual(new Set(approved), new Set(index.keys()));
  assert.ok(!Object.hasOwn(catalog, 'internal'));
  const json = JSON.stringify(catalog);
  for (const id of ['78A232FC', '5A9F5F80', '6DEE2549', '6DEE254A', '6DEE254B', '16A4BB43', '16A4BB40',
    '16A4BB41', '0A7991AB', '0A7991A8', '0A7991A9', '5BB8598D', '02196A3E', '031A9B6D', '24780573',
    ...Object.values(release.fixedEffects).flat(), ...Object.values(release.excluded).flat()]) assert.ok(!json.includes(id), id);
  assert.ok(items.every(i => !('status' in i || 'replacement' in i || 'availability' in i)));
});

test('shields are identified by slot and item id, separately from resistance implants', () => {
  const shields = items.filter(i => i.kind === 'implant' && i.type === '护盾');
  assert.deepEqual(shields.map(i => i.name), ['保护者V1', '保护者V2', '保护者V3', '幽灵护甲', '加固护盾V1', '加固护盾V2']);
  assert.deepEqual(shields.map(i => i.id), release.groups.shields.ids);
  assert.deepEqual(items.filter(i => i.name === '伏特抗性').map(i => i.type), Array(5).fill('头部'));
  assert.deepEqual(items.filter(i => i.type === '近战武器').map(i => i.name), ['多功能匕首']);
});

test('all five Ballistic Resistance tiers retain the torso perk in both languages', () => {
  const ballistic = items.filter(item => item.name === '弹道抗性');
  assert.deepEqual(ballistic.map(i => i.id), ['C0CDC496', 'C0CDC497', 'C0CDC494', 'C0CDC495', 'C0CDC492']);
  for (const item of ballistic) {
    assert.equal(item.type, '躯干');
    assert.equal(item.effect, '减少弹道武器造成的UESC伤害。');
    assert.equal(item.effectEn, 'Reduces incoming UESC damage from ballistic weapons.');
  }
});

test('secondary descriptions and traits follow the exact weapon, mod and tier', () => {
  const limited = items.filter(i => i.tier === '弹药受限');
  assert.equal(limited.length, 5);
  assert.ok(limited.every(i => i.lore && i.lore !== i.effect));
  assert.equal(index.get('4CFFAFDC').lore, '弹道半自动狙击步枪。高伤害，高度自定义。');
  const traits = items.flatMap(i => i.traits || []);
  assert.equal(traits.length, 182);
  for (const { name, effect } of traits) {
    assert.ok(name.trim() && effect.trim());
    assert.doesNotMatch(name + effect, /[\uE000-\uF8FF\uFFFD]/);
  }
  assert.equal(index.get('B29BAD62').traits[0].name, '基础支持');
  assert.equal(index.get('DE2F65A5').traits[0].effect, '同时发射3发以扇形散布的子弹。快速完成三次精准命中可向弹匣返还3发弹药。');
  assert.deepEqual(index.get('4D025B52').traits.map(t => t.owner), ['亡命者枪托', '亡命者枪托']);
  assert.equal(index.get('10C37629').traits, undefined);
  assert.equal(index.get('10C37628').traits[0].name, '矢量弹');
  const barrels = items.filter(i => ['精瞄枪管', '强固枪管', '速射枪管'].includes(i.name));
  assert.equal(barrels.length, 9);
  assert.ok(barrels.every(i => i.type === '枪管'));
  assert.equal(index.get('10C37629').type, '弹膛');
});

test('equipment catalog preserves item identity and signed stat values', () => {
  assert.equal(index.size, items.length);
  const counts = {};
  for (const item of items) {
    counts[item.kind] = (counts[item.kind] || 0) + 1;
    assert.match(item.id, /^[A-F0-9]{8}$/);
    for (const field of ['name', 'en', 'type', 'effect', 'effectEn', 'tier']) {
      assert.ok(item[field]?.trim(), item.id + ' ' + field);
      assert.doesNotMatch(item[field], /[\uE000-\uF8FF\uFFFD]/);
    }
    assert.ok(Number.isInteger(item.credits) && item.credits >= 0);
    assert.ok(Object.values(item.stats || {}).every(Number.isInteger));
  }
  assert.deepEqual(counts, { weapon: 99, implant: 342, core: 90, mod: 375 });
  assert.equal(index.get('6F95AD10').stats['射速'], 50);
  assert.equal(index.get('A4F11D4E').stats['瞄准速度'], -20);
  assert.equal(index.get('5294DA67').shell, 'recon');
  assert.equal(index.get('5294DA67').credits, 3000);
  assert.deepEqual(index.get('4084FE06').count, ['额外充能', '+1 次']);
  assert.equal(items.filter(item => item.kind === 'core' && item.count).length, 10);
  assert.deepEqual(items.find(item => item.name === '幽灵护甲' && item.kind === 'implant').count, ['护盾栏', '+3 栏']);
  const injected = items.filter(item => item.kind === 'implant' && item.name === '毒素注射');
  assert.deepEqual(injected.map(item => item.stats['防火墙']), [15, 25, 35, 45, 50]);
  const conflicts = items.filter(item => item.kind === 'implant' && !item.stats);
  assert.equal(conflicts.length, 9);
  assert.deepEqual(new Set(conflicts.map(i => i.name)), new Set(['群体控制', '出手如电', '杀意助兴', '夺命之手', '增幅完成']));
  assert.ok(conflicts.every(item => item.note.includes('等级')));
});

test('all preset, pool and preview links resolve within the released catalog', () => {
  const used = new Set();
  const modelIds = new Set();
  const linked = new Set();
  for (const item of items.filter(entry => entry.kind === 'weapon')) {
    assert.ok(frames[item.frame]);
    modelIds.add(String(item.frame));
    assert.ok(!((item.preset || item.builtIn) && item.pools));
    for (const code of item.pools || []) {
      assert.ok(pools[code]?.length);
      used.add(code);
      for (const id of pools[code]) {
        assert.equal(index.get(id)?.kind, 'mod');
        linked.add(id);
      }
    }
    for (const id of item.preset || []) assert.equal(index.get(id)?.kind, 'mod');
  }
  assert.deepEqual(used, new Set(Object.keys(pools)));
  assert.deepEqual(modelIds, new Set(Object.keys(frames)));
  assert.deepEqual(linked, new Set(items.filter(i => i.kind === 'mod').map(i => i.id)));
  assert.equal(index.get('DF4263CA').preset.length, 3);
  assert.equal(index.get('DF4263CA').frame, index.get('6F95AD10').frame);
  assert.equal(items.filter(item => item.name === '偏锋LS' && item.kind === 'weapon').length, 2);
});

test('all equipment icons, shell marks and series illustrations exist with exact filename case', async () => {
  const sprites = new Set(await readdir(new URL('equipment/icons/', source)));
  const marks = new Set(await readdir(new URL('marathon-lore/assets/images/icons/', source)));
  const models = new URL('equipment/models/', source);
  const images = new Set(await readdir(models));
  assert.deepEqual(new Set(items.filter(i => i.icon).map(i => i.icon + '.webp')), sprites);
  for (const item of items) {
    if (!item.icon) assert.ok(marks.has((item.shell || 'weapon') + '.svg'));
  }
  const expected = new Set();
  for (const { model } of Object.values(frames)) {
    assert.match(model, /^[A-F0-9]{8}$/);
    for (const suffix of ['.webp', '-small.webp']) {
      const file = model + suffix;
      expected.add(file);
      const bytes = await readFile(new URL(file, models));
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
      assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
    }
  }
  assert.equal(expected.size, 70);
  assert.deepEqual(images, expected);
});

test('long model previews and thumbnails retain the assembled silhouette', async () => {
  // 商店视角下带完整默认枪管的 BR33、远征和边界。漏装部件时 WebP 仍能正常解码。
  for (const [id, ratio] of [[52, 2.51], [81, 2.98], [82, 2.85]]) {
    const { name, model } = frames[id];
    for (const suffix of ['.webp', '-small.webp']) {
      const image = await readFile(new URL(`equipment/models/${model}${suffix}`, source));
      assert.equal(image.toString('ascii', 12, 16), 'VP8X');
      const width = image.readUIntLE(24, 3) + 1;
      const height = image.readUIntLE(27, 3) + 1;
      assert.ok(Math.abs(width / height - ratio) < 0.06, `${name} ${width}×${height}`);
    }
  }
});

test('weapon inspection values use display units, model curves and all fixed mods', () => {
  const weapons = items.filter(i => i.kind === 'weapon' && i.panel);
  assert.equal(weapons.length, 98);
  assert.equal(weapons.reduce((n, i) => n + Object.keys(i.panel).length, 0), 1625);
  assert.equal(weapons.filter(i => i.missing).length, 8);
  for (const item of weapons) {
    for (const [key, value] of Object.entries(item.panel)) {
      assert.ok(Object.hasOwn(units, key));
      assert.match(value, /^-?\d+(\.\d+)?$/, item.id + ' ' + key);
    }
    for (const key of item.missing || []) assert.ok(!Object.hasOwn(item.panel, key));
  }
  assert.equal(units['射速'], 'RPM');
  assert.equal(units['射程'], '米');
  assert.equal(units['填装速度'], '秒');
  const base = index.get('6F95AD10').panel;
  assert.deepEqual([base['伤害'], base['精准伤害'], base['射速'], base['弹匣'], base['射程'], base['填装速度']],
    ['15.0', '1.35', '450', '24', '46', '2.60']);
  assert.equal(index.get('DF4263CA').panel['射速'], '514');
  assert.equal(index.get('DF4263CA').panel['弹匣'], '48');
  assert.equal(index.get('D2E6F970').panel['弹匣'], '33');
  assert.equal(index.get('01AD1959').panel['射速'], '72');
  assert.equal(index.get('9A4D51C9').panel['伏特消耗'], '1.55');
  assert.equal(index.get('B6A84A1E').panel['伏特消耗'], '1.05');
  assert.equal(weapons.find(i => i.en === 'WSTR Combat Shotgun').panel['火力'], '110');
});

test('unique editions, rarity colors and availability follow item ids, including same-name editions', () => {
  const unique = items.filter(x => x.tier === '独特武器');
  assert.equal(unique.length, 60);
  const distribution = list => ['豪华', '卓越', '尊享'].map(g => list.filter(i => i.rarity === g).length);
  assert.deepEqual(distribution(unique), [31, 13, 16]);
  assert.deepEqual(distribution(release.groups.uniqueOriginal.ids.map(id => index.get(id))), [11, 1, 7]);
  assert.deepEqual(distribution(release.groups.uniqueSymbiosis.ids.map(id => index.get(id))), [20, 12, 9]);
  assert.deepEqual(['豪华', '卓越', '尊享'].map(g => colors[g]), ['#009bff', '#8d40ff', '#ffa82c']);
  assert.equal(index.get('DF4263CA').rarity, '尊享');
  assert.equal(index.get('D2E6F970').rarity, '豪华');
  assert.equal(index.get('0C8FF593').rarity, '卓越');
  assert.equal(index.get('9D8BD696').rarity, '豪华'); // 58 分，刚好达到本组蓝色门槛。
  assert.equal(index.get('396129B9').rarity, '豪华'); // 116 分，距紫色差 1 分。
  assert.equal(index.get('BA191C63').rarity, '卓越'); // 176 分，距金色差 1 分。
  assert.equal(index.get('B6A84A1E').rarity, '卓越');
  assert.equal(index.get('4CFFAFDC').mode, '团队死斗');
  assert.equal(quality(index.get('4CFFAFDC')), '弹药受限');
  assert.deepEqual(items.filter(x => x.mode === '团队死斗').map(i => i.id), release.groups.deathmatch.ids);
  assert.ok(!index.get('BA191C63').mode);
  assert.equal(index.get('9349575F').en, 'V85 Circuit Breaker');
  assert.equal(index.get('D96E0003').en, 'BRRT SMG');
});

test('each chip has one released grade, with weapon-exclusive effects kept inline', () => {
  const chips = items.filter(i => i.type === '芯片');
  assert.equal(chips.length, 60);
  assert.equal(new Set(chips.map(i => i.name)).size, chips.length);
  assert.equal(new Set(chips.map(i => i.en)).size, chips.length);
  assert.deepEqual(chips.filter(i => i.name === '后台进程').map(i => [i.id, i.tier]), [['A4E12C47', '标准']]);
  assert.deepEqual(chips.filter(i => i.tier === '卓越' && ['惩戒', '圣约', '飓风'].includes(i.name)).map(i => i.id),
    ['49D81647', 'F04CD72A', '0A00B80A']);
  assert.ok(!chips.some(i => i.name === '堆叠溢出'));
  assert.deepEqual(items.filter(i => i.builtIn?.flat().some(([name]) => name === '堆叠溢出')).map(i => i.id),
    ['758D5CC3']);
  assert.equal(index.get('C69B9C85').tier, '卓越');
  assert.equal(index.get('9F62D6DB').tier, '强化');
  assert.ok(items.every(i => !i.builtIn || i.kind === 'weapon'));
  const effects = items.flatMap(i => i.builtIn || []);
  assert.equal(effects.filter(part => part.length === 2).length, 9);
  assert.deepEqual(index.get('F000AA5F').builtIn[0].map(([name]) => name), ['群体指令', '毒素复制器']);
  assert.equal(index.get('B6A84A1E').builtIn.length, 3);
});

test('catalog coverage preserves individual grades, matching sockets and named fixed effects', () => {
  const { implants, mods } = equipmentDirectory(items);
  const { catalogImplantTiers, catalogMods } = release.groups;
  const additions = catalogImplantTiers.ids.map(id => index.get(id));
  assert.equal(additions.length, 34);
  assert.equal(new Set(additions.map(implantKey)).size, 25);
  for (const item of additions) {
    assert.ok(implants.get(implantKey(item)).some(other => !catalogImplantTiers.ids.includes(other.id)));
  }
  assert.equal(items.filter(i => i.kind === 'core' && !i.shell).length, 10);
  assert.equal(catalogMods.ids.length, 33);
  assert.equal(catalogMods.ids.flatMap(id => Object.keys(index.get(id).changes)).length, 84);
  for (const [code, guns] of [['990CC06A', ['F0F8B532']], ['48AF65EE', ['F0F8B532']], ['98F12523', ['B80D4230', 'F0FEC680']]]) {
    const series = mods.get(modKey(index.get(code)));
    assert.deepEqual(series.map(quality), ['强化', '豪华', '卓越']);
    for (const grade of series) assert.deepEqual(Object.keys(grade.changes).sort(), guns);
  }
  assert.equal(index.get('98F12523').changes.B80D4230['后坐力'], '41.0');
  for (const [gun, ids] of Object.entries(release.fixedEffects)) {
    assert.equal(index.get(gun).builtIn.length, ids.length);
  }
  assert.equal(index.get('E715B87C').builtIn[0][0][0], '决斗者镜片');
  assert.equal(index.get('E715B87C').traits[0].name, '热能瞄准镜');
  assert.equal(index.get('1A9653DE').traits[0].owner, '鼓式弹匣');
  for (const variant of ['BA191C63', '4CFFAFDC']) {
    assert.ok(index.get(variant).builtIn.flat().some(([name]) => name === '冷峻警戒瞄准镜'));
  }
});

test('single-mod previews only report changed panel values on linked models', () => {
  const mods = items.filter(i => i.changes);
  assert.equal(mods.length, 324);
  let combinations = 0;
  for (const mod of mods) {
    assert.equal(mod.kind, 'mod');
    for (const [code, changes] of Object.entries(mod.changes)) {
      const base = index.get(code);
      assert.ok(base.pools.some(key => pools[key].includes(mod.id)));
      assert.ok(Object.keys(changes).length);
      for (const [key, value] of Object.entries(changes)) {
        assert.ok(Object.hasOwn(base.panel, key));
        assert.notEqual(value, base.panel[key]);
      }
      combinations++;
    }
  }
  assert.equal(combinations, 1268);
  assert.equal(index.get('A4F11D4E').changes.B29BAD62['射程'], '120');
  assert.equal(index.get('A4F11D4E').changes.B29BAD61['射程'], '66');
});

test('equipment copy uses the in-game terminology consistently', async () => {
  for (const file of ['README.md', 'index.html', 'equipment.js', 'equipment.css', 'equipment.json']) {
    const text = await readFile(new URL('equipment/' + file, source), 'utf8');
    assert.ok(!/客户端|改装型|旧版芯片|实装待确认|预装版本|未命名预装项|狼牙棒|砍刀|伏特抗性V[123]/.test(text), file);
  }
});
