"""Export the faction graph from a read-only investment dump. See source/factions/README.md."""
import argparse
from collections import Counter
from functools import lru_cache
from importlib import import_module
import json
from pathlib import Path

from PIL import Image
import texture2ddecoder
from faction_materials import MaterialRenderer

# Share the inventory and localization readers with the equipment catalog.
equipment = import_module('export-equipment')
u16, u32, tag = equipment.u16, equipment.u32, equipment.tag
OUTPUT = equipment.SOURCE / 'factions'
FACTIONS = {
    '2552908E': ('cyac', 6), 'AC1366BD': ('nv', 10),
    '77E8E5BC': ('telrax', 14), 'DAA0B6FA': ('mida', 8),
    'DBB3A6DF': ('arachne', 16), 'BA690CE8': ('sekiguchi', 12),
}
TIERS = ['标准', '强化', '豪华', '卓越', '尊享']
ITEM_TIERS = dict(zip((1015, 1014, 1010, 1016, 1013), TIERS))
ITEM_TIERS.update({1011: '特殊', 1012: '基础型', 1018: '独特'})
NONE = 65535


def check(ok, what):
    if not ok:
        raise ValueError(f'游戏表与预期不符，请重新核对 {what}')


def rows(data, offset, width, schema):
    count = u32(data, offset)
    if not count:
        return range(0)
    start = equipment.pointer(data, offset + 8) + 16
    check(u32(data, start - 16) == count and u32(data, start - 8) == schema
          and start + count * width <= len(data), f'{schema:08X} @ {offset}')
    return range(start, start + count * width, width)


def terms(data, offset):
    return [(u32(data, p), u32(data, p+4)) for p in rows(data, offset, 8, 0x8080975A)]


def save_icon(destination, code, image, by_pixels):
    # Only reuse an image after every appearance and decal has been applied.
    pixels = image.tobytes()
    if pixels not in by_pixels:
        image.save(destination / f'{code}.webp', lossless=True, method=6)
        by_pixels[pixels] = f'/factions/{destination.name}/{code}.webp'
    return by_pixels[pixels]


