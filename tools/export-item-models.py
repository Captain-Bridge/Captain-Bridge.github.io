"""Render inventory images from an offline dump and link them to the static site."""
import argparse
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path

import numpy as np
from PIL import Image

import chip_materials
import collectibles
import gear_materials
import showroom
import store_materials
import yokai_pack
from equipment_models import tag, raster, shade
from faction_materials import MaterialRenderer, view_basis, OFFSETS

F = import_module('export-factions')
SOURCE = F.equipment.SOURCE
NONE = 0xffff


def subroutine(renderer, entity):
    # The six vault entries share the BCH token. The second mesh batch
    # contains a signed distance field for the lettering and arrows.
    dump = renderer.dump
    resource = renderer.resources(entity)[0x80808673]
    palette = [tag(resource, p) for p in F.equipment.arrays(resource, 0x80800014, 4)]
    # Multi-condition palettes terminate each range with the default material.
    slots = tuple(palette[F.u32(resource, p+4) + F.u32(resource, p) - 1]
                  for p in F.equipment.arrays(resource, 0x80808681, 12))
    F.check(slots == ('80A82697', '80A8290B') and '80A5EB82' in renderer.inputs(slots[0])
            and '80A5EAA9' in renderer.inputs(slots[1]), entity)
    points, normals, uv, batches = renderer.mesh(renderer.mesh_key(entity), material_slots=slots)
    basis = view_basis(np.eye(3, dtype=np.float32), 0, 58)
    view = points @ basis
    view = (view - (view.max(0)+view.min(0)) * .5) * (960 / np.ptp(view[:, 0])) + 512
    depth = np.full((1024, 1024), -1e6, np.float32)
    lighting = np.zeros((1024, 1024, 3), np.float32)
    colors = np.zeros((1024, 1024, 3), np.uint8)
    raster(view, normals @ basis, np.vstack(batches[slots[0]]), uv, renderer.pixels('80A5EB82'),
           depth, lighting, colors)
    header = dump.read('80A5EAA9')
    F.check(F.u16(header, 4) == 61, 'BCH')
    w, h = F.u16(header, 34), F.u16(header, 36)
    mask = np.frombuffer(dump.read(tag(header, 60)), np.uint8, w*h).reshape(h, w, 1)
    # Interpolate the signed distances before thresholding the tiny glyphs.
    mask = np.asarray(Image.fromarray(mask[:, :, 0]).resize(
        (w*2, h*2), Image.Resampling.BILINEAR))[:, :, None]
    samples = np.zeros_like(colors)
    layer = np.full_like(depth, -1e6)
    raster(view, normals @ basis, np.vstack(batches[slots[1]]), uv,
           np.repeat(mask, 3, axis=2), layer, np.zeros_like(lighting), samples)
    alpha = np.clip((samples[:, :, :1].astype(np.float32) - 125) / 5, 0, 1)
    alpha[layer < depth] = 0
    colors = (colors * .74 * (1 - alpha) + 32 * alpha).astype(np.uint8)
    image = Image.fromarray(shade(depth, lighting, colors, OFFSETS))
    return image.resize((640, 640), Image.Resampling.LANCZOS)


def reward_preview(reader, label):
    # Box and merchandise previews are already rendered in the UI atlas.
    handle = reader.read(tag(reader.icons, 64 + F.u16(label, 192) * 32))
    atlas = reader.read(tag(handle, 24))
    sizes = {}
    for schema in (0x80805355, 0x80805356):
        for p in F.equipment.arrays(atlas, schema, 4):
            key = tag(atlas, p)
            header = reader.read(key)
            F.check(F.u16(header, 4) == 28, key)
            sizes[key] = F.u16(header, 34), F.u16(header, 36)
    key = max(sizes, key=lambda t: sizes[t][0])
    F.check(min(sizes[key]) >= 640, key)
    return Image.frombytes('RGBA', sizes[key], reader.read(reader.buffers[key]))


