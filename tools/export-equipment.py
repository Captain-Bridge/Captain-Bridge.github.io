"""从已解包的 Marathon 物品表导出静态图鉴。输入格式见 source/equipment/README.md。"""
from bisect import bisect_right
from collections import Counter
import argparse
import json
import re
import struct
from functools import lru_cache
from pathlib import Path

import texture2ddecoder
from PIL import Image

from contract_tables import rows as table_rows
from equipment_models import Models
from equipment_panel import Panel
from faction_materials import MaterialRenderer

SOURCE = Path(__file__).resolve().parents[1] / 'source'
KINDS = {8: 'weapon', 69: 'weapon', 57: 'implant', 63: 'core', 68: 'mod'}
MOD_TYPES = {98: '特殊模组', 99: '枪管', 100: '护盾', 101: '瞄具', 102: '枪管', 103: '弹匣与电池',
             104: '握把', 105: '发电机', 107: '握把', 108: '枪托', 109: '阻尼器',
             110: '芯片', 111: '弹膛', 112: '枪管'}
PARTS = {1339: '头部', 1308: '躯干', 1333: '腿部', 1314: '护盾'}
SHELLS = ['destroyer', 'assassin', 'triage', 'vandal', 'recon', 'thief', 'thief', 'rook', 'sentinel', 'bishop']


def u16(data, pos):
    return struct.unpack_from('<H', data, pos)[0]


def u32(data, pos):
    return struct.unpack_from('<I', data, pos)[0]


def tag(data, pos):
    return f'{u32(data, pos):08X}'


def pointer(data, pos):
    delta = u32(data, pos)
    return pos + delta if delta else 0


def arrays(data, schema, stride):
    for match in re.finditer(re.escape(struct.pack('<I', schema)), data):
        pos = match.start()
        if pos >= 12 and u32(data, pos - 12) == 0x8080BFCD:
            yield from range(pos + 8, pos + 8 + u32(data, pos - 8) * stride, stride)


def shorts(data, pos):
    return struct.unpack_from(f'<{u32(data, pos)}H', data, pointer(data, pos + 8) + 16)


def clean(text):
    return re.sub('[\ue000-\uf8ff]', '', text.replace('\uef91', '▲ ').replace('\uef92', '▼ ')).replace('\r', '').strip()


def effect_count(text):
    """保留原文能直接确定的次数与单位，不把这些数量混入属性点。"""
    shield = re.search(r'\+(\d+)(加固护盾栏|护盾栏)', text)
    if shield:
        return [shield[2], '+' + shield[1] + ' 栏']
    for phrase, label, value in [
        ('获得一次额外充能', '额外充能', '+1 次'),
        ('额外获得一次垂直发射充能', '垂直发射充能', '+1 次'),
        ('额外获得一次天顶之刃攻击', '天顶之刃攻击', '+1 次'),
        ('三枚呈扇形分布的苦无', '苦无数量', '3 枚'),
        ('获得一次爆发治疗', '爆发治疗', '1 次'),
        ('标记一张附近的数据卡', '标记数据卡', '1 张'),
        ('获得一层敏捷堆叠加成', '每次击败', '+1 层'),
        ('获得一层堆叠加成', '每个标记目标', '+1 层'),
    ]:
        if phrase in text:
            return [label, value]
    return None


