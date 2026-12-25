"""Offline audit of active boosts, implants and cores for Steam build 27320986."""
import argparse
import importlib
import json
import re
import struct
from collections import Counter
from functools import lru_cache
from pathlib import Path
from types import SimpleNamespace

from contract_tables import BUILD, SOURCE, Snapshot, check, h, localized, q, rows, tag, u

eq = importlib.import_module('export-equipment')


def number(data, offset):
    return round(struct.unpack_from('<f', data, offset)[0], 6)


def positions(data, schema):
    pattern = struct.pack('<I', 0x80800000 + schema)
    return [m.start() for m in re.finditer(re.escape(pattern), data) if m.start() % 4 == 0]


def tables(dump):
    for file in sorted(dump.glob('w64_sr_sandbox_*.tbl')):
        buf = file.read_bytes()
        i = 0
        while i < len(buf):
            code, kind, length = struct.unpack_from('<III', buf, i)
            i += 12
            check(i + length <= len(buf), file)
            if kind in (0x80804D45, 0x8080BAAD, 0x8080BADB):
                yield f'{code:08X}', (kind, buf[i:i + length])
            i += length


class Game:
    def __init__(self, root, dump):
        self.inv = inv = Snapshot(root / 'inv')
        self.geo = Snapshot(root / 'geo')
        self.locale = inv('80A84123')
        self.perks = inv('80A8412C')
        self.abilities = inv('80A8412E')
        self.levels = inv('80A84223')
        self.labels = inv('80A8416A')
        self.configs = inv('80A8420D')
        self.index = {tag(self.labels, 48 + 32*i): 48 + 32*i for i in range(u(self.labels, 8))}
        stat = inv('80A84139')
        self.dump = SimpleNamespace(levels=self.levels, stats=[
            self.text(stat, p+4) for p in rows(stat, 8, 48, 0x6E54)])
        self.handles = {int(s, 16): k for s, k in
                        (line.split() for line in (dump / 'hash.tsv').read_text().splitlines())}
        mapping = inv('80A86000')
        self.assets = {tag(mapping, j): self.handles.get(q(mapping, j+16))
                       for j in rows(mapping, 8, 24, 0xA7C9)}
        self.effects = dict(tables(dump))

    @lru_cache(None)
    def strings(self, pack, language):
        handle = q(self.locale, 64 + pack * 24)
        src = self.inv if handle in self.inv.handles else self.geo
        table = src(src.handles[handle])
        return localized(table, src(tag(table, language)))

    def text(self, data, pos, language=60):
        if u(data, pos) == 65535:
            return ''
        return eq.clean(self.strings(u(data, pos), language).get(u(data, pos+4), ''))

    def children(self, asset):
        schema, data = self.effects[asset]
        check(schema == 0x8080BAAD, asset)
        return [tag(data, p) for p in rows(data, 8, 12, 0xBAA2)]

    def components(self, data):
        for i in range(0, len(data)-7, 4):
            key = self.handles.get(q(data, i))
            if key in self.effects and self.effects[key][0] == 0x8080BAAD:
                yield from self.children(key)

    def audit(self, code, item):
        p = self.index[code]
        check(tag(self.configs, p+16) == code, code)
        ui = self.inv(tag(self.labels, p+16))
        cfg = self.inv(tag(self.configs, p+32))
        name = self.text(ui, 196)
        info = dict(id=code, name=name, config=tag(self.configs, p+32), kind=item.get('kind', 'boost'))
        refs = eq.perk_rows(cfg)
        attrs = eq.attributes(cfg)
        if info['kind'] == 'boost':
            text = self.text(ui, 224)
            for lang, column in [(60, 'cn'), (56, 'tw'), (24, 'en')]:
                description = self.text(ui, 224, lang)
                check(self.text(ui, 196, lang) == item['name'][column], code)
                check(re.sub(r'\s', '', item['effect'][column]) in re.sub(r'\s', '', description),
                      f'{name} {column} description')
                stats = [[float(x) for x in values.split('/')]
                         for values in re.findall(r'\[([\d./]+)', description)]
                check(stats == [s['values'] for s in item['stats']], f'{name} {column} {stats}')
            info['stats'] = stats
            info['description'] = text
        else:
            check(name == item['name'] and self.text(ui, 196, 24) == item['en'], name)
            source, pos = ui, 224
            if not self.text(source, pos):
                r, = [r for r in refs if self.text(self.perks, r+8) == name]
                source, pos = self.perks, r+16
            check(self.text(source, pos) == item['effect'] and self.text(source, pos, 24) == item['effectEn'], name)
            check(eq.effect_count(item['effect']) == item.get('count'), name + ' count')
            check(round(number(cfg, 164 + q(cfg, 160))) == item['credits'], name + ' credits')
            tiers = {1015: '标准', 1014: '强化', 1010: '豪华', 1016: '卓越', 1013: '尊享'}
            tier_name, = [tiers[t] for j in eq.arrays(cfg, 0x8080B189, 2) if (t := h(cfg, j)) in tiers]
            check(tier_name == item['tier'], code)
            info['tier'] = tier_name
            for off in eq.arrays(cfg, 0x808092B4, 8):
                group, tier = struct.unpack_from('<HH', cfg, off)
                bonus = eq.Dump.adjustments(self.dump, group, tier)
                if bonus is None:
                    check(group == 32 and tier in (4, 5) and item.get('note'), name)
                    info['ambiguousRank'] = tier
                else:
                    check(not attrs.keys() & bonus.keys(), code)
                    attrs.update(bonus)
                if item['kind'] == 'core':
                    lv = self.levels
                    rank, = [r for r in rows(lv, 56+88*group, 112, 0x9159) if u(lv, r+4) == tier]
                    refs.extend(48+40*u(lv, j) for j in rows(lv, rank+32, 4, 0x96CC))
                    for j in rows(lv, rank+64, 8, 0x921C):
                        ability = self.assets[tag(self.abilities, 52+48*u(lv, j))]
                        flag = lv[j+4:j+8]
                        check(any(flag in self.effects.get(k, (0, b''))[1] for k in self.children(ability)), code)
                        info['abilityFlag'] = [ability, tag(lv, j+4)]
                    for j in rows(lv, rank+96, 8, 0x679C):
                        check(number(lv, j+4) == 1, name + ' flag')
                        info['modifierFlag'] = tag(lv, j)
            info['stats'] = eq.Dump.values(self.dump, attrs)
            check(info['stats'] == item.get('stats', {}), f'{code} {info["stats"]}')
        if refs:
            for ref in refs:
                asset = tag(self.perks, ref+4)
                if asset == '811C9DC5':
                    # 这两个特性有文本和分级属性，但没有指向独立的效果资源。
                    check(info['kind'] == 'implant' and name in ('标记+', '援助之手')
                          and asset not in self.assets, code)
                    continue
                key = self.assets[asset]
                kind, data = self.effects[key]
                check(kind == 0x80804D45, code)
                info.setdefault('resources', []).append(key)
                info.setdefault('values', {}).update(resolve(self, name, data, info))
        else:
            check(info.get('modifierFlag') or info.get('abilityFlag') or 49 in attrs, code)
        return info


