"""从同版离线快照读取军械库的实际分页、分栏和货架顺序。"""
import argparse
import json
from collections import Counter
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

from contract_tables import BUILD, SOURCE, Snapshot, check, h, localized, q, rows, tag, u

SCHEMAS = SOURCE.parent / 'cloud/schema-save'
GROUPS = dict(enumerate(('背包', '消耗品', '核心', '装备', '植入物', '钥匙', '护盾', '配装', '武器', '武器配件'), 488))
GRADES = {1015: '标准', 1014: '强化', 1010: '豪华', 1016: '卓越', 1013: '尊享'}


def referenced(data, pos, schema):
    start = pos + u(data, pos)
    check(u(data, start - 4) == 0x80800000 + schema, f'引用不符 {schema:04X} @ {pos}')
    return start


def flag(data, pos):
    entry = rows(data, pos, 8, 0x975A)[0]
    check(u(data, entry) == 1, '方案解锁条件已改变')
    return u(data, entry + 4)


def terms(data, pos):
    return [(u(data, p), u(data, p + 4)) for p in rows(data, pos, 8, 0x975A)]


def verify_catalog(inv, items, labels, checked):
    """从物品表反查清单，避免只核对已收录的方案。静态条件无法证明实际掉落。"""
    names, configs = inv('80A8416A'), inv('80A8420D')
    schedule, expressions = inv('80A841BD'), inv('80A841BE')
    rules = rows(expressions, 8, 24, 0x9599)
    at = datetime.fromisoformat(checked).replace(tzinfo=timezone.utc).timestamp()
    version, switches = None, {}
    for p in rows(schedule, 8, 40, 0x8A01):
        if u(schedule, p + 32) > at:
            continue
        if u(schedule, p + 4) == 4487:
            version = terms(schedule, p + 8)
        if u(schedule, p) != 0xFFFFFFFF:
            switches[u(schedule, p)] = u(schedule, p + 24)
    check(version == [(11, 130)], '请复核当前构建的版本时间表')
    end = 0xFFFFFFFF
    for rule, minimum in [(5943, 100), (5948, 110), (5952, 120), (5956, 130)]:
        check(terms(expressions, rules[rule] + 8) == [(10, 4487), (11, minimum), (14, end)], rule)
    check(terms(expressions, rules[5951] + 8) == [
        (10, 4487), (11, 110), (14, end), (10, 4487), (11, 120), (15, end), (4, end)
    ], '旧版方案窗口已变更')

    def title(label, language):
        return labels(u(label, 196), language)[u(label, 200)]

    inventory = {tag(names, p): tag(names, p + 16) for p in rows(names, 8, 32, 0x6EF4)}
    listed = {code: it for it in items for code in [it['id'], *it.get('aliases', [])]}
    check(len(listed) == sum(1 + len(it.get('aliases', [])) for it in items), '方案或别名重复')
    eligible, archive, counts = set(), set(), Counter()
    for p in rows(configs, 8, 32, 0x9689):
        code = tag(configs, p)
        data, label = inv(tag(configs, p + 16)), inv(inventory[code])
        tags = {h(data, j) for j in rows(data, 368, 2, 0xB189)}
        categories = tags & GROUPS.keys()
        slot = h(label, referenced(label, 136, 0x30B9) + 2) if u(label, 136) else None
        check(bool(categories) == (slot == 67), f'方案类别与槽位不匹配 {code}')
        if not categories:
            continue
        if 77 in tags:
            check(76 not in tags and title(label, 60).startswith('随机'), code)
            counts['pack'] += 1
            continue
        check(76 in tags and tag(data, 248) == code, code)
        archive.add(code)
        first, *conditions = terms(data, referenced(data, 40, 0x6831) + 32)
        check(first[0] == 1 and first[1] not in switches, code)
        if conditions[-2:] == [(11, 1), (3, end)]:
            counts['blocked'] += 1
            continue
        if conditions == [(12, 5951), (2, 0), (3, end)]:
            counts['expired'] += 1
            continue
        if conditions:
            check(conditions[0] in [(12, n) for n in (5943, 5948, 5952, 5956)]
                  and conditions[1:3] == [(2, 0), (3, end)], code)
            if conditions[3:]:
                # 24XS 背包和三款护盾还引用两项临时开关。
                op, switch = conditions[3]
                check(op == 1 and switch in (5237, 5238) and switches.get(switch) == 1
                      and conditions[4:] == [(3, end)], code)
                counts['timed'] += 1
        eligible.add(code)
        check(code in listed, f'缺少当前构建的方案 {code}')
        item = listed[code]
        target = inv(inventory[item['targetId']])
        grade, = tags & GRADES.keys()
        category, = categories
        check(item['tier'] == GRADES[grade] and item['group'] == GROUPS[category], code)
        for language, name, product in [(60, 'name', 'target'), (24, 'en', 'targetEn')]:
            check(item[name] == title(label, language) and item[product] == title(target, language), code)
    check(eligible == set(listed), f'速查中存在额外方案 {set(listed) - eligible}')
    check(archive == set(json.loads((SCHEMAS / 'ids.json').read_bytes())), '请复核云存档方案编号')
    check(counts == dict(pack=18, blocked=8, expired=5, timed=10) and len(eligible) == 451, counts)


