"""Export obtainable appearances and their compatible frames from an offline inventory dump."""
import argparse
from collections import Counter
from importlib import import_module
import json
from pathlib import Path
import re

from PIL import Image
import texture2ddecoder

from contract_tables import BUILD, SOURCE, check, h, rows, tag, u

E = import_module('export-item-models')
A = import_module('export-store-art')
ROOT = SOURCE.parent
STORE = SOURCE / 'store'
SHELLS = {0: '鲁克', 1: '暴徒', 2: '救援', 3: '毁灭者', 4: '盗贼',
          5: '侦察', 6: '刺客', 43: '哨兵', 49: '毕肖'}
SHELL_IDS = {0: 'rook', 1: 'vandal', 2: 'triage', 3: 'destroyer', 4: 'thief',
             5: 'recon', 6: 'assassin', 43: 'sentinel', 49: 'bishop'}


def illustration(read, icons, label, code):
    # The icon row has its own identity. Follow the label's index, never a
    # matching title or a neighbouring skin's image (White Rabbit vs V2).
    index = h(label, 192)
    if index == 0xffff:
        return None
    check(index < u(icons, 8), code)
    handle = read(tag(icons, 64 + 32*index))
    atlas = read(tag(handle, 24))
    check(len(atlas) == 148 and u(atlas, 128) == 1 and
          tag(atlas, 136) in ('80805355', '80805356'), f'外壳图集格式变化 {code}')
    return tag(atlas, 144)


def decode(read, buffers, texture):
    header = read(texture)
    w, height, fmt = h(header, 34), h(header, 36), h(header, 4)
    check((w, height) == (2856, 1896), f'外壳插画尺寸变化 {texture}')
    key = tag(header, 60)
    raw = read(buffers[texture] if key == 'FFFFFFFF' else key)
    if fmt == 28:
        return Image.frombytes('RGBA', (w, height), raw)
    decoder = {71: texture2ddecoder.decode_bc1, 98: texture2ddecoder.decode_bc7}[fmt]
    return Image.frombytes('RGBA', (w, height), decoder(raw, w, height), 'raw', 'BGRA')


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf8', newline='\n')


def weapon_parents(reader, gear):
    indices = {tag(reader.labels, 48+32*i): i for i in range(u(reader.labels, 8))}
    reader.slots = reader.read('80A84204')
    parents = {}
    for weapon in gear['items']:
        if weapon['kind'] != 'weapon':
            continue
        idx = indices[weapon['id']]
        config = reader.read(tag(reader.config, 80+32*idx))
        for frame, members, _, _ in reader.sockets(config):
            if frame == weapon['frame']:
                for style in members:
                    first = parents.setdefault(style, (frame, idx, weapon['en']))
                    check(first[0] == frame, f'武器外观跨型号 {style}')
    return parents


def inventory(reader):
    registry, sources = reader.read('80A8424C'), reader.read('80A84135')
    challenges = reader.read('80A84157')
    # A few rewards only specify a challenge award, without a source label.
    awards = {}
    for match in re.finditer(bytes.fromhex('be238080'), challenges):
        p = challenges.rfind(bytes.fromhex('e9288080'), 0, match.start())
        if p >= 0:
            awards[h(challenges, match.end())] = p+8
    for p in rows(registry, 8, 104, 0x8fa4):
        kind = u(registry, p+24)
        if kind not in (0, 1, 2, 5, 6):
            continue
        code, idx, src = tag(registry, p), h(registry, p+4), h(registry, p+48)
        if src == 0xffff and idx not in awards:
            continue
        check(tag(reader.labels, 48+idx*32) == code, code)
        label = reader.read(tag(reader.labels, 64+idx*32))
        if not reader.text(label, 196).strip():
            continue
        item, label, category, _, style, _ = reader.inventory_art(idx)
        check(item == code and style != 0xffff, code)
        origin = [reader.text(sources, 56+28*src, en) for en in (False, True)] if src != 0xffff else ['百科', 'Codex']
        check(all(origin), code)
        strings = [dict(title=reader.text(label, 196, en), description=reader.text(label, 224, en),
                        origin=origin[en]) for en in (False, True)]
        if src == 0xffff:
            for en in (False, True):
                strings[en]['challenge'] = reader.text(challenges, awards[idx], en)
        texture = illustration(reader.read, reader.icons, label, code) if kind == 0 else None
        yield code, idx, kind, category, style, strings, texture