class Dump:
    def __init__(self, folder):
        self.raw = folder / 'raw'
        with (folder / 'hash.tsv').open() as stream:
            self.hashes = dict(line.split() for line in stream)
        with (folder / 'catalog.tsv').open() as stream:
            self.buffers = {line[:8]: line.split()[1] for line in stream if line[18:21] == '32 '}
        self.locale = self.read('80A84123')
        self.asset_keys = self.read('80A841C1')
        self.assets = self.read('80A8412D')
        mapping = self.read('80A86000')
        self.handles = {u32(mapping, p): self.hashes.get(mapping[p+16:p+24][::-1].hex().upper())
                        for p in range(64, 64 + u32(mapping, 8) * 24, 24)}
        self.slots = self.read('80A84204')
        self.levels = self.read('80A84223')
        self.perks = self.read('80A8412C')
        self.types = self.names('80A84135', 28, 8)
        self.stats = self.names('80A84139', 48, 4)
        self.runners = self.names('80A84178', 24, 8)
        self.images = {}
        self.items = {}
        labels, configs = self.read('80A8416A'), self.read('80A8420D')
        for i in range(u32(labels, 8)):
            off = 48 + i * 32
            code = tag(labels, off)
            if code != tag(configs, off + 16):
                raise ValueError(f'物品表序号 {i} 的哈希不一致')
            self.items[i] = (code, self.read(tag(labels, off + 16)), self.read(tag(configs, off + 32)))

    def read(self, key):
        return (self.raw / key).read_bytes()

    def inventory_row(self, index):
        return self.items[index]

    def inventory_art(self, index):
        code, label, config = self.inventory_row(index)
        field, art = pointer(label, 136), pointer(config, 128)
        if not (tag(config, 248) == code and field and art and tag(label, field-4) == '808030B9'
                and tag(config, art-4) == '808091D3'):
            raise ValueError(f'物品预览索引不匹配 {code}')
        return (code, label, u16(label, field+2), u16(label, field),
                u16(config, art+104), u16(config, art+106))

    def equipment_entity(self, index):
        # 同一型号的面板与默认外观部件来自同一实体。变体可以共用基础型号的资源索引。
        pos = 48 + 72 * index
        if tag(self.assets, pos) != tag(self.asset_keys, 48 + 8 * index):
            raise ValueError(f'装备资源索引不匹配 {index}')
        return self.handles[u32(self.assets, pos + 8)]

    @lru_cache(None)
    def strings(self, package, english=False):
        key = self.locale[64 + package * 24:72 + package * 24][::-1].hex().upper()
        table = self.read(self.hashes[key])
        block = self.read(tag(table, 24 if english else 60))
        count, offset = struct.unpack_from('<QQ', block, 56)
        result = {}
        for i in range(count):
            record = offset + 80 + 16 * i
            delta, parts = struct.unpack_from('<qQ', block, record)
            chunks = []
            for part in range(record + delta, record + delta + parts * 32, 32):
                start = part + 8 + struct.unpack_from('<q', block, part + 8)[0]
                chunks.append(block[start:start + u16(block, part + 20)].decode('utf8'))
            result[u32(table, 112 + i * 4)] = clean(''.join(chunks))
        return result

    def text(self, data, pos, english=False):
        package = u32(data, pos)
        if package == 65535:
            return ''
        return self.strings(package, english).get(u32(data, pos + 4), '')

    def names(self, key, stride, offset):
        data = self.read(key)
        return [self.text(data, 48 + stride * i + offset) for i in range(u32(data, 8))]

    @lru_cache(None)
    def sprite(self, index):
        handle = self.read(tag(self.read('80A84117'), 64 + 32 * index))
        atlas = self.read(tag(handle, 24))
        key = tag(atlas, 144)
        header = self.read(key)
        width, height = struct.unpack_from('<HH', header, 34)
        payload = self.read(self.buffers[key])
        fmt = u16(header, 4)
        if fmt == 28:
            image = Image.frombytes('RGBA', (width, height), payload)
        elif fmt == 98:
            pixels = texture2ddecoder.decode_bc7(payload, width, height)
            image = Image.frombytes('RGBA', (width, height), pixels, 'raw', 'BGRA')
        else:
            raise ValueError(f'未知图标格式 {key} / {fmt}')
        if image.size not in ((64, 64), (80, 80)) or not image.getbbox():
            raise ValueError(f'图标引用异常 {key}')
        self.images[key] = image
        return key

    def sockets(self, config):
        for pos in arrays(config, 0x80806919, 80):
            key = u16(config, pos)
            members = shorts(self.slots, 48 + key * 72 + 24)
            extra = shorts(config, pos + 8)
            yield key, members, extra, u16(config, pos + 40)

    def adjustments(self, group, tier):
        data = self.levels
        start = pointer(data, 64 + group * 88) + 16
        rows = [p for p in range(start, start + u32(data, start - 16) * 112, 112) if u32(data, p + 4) == tier]
        if len(rows) != 1:
            return None
        field = rows[0] + 80
        if not u32(data, field):
            return {}
        start = pointer(data, field + 8) + 16
        if u32(data, start - 8) != 0x8080679D:
            raise ValueError(f'未识别的属性表 {group} / {tier}')
        return dict(struct.iter_unpack('<Ii', data[start:start + 8 * u32(data, field)]))

    def values(self, attributes, include_zero=False):
        # 49 是护盾内部等级，不能当作护盾栏数。
        return {self.stats[key] or f'参数 {key}': value for key, value in attributes.items()
                if key != 49 and (value or (include_zero and self.stats[key]))}


