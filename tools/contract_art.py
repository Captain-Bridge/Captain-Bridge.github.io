"""Export full-size contract story banners from the offline investment snapshot."""
from collections import defaultdict

from contract_tables import CATEGORIES, check, h, rows, tag, u

SIZE = (944, 340)


def export_art(reader, dataset, snapshot, output):
    files = snapshot / "story-art" / "files"
    with (snapshot / "inv" / "index.tsv").open() as stream:
        entries = {code: (ref, int(kind), int(size)) for code, ref, kind, _, size, _, _ in
                   (line.split() for line in stream) if kind in ("16", "32", "40")}
    icons = reader.inv("80A84117")
    slots = rows(icons, 8, 32, 0x71C6)
    indices = {tag(reader.ui, p): h(reader.ui, p + 4) for p in reader.cards}
    missing = set()
    images = {}

    def resource(code):
        path = files / (code + ".bin")
        if not path.is_file():
            missing.add(code)
            return None
        raw = path.read_bytes()
        check(len(raw) == entries[code][2], f"配图资源长度不符 {code}")
        return raw

    # The icon slot belongs to the display row. Several contracts may share
    # a slot, and several different slots can point to the same texture.
    by_slot = defaultdict(list)
    groups = (group for f in dataset["factions"] for kind in CATEGORIES for group in f[kind])
    for group in groups:
        for contract in group:
            index = indices[contract["id"]]
            if index != 0xFFFF:
                by_slot[index].append(contract)

    for index, contracts in by_slot.items():
        handle = tag(icons, slots[index] + 16)
        check(entries[handle][:2] == ("80805335", 16), handle)
        record = resource(handle)
        if record is None:
            continue
        atlas_id = tag(record, 24)
        atlas = reader.inv(atlas_id)
        check(reader.inv.idx[atlas_id][0] == "80805350" and len(atlas) == 148
              and u(atlas, 136) in (0x80805355, 0x80805356), atlas_id)
        pos, = rows(atlas, 96, 4, h(atlas, 136))
        texture = tag(atlas, pos)
        for contract in contracts:
            contract["storyImage"] = f"/contracts/story-art/{texture}.webp"
        if texture in images:
            continue
        buffer, texture_type, _ = entries[texture]
        check(texture_type == 32 and entries[buffer] == (texture, 40, SIZE[0] * SIZE[1] * 4), texture)
        images[texture] = buffer
        header = resource(texture)
        if header is not None:
            check(h(header, 4) == 28 and (h(header, 34), h(header, 36)) == SIZE, texture)
        if not (files / (buffer + ".bin")).is_file():
            missing.add(buffer)

    if output is None:
        for code in sorted(missing):
            print(code)
        return
    check(not missing, f"缺少 {len(missing)} 个剧情配图资源，运行 --list-art 查看标签")
    from PIL import Image
    destination = output / "story-art"
    destination.mkdir(parents=True, exist_ok=True)
    for texture, buffer in sorted(images.items()):
        image = Image.frombytes("RGBA", SIZE, resource(buffer))
        image.save(destination / (texture + ".webp"), lossless=True, method=5)
    print(f"导出 {len(images)} 张合约剧情配图")
