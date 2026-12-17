"""合约场景离线材质。准备高清纹理及着色器的 UV 分区表，网站仅使用成片。"""
import argparse
import json
import re
import struct
import subprocess
from pathlib import Path

import numpy as np
import texture2ddecoder as bc
from PIL import Image

from contract_places import SCENES, viewpoints
from contract_scenery import Objects, arrays
from contract_tables import SOURCE, check, h, q, rows, tag, u

SIZE = 1024
PALETTES = {"80A5EB8B", "80A5EB82"}
# 环境材质中颜色、贴花、压印高度和磨损分别使用独立的纹理槽。
MASKS = {"80A5EB89", "80A5EAA6", "80A5FCFF", "80BB570A", "80A5A9E6", "80A5A926"}
DETAIL = {"80A5EB8F": 1, "80A5EAA9": 2, "80A5EC01": 3, "80A5EC04": 1}
WEAR = ("80A5EB87", "80A5EB8D", "80A5EB89")
DECODERS = {71: bc.decode_bc1, 72: bc.decode_bc1, 80: bc.decode_bc4,
            83: bc.decode_bc5, 98: bc.decode_bc7, 99: bc.decode_bc7}


def plan(root):
    """List only resources referenced by contract models, visible scene slots and terrain."""
    objs = Objects(root)
    geo = objs.geo
    folder = root / "views" / "materials"
    folder.mkdir(exist_ok=True, parents=True)
    data = json.loads((SOURCE / "contracts" / "data.json").read_text("utf8"))
    refs = {objs.placement(key)[0] for sites in viewpoints(data).values() for key in sites}
    materials = {m for ref in refs if ref for m in objs.batches(geo(ref[0]), ref[1]).values()}
    static = set()
    for key, (kind, _, _, group) in geo.idx.items():
        if group not in SCENES:
            continue
        if kind == "8080A7F1":
            d = geo(key)
            ids = rows(d, 120, 4, 0xA802)
            static.update(tag(d, ids[u(d, p+8)]) for p in rows(d, 136, 16, 0x8618))
        elif kind == "80808567":
            d = geo(key)
            materials.update(tag(d, 136 + u(d, 120) + i*12) for i in range(u(d, 112)))
    for obj in static:
        d = geo(obj)
        md = geo(tag(d, 8))
        slots = zip(rows(md, 8, 6, 0x8628), rows(d, 16, 4, 0x14), strict=True)
        materials.update(tag(d, j) for i, j in slots if md[i+2] == 0)
    textures, missing, programs, buffers = set(), set(), set(), set()
    for mat in materials & geo.idx.keys():
        d = geo(mat)
        programs.add(tag(d, 632))
        ext = tag(d, 740)
        if ext in objs.buffers:
            buffers.update([ext, objs.buffers[ext]])
        for p in arrays(d, 0x86C6, 24):
            handle = q(d, p+16)
            if handle in geo.handles:
                textures.add(geo.handles[handle])
            else:
                missing.add(f"{handle:016X}")
    for name, keys in [("tex", textures), ("missing", missing), ("programs", programs), ("files", buffers)]:
        (folder / (name + ".txt")).write_text("\n".join(sorted(keys - {"FFFFFFFF"})) + "\n", "utf8")
        print(name, len(keys))


def ramps(lines):
    """Read the four branches of the environment pixel shader's UV paint selector."""
    data = {}
    reading = False
    for line in lines.splitlines():
        if "fcmp fast ogt" in line and '1.000000e+00' in line:
            reading = True
        if not reading or not line.startswith('  %'):
            continue
        i, _, op = line.strip().partition(' = ')
        if 'cbufferLoadLegacy' in op:
            reg = op.partition(')')[0].split(' ')[-1]
            if reg.isdigit():
                data[i] = int(reg)
        elif op.startswith('extractvalue') and op.endswith(', 0'):
            key = op.split(',')[0].split(' ')[-1]
            if key in data:
                data[i] = data[key]
        elif '@dx.op.sample.' in op:
            data[i] = -1
        elif op.startswith('phi ') and op.count('[') == 4:
            keys = re.findall(r'\[ (%\d+),', op)
            if len(keys) == 4 and all(k in data for k in keys):
                a, b, c, d = (data[key] for key in keys)
                if min(a, c, d) >= 0 and max(a, c, d) - min(a, c, d) <= 4:
                    return [c, d, a, b]