def attributes(config):
    attrs = {}
    for pos in arrays(config, 0x8080924B, 40):
        stat, amount = struct.unpack_from('<Ii', config, pos)
        if attrs.get(stat) and amount:
            raise ValueError(f'重复属性 {stat}')
        if stat not in attrs or amount:
            attrs[stat] = amount
    return attrs


def mod_rank(config):
    pos = pointer(config, 216)
    if not pos or tag(config, pos - 4) != '808092AD':
        raise ValueError('缺少配件品质配置')
    return u16(config, pos + 4)


def perk_rows(config):
    return [48 + u16(config, p) * 40 for p in arrays(config, 0x8080924C, 24)]


def traits(dump, config, owner=None):
    """只读本条配置直接引用的具名特性。不同品质的同名配件可能有不同说明。"""
    result = []
    for row in perk_rows(config):
        name = dump.text(dump.perks, row + 8)
        effect = dump.text(dump.perks, row + 16)
        if not name and not effect:
            continue
        if not name or not effect:
            raise ValueError(f'特性文本不完整 {row}')
        trait = dict(name=name, effect=effect)
        if owner:
            trait['owner'] = owner
        result.append(trait)
    return result


class WeaponRarity:
    """按配件的品质分值和每把武器引用的门槛计算整枪品质。"""
    def __init__(self, dump, ranks):
        labels = dump.read('80A84166')
        scores = dump.read('80A84206')
        weights = {tag(scores, p): u32(scores, p + 4) for p in table_rows(scores, 8, 32, 0x8AD6)}
        self.points = {i: weights[tag(labels, p)] for i, p in enumerate(table_rows(labels, 8, 48, 0x343F))}

        rules = dump.read('80A8420E')
        self.grades = {}
        for p in table_rows(rules, 456, 24, 0x8AC0):
            # 部分分档还含内部品质索引，每档只有一个具名品质。
            grade, = [ranks[rules[q]] for q in table_rows(rules, p + 8, 1, 0x92B0) if rules[q] in ranks]
            self.grades[u32(rules, p)] = grade
        self.thresholds = {}
        for p in table_rows(rules, 488, 24, 0x8AB0):
            key = tag(rules, p)
            limits = [u32(rules, q) for q in table_rows(rules, p + 8, 4, 0x000B)]
            if key in self.thresholds or len(limits) != len(self.grades) or limits != sorted(set(limits)):
                raise ValueError(f'武器品质门槛异常 {key}')
            self.thresholds[key] = limits

    def limits(self, config, mode):
        pos = pointer(config, 224)
        if not pos or tag(config, pos - 4) != '808092A5' or u32(config, pos + 20) != mode:
            raise ValueError('武器品质配置与装配模式不符')
        return self.thresholds[tag(config, pos + 24)]

    def preset(self, config, mods):
        if not mods:
            raise ValueError('独特武器缺少预装配件')
        score = sum(self.points[mod_rank(mod)] for mod in mods)
        return self.grades[bisect_right(self.limits(config, 2), score)], score