# 仅在已确认效果语义的物品上解读字段。路径、类型、单位或数值变化时停止导出。
# 4113 的玩家和武器属性修正是点数，不能等同于百分比。
BUFFS = {
    '冰雹风暴': [(k, dict(duration=16, stackHandling=10)) for k in ('27BF', '2DCD', '2B1A', '2AF8')],
    '熔毁': [('403F', dict(radius=2))],
    '固化打击': [('5986', dict(radius=6.2))],
    '信息溢出': [('2C6D', dict(radius=30))],
    '冲击波技巧': [('35EB', dict(radius=8))],
    '动量活塞': [('2C81', dict(duration=3, melee=50))],
    '能量库': [('2F2E', dict(radius=12))],
    '将杀': [('281C', dict(radius=25)), ('32B5', dict(duration=15, agility=50, heat=50, handling=50))],
    '神经稳定剂': [('36F4', dict(duration=10, accuracy=15))],
    '超频冷却': [('3042', dict(heat=25))],
    '逻辑炸弹': [('2D2D', dict(radius=8))],
    '隐秘恢复': [('2BC2', dict(repair=50))],
    '免疫反应': [('27A1', dict(duration=12, melee=35)), ('2614', dict(duration=12, repair=35))],
    '能量采集': [('2D3A', dict(duration=20, agility=20, heat=20, repair=20))],
    '动力核': [('2BB2', dict(stackAgility=15, stackHeat=15))],
    '超速': [('2FD7', dict(duration=5))],
    '快肌纤维': [('2BD4', dict(duration=5, agility=50))],
    '风险与回报': [('2BFB', dict(agility=50))],
    '重振风范': [('33A3', dict(agility=40, ready=40))],
    '权衡之道': [('2677', dict(stackDefence=5))],
    '狂热矩阵': [('2E5D', dict(agility=25))],
    '俯冲轰炸': [('339A/4824', dict(duration=15, agility=35))],
    '机动规避': [('2761', dict(radius=15)), ('2761/6D57', dict(duration=10, heat=30))],
    '卧倒掩护': [('283D', dict(duration=8, repair=30))],
    '出手如电': [('267F', dict(loot=40))],
    '再入杀阵': [('2AEC', dict(duration=8, weapon=50))],
    '救援斗篷': [('2C88', dict(radius=2))],
    '失窃情报': [('378D', dict(radius=16))],
    '群体免疫': [('27D1', dict(radius=15)), ('27D1/3FD5', dict(duration=15, stackDefence=10))],
    '搏击俱乐部': [('2665', dict(radius=15)), ('2665/4095', dict(duration=12, stackMelee=5))],
    '溅射防护': [('2DAF', dict(duration=12, agility=35))],
    '接种套组': [('33EE', dict(heat=10, agility=10, loot=10, melee=10, repair=10))],
    '连锁反应': [('39D5', dict(radius=8))],
    '全新安装': [('27BC', dict(duration=20, heat=50, agility=50))],
    '丰收时刻': [('35F9', dict(duration=30, loot=50))],
    '雪球效应': [('2C8A', dict(stackAgility=1))],
    '溢流恢复': [('0C18', dict(duration=60, hardware=100)), ('2FDA', dict(duration=60, firewall=100))],
    '玻璃炮': [('3568', dict(duration=5))],
    '逃避反应': [('2F30', dict(heat=40))],
    '群体净化': [('3794', dict(radius=12))],
    '迅捷装填': [('27AD', dict(weapon=35))],
    '密耳弥冬': [('2E3C', dict(duration=6, melee=50))],
    '影袭': [('2E0C', dict(melee=100))],
    '纤甲': [('2E46', dict(agility=50, ready=50))],
    '喘息空间': [('27D7', dict(reload=30))],
    '精中选精': [('2837', dict(stackAgility=10, stackReload=10))],
    '掠食者': [('2D7E', dict(duration=20, agility=60, heat=50))],
    '猎杀者': [('2B6B', dict(duration=15, stackWeapon=10))],
}
STATS = {'agility': '168CE416', 'heat': '9B562AEF', 'repair': '0CD9B0AC',
         'hardware': 'F5CDB4B5', 'firewall': 'B91C4CE4',
         'loot': 'F7BEE2FB', 'melee': '661EF6CF'}


