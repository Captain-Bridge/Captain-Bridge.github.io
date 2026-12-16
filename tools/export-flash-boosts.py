"""Attach inventory renders to the multilingual Expedition catalog from a local dump."""
import argparse
from importlib import import_module
import json
from pathlib import Path

from PIL import Image

from faction_materials import MaterialRenderer

factions = import_module('export-factions')
SOURCE = factions.equipment.SOURCE
CATALOG = SOURCE / 'flash-boosts'


def inventory(reader):
    # The dump may be partial. Only the Flash Boost (category 53) labels and
    # their definitions are needed, in addition to the shared index tables.
    found = {}
    for index in range(factions.u32(reader.labels, 8)):
        key = factions.tag(reader.labels, 64 + index * 32)
        if not (reader.raw / key).is_file():
            continue
        label = reader.read(key)
        field = factions.equipment.pointer(label, 136)
        if not field or factions.tag(label, field-4) != '808030B9' or factions.u16(label, field+2) != 53:
            continue
        code, _, _, asset, _, pickup = reader.inventory_art(index)
        name = reader.text(label, 196), reader.text(label, 196, True)
        if not all(name) or name in found or asset == factions.NONE or asset != pickup:
            raise ValueError(f'闪刷名称或外观引用不明确 {code} / {name}')
        found[name] = code, asset
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path)
    parser.add_argument('--build', required=True)
    parser.add_argument('--output', type=Path, default=CATALOG)
    args = parser.parse_args()
    boosts = json.loads((CATALOG / 'boosts.json').read_bytes())
    tree = json.loads((SOURCE / 'factions/data.json').read_bytes())
    if tree['build'] != args.build:
        raise ValueError('请先核对同一构建号的阵营奖励图片')
    reader = factions.Factions(args.dump)
    renderer = MaterialRenderer(reader)
    by_name = inventory(reader)
    pending = {}
    shared = 0
    for boost in boosts:
        name = boost['name']['cn'], boost['name']['en']
        if name not in by_name:
            raise ValueError(f'未匹配到唯一的游戏内闪刷 {name}')
        code, asset = by_name.pop(name)
        entity = reader.equipment_entity(asset)
        slots = reader.reward_slots(renderer, entity, asset)
        image = renderer.thumbnail(entity, slots)
        url = tree['rewardImages'].get(code)
        if url:
            # WebP discards hidden RGB at zero alpha. Compare premultiplied pixels.
            with Image.open(SOURCE / url.lstrip('/')) as existing:
                if existing.size != image.size or existing.convert('RGBa').tobytes() != image.convert('RGBa').tobytes():
                    raise ValueError(f'阵营奖励图片与闪刷不一致 {code} / {name}')
            shared += 1
        else:
            url = f'/flash-boosts/images/{code}.webp'
            pending[code] = image
        boost['image'] = url

    if by_name or len(pending) + shared != len(boosts):
        raise ValueError(f'闪刷目录范围发生变化，请核对 {list(by_name)}')
    destination = args.output / 'images'
    destination.mkdir(parents=True, exist_ok=True)
    for code, image in pending.items():
        image.save(destination / f'{code}.webp', lossless=True, method=6)
    rows = ',\n  '.join(json.dumps(boost, ensure_ascii=False) for boost in boosts)
    (args.output / 'boosts.json').write_bytes(('[\n  ' + rows + '\n]\n').encode('utf8'))
    print(f'{len(boosts)} 种闪刷，复用阵营图片 {shared} 张，单独渲染 {len(pending)} 张')


if __name__ == '__main__':
    main()