def release(dump, build):
    """只导出逐个物品核对过的版本。新构建必须先复核，不能回退到整张物品表。"""
    manifest = json.loads(Path(__file__).with_name('equipment-live.json').read_text(encoding='utf8'))
    if build != manifest['build']:
        raise ValueError(f'构建 {build} 缺少已复核的收录清单')
    groups = {key: row['ids'] for key, row in manifest['groups'].items()}
    allowed = {code for codes in groups.values() for code in codes}
    if len(allowed) != sum(map(len, groups.values())):
        raise ValueError('收录清单有重复物品')

    # 只认具体的产出物品引用，不能把方案、交易消耗或同名的其他品质算进去。
    def outputs(table, schema, stride, offset):
        data = dump.read(table)
        result = set()
        for pos in arrays(data, schema, stride):
            output = pointer(data, pos + offset)
            if output and u32(data, output - 4) == 0x808088E1 and u16(data, output + 2):
                result.add(dump.items[u16(data, output)][0])
        return result

    armory = outputs('80A8421D', 0x808088EE, 160, 24)
    kits = dump.read('80A84176')
    included = {dump.items[u16(kits, pos)][0] for pos in arrays(kits, 0x8080230A, 40)}
    for actual, keys in [
        (armory, ['shields', 'armory', 'armoryMods', 'barterImplants']),
        (included, ['packs', 'kitMods']),
        (outputs('80A84272', 0x808088CF, 176, 48), ['compiler']),
    ]:
        missing = {code for key in keys for code in groups[key]} - actual
        if missing:
            raise ValueError(f'物品来源不匹配 {keys}: {sorted(missing)}')
    return manifest, groups, allowed


def built_in(dump, weapon, fixed, manifest):
    """只投影当前武器确认具有的专属效果，不创建单独的配件条目。"""
    expected = manifest['fixedEffects'].get(weapon, [])
    effects, extra = [], []
    for code, ui, config in fixed:
        if code not in expected:
            continue
        parts = [(dump.text(ui, 196), dump.text(ui, 224))]
        if u16(ui, 212) == 110:
            perks = perk_rows(config)
            if len(perks) == 2:
                parts.append((dump.text(dump.perks, perks[1] + 8), dump.text(dump.perks, perks[1] + 16)))
        else:
            extra.extend(traits(dump, config, owner=parts[0][0]))
        if not all(name and effect for name, effect in parts):
            raise ValueError(f'专属效果缺少文本 {weapon} / {code}')
        effects.append(parts)
    if len(effects) != len(expected):
        raise ValueError(f'预装引用有变动 {weapon}')
    return effects, extra


def check_coverage(dump, selected, allowed, manifest):
    """反查同版本物品总表，并逐把检查独特武器的具名预装。"""
    excluded = [code for group in manifest['excluded'].values() for code in group]
    fixed = {code for group in manifest['fixedEffects'].values() for code in group}
    assigned = [*allowed, *fixed, *excluded]
    if len(set(assigned)) != len(assigned):
        raise ValueError('目录、专属预装或排除清单中的物品编号重复')
    inventory = {dump.items[i][0] for i in selected}
    missing = set()
    for i, (slot, tags) in selected.items():
        code, ui, config = dump.items[i]
        # 895 也用于模式或武器专属模组，按已核对清单和固定槽位处理。
        if code not in allowed and code not in fixed and code not in excluded and not (slot == 68 and 895 in tags):
            missing.add(code)
        if slot != 69 or code not in allowed:
            continue
        required = set()
        for _, _, _, mod in dump.sockets(config):
            if mod not in selected or selected[mod][0] != 68:
                continue
            mod_code, mod_ui, _ = dump.items[mod]
            if mod_code not in allowed and dump.text(mod_ui, 196):
                required.add(mod_code)
        difference = required ^ set(manifest['fixedEffects'].get(code, []))
        if difference:
            raise ValueError(f'需复核武器 {code} 的具名预装 {sorted(difference)}')
    stale = set(assigned) - inventory
    if missing or stale:
        raise ValueError(f'需复核遗漏的装备编号 {sorted(missing)}，失效编号 {sorted(stale)}')