def buff(game, data, path, fields, info):
    for suffix in path.split('/'):
        code = '80AA' + suffix
        check(code in game.components(data), f'{info["name"]} missing {code}')
        schema, data = game.effects[code]
        check(schema == 0x8080BADB, code)
    info.setdefault('components', []).append(path)
    stats = [(h(data, p+92), tag(data, p+88), number(data, p+12))
             for p in positions(data, 0x4113) if tag(data, p-4) == code]
    for field, expected in fields.items():
        key = field.removeprefix('stack').lower()
        if key == 'radius':
            actual = [number(data, p+8) for p in positions(data, 0xB57C)]
        elif key == 'duration':
            actual = []
            for p in positions(data, 0xAF0A):
                off = p + 36
                t = off + q(data, off) + 16
                if t+4 <= len(data) and tag(data, t-8) == '80800090' and number(data, t) > 0:
                    actual.append(number(data, t))
        elif key == 'defence':
            actual = [n for kind, stat, n in stats if kind == 9 and stat in (STATS['firewall'], STATS['hardware'])]
            check(len(actual) == 2, code)
        elif key in STATS:
            actual = [n for kind, stat, n in stats if kind == 9 and stat == STATS[key]]
        else:
            check(key in ('weapon', 'handling', 'accuracy', 'reload', 'ready'), key)
            actual = [n for kind, _, n in stats if kind == 14]
        check(set(actual) == {expected}, f'{code} {key} {actual}')
    return fields


