"""从同版离线资源导出外壳基础点数、武器品质和多配件检视面板。"""
import argparse
import importlib
import json
from collections import Counter, defaultdict
from pathlib import Path

from contract_tables import BUILD, SOURCE, check, h, rows, tag, u
from equipment_panel import Panel

effects = importlib.import_module('export-effect-values')
eq = effects.eq


class Inventory(effects.Game):
    def __init__(self, root, dump, catalog):
        super().__init__(root, dump)
        self.handles = {int(k, 16): v for k, v in self.assets.items()}
        self.assets = self.inv('80A8412D')
        self.asset_keys = self.inv('80A841C1')
        self.config = {}
        for item in catalog['items']:
            code = item['id']
            pos = self.index[code]
            check(tag(self.configs, pos + 16) == code, code)
            check(self.text(self.inv(tag(self.labels, pos + 16)), 196) == item['name'], code)
            self.config[code] = self.inv(tag(self.configs, pos + 32))

    equipment_entity = eq.Dump.equipment_entity

    def read(self, code):
        if code in self.inv.idx:
            return self.inv(code)
        if code in self.effects:
            return self.effects[code][1]
        raise FileNotFoundError(code)


def shell_data(game, entries):
    # 同名盗贼出现两次。按专属核心、外壳、型号和分级记录四方交叉引用选取。
    runners, models, stats = (game.inv(code) for code in ('80A84178', '80A84222', '80A84139'))
    bound = defaultdict(set)
    for item in entries:
        if item['kind'] == 'core' and item.get('shell'):
            cfg = game.config[item['id']]
            p, = eq.arrays(cfg, 0x808092B4, 8)
            check(h(cfg, p + 6) == 1, item['id'])
            bound[item['shell']].add(h(cfg, p + 4))
    order = [48, 3, 68, 69, 54, 53, 70, 67, 55, 5, 62, 63, 71]
    attributes = [[game.text(stats, 52 + 48*i, lang) for lang in (60, 24)] for i in order]
    implant_stats = {name for item in entries if item['kind'] == 'implant' for name in item.get('stats', {})}
    check({name for name, _ in attributes} == implant_stats, '植入物属性集与外壳属性集不一致')
    sections = json.loads((SOURCE / 'marathon-lore/content/modules/runner.json').read_text('utf8'))['sections']
    shells = []
    for section in sections:
        shell = section['id']
        if shell == 'rook':
            continue  # 鲁克不能带入自选配装。
        i, = bound[shell]
        index = 48 + i*88
        key = u(game.levels, index)
        make = u(game.levels, index+4)
        check(make < u(models, 8) and key == u(models, 48 + 4*make) == u(runners, 48 + 24*i), shell)
        name = [game.text(runners, 56 + 24*i, lang) for lang in (60, 24)]
        check(name[0] == section['title'] and name[1].lower() == shell, name)
        points = eq.Dump.adjustments(game, i, 1)
        check(points and set(points) == set(order), name)
        art = next(node for node in section['nodes'] if node['id'] == 'mastery')['children'][0]['image']
        check(art.startswith('/item-models/') and (SOURCE / art[1:]).is_file(), art)
        shells.append(dict(id=shell, name=name, image=art, points=[points[k] for k in order]))
    check(len(bound) == len(shells) == 8, '外壳数与专属核心不匹配')
    return dict(attributes=attributes, shells=shells)


def rarity_data(game, catalog, panel):
    rules = eq.WeaponRarity(game, panel.ranks)
    # 中英文目录共用游戏品质顺序。确认分档、颜色和配件品质一一对应。
    grades = [rules.grades[i] for i in range(len(rules.grades))]
    check(grades == list(catalog['colors']) == list(panel.ranks.values()), '品质顺序有变动')
    values = {}
    for item in catalog['items']:
        if item['kind'] == 'mod':
            code = item['id']
            rank = eq.mod_rank(game.config[code])
            check(item['tier'] == panel.ranks[rank], code)
            values[code] = rules.points[rank]

    thresholds, fixed = {}, {}
    for item in catalog['items']:
        if item['kind'] != 'weapon':
            continue
        code = item['id']
        cfg = game.config[code]
        if item.get('pools'):
            # 每槽最多装一件。只展示现有配件能达到的档位，例如 V17 仅有散热器槽。
            maximum = sum(max(values[mod] for mod in catalog['pools'][key]) for key in item['pools'])
            limits = rules.limits(cfg, 0)
            check(maximum < limits[-1], code)
            thresholds[code] = [value for value in limits if value <= maximum]
        elif item.get('rarity'):
            # 独特武器还可能包含目录没有单列的专属配件，须从原始固定槽取全。
            slots = [h(cfg, p + 40) for p in eq.arrays(cfg, 0x80806919, 80)]
            mods = [game.inv(tag(game.configs, 80 + 32*i)) for i in slots if i != 65535]
            grade, fixed[code] = rules.preset(cfg, mods)
            check(grade == item['rarity'], f'{code} 固定预装品质与图鉴不符')
    return dict(points=[rules.points[i] for i in panel.ranks], thresholds=thresholds, fixed=fixed)