def decode(root, meta, key):
    def read(k):
        return (root / "files" / (k + ".bin")).read_bytes()

    d = read(key)
    fmt, w, height = h(d, 4), h(d, 34), h(d, 36)
    high = tag(d, 60)
    buf = (read(high) if high in meta else b"") + read(meta[key][0])
    bpp = {71: .5, 72: .5, 80: .5, 28: 4, 29: 4}.get(fmt, 1)
    # The streamed file contains only the upper mip levels. Low levels follow
    # in the ordinary texture payload. Keep the highest level fitting the array.
    offset = 0
    while max(w, height) > SIZE or max(w, 4)*max(height, 4)*bpp > len(buf)-offset:
        size = int(max(w, 4)*max(height, 4)*bpp)
        if size <= len(buf)-offset:
            offset += size
        check(max(w, height) > 1, "纹理内容不足 " + key)
        w, height = max(1, w//2), max(1, height//2)
    buf = buf[offset:]
    if fmt in (28, 29, 61):
        tile = Image.frombytes("L" if fmt == 61 else "RGBA", (w, height), buf).convert("RGBA")
    else:
        tile = Image.frombytes("RGBA", (w, height), DECODERS[fmt](buf, w, height), "raw", "BGRA")
    # Alpha in packed material maps is an independent channel, not coverage.
    if tile.size != (SIZE, SIZE):
        tile = Image.merge("RGBA", [c.resize((SIZE, SIZE), Image.Resampling.BILINEAR) for c in tile.split()])
    return tile


def prepare(root, dxc=None):
    with (root / "wanted.tsv").open() as f:
        meta = {a: rest for a, *rest in map(str.split, f)}
    if dxc:
        directory = root / "dump"
        directory.mkdir(exist_ok=True)
        for key, (shader, kind, sub, *_) in meta.items():
            if (kind, sub) == ("41", "0"):
                output = subprocess.check_output([dxc, "-dumpbin", root / "files" / (key + ".bin")])
                (directory / (shader + ".txt")).write_bytes(output)
    tiles, normals = {}, {}
    keys = [k for k, v in meta.items() if v[1:3] == ["32", "1"]]
    with (root / "tiles.bin").open("wb") as out:
        for key in sorted(keys):
            header = (root / "files" / (key + ".bin")).read_bytes()
            if h(header, 4) == 98 and key not in (*WEAR, *DETAIL):
                tile = decode(root, meta, key)
                # Linear BC7 maps also carry scalar masks. Require a vector
                # field clustered around +Z before using one as a normal.
                xyz = np.asarray(tile)[::8, ::8, :3].astype("f4")/127.5-1.
                avg = xyz.mean((0, 1))
                if (max(abs(avg[:2])) < .17 and avg[2] > .54 and
                        np.mean(abs(np.linalg.norm(xyz, axis=2)-1)) < .12):
                    normals[key] = len(tiles)+len(normals)
                    out.write(tile.tobytes())
                continue
            if (h(header, 4) not in (72, 99, 29) or key in MASKS) and key not in (*WEAR, *DETAIL, "80A5EAA8"):
                continue
            tile = decode(root, meta, key)
            cutout = np.mean(np.asarray(tile.getchannel("A")) < 5) > .12
            tiles[key] = [len(tiles)+len(normals), bool(cutout)]
            out.write(tile.tobytes())
    programs = {}
    for f in (root / "dump").glob("*.txt"):
        if values := ramps(f.read_text("utf8")):
            programs[f.stem] = values
    check(programs and all(t in tiles for t in (*PALETTES, *WEAR)), "缺少环境着色器或基础材质")
    (root / "library.json").write_text(json.dumps(dict(programs=programs, tiles=tiles, normals=normals)), "utf8")
    print("UV 分区着色器", len(programs), "高清纹理", len(tiles), "法线", len(normals))


class Materials:
    def __init__(self, root, assets):
        self.root, self.assets = root, assets
        lib = json.loads((root / "library.json").read_text("utf8"))
        self.programs, self.tiles, self.normals = lib["programs"], lib["tiles"], lib["normals"]
        self.entries = {}
        self.rows = np.zeros((16384, 6, 4), "f4")
        self.masks = [bytes(64*64*4)]
        with (root / "extra.tsv").open() as f:
            assets.geo.handles.update({int(k, 16): t for k, t, _ in map(str.split, f)})
        with (root / "wanted.tsv").open() as f:
            self.extras = {k: t for k, t, typ, sub, *_ in map(str.split, f) if typ == "32" and sub == "7"}

    def material(self, mat):
        if mat not in self.assets.geo.idx:
            return 0x00828282
        if mat not in self.entries:
            row = len(self.entries)
            self.read(mat, self.rows[row])
            self.entries[mat] = row
        return 0xFE000000 | self.entries[mat]

    def read(self, mat, row):
        data = self.assets.geo(mat)
        ext = tag(data, 740)
        rgb, textures = self.assets.color(mat)
        colors = self.assets.constants(mat)
        if ext in self.extras and ext not in self.assets.index:
            colors = np.fromfile(self.root / "files" / (self.extras[ext] + ".bin"), "<f4").reshape(-1, 4)
        row[:4, :3] = rgb/255
        slots = self.programs.get(tag(data, 632))
        palette = next((k for k in textures if k in PALETTES), None)
        if slots and max(slots) < len(colors):
            for i, reg in enumerate(slots):
                if reg >= 0:
                    row[i, :3] = np.clip(colors[reg, :3], .002, 1)**(1/2.2)
            if slots[3] < 0 and palette:
                row[4, 0] = self.tiles[palette][0] + 1
        else:
            diffuse = next((k for k in textures if k in self.tiles and k not in PALETTES
                            and k not in WEAR and k not in DETAIL and k != "80A5EAA8"), None)
            if diffuse:
                index, cutout = self.tiles[diffuse]
                row[4, 1:3] = (index + 1, cutout)
                normal = next((k for k in textures if k in self.normals), None)
                if normal:
                    row[0, 3] = self.normals[normal] + 1
        for k in textures:
            if k in DETAIL:
                row[5, :2] = self.tiles[k][0] + 1, DETAIL[k]
                break
        row[4, 3] = "80A5EB89" in textures
        row[5, 2] = "80A5EAA9" in textures and "80A5EAA8" in textures

    def terrain(self, zone, layers):
        # Each sector supplies a distinct mask transform. The material's
        # sampler order determines which surface occupies each RGBA channel.
        scene = "t4_marsh" if zone.startswith("dire-marsh") else zone
        assets = self.assets
        geo = assets.geo
        masks = {"FFFFFFFF": 0}
        self.masks = [bytes(64*64*4)]
        vertices, triangles, start = [], [], 0
        for k, (kind, _, _, group) in geo.idx.items():
            if kind != "80808567" or group != scene:
                continue
            d = geo(k)
            coords = assets.buffer(tag(d, 88), "<i2", 4).astype("f4")
            coords[:, :2] = (coords[:, :2] + 32768.) / 64.
            coords[:, 2] = (coords[:, 2] + 32768.) / 8192. + coords[:, 3]*8.
            coords[:, :3] += np.frombuffer(d, "<f4", 3, 16)
            uv = assets.buffer(tag(d, 92), "<f2", 6)[:, 4:6].astype("f4")
            indices = assets.buffer(tag(d, 96), "<u2", 1).ravel()
            for i in range(u(d, 112)):
                pos = 136 + u(d, 120) + i*12
                mat = tag(d, pos)
                offset, count, sector, lod = struct.unpack_from("<IHBB", d, pos+4)
                if lod or count < 3:
                    continue
                first = 96 + u(d, 80) + sector*96
                mask = tag(d, first + 80)
                if mask not in masks:
                    image = assets.buffer(mask, "u1", 4)
                    check(len(image) == 4096, mask)
                    masks[mask] = len(self.masks)
                    self.masks.append(image.tobytes())
                textures = assets.color(mat)[1]
                ids = [self.tiles[t][0] for t in textures if t in layers]
                check(0 < len(ids) <= 4, "地表图层 " + mat)
                key = (zone, mat, mask)
                if key not in self.entries:
                    row = self.entries[key] = len(self.entries)
                    self.rows[row, 0, :len(ids)] = ids
                    self.rows[row, 1, :2] = masks[mask], len(ids)
                    bumps = [self.normals.get(t, -1)+1 for t in textures if t in self.normals]
                    if len(bumps) == len(ids):
                        self.rows[row, 2, :len(ids)] = bumps
                strip = np.lib.stride_tricks.sliding_window_view(indices[offset:offset+count], 3)
                valid = (strip.max(1) < 65535) & (strip[:, 0] != strip[:, 2])
                ix, order = np.unique(strip[valid].ravel(), return_inverse=True)
                part = np.empty((len(ix), 6), "f4")
                scale = np.frombuffer(d, "<f4", 4, first+32)
                part[:, :3] = coords[ix, :3]
                part[:, 3:5] = uv[ix]*scale[:2] + scale[2:]
                part.view("u4")[:, 5] = 0xFD000000 | self.entries[key]
                vertices.append(part)
                triangles.append(order.reshape(-1, 3).astype("i4") + start)
                start += len(part)
        return np.vstack(vertices), np.vstack(triangles)

    def upload(self, ctx, keep, shader):
        self.written = 0
        self.table = keep(ctx.texture((6, len(self.rows)), 4, dtype="f4"))
        count = len(self.tiles)+len(self.normals)
        self.images = keep(ctx.texture_array((SIZE, SIZE, count), 4))
        with (self.root / "tiles.bin").open("rb") as f:
            for i in range(count):
                self.images.write(f.read(SIZE*SIZE*4), (0, 0, i, SIZE, SIZE, 1))
        self.images.build_mipmaps()
        self.images.anisotropy = 8
        self.sectors = keep(ctx.texture_array((64, 64, len(self.masks)), 4, b"".join(self.masks)))
        self.sectors.repeat_x = self.sectors.repeat_y = False
        shader["sectors"] = 5
        shader["materials"], shader["high"] = 3, 4
        shader["grain"] = tuple(self.tiles[t][0] for t in WEAR)
        shader["reversedHeight"] = self.tiles["80A5EAA8"][0]

    def bind(self):
        end = len(self.entries)
        if self.written < end:
            self.table.write(self.rows[self.written:end].tobytes(), (0, self.written, 6, end-self.written))
            self.written = end
        self.table.use(3)
        self.images.use(4)
        self.sectors.use(5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--list-files", action="store_true")
    parser.add_argument("--dxc", type=Path)
    args = parser.parse_args()
    if args.list_files:
        plan(args.root)
    else:
        prepare(args.root / "views" / "materials", args.dxc)