# 0090 是脚本标量。只解读已核对过用途和引用关系的特定操作数。
OPERANDS = {
    '涓流充能': [('extend', [2384], 45)],
    '低调行事': [('extend', [1248], 2)],
    '崩溃级联': [('hackInput', [2272, 2784, 3296, 3808], [5, 7, 9, 11])],
    '刽子手协议': [('invisible', [2048], 10), ('extend', [1344, 1584], 5)],
    '热能增能器': [('extend', [1808], 5)],
    '枯萎之火': [('maxDamage', [2304, 3968, 4800, 5632], [17.5, 35, 52.5, 70])],
    '宽限期': [('maxDamage', [2704, 5920, 9136, 12352], [30, 60, 90, 120])],
    '高容量离子发生器': [('maxDamage', [2352, 4432, 6512, 8592], [60, 90, 120, 150])],
    '幽灵护甲': [('invisible', [992], 10)],
    '毒素注射': [('duration', [1440], 10)],
    '近身骇入': [('duration', [1440], 10)],
    '制造盲点': [('extend', [1616], 20)],
    '狂热矩阵': [('duration', [7664, 8112], 5)],
    '恐慌反应': [('extend', [7040], 15)],
    '肾上腺核心': [('extend', [1232], 30)],
    '隐遁之道': [('invisible', [2784], 5)],
}
DIRECT = {
    '动能重构': ('timer', 0x4498, 12, [3, 4, 5, 6]),
    '减震': ('refill', 0x4569, 148, 50),
    '打击夺取': ('window', 0x4498, 12, 3),
    '灭绝子弹': ('duration', 0x4498, 12, 6),
    '热能补给': ('dropRate', 0x44D2, 4, [10, 20, 30, 40]),
    '涓流充能': ('cap', 0x455C, 32, 180),
    '制造盲点': ('cap', 0x455C, 32, 120),
    '恐慌反应': ('cap', 0x455C, 32, 120),
    '低调行事': ('cap', 0x455C, 32, 150),
    '刽子手协议': ('cap', 0x455C, 32, 15),
    '热能增能器': ('cap', 0x455C, 32, 30),
    '宽限期': ('duration', 0x4498, 12, 2),
    '群体控制': ('damage', 0x454F, 8, 30),
    '步枪手策略': ('multiplier', 0x4553, 12, 1.25),
    '磁轨加速器': ('duration', 0x4498, 12, 10),
    '高效治疗': ('doubleChance', 0x4497, 4, 50),
    '反冲': ('damage', 0x454F, 8, 30),
    '狂热矩阵': ('cap', 0x455C, 32, 15),
    '反应枪套': ('refill', 0x4569, 148, 50),
    '标记！': ('damage', 0x454F, 8, 50),
}
ENERGY = {'乐善好施': {'tactical': 25}, '虚伪誓言': {'prime': 20},
          '战利品猎人': {'tactical': 20, 'prime': 10}, '重型军火': {'prime': 5},
          '战损保障': {'prime': 15}}
BASE = {
    0x4586: '主要备份 急救能量针 回能打击',
    0x454F: '裂片弹 护盾干扰器 猎头电芯 高爆炸药 机械破坏者 伏特过载 腐蚀弹头 手枪改进 高度集中 个人防御',
    0x44D2: '伏特汲取 轻武恢复 钢铁收割 重启补给 复制器 军需补给 爆炸补给 代谢补给',
    0x4498: '应急偏转 群体控制 步枪手策略',
}