def picture(renderer, item, idx, kind, category, style, parent, texture, shared, refresh):
    code = item['code']
    if texture and not shared:
        folder = STORE / 'assets/shells'
        folder.mkdir(parents=True, exist_ok=True)
        if refresh or any(not (folder / (texture+s)).is_file() for s in ('.webp', '-small.webp')):
            image = decode(renderer.dump.read, renderer.dump.buffers, texture)
            image.save(folder / (texture+'.webp'), quality=88, method=5)
            image.thumbnail((672, 448), Image.Resampling.LANCZOS)
            image.save(folder / (texture+'-small.webp'), quality=86, method=5)
        item.pop('showroom', None)
        item['shellArt'] = texture
        stem = '/store/assets/shells/' + texture
    else:
        # Never show the same stock painting for different colorways.
        item.pop('shellArt', None)
        stem = ('/cosmetics/' if kind == 6 else '/item-models/') + code
        if not (SOURCE / (stem[1:]+'.webp')).is_file():
            folder = STORE / 'assets/looks'
            folder.mkdir(parents=True, exist_ok=True)
            stem = '/store/assets/looks/' + code
            if refresh or not (folder / (code+'.webp')).is_file() or (kind != 6 and not (folder / (code+'-small.webp')).is_file()):
                if kind == 6:
                    image = A.sticker(renderer, idx)['']
                    check(image.getbbox(), code)
                    image.save(folder / (code+'.webp'), lossless=True, method=4)
                else:
                    image = E.store_materials.render(renderer, idx, renderer.style_entity(style), category, parent, size=1440)
                    E.save_art(folder, code, image, {})
    item['detailImage'] = stem + '.webp'
    item['iconImage'] = stem + ('.webp' if kind == 6 else '-small.webp')
    item['coverImage'] = item['iconImage'] if item.get('shellArt') else item['detailImage']


def export(dump, refresh=False):
    path = STORE / 'content/modules/store.json'
    store = json.loads(path.read_bytes())
    gear = json.loads((SOURCE / 'equipment/equipment.json').read_bytes())
    check(store['build'] == gear['build'] == BUILD, '外观构建号')
    reader = E.F.Factions(dump)
    renderer = E.MaterialRenderer(reader)
    parents = weapon_parents(reader, gear)
    # Keep hand-edited documents, existing bookmarks and the one archived URL.
    legacy = {}
    for file in ('item-models.json', 'store-art.json'):
        manifest = json.loads(Path(__file__).with_name(file).read_bytes())
        check(manifest['build'] == BUILD, file)
        legacy.update(manifest['entries'])
    saved = {}
    for item in store['items']:
        if 'bodyFile' in item:
            code = legacy['store/' + item['id']]
            item['code'] = code
            if item.get('availability') != 'archive':
                item['origin'] = '商店'
            check(code not in saved, code)
            saved[code] = item
    store['items'] = list(saved.values())
    translations = {}
    records = list(inventory(reader))
    counts = Counter(row[-1] for row in records)
    seen = set()
    for code, idx, kind, cat, style, (zh, en), texture in records:
        check(code not in seen, code)
        seen.add(code)
        parent = None
        props = {}
        if kind == 0:
            model = SHELL_IDS[cat]
            props['shell'] = model
            zh['category'] = SHELLS[cat] + '疾行者外壳'
            en['category'] = ('ROOK' if model == 'rook' else model.title()) + ' Runner Shell'
        elif kind in (1, 2):
            frame, parent, name = parents[idx]
            props['frame'] = frame
            zh['category'] = gear['frames'][str(frame)]['name'] + '武器风格'
            en['category'] = name + ' Weapon Style'
        else:
            zh['category'], en['category'] = ('武器挂件', 'Weapon Charm') if kind == 5 else ('武器贴纸', 'Weapon Sticker')
        if code in saved:
            item = saved[code]
            check(item['origin'] == zh['origin'] and item['category'] == zh['category'], code)
            item['title'] = zh['title']
            item['rarity'] = reader.item(idx)['tier']
            translations[item['id']] = {'title': en['title']}
        else:
            item = dict(id='cosmetic_'+code, code=code, rarity=reader.item(idx)['tier'], **zh)
            store['items'].append(item)
            translations[item['id']] = en
        item.update(props)
        picture(renderer, item, idx, kind, cat, style, parent, texture, counts[texture] > 1, refresh)

    check(all(k in seen or i.get('availability') or i['category'] in ('档案徽标', '档案背景', '背包外观')
              for k, i in saved.items()), '原有商店物品的来源变更')
    check(len(seen) == 609, '请核对新增或移除的外观和获取来源')
    hero = 'cosmetic_0B9256A5'
    store['spotlight'] = [dict(id=hero, theme='amber')] + [p for p in store['spotlight'] if p['id'] != hero]
    store['highlights'] = [hero] + [k for k in store['highlights'] if k != hero]
    count = sum(i.get('availability') != 'archive' for i in store['items'])
    index = STORE / 'content/index.json'
    data = json.loads(index.read_bytes())
    for section in (store, data[0]):
        section.update(title='外观', count=f'{count} 件外观', summary='按型号和获取来源浏览外壳、武器、挂坠、贴纸与档案外观。')
    write(path, store)
    write(index, data)
    write(ROOT / 'locales/en/appearances.json', translations)
    print(f'{len(seen)} 件可核实来源的外观，含 {sum(v == 1 for v in counts.values())} 张专属外壳插画，共 {count} 件')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path)
    parser.add_argument('--refresh', action='store_true', help='重绘专属插画和新增模型')
    args = parser.parse_args()
    export(args.dump, args.refresh)
