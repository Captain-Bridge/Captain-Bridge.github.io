"""Export native card, insignia and sticker artwork from an offline Marathon dump."""
import argparse
from importlib import import_module
import json
from pathlib import Path
import re

from PIL import Image

from equipment_models import tag
from faction_materials import MaterialRenderer

F = import_module('export-factions')
SOURCE = F.equipment.SOURCE
MANIFEST = Path(__file__).with_name('store-art.json')


def profile(reader, index, kind):
    label = reader.read(tag(reader.labels, 64 + 32 * index))
    pos = 48 + F.u16(label, 192) * 32
    F.check(tag(reader.icons, pos) == tag(reader.labels, 48 + 32 * index), index)
    handle = reader.read(tag(reader.icons, pos + 16))
    atlas = reader.read(tag(handle, 24))
    # All three card compositions are separately authored. Never crop the
    # vertical art to obtain a horizontal banner.
    sizes = {(552, 828): '', (632, 152): '-wide', (392, 152): '-small'} if kind == 3 else {(92, 92): ''}
    images = {}
    for p in F.equipment.arrays(atlas, 0x80805356, 4):
        key = tag(atlas, p)
        header = reader.read(key)
        w, h = F.u16(header, 34), F.u16(header, 36)
        size, = (s for s in sizes if (w, h) in (s, (s[0] * 4, s[1] * 4)))
        suffix = sizes[size]
        F.check(F.u16(header, 4) == 28 and suffix not in images, key)
        pixels = reader.read(reader.buffers[key])
        F.check(len(pixels) == 4 * w * h, key)
        images[suffix] = Image.frombytes('RGBA', (w, h), pixels)
    F.check(set(images) == set(sizes.values()), index)
    return images


def sticker(renderer, index):
    reader = renderer.dump
    code, _, category, _, style, _ = reader.inventory_art(index)
    F.check(category == 40, code)
    entity = reader.read(renderer.style_entity(style))
    parts = (reader.read(tag(entity, p)) for p in F.rows(entity, 8, 12, 0x8080BAA2))
    decal, = (part for part in parts if tag(part, 164) == '80809F4A')
    # The decal palette moves with the number of style parameters.
    # Follow its material passes and resolve their 64-bit texture handles.
    marker = bytes.fromhex('0500ffffff000000')
    F.check(decal.count(marker) == 1, code)
    palette = reader.read(tag(decal, decal.index(marker) + len(marker)))
    colors = set()
    for pos in F.equipment.arrays(palette, 0x80800014, 4):
        mat = reader.read(tag(palette, pos))
        for p in F.equipment.arrays(mat, 0x808086C6, 24):
            key = reader.hashes[mat[p+16:p+24][::-1].hex().upper()]
            if key in reader.buffers:
                header = reader.read(key)
                # Exclude shared masks and the 256 px shader lookup table.
                if F.u16(header, 4) in (72, 99) and max(F.u16(header, 34), F.u16(header, 36)) >= 512:
                    colors.add(key)
    key, = colors
    bgra = renderer.pixels(key)
    if code == 'C19ED2F4':
        # Unrestrained packs several poses in one texture. The inventory
        # preview is the outstretched leap in the middle column.
        F.check(key == '80ABF919' and bgra.shape == (1552, 1536, 4), key)
        bgra = bgra[302:558, 512:1024]
    return {'': Image.fromarray(bgra[:, :, [2, 1, 0, 3]])}


def verify_catalog(reader, registry, rows, catalog, manifest):
    # The inventory source is not an offer, a price or a rotation schedule.
    F.check(reader.text(reader.read('80A84135'), 48 + 28 * 591 + 8) == '商店', '商店来源')
    models = json.loads(MANIFEST.with_name('item-models.json').read_bytes())
    F.check(models['build'] == manifest['build'], '外观构建号')
    entries = {**models['entries'], **manifest['entries']}
    listed = set()
    for code, pos in rows.items():
        if F.u16(registry, pos+48) != 591:
            continue
        offset = 48 + 32 * F.u16(registry, pos+4)
        F.check(tag(reader.labels, offset) == code, code)
        if reader.text(reader.read(tag(reader.labels, offset+16)), 196).strip():
            listed.add(code)
    published = [entries['store/' + item['id']] for item in catalog['items']
                 if item.get('availability') != 'archive' and item.get('origin', '商店') == '商店']
    F.check(len(published) == len(listed) and set(published) == listed, sorted(listed ^ set(published)))
    print(f'{len(listed)} 件有名称且来源为商店的外观已核对')


def verify_archive(reader, rows, registry, manifest):
    # The same name may occur across three ranked seasons. Use the award
    # on the challenge, not the label or the order of adjacent handles.
    challenges = reader.read('80A84157')
    title_tag = bytes.fromhex('e9288080')
    award_tag = bytes.fromhex('be238080')
    titles = {}
    for match in re.finditer(re.escape(award_tag), challenges):
        i = F.u16(challenges, match.end())
        if i >= F.u32(reader.labels, 8):
            continue
        code = tag(reader.labels, 48 + 32*i)
        if code not in rows or F.u32(registry, rows[code]+24) not in (3, 4, 6):
            continue
        pos = challenges.rfind(title_tag, 0, match.start())
        F.check(pos >= 0 and pos % 4 == 0, code)
        titles.setdefault(code, set()).add(reader.text(challenges, pos+8))

    target_nodes = import_module('export-item-models').image_targets
    seen = set()
    for file in (SOURCE / 'marathon-lore/content/modules').glob('*.json'):
        for path, node in target_nodes(json.loads(file.read_bytes())):
            if not node.get('cosmeticType'):
                continue
            code = manifest['entries'][path]
            F.check(node['title'] in titles.get(code, ()) and node['image'] == f'/cosmetics/{code}.webp', path)
            seen.add(code)
    F.check(seen == titles.keys(), sorted(seen ^ titles.keys()))
    print(f'{len(seen)} 件百科奖励已按挑战与物品编号核对')


def export(dump, destination):
    manifest = json.loads(MANIFEST.read_bytes())
    catalog = json.loads((SOURCE / 'store/content/modules/store.json').read_bytes())
    F.check(manifest['build'] == catalog['build'], '商店图片构建号')
    reader = F.Factions(dump)
    renderer = MaterialRenderer(reader)
    registry = reader.read('80A8424C')
    rows = {tag(registry, p): p for p in F.rows(registry, 8, 104, 0x80808FA4)}
    verify_catalog(reader, registry, rows, catalog, manifest)
    verify_archive(reader, rows, registry, manifest)
    destination.mkdir(parents=True, exist_ok=True)
    count = 0
    for code in sorted(set(manifest['entries'].values())):
        pos = rows[code]
        index, kind = F.u16(registry, pos+4), F.u32(registry, pos+24)
        F.check(tag(reader.labels, 48 + 32 * index) == code and kind in (3, 4, 6), code)
        images = sticker(renderer, index) if kind == 6 else profile(reader, index, kind)
        for suffix, image in images.items():
            F.check(image.getbbox(), code)
            image.save(destination / f'{code}{suffix}.webp', lossless=kind != 3,
                       exact=True, quality=94, method=5)
            count += 1
    print(f'{len(manifest["entries"])} 个条目，{count} 张原生构图')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path)
    parser.add_argument('--output', type=Path, default=SOURCE / 'cosmetics')
    args = parser.parse_args()
    export(args.dump, args.output)