def image_targets(node, path=()):
    if isinstance(node, list):
        for child in node:
            yield from image_targets(child, path)
    if isinstance(node, dict):
        if 'id' in node:
            path = (*path, node['id'])
            if 'image' in node or 'detailImage' in node:
                yield '/'.join(path), node
        # A collectible's log has its own illustration and a separate identity.
        for key, child in node.items():
            if key not in ('logs', 'bundles'):
                yield from image_targets(child, path)


def link_images(entries, images):
    paths = sorted((SOURCE / 'marathon-lore/content/modules').glob('*.json'))
    paths.append(SOURCE / 'store/content/modules/store.json')
    changes = {}
    seen = set()
    for path in paths:
        original = path.read_text(encoding='utf8')
        module = json.loads(original)
        replacements = {}
        for key, node in image_targets(module):
            if key not in entries:
                continue
            F.check(key not in seen, key)
            seen.add(key)
            if node.get('shellArt'):
                continue  # The shell selector has dedicated artwork for this exact style.
            stem = images[entries[key]]
            for field in ('image', 'detailImage', 'coverImage', 'iconImage'):
                if not node.get(field):
                    continue
                suffix = '-small' if field == 'iconImage' else ''
                target = f'/item-models/{stem}{suffix}.webp'
                old = node[field]
                replacements[old] = target
                node[field] = target
        # Keep formatting in hand-edited modules. Do not change a shared URL if
        # another entry, log or bundle still needs the original artwork.
        updated = original
        for old, new in replacements.items():
            updated = updated.replace(json.dumps(old, ensure_ascii=False), json.dumps(new))
        if json.loads(updated) != module:
            # A single shared icon can resolve to several different models.
            updated = json.dumps(module, ensure_ascii=False, indent=2) + '\n'
        if updated != original:
            changes[path] = updated
    F.check(seen == set(entries), sorted(set(entries) - seen))
    for path, text in changes.items():
        path.write_text(text, encoding='utf8', newline='\n')


def save_art(folder, code, image, by_pixels):
    F.check(image.mode == 'RGBA' and image.getbbox(), code)
    digest = image.size, sha256(image.tobytes()).digest()
    if digest not in by_pixels:
        image.save(folder / f'{code}.webp', quality=91, method=5)
        small = image.copy()
        small.thumbnail((224, 192), Image.Resampling.LANCZOS)
        small.save(folder / f'{code}-small.webp', quality=88, method=5)
        by_pixels[digest] = code
    return by_pixels[digest]