def weapon_data(game, catalog):
    panel = Panel(game)
    items = {item['id']: item for item in catalog['items']}
    mods = {code: {k: v for k, v in eq.attributes(game.config[code]).items() if v}
            for code, item in items.items() if item['kind'] == 'mod'}
    panels, used = {}, set()
    for code, weapon in items.items():
        if not weapon.get('pools'):
            continue
        cfg = game.config[code]
        pools = [catalog['pools'][key] for key in weapon['pools']]
        base = Counter(eq.attributes(cfg))
        dependencies = {}
        original, missing = panel.values(cfg, base, dependencies)
        check(original == weapon['panel'] and missing == weapon.get('missing', []), code)
        # 对每个输出只枚举该公式用到的输入。每个真实插槽可留空或装其中一件，
        # 同一件提供的多项点数作为一个向量处理。先加点，再采样和舍入。
        fields = []
        cache = {}
        available = {key for pool in pools for part in pool for key in mods[part]}
        for column, (name, value) in enumerate(original.items()):
            keys = sorted(dependencies[name] & available)
            if not keys:
                continue
            zero = (0,) * len(keys)
            totals = {zero}
            for pool in pools:
                vectors = {tuple(mods[part].get(k, 0) for k in keys) for part in pool}
                totals = {tuple(x+y for x, y in zip(a, b)) for a in totals for b in vectors | {zero}}
            values = {}
            for delta in sorted(totals):
                change = tuple((k, n) for k, n in zip(keys, delta) if n)
                if change not in cache:
                    points = base.copy()
                    points.update(dict(change))
                    cache[change] = panel.values(cfg, points)[0]
                result = cache[change][name]
                if result != value:
                    values[','.join(map(str, delta))] = result
            if values:
                fields.append([column, keys, values])
                used.update(keys)
        panels[code] = fields

        def validate(parts):
            points = Counter()
            for part in parts:
                points.update(mods[part])
            changes = {}
            for col, keys, lookup in fields:
                key = ','.join(str(points[k]) for k in keys)
                if key in lookup:
                    changes[list(original)[col]] = lookup[key]
            return changes, points

        for pool in pools:
            for part in pool:
                check(validate([part])[0] == items[part].get('changes', {}).get(code, {}), (code, part))
        for i in range(max(map(len, pools))):
            changes, delta = validate([pool[i % len(pool)] for pool in pools])
            points = base.copy()
            points.update(delta)
            check(original | changes == panel.values(cfg, points)[0], (code, i))
    deltas = {key: {i: n for i, n in values.items() if i in used} for key, values in mods.items()}
    return dict(panels=panels, deltas={k: v for k, v in deltas.items() if v},
                rarity=rarity_data(game, catalog, panel))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('contracts', type=Path)
    parser.add_argument('equipment', type=Path)
    args = parser.parse_args()
    folder = SOURCE / 'equipment'
    data = json.loads((folder / 'equipment.json').read_text('utf8'))
    check(str(data['build']) == BUILD, '构建号不一致')
    game = Inventory(args.contracts, args.equipment, data)
    output = dict(build=data['build'], **shell_data(game, data['items']), **weapon_data(game, data))
    (folder / 'loadout.json').write_text(json.dumps(output, ensure_ascii=False, separators=(',', ':')) + '\n', 'utf8')
    print(len(output['shells']), 'shells,', len(output['panels']), 'modifiable weapons')