def lookup(inv, items):
    # 按方案使用条件、军械库解锁条件和免费领取条件匹配。不同方案可产出同一物品。
    labels, configs = inv('80A8416A'), inv('80A8420D')
    codes = list(rows(labels, 8, 32, 0x6EF4))
    config = {tag(configs, p): p for p in rows(configs, 8, 32, 0x9689)}
    by_flag = {}
    for item in items:
        for code in [item['id'], *item.get('aliases', [])]:
            data = inv(tag(configs, config[code] + 16))
            condition = flag(data, referenced(data, 40, 0x6831) + 32)
            check(condition not in by_flag, code)
            by_flag[condition] = item
    offers, cards = inv('80A8421D'), inv('80A84171')
    slots = rows(offers, 8, 160, 0x88EE)
    ui = rows(cards, 8, 72, 0x34AE)
    check(len(slots) == len(ui) == 634, '军械库记录数变化')
    result = {}
    for slot, p in enumerate(slots):
        # 只有与当前收录方案相符的货品才能进入速查。
        claim = rows(cards, ui[slot], 8, 0x975A)
        if len(claim) != 1 or u(cards, claim[0]) != 1:
            continue
        condition = u(cards, claim[0] + 4) - 2
        if condition not in by_flag:
            continue
        item = by_flag[condition]
        unlock = rows(offers, p + 88, 32, 0x88DE)[0]
        free = rows(offers, p + 136, 32, 0x88D5)[0]
        output = referenced(offers, p + 24, 0x88E1)
        check(flag(offers, unlock) == condition + 1 and flag(offers, free) == condition + 2
              and tag(offers, p + 152) == tag(cards, ui[slot] + 64)
              and h(offers, output + 2) == 1
              and tag(labels, codes[h(offers, output)]) == item['targetId'], item['name'])
        result[slot] = item['id']
    check(len(result) == len(by_flag), '方案和军械库记录未能逐项对应')
    return result


def extract(root, items):
    inv, geo = Snapshot(root / 'inv'), Snapshot(root / 'geo')
    slots = lookup(inv, items)
    strings, layout = inv('80A84123'), inv('80A84172')
    locales = rows(strings, 8, 24, 0x71CD)

    @lru_cache(None)
    def labels(i, language=60):
        handle = q(strings, locales[i] + 16)
        source = inv if handle in inv.handles else geo
        table = source(source.handles[handle])
        return localized(table, source(tag(table, language)))

    metadata = json.loads((SOURCE / 'equipment/equipment.json').read_bytes())
    check(str(metadata['build']) == BUILD, '快照版本不匹配')
    verify_catalog(inv, items, labels, metadata['checked'])

    def text(p):
        return labels(u(layout, p))[u(layout, p + 4)]

    root_row, = rows(layout, 8, 32, 0x34A0)
    check(text(root_row + 4) == '军械库', '军械库界面已变化')
    seen, shelves = set(), []
    for page in rows(layout, root_row + 24, 64, 0x1A67):
        for shelf in rows(layout, page + 8, 32, 0x23F0):
            ids = []
            for cell in rows(layout, shelf + 16, 16, 0x34A3):
                for pos in rows(layout, cell, 72, 0x1A6E):
                    code = slots.get(u(layout, pos))
                    # 根基护盾有两条别名，悬臂枪托的同一货位出现两次。按首次出现保留。
                    if code and code not in seen:
                        ids.append(code)
                        seen.add(code)
            if ids:
                shelves.append(dict(tab=text(page + 28), name=text(shelf), ids=ids))
    # 仁心包有独立产出但该版没有对应的展示格。单列例外，不能伪造游戏内顺序。
    remaining = set(slots.values()) - seen
    check(remaining == {'97D9985C'} and slots.get(195) == '97D9985C', f'需复核未列出的方案 {remaining}')
    return dict(build=BUILD, shelves=shelves, unlisted=sorted(remaining))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    args = parser.parse_args()
    catalog = json.loads((SCHEMAS / 'catalog.json').read_bytes())
    data = extract(args.snapshot, catalog['list'])
    (SCHEMAS / 'armory.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n',
                                         encoding='utf8', newline='\n')
    print(len(data['shelves']), 'sections,', sum(len(s['ids']) for s in data['shelves']),
          'listed,', len(data['unlisted']), 'unlisted')