def resolve(game, name, data, info):
    values = {}
    # 同名闪刷增强枪械，植入物增强近战。两者不能共用下方的数值表。
    if name == '群体控制' and info['kind'] == 'implant':
        check(info['resources'] == ['80AA179E'], name)
        return values

    def read(kind, offset):
        return [number(data, p+offset) for p in positions(data, kind)]

    def verify(field, actual, expected, factor=1):
        observed = [round(v * factor, 4) for v in actual]
        if not isinstance(expected, list):
            observed = list(dict.fromkeys(observed))
        check(observed == (expected if isinstance(expected, list) else [expected]),
              f'{name} {field} {observed} expected {expected}')
        values[field] = expected

    for kind, names in BASE.items():
        if name in names.split():
            offset = {0x4586: 12, 0x454F: 8, 0x44D2: 4, 0x4498: 12}[kind]
            raw = read(kind, offset)
            if name in ('轻武恢复', '重启补给', '复制器'):
                # 每档另有一次固定 100% 的分支。
                step = 6 if name == '复制器' else 2
                check(all(n == 1 for n in raw[step-1::step]), name)
                raw = [n for j, n in enumerate(raw) if j % step != step-1]
            stats = list(dict.fromkeys(round(n * (1 if kind == 0x4498 else 100), 4) for n in raw))
            check(stats == info['stats'][-1], f'{name} {stats}')
            info['matched'] = f'{kind:04X}'
    if name in ('电磁脉冲弹药 熔毁 毒爆 应急斗篷 黑帽协议 动能重构 固化打击 逆向传染 '
                '动能侵蚀 系统过载 热量转移 毒素中继 恶意弹匣 绝对零度 锁步 接地爆破 短路').split():
        operands = [number(data, p+168) for p in positions(data, 0x457C)
                    if tag(data, p+160) == '80800090']
        check(list(dict.fromkeys(operands)) == info['stats'][0], name)
        info['matched'] = '457C'
    if name in ('轻质复合材料', '手枪改进'):
        stats = []
        for code in dict.fromkeys(game.components(data)):
            if code not in game.effects:
                continue
            comp = game.effects[code][1]
            stats.extend(number(comp, p+12) for p in positions(comp, 0x4113)
                         if tag(comp, p-4) == code and h(comp, p+92) == 14)
        check(sorted(set(stats)) == info['stats'][0], name)
        info['matched'] = '4113'
    if name in ('滑流', '应急偏转'):
        resistance = [round(100 * (1-m), 3) for m in read(0x4567, 8) if 0.1 < m < 1]
        check(resistance == (info['stats'][0] if name == '滑流' else [40]*3), name)
    if name in ('重建型子弹', '护盾虹吸'):
        check(list(dict.fromkeys(round(n*100, 3) for n in read(0x4569, 148))) == info['stats'][0], name)
        info['matched'] = '4569'
    if name in DIRECT:
        field, kind, shift, expected = DIRECT[name]
        verify(field, read(kind, shift), expected, 100 if kind in (0x44D2, 0x454F, 0x4497, 0x4569) else 1)
    for field, offsets, expected in OPERANDS.get(name, []):
        check(all(tag(data, p-8) == '80800090' for p in offsets), name)
        verify(field, [number(data, p) for p in offsets], expected, 100 if field == 'maxDamage' else 1)
    # 4498 既用于持时间隔也用于事件门控。不能把它一律解释为实际冷却。
    timers = {'将杀': 3, '能量采集': 3, '逻辑炸弹': 10, '失窃情报': 2, '机械枪套': 1.2,
              '虚伪誓言': 5, '资金流动': 10, '天眼': 10, '机动规避': 1, '高效治疗': 1,
              '离别赠礼': 1, '重振风范': 1, '军械报告': 1, '反侦察': 1, '密耳弥冬': 1,
              '电能回收单元': 1, '善有善报': 0.3333, '毒素注射': .5, '近身骇入': .5}
    if name in timers:
        verify('timer', read(0x4498, 12), timers[name])
    if name in ('高度集中', '视线消除术', '滑流'):
        verify('aimCheck' if name != '滑流' else 'sprintCheck', read(0x4499, 16)[:1],
               {'高度集中': 1.6, '视线消除术': 1.25, '滑流': .45}[name])
    if name == '肾上腺转换器':
        check([game.handles[q(data, p)] for p in (816, 1056)] == ['80AA24C6', '80AA33F5'], name)
        check(b'adrenaline_xsmall' in data and read(0x4586, 12) == [.15, .05], name)
        values.update(tactical=15, smallTactical=5)
    if name == '幸运掠夺者':
        # 四个 4D51 分支依次为心肺复苏、延长、能量增幅、延长。
        check([game.handles[q(data, p)] for p in (2024, 2488)] == ['80AA0B38', '80AA37BB'], name)
        check([p+q(data, p)+16 for p in (488, 760, 624, 896)] == [1968, 2896, 2432, 3312], name)
        rates = read(0x4497, 4)
        verify('newRoll', rates[::2], 20, 100)
        verify('extendRoll', rates[1::2], 15, 100)
        check(positions(data, 0x455C) == [2924, 3340], name)
        verify('extend', [number(data, p) for p in (3136, 3552)], 25)
        verify('cap', read(0x455C, 32), 120)
    if name == '恶警':
        # 终结技的 DB89FF35 条件与制造盲点相同，过热的 0E8887EC 与反冲相同。
        check([p+16+q(data, p) for p in (248, 384)] == [3392, 3952], name)
        check(tag(data, 1072) == 'DB89FF35' and tag(data, 2208) == '0E8887EC', name)
        check([data[p+6] for p in positions(data, 0x4586)] == [0, 1, 0, 1], name)
        check(read(0x4586, 12) == [.2, .2, .08, .06], name)
        values.update(finishTactical=20, finishPrime=20, hotTactical=8, hotPrime=6)
    if name == '洞察之眼':
        check(data[positions(data, 0x4586)[0]+6] == 5, name)
        verify('visor', read(0x4586, 12), 50, 100)
    if name == '强力阻击':
        check(read(0x5787, 4) == [0], name)
        verify('near', read(0x5787, 8), 15)
        verify('damage', read(0x454F, 8), 15, 100)
    if name == '灭绝子弹':
        levels = sorted(set(read(0x454F, 8)))
        check(levels[0] == 0.3, name)
        verify('maxDamage', levels[1:], [30 * t for t in info['stats'][0]], 100)
    if name in ('伏特抗性', '弹道抗性', '爆炸和近战抗性'):
        verify('resist', [1 - read(0x4567, 8)[0]], 15 if name == '爆炸和近战抗性' else 10, 100)
    if name in ENERGY:
        for field, expected in ENERGY[name].items():
            verify(field, [number(data, p+12) for p in positions(data, 0x4586)
                           if data[p+6] == int(field == 'prime')], expected, 100)
    for path, fields in BUFFS.get(name, []):
        values.update(buff(game, data, path, fields, info))
    return values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('dump', type=Path)
    args = parser.parse_args()
    check(BUILD == '27320986', 'Recheck effect schemas before changing builds')
    game = Game(args.root, args.dump)
    boosts = json.loads((SOURCE / 'flash-boosts/boosts.json').read_bytes())
    items = json.loads((SOURCE / 'equipment/equipment.json').read_bytes())['items']
    active = [(Path(b['image']).stem, b) for b in boosts]
    active.extend((i['id'], i) for i in items if i['kind'] in ('core', 'implant'))
    report, values = [], {}
    for code, item in active:
        info = game.audit(code, item)
        report.append(info)
        if info.get('values'):
            values[item.get('slug', code)] = info['values']
    print(Counter(t['kind'] for t in report), 'supplemented', Counter(t['kind'] for t in report if t.get('values')))
    check(Counter(t['kind'] for t in report) == {'boost': 82, 'implant': 342, 'core': 90}
          and len(report) == len(set(c for c, _ in active)), 'Recheck active items')
    (args.root / 'effect-audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
    output = '// Generated by tools/export-effect-values.py · ' + BUILD + '\nexport const effects = {\n'
    for key, facts in values.items():
        output += f'  "{key}": ' + json.dumps(facts, ensure_ascii=False) + ',\n'
    (SOURCE / 'js/effect-data.mjs').write_text(output + '};\n', encoding='utf8', newline='\n')


if __name__ == '__main__':
    main()