def mod_panels(entries, configs, pools, panel):
    """按单件配件和基础型号计算变化，不以固定比例换算属性点。"""
    by_code = {item['id']: item for item in entries}
    for weapon in entries:
        if not weapon.get('pools') or not weapon.get('panel'):
            continue
        model = weapon['id']
        config = configs[model]
        base = Counter(attributes(config))
        codes = dict.fromkeys(code for pool in weapon['pools'] for code in pools[pool])
        for code in codes:
            mod = by_code[code]
            if not mod.get('stats'):
                continue
            points = base.copy()
            points.update(attributes(configs[code]))
            result, _ = panel.values(config, points)
            changes = {k: v for k, v in result.items() if k in weapon['panel'] and v != weapon['panel'][k]}
            if changes:
                mod.setdefault('changes', {})[model] = changes


def export(dump, build, models=None):
    manifest, groups, allowed = release(dump, build)
    panel = Panel(dump)
    rarity = WeaponRarity(dump, panel.ranks)
    if models is None:
        models = Models(dump)
    tiers = dict(zip((1015, 1014, 1010, 1016, 1013), (panel.ranks[i] for i in range(4, 9))))
    tiers.update({1011: '特殊', 1012: '基础型', 1018: '独特武器', 1017: '弹药受限'})
    entries, frames, pools = [], {}, {}
    muzzle = set()
    selected = {}
    for i, (code, ui, config) in dump.items.items():
        field = pointer(ui, 136)
        slot = u16(ui, field + 2) if field else 0
        tags = [u16(config, p) for p in arrays(config, 0x8080B189, 2)]
        if slot in KINDS and (78 in tags or slot == 8):
            selected[i] = (slot, tags)
    check_coverage(dump, selected, allowed, manifest)
    # 保持图鉴以有基础属性的武器开头，近战条目单列在武器末尾。
    for i in sorted(selected, key=lambda key: selected[key][0] == 8):
        slot, tags = selected[i]
        code, ui, config = dump.items[i]
        if code not in allowed:
            continue
        kind = KINDS[slot]
        name = dump.text(ui, 196)
        description = (ui, 224)
        extra_traits = []
        attrs = attributes(config)
        tier, = [tiers[tag_id] for tag_id in tags if tag_id in tiers]
        currency, price = struct.unpack_from('<If', config, pointer(config, 160))
        if dump.text(dump.items[currency][1], 196) != '信用点':
            raise ValueError(f'货币引用异常 {code}')
        entry = dict(id=code, kind=kind, name=name, en=dump.text(ui, 196, True),
                     tier=tier, credits=round(price))
        icon = u16(ui, 212)
        if kind == 'weapon':
            extra_traits = traits(dump, config)
            category = next((dump.types[t] for t in tags if 499 <= t <= 509), '近战武器')
            if slot == 69:
                entry['ammo'] = next(dump.types[t] for t in tags if 69 <= t <= 75)
            sockets = list(dump.sockets(config))
            (frame, styles), = [(j, m) for j, m, _, _ in sockets if 47 <= j <= 83]
            entry['frame'] = frame
            preview = models.resolve(i, styles)
            if frame not in frames:
                frames[frame] = dict(name=name, **preview)
            elif frames[frame]['model'] != preview['model']:
                raise ValueError(f'同系列默认外观不同 {frame}')
            fixed = [dump.items[n] for _, _, _, n in sockets if n in selected]
            # 面板仍按完整的原始固定槽计算。只给本期目录内的配件建立链接。
            preset = [item[0] for item in fixed if item[0] in allowed]
            if slot == 69:
                points = Counter(attrs)
                for _, _, mod in fixed:
                    points.update(attributes(mod))
                entry['panel'], missing = panel.values(config, points)
                if missing:
                    entry['missing'] = missing
            if 1018 in tags:
                if len(fixed) != sum(n != 65535 for _, _, _, n in sockets):
                    raise ValueError(f'独特武器预装引用不完整 {code}')
                entry['rarity'], _ = rarity.preset(config, [mod for _, _, mod in fixed])
            if code in groups['deathmatch']:
                entry['mode'] = '团队死斗'
            elif code in groups['supplyDrop']:
                entry['note'] = '可从补给空投中获取，撤离时转换为信用点。'
            if fixed:
                if preset:
                    entry['preset'] = preset
                effects, fixed_traits = built_in(dump, code, fixed, manifest)
                extra_traits.extend(fixed_traits)
                if effects:
                    entry['builtIn'] = effects
            else:
                for j, members, extra, _ in sockets:
                    if j == 226:
                        continue
                    eligible = [dump.items[n][0] for n in members + extra
                                if n in selected and selected[n][0] == 68 and dump.items[n][0] in allowed]
                    if eligible:
                        # 在槽位表中用同一插槽的本地化键确认枪口，不能只看配件图标。
                        if dump.strings(7).get(u32(dump.slots, 48 + 72 * j + 68)) == '枪口':
                            muzzle.update(eligible)
                        extras = [dump.items[n][0] for n in extra if n in selected and dump.items[n][0] in eligible]
                        key = '-'.join([str(j), *extras])
                        if pools.setdefault(key, eligible) != eligible:
                            raise ValueError(f'同一插槽存在不同的配件集合 {key}')
                        entry.setdefault('pools', []).append(key)
            about = dump.text(ui, 240)
            if about and dump.text(*description) in about:
                description = (ui, 240)
            elif about:
                entry['lore'] = about
            if slot == 8:
                entry['note'] = '游戏内只提供近战条目的说明，未列出独立属性点。'
        elif kind == 'mod':
            entry['tier'] = panel.ranks[mod_rank(config)]
            category = MOD_TYPES[icon]
            extra_traits = traits(dump, config)
            entry['icon'] = dump.sprite(icon)
        elif kind == 'implant':
            category = PARTS[icon]
            if not dump.text(*description):
                perk, = [p for p in perk_rows(config) if dump.text(dump.perks, p + 8) == name]
                description = (dump.perks, perk + 16)
                perk_icon = u16(dump.perks, perk + 24)
                if perk_icon != 65535:
                    icon = perk_icon
            entry['icon'] = dump.sprite(icon)
            for pos in arrays(config, 0x808092B4, 8):
                group, rank = struct.unpack_from('<HH', config, pos)
                bonus = dump.adjustments(group, rank)
                if bonus is None:
                    if group != 32 or rank not in (4, 5):
                        raise ValueError(f'分级数据冲突 {code} / {group} / {rank}')
                    entry['note'] = '第 32 组数据中，等级 4 重复且缺少等级 5，暂不展示无法确认的加成。'
                elif attrs.keys() & bonus.keys():
                    raise ValueError(f'分级属性重复 {code}')
                else:
                    attrs.update(bonus)
            if name == '幽灵护甲' and attrs.get(49) == 4 and '+3护盾栏' in dump.text(*description):
                entry['note'] = '游戏内效果原文写明增加 3 个护盾栏。内部护盾等级与栏数不能直接换算。'
        else:
            pos, = arrays(config, 0x808092B4, 8)
            group, rank, runner, bound = struct.unpack_from('<4H', config, pos)
            category = dump.runners[runner] if bound else '通用'
            if bound:
                entry['shell'] = SHELLS[runner]
            else:
                entry['icon'] = dump.sprite(icon)
            required = '需要' + category + '外壳' if bound else '任意疾行者'
            if required not in dump.strings(u32(ui, 196)).values() or dump.adjustments(group, rank) != {}:
                raise ValueError(f'请复核核心 {code} 的外壳或新增的分级点数')
        # 简中和英文必须使用同一条引用，不能借用同名装备或相似效果的译文。
        effect = dump.text(*description)
        entry.update(type=category, effect=effect, effectEn=dump.text(*description, english=True))
        if extra_traits:
            entry['traits'] = extra_traits
        if kind in ('core', 'implant') and (count := effect_count(effect)):
            entry['count'] = count
        values = dump.values(attrs, kind == 'weapon')
        if values:
            entry['stats'] = values
        if not all((name, entry['en'], effect, entry['effectEn'], category)):
            raise ValueError(f'条目信息不完整 {code}')
        entries.append(entry)

    ids = {item['id'] for item in entries}
    used = {key for item in entries for key in item.get('preset', [])}
    if len(ids) != len(entries) or ids != allowed:
        raise ValueError(f'收录清单与导出物品不符 {sorted(allowed - ids)}')
    mods = {item['id'] for item in entries if item['kind'] == 'mod'}
    if mods != {code for members in pools.values() for code in members} or not used <= mods:
        raise ValueError('模组池或预装项有无效引用')
    # 伏特接口图标 111 也用于枪管。按已核对的装配槽区分，保留图鉴原有的筛选分组。
    for item in entries:
        if item['id'] in muzzle and item['type'] == '弹膛':
            if not item['name'].endswith('枪管') or not item['en'].endswith(' Barrel'):
                raise ValueError(f'需复核枪口配件类型 {item["id"]}')
            item['type'] = '枪管'
    if not set(groups['standardPresets']) <= used:
        raise ValueError('配件与现行武器的预装关联不符')
    exclusive = {code for codes in manifest['fixedEffects'].values() for code in codes}
    if exclusive & ids or set(manifest['fixedEffects']) != {item['id'] for item in entries if 'builtIn' in item}:
        raise ValueError('专属效果没有对应武器')
    chips = [item['name'] for item in entries if item['type'] == '芯片']
    if len(chips) != len(set(chips)):
        raise ValueError('每种独立芯片只应保留一个品质')
    mod_panels(entries, {dump.items[i][0]: dump.items[i][2] for i in selected}, pools, panel)
    return dict(build=build, checked=manifest['checked'], colors=panel.colors, units=panel.formats,
                frames=frames, pools=pools, items=entries)


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def main():
    # The showroom also imports the inventory readers through export-factions.
    import store_materials

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path)
    parser.add_argument('--build', required=True)
    parser.add_argument('--out', type=Path, default=SOURCE / 'equipment')
    args = parser.parse_args()
    client = Dump(args.dump)
    models = MaterialRenderer(client)
    data = export(client, args.build, models)
    entries = data.pop('items')
    lines = [compact(key) + ':' + compact(value) for key, value in data.items()]
    text = '{\n' + ',\n'.join(lines) + ',\n"items":[\n' + ',\n'.join(map(compact, entries)) + '\n]}\n'
    icons = args.out / 'icons'
    icons.mkdir(parents=True, exist_ok=True)
    for key, image in client.images.items():
        image.save(icons / (key + '.webp'), lossless=True, exact=True, method=6)
    previews = args.out / 'models'
    previews.mkdir(parents=True, exist_ok=True)
    for frame in data['frames'].values():
        key = frame['model']
        # Defaults appear next to selectable skins in the loadout picker.
        # Use the actual style index for its material, not just the shared mesh.
        style, parent = models.default_styles[key]
        _, _, category, _, asset, _ = client.inventory_art(style)
        image = store_materials.render(models, style, models.style_entity(asset), category, parent)
        image.save(previews / (key + '.webp'), quality=93, method=5)
        image.thumbnail((208, 120), Image.Resampling.LANCZOS)
        image.save(previews / (key + '-small.webp'), quality=91, method=5)
    (args.out / 'equipment.json').write_text(text, encoding='utf8', newline='\n')
    parts = [len(group) for group in models.assemblies.values()]
    print(f'{len(entries)} 条装备，{len(client.images)} 张图标，{len(data["frames"])} 个系列模型，'
          f'其中 {sum(bool(n) for n in parts)} 个系列共合成 {sum(parts)} 个默认部件。')


if __name__ == '__main__':
    main()
