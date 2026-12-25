"""从同版离线快照读取军械库的实际分页、分栏和货架顺序。"""
import argparse
import json
from functools import lru_cache
from pathlib import Path

from contract_tables import BUILD, SOURCE, Snapshot, check, h, localized, q, rows, tag, u

SCHEMAS = SOURCE.parent / 'cloud/schema-save'


def referenced(data, pos, schema):
    start = pos + u(data, pos)
    check(u(data, start - 4) == 0x80800000 + schema, f'引用不符 {schema:04X} @ {pos}')
    return start


def flag(data, pos):
    entry = rows(data, pos, 8, 0x975A)[0]
    check(u(data, entry) == 1, '方案解锁条件已改变')
    return u(data, entry + 4)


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
    def labels(i):
        handle = q(strings, locales[i] + 16)
        source = inv if handle in inv.handles else geo
        table = source(source.handles[handle])
        return localized(table, source(tag(table, 60)))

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
    check(str(json.loads((SOURCE / 'equipment/equipment.json').read_bytes())['build']) == BUILD, '快照版本不匹配')
    data = extract(args.snapshot, catalog['list'])
    (SCHEMAS / 'armory.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n',
                                         encoding='utf8', newline='\n')
    print(len(data['shelves']), 'sections,', sum(len(s['ids']) for s in data['shelves']),
          'listed,', len(data['unlisted']), 'unlisted')