def export(folder, showroom_only=False, backpack_only=False, collections_only=False, gear_only=False,
           store_only=False, chips_only=False, codex_weapons_only=False):
    manifest = json.loads(Path(__file__).with_name('item-models.json').read_bytes())
    catalog = json.loads((SOURCE / 'equipment/equipment.json').read_bytes())
    F.check(catalog['build'] == manifest['build'], '装备与物品图片版本')
    entries = manifest['entries']
    collections = {path: code for path, code in entries.items()
                   if path.startswith('world/') and '_collection/' in path}
    collectible_codes = set(collections.values())
    gear = {} if backpack_only or collections_only else {item['id']: item for item in catalog['items']}
    chips = {code for code, item in gear.items() if item['kind'] == 'mod' and item['type'] == '芯片'}
    if gear_only:
        gear = {k: v for k, v in gear.items() if v['kind'] in ('core', 'implant')}
    elif chips_only:
        gear = {code: gear[code] for code in chips}
    reader = F.Factions(folder)
    renderer = MaterialRenderer(reader)
    indices = {tag(reader.labels, 48+32*i): i for i in range(F.u32(reader.labels, 8))}
    if not (collections_only or gear_only or chips_only):
        reader.slots = reader.read('80A84204')
    parents = {}
    for code, item in gear.items():
        if item['kind'] != 'weapon':
            continue
        index = indices[code]
        config = reader.read(tag(reader.config, 80+32*index))
        for frame, members, _, _ in reader.sockets(config):
            if frame == item['frame']:
                for skin in members:
                    other = parents.setdefault(skin, index)
                    F.check(gear[tag(reader.labels, 48+32*other)]['frame'] == frame, skin)

    dest = SOURCE / 'item-models'
    dest.mkdir(exist_ok=True)
    equipment = {k for k, v in gear.items() if v['kind'] != 'weapon'}
    images, by_pixels, cache = {}, {}, {}
    # A partial run still resolves parents from the same inventory tables.
    shop = {code for path, code in entries.items() if path.startswith('store/')}
    # Reuse a published image name when a new grade shares its preview. Other
    # pages (including the schema catalog) may already link to that filename.
    module = SOURCE / 'equipment/item-models.mjs'
    current = {}
    if module.exists():
        current = json.loads(module.read_text('utf8').split('export const itemModels = ', 1)[1].strip().removesuffix(';'))
    published = set(current.values())

    def render_order(code):
        return code in equipment and code not in published, code

    if gear_only or chips_only:
        # Validate the existing sharing scheme before writing any partial export.
        owners = {}
        for code in sorted(equipment, key=render_order):
            key, _, category, ui, style, pickup = reader.inventory_art(indices[code])
            # Several chip UI indices point to the same inventory model.
            asset = reader.equipment_entity(ui) if chips_only else ui
            owner = owners.setdefault((category, asset), code)
            F.check(key == code and current.get(code) == owner, '装备图片索引变更，请执行完整导出')
        F.check(owners and not set(owners.values()).intersection(
            v for k, v in current.items() if k not in equipment), '装备图片与其他类别共用，请执行完整导出')
        selected = equipment
    elif collections_only:
        F.check(collectible_codes, '请检查世界收藏品索引')
        selected = collectible_codes
    elif backpack_only:
        F.check(yokai_pack.ITEM in shop, '请检查商店背包索引')
        selected = {yokai_pack.ITEM}
    elif store_only:
        F.check(shop and yokai_pack.ITEM in shop, '请检查商店模型索引')
        selected = shop
    elif codex_weapons_only:
        selected = {code for code in entries.values() if code not in shop and indices[code] in parents}
        F.check(selected, '请检查百科武器外观索引')
    elif showroom_only:
        store = json.loads((SOURCE / 'store/content/modules/store.json').read_bytes())
        selected = set(manifest['references']) | {
            entries['store/' + item['id']] for item in store['items'] if item.get('showroom')}
        F.check(selected and selected <= set(entries.values()), '请检查外观索引')
    else:
        selected = set(entries.values()) | equipment
    for code in sorted(selected, key=render_order):
        i = indices[code]
        signature = None
        label = reader.read(tag(reader.labels, 64+32*i))
        if not F.equipment.pointer(label, 136):
            F.check(code not in equipment and code not in collectible_codes and F.u16(label, 192) != NONE, code)
            images[code] = save_art(dest, code, reward_preview(reader, label), by_pixels)
            continue
        key, _, category, ui, style, pickup = reader.inventory_art(i)
        F.check(key == code, code)
        if code in gear and gear[code]['kind'] in ('core', 'implant'):
            kind = gear[code]['kind']
            F.check(category == (63 if kind == 'core' else 57) and ui == pickup != NONE, code)
            signature = kind, ui
            if signature in cache:
                images[code] = cache[signature]
                continue
            entity = reader.equipment_entity(ui)
            image = gear_materials.render(renderer, entity, reader.reward_slots(renderer, entity, ui))
        elif code in chips:
            F.check(category == 68 and ui != NONE, code)
            entity = reader.equipment_entity(ui)
            image = chip_materials.render(renderer, entity, reader.reward_slots(renderer, entity, ui))
        elif code in collectible_codes:
            F.check(category == 66 and ui in collectibles.VIEWS, f'请检查收藏品资源 {code}')
            image = collectibles.render(renderer, ui, reader.equipment_entity(ui))
        elif code == yokai_pack.ITEM:
            F.check(category == 41 and style != NONE, '妖怪之担外观索引')
            image = yokai_pack.render(renderer, i, renderer.style_entity(style))
        elif code in shop or i in parents:
            # The same skin can appear in the Codex, gallery and loadout.
            # Always use the shop's material passes and assembled preview.
            F.check(style != NONE and (i in parents or category in (*range(7), 39, 43, 49)),
                    f'请检查商店外观类型 {code}')
            image = store_materials.render(renderer, i, renderer.style_entity(style), category, parents.get(i))
        elif ui in range(1033, 1039):
            image = subroutine(renderer, reader.equipment_entity(ui))
        elif category in (*range(7), 43, 49):
            image = showroom.render(renderer, i, renderer.style_entity(style), category)
        else:
            if category in (39, 41):
                asset = style
                entity = renderer.style_entity(style)
            else:
                # An attachment's pickup can be a generic box. Prefer the UI
                # entity, then the fitted part. Chips have a dedicated UI model.
                asset = next(v for v in (ui, style, pickup) if v != NONE)
                entity = reader.equipment_entity(asset)
            slots = reader.reward_slots(renderer, entity, asset)
            if category == 59:
                slots = None  # The BC1 input on cost items is a mask.
            angle = (78, 10) if category == 39 else None
            signature = entity, slots, angle, code in equipment
            if signature in cache:
                images[code] = cache[signature]
                continue
            size = 512 if code in equipment else 768
            image = renderer.thumbnail(entity, slots, backpack=category == 41, size=size, angle=angle)
        images[code] = save_art(dest, code, image, by_pixels)
        if signature is not None:
            cache[signature] = images[code]
    if gear_only or chips_only:
        F.check(all(current[k] == v for k, v in images.items()), '装备图片索引变更，请执行完整导出')
        kind = '武器芯片' if chips_only else '核心与植入物'
        print(f'{len(images)} 条{kind}记录，{len(by_pixels)} 组图片')
        return
    if collections_only:
        link_images(collections, images)
        print(f'{len(collections)} 个世界收藏品，{len(by_pixels)} 组图片')
        return
    if showroom_only or backpack_only or store_only or codex_weapons_only:
        F.check(all(images[k] == k for k in selected), '预览图重复，请执行完整导出')
        print(f'{len(images)} 组外观预览')
        return
    link_images(entries, images)
    lookup = {key: images[key] for key in sorted(equipment)}
    (SOURCE / 'equipment/item-models.mjs').write_text(
        '// Generated by tools/export-item-models.py\nexport const itemModels = ' +
        json.dumps(lookup, indent=2) + ';\n', encoding='utf8', newline='\n')
    print(f'{len(entries)} 个百科与商店条目，{len(equipment)} 件装备，{len(by_pixels)} 组图片')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--showroom', action='store_true', help='只重新导出展示用外壳与商店武器风格')
    mode.add_argument('--store', action='store_true', help='只导出商店外壳、武器风格、挂件和背包')
    mode.add_argument('--codex-weapons', action='store_true', help='只导出百科与外观目录共用的非商店武器风格')
    mode.add_argument('--backpack', action='store_true', help='只重新导出商店背包「妖怪之担」')
    mode.add_argument('--collections', action='store_true', help='只重新导出百科世界收藏品')
    mode.add_argument('--cores-implants', action='store_true', help='只重新导出装备图鉴的核心与植入物')
    mode.add_argument('--chips', action='store_true', help='只重新导出武器芯片正视图')
    args = parser.parse_args()
    export(args.dump, args.showroom, args.backpack, args.collections, args.cores_implants,
           args.store, args.chips, args.codex_weapons)