class Factions(equipment.Dump):
    def __init__(self, folder):
        self.raw = folder / 'raw'
        with (folder / 'hash.tsv').open() as stream:
            self.hashes = dict(line.split() for line in stream)
        with (folder / 'catalog.tsv').open() as stream:
            self.buffers = {line[:8]: line.split()[1] for line in stream if line[18:21] == '32 '}
        self.locale = self.read('80A84123')
        self.layout, self.tree = self.read('80A84175'), self.read('80A8421F')
        self.ui, self.rules = self.read('80A84176'), self.read('80A84220')
        self.labels, self.config = self.read('80A8416A'), self.read('80A8420D')
        self.icons, self.costs = self.read('80A84117'), self.read('80A84208')
        self.vars, self.expressions = self.read('80A841B9'), self.read('80A841BE')
        self.images = {}
        self.cost_items = {}
        self.reward_items = set()
        self.assets = self.read('80A8412D')
        self.asset_keys = self.read('80A841C1')
        mapping = self.read('80A86000')
        self.handles = {u32(mapping, p): self.hashes.get(mapping[p+16:p+24][::-1].hex().upper())
                        for p in rows(mapping, 8, 24, 0x8080A7C9)}
        # Inventory glyphs are not the lobby emblems (especially Arachne).
        # Reuse the same vector silhouettes as the faction encyclopedia.
        lore = equipment.SOURCE / 'marathon-lore/content/modules/force.json'
        self.emblems = {section['title']: section['icon']
                        for section in json.loads(lore.read_text(encoding='utf8'))['sections']}
        self.ui_rows = rows(self.ui, 8, 88, 0x80803487)
        self.rule_rows = rows(self.rules, 8, 32, 0x80808923)
        self.prices = rows(self.costs, 8, 24, 0x8080929F)
        self.expr_rows = rows(self.expressions, 8, 24, 0x80809599)
        self.var_rows = rows(self.vars, 8, 16, 0x80809742)
        self.by_hash = {tag(self.expressions, p): i for i, p in enumerate(self.expr_rows)}

    @lru_cache(None)
    def image(self, index):
        handle = self.read(tag(self.icons, 64 + 32 * index))
        atlas = self.read(tag(handle, 24))
        key = tag(atlas, 144)
        header = self.read(key)
        w, h = u16(header, 34), u16(header, 36)
        check(u16(header, 4) == 28 and w == h and w in (40, 80), key)
        image = Image.frombytes('RGBA', (w, h), self.read(self.buffers[key]))
        check(image.getbbox(), key)
        self.images[key] = image
        return f'/factions/icons/{key}.webp'

    @lru_cache(None)
    def item(self, index):
        offset = 48 + 32 * index
        check(tag(self.labels, offset) == tag(self.config, offset + 16), index)
        label = self.read(tag(self.labels, offset + 16))
        data = self.read(tag(self.config, offset + 32))
        tags = {u16(data, q) for q in equipment.arrays(data, 0x8080B189, 2)}
        tier, = tags.intersection(ITEM_TIERS)
        name = self.text(label, 196)
        check(name, index)
        return dict(name=name, tier=ITEM_TIERS[tier])

    def inventory_art(self, index):
        pos = 48 + 32 * index
        code = tag(self.labels, pos)
        label = self.read(tag(self.labels, pos+16))
        config = self.read(tag(self.config, pos+32))
        field, art = equipment.pointer(label, 136), equipment.pointer(config, 128)
        check(tag(config, 248) == code and field and art and tag(label, field-4) == '808030B9'
              and tag(config, art-4) == '808091D3', code)
        return (code, label, u16(label, field+2), u16(label, field),
                u16(config, art+104), u16(config, art+106))

    def material_icons(self, destination, renderer):
        destination.mkdir(parents=True, exist_ok=True)
        icons, by_pixels = {}, {}
        for name, index in sorted(self.cost_items.items(), key=lambda pair: pair[1]):
            code, label, _, ui_index, _, item_index = self.inventory_art(index)
            check(self.text(label, 196) == name, name)
            # Credit pickups and the inventory's two-coin preview use distinct entities.
            if code == 'A5997E86':
                check(name == '信用点' and (ui_index, item_index) == (1334, 694), name)
            else:
                check(ui_index == item_index, name)
            entity = self.equipment_entity(item_index)
            root = self.read(entity)
            resources = (self.read(tag(root, p)) for p in rows(root, 8, 12, 0x8080BAA2))
            # A shared mesh is not enough: the gameplay entity must point back to the cost item.
            check([tag(resource, 1096) for resource in resources if tag(resource, 164) == '808035C3']
                  == [code], f'{name} / {entity}')
            icon = renderer.thumbnail(self.equipment_entity(ui_index))
            icons[name] = save_icon(destination, code, icon, by_pixels)
        return icons

    def reward_slots(self, renderer, entity, index):
        # The entity supplies the surfaces, but the inventory asset can select
        # different symbols on the same boost or implant mesh.
        resource = renderer.resources(entity)[0x80808673]
        selectors = {(tag(self.assets, p), tag(self.assets, p+4))
                     for p in rows(self.assets, 48+72*index+40, 8, 0x8080402D)}
        conditions = [{(tag(resource, q), tag(resource, q+4))
                       for q in rows(resource, p+8, 8, 0x8080BAD0)}
                      for p in equipment.arrays(resource, 0x8080BACC, 24)]
        choices = list(equipment.arrays(resource, 0x80808682, 8))
        palette = [tag(resource, p) for p in equipment.arrays(resource, 0x80800014, 4)]
        slots = []
        matched = set()
        for p in equipment.arrays(resource, 0x80808681, 12):
            size, start, offset = (u32(resource, p+d) for d in (0, 4, 8))
            check(0 < size <= len(palette)-start and offset+size <= len(choices), entity)
            # The final pair terminates the list. Without a selector the first
            # material belongs to this preview entity (e.g. advanced patch kit).
            check(u16(resource, choices[offset+size-1]+2) == NONE, entity)
            hits = []
            for j in range(size-1):
                rule = u16(resource, choices[offset+j]+2)
                overlap = selectors & conditions[rule]
                if overlap:
                    hits.append(j)
                    matched.update(overlap)
            check(len(hits) <= 1, entity)
            slots.append(palette[start + (hits[0] if hits else 0)])
        check(matched == selectors and 'FFFFFFFF' not in slots, f'{entity} / {index}')
        return tuple(slots)

    def reward_icons(self, destination, renderer, build):
        from gear_materials import render

        catalog = json.loads((equipment.SOURCE / 'equipment/equipment.json').read_bytes())
        check(catalog['build'] == build, '装备图鉴构建号')
        weapons = {item['id']: item for item in catalog['items'] if item['kind'] == 'weapon'}
        gear = {item['id'] for item in catalog['items'] if item['kind'] in ('implant', 'core')}
        weapon_labels = {tag(self.labels, p): tag(self.labels, p+16)
                         for p in range(48, 48+u32(self.labels, 8)*32, 32) if tag(self.labels, p) in weapons}
        destination.mkdir(parents=True, exist_ok=True)
        icons, by_pixels = {}, {}
        for index in sorted(self.reward_items):
            code, label, category, ui, style, pickup = self.inventory_art(index)
            name = self.item(index)['name']
            if category == 69:
                # Override pools have their own ID. Confirm the localized string
                # reference against the catalog item before reusing its frame.
                if code in weapons:
                    item = weapons[code]
                else:
                    item, = (w for key, w in weapons.items() if w['name'] == name
                             and self.read(weapon_labels[key])[196:204] == label[196:204])
                check(item['name'] == name, code)
                model = catalog['frames'][str(item['frame'])]['model']
                path = f'equipment/models/{model}-small.webp'
                check((equipment.SOURCE / path).is_file(), path)
                icons[code] = '/' + path
                continue
            # Backpacks have a separate wearable appearance. Other rewards
            # prefer the inventory preview, then the pickup, then the base model.
            backpack = category in (41, 42)
            if backpack:
                check(style != NONE, name)
                asset, entity = style, renderer.style_entity(style)
            else:
                asset = next(v for v in (ui, pickup, style) if v != NONE)
                entity = self.equipment_entity(asset)
            slots = self.reward_slots(renderer, entity, asset)
            if code in gear:
                check(category in (57, 63) and ui == pickup == asset, code)
                image = render(renderer, entity, slots).resize((128, 128), Image.Resampling.LANCZOS)
            else:
                image = renderer.thumbnail(entity, slots, backpack=backpack)
            icons[code] = save_icon(destination, code, image, by_pixels)
        return icons

    # Evaluate only the operations used by these amounts. Unknown expressions fail
    # the export. Server overrides and player progress are absent in the local dump.
    def value(self, code, flags=()):
        stack = []
        for op, key in code:
            if op == 1:
                stack.append(int(key in flags))
            elif op == 2:
                stack.append(int(not stack.pop()))
            elif op == 10:
                var = self.var_rows[key]
                # +6 indicates an explicit default. FFFFFFFF without this bit
                # is an absent override, including the two Cradle XP bonuses.
                stack.append(u32(self.vars, var+8) if u16(self.vars, var+6) else 0)
            elif op == 11:
                stack.append(key)
            elif op == 12:
                stack.append(self.value(terms(self.expressions, self.expr_rows[key]+8), flags))
            elif op in (13, 19, 20):
                right, left = stack.pop(), stack.pop()
                stack.append(int(left > right) if op == 13 else left * right if op == 19 else left // right)
            elif op == 29:
                no, yes, condition = stack.pop(), stack.pop(), stack.pop()
                stack.append(yes if condition else no)
            else:
                raise ValueError(f'未识别的费用表达式 {op} / {key}')
        result, = stack
        return result

    def number(self, string_variable):
        return self.value([(12, self.by_hash[string_variable])])

    def payment(self, key):
        result = []
        for p in rows(self.costs, self.prices[key]+8, 136, 0x808092A1):
            code = terms(self.costs, p+80)
            amount = self.value(code)
            discounted = self.value(code, {self.traxus_flag})
            check(0 < discounted <= amount, key)
            index = u16(self.costs, p)
            entry = dict(**self.item(index), count=amount)
            check(self.cost_items.setdefault(entry['name'], index) == index, entry['name'])
            if discounted != amount:
                entry['discounted'] = discounted
            result.append(entry)
        check(result, key)
        return result

    def level(self, p, q, rank, cap_flag):
        ui, rules = self.ui, self.rules
        title, summary = self.text(ui, p+28), self.text(ui, p+36)
        check(title and summary, p)
        level = dict(title=title, summary=summary)
        # Variables from the Chinese string blocks, including the shared daily cap.
        if tag(ui, p+40) == '2296211F':
            check(summary.endswith('：/'), title)
            level['summary'] = summary[:-1] + str(self.number('F0659662')) + ' 次'
        rewards = []
        for j in rows(ui, p+48, 24, 0x808028E0):
            amount = self.text(ui, j+8)
            variable = {'A4DDA837': '4B720893', 'AEE9FCCB': 'CFBF18D0'}.get(tag(ui, j+12))
            if variable:
                amount = f'+{self.number(variable)}%'
            check(amount and amount != '+%' and not amount.startswith('+-'), title)
            rewards.append(dict(name=self.text(ui, j), value=amount))
        for j in rows(ui, p+64, 40, 0x8080230A):
            index = u16(ui, j)
            self.reward_items.add(index)
            reward = dict(self.item(index), id=tag(self.labels, 48+32*index))
            if count := u32(ui, j+4):
                reward['count'] = count
            quality = u32(ui, j+36)
            if quality != 255:
                reward['tier'] = TIERS[quality]
            rewards.append(reward)
        if rewards:
            level['rewards'] = rewards
        gates = [terms(rules, j) for j in rows(rules, q+32, 48, 0x8080320E)]
        if [(1, cap_flag)] in gates:
            level['finalCapstone'] = True
        cost = u16(rules, q+64)
        if cost == NONE:
            counter, threshold, compare = gates[0]
            check(counter[0] == 10 and threshold[0] == 11 and compare[0] == 14, title)
            level['required'] = threshold[1]
        else:
            cond, = rows(rules, q+16, 8, 0x8080320F)
            track = u32(rules, cond)
            check(track in (rank, rank-1), title)
            level['rank'] = u32(rules, cond+4)
            if track == rank-1:
                level['vip'] = True
            level['costs'] = self.payment(cost)
        return level

    def faction(self, layout, tree):
        data, graph = self.layout, self.tree
        code = tag(graph, tree)
        slug, rank = FACTIONS[code]
        name = self.text(data, layout+4)
        visuals = rows(data, layout+40, 32, 0x80802E47)
        entries = rows(graph, tree+56, 40, 0x808031FE)
        check(len(visuals) == len(entries), name)
        indices = {u16(graph, q): q for q in entries}
        check(len(indices) == len(entries), code)
        def key(i):
            return tag(self.ui, self.ui_rows[i])
        peaks = [i for p, i in zip(visuals, indices) if u16(data, p) == NONE]
        check(len(peaks) == 6, code)
        cap = self.flag(peaks[-1])
        nodes = []
        for pos, (i, edge) in zip(visuals, indices.items()):
            a, b = self.ui_rows[i], self.rule_rows[i]
            check(key(i) == tag(self.rules, b), key(i))
            prev = equipment.shorts(graph, edge+8)
            for parent in prev:
                check(i in equipment.shorts(graph, indices[parent]+24), key(i))
            for child in equipment.shorts(graph, edge+24):
                check(i in equipment.shorts(graph, indices[child]+8), key(i))
            info = rows(self.ui, a+56, 112, 0x80802E0A)
            specs = rows(self.rules, b+16, 104, 0x80803206)
            check(len(info) == len(specs) > 0, key(i))
            levels = [self.level(p, q, rank, cap) for p, q in zip(info, specs)]
            node = dict(id=key(i), type=self.text(self.ui, a+40), levels=levels)
            if i in peaks:
                check(len(levels) == 1 and 'required' in levels[0], key(i))
                node.update(kind='capstone', order=peaks.index(i)+1)
            else:
                group = {'811C9DC5': 'permanent', '4939A587': 'override'}[tag(data, pos+4)]
                icon, = {u16(self.ui, p+24) for p in info}
                check(all('costs' in level for level in levels), key(i))
                node.update(kind=group, row=data[pos], col=data[pos+1],
                            main=bool(u32(data, pos+8)), icon=self.image(icon),
                            parents=[key(parent) for parent in prev])
            nodes.append(node)
        return dict(id=slug, name=name, en=self.text(data, layout+4, True), motto=self.text(data, layout+12),
                    icon=self.emblems[name], nodes=nodes)

    def flag(self, index):
        first = rows(self.rules, self.rule_rows[index]+16, 104, 0x80803206)[0]
        (op, flag), = terms(self.rules, first)
        check(op == 1, index)
        return flag

    def export(self):
        # The other top-level tree belongs to the Cradle. Unreferenced legacy
        # upgrades in the shared text table are intentionally unreachable here.
        ui, graph = self.layout, self.tree
        p, = [x for x in rows(ui, 8, 24, 0x80803483) if tag(ui, x) == 'BD72D979']
        q, = [x for x in rows(graph, 8, 40, 0x8080891F) if tag(graph, x) == tag(ui, p)]
        layouts = rows(ui, p+8, 56, 0x80802E45)
        trees = rows(graph, q+24, 72, 0x808031FB)
        check(len(layouts) == len(trees) == len(FACTIONS), '阵营列表')
        traxus, = [t for t in trees if tag(graph, t) == '77E8E5BC']
        final = u16(graph, rows(graph, traxus+56, 40, 0x808031FE)[-1])
        self.traxus_flag = self.flag(final)
        return [self.faction(x, y) for x, y in zip(layouts, trees)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path)
    parser.add_argument('--build', required=True)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    reader = Factions(args.dump)
    factions = reader.export()
    (args.output / 'icons').mkdir(parents=True, exist_ok=True)
    for key, image in reader.images.items():
        image.save(args.output / 'icons' / f'{key}.webp', lossless=True)
    # Lobby ornament rendered to the left of the six capstones.
    key = '80A92B2B'
    header = reader.read(key)
    w, h = u16(header, 34), u16(header, 36)
    check((u16(header, 4), w, h) == (98, 656, 560), key)
    pixels = texture2ddecoder.decode_bc7(reader.read(reader.buffers[key]), w, h)
    glyph = Image.frombytes('RGBA', (w, h), pixels, 'raw', 'BGRA')
    glyph.save(args.output / 'capstone.webp', lossless=True)
    renderer = MaterialRenderer(reader)
    icons = reader.material_icons(args.output / 'data', renderer)
    rewards = reader.reward_icons(args.output / 'rewards', renderer, args.build)
    result = dict(build=args.build, materials=icons, rewardImages=rewards, factions=factions)
    text = json.dumps(result, ensure_ascii=False, separators=(',', ':')).replace('},{"id":', '},\n{"id":')
    (args.output / 'data.json').write_bytes((text + '\n').encode('utf8'))
    nodes = [node for fac in factions for node in fac['nodes']]
    print(Counter(node['kind'] for node in nodes), sum(len(n['levels']) for n in nodes), len(reader.images))


if __name__ == '__main__':
    main()
