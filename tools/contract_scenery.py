"""合约近景使用的地图和任务物件。只从站内网格和离线快照读取。"""
import gzip
import re
import struct
from functools import lru_cache

import numpy as np
import texture2ddecoder
from PIL import Image
from scipy.spatial.transform import Rotation

from atlas_mesh import unpack_land, unpack_mesh
from contract_places import ATLAS
from contract_tables import Snapshot, check, h, q, rows, tag, u


def static_mesh(name):
    raw = gzip.decompress((ATLAS / (name + ".bin")).read_bytes())
    magic, count, nv, nf = struct.unpack_from("<4sIII", raw)
    check(magic == b"TCI3", name)
    vertices = np.empty((nv, 6), "f4")
    indices = np.empty((nf, 3), "i4")
    offset, start, face = 16, 0, 0
    for _ in range(count):
        _, n, f, copies = struct.unpack_from("<4I", raw, offset)
        offset += 16
        xyz = np.frombuffer(raw, "<f4", 3*n, offset).reshape(-1, 3)
        uv = np.frombuffer(raw, "<f2", 2*n, offset + 12*n).reshape(-1, 2)
        offset += 16*n
        transforms = np.frombuffer(raw, "<f4", copies*9, offset).reshape(-1, 9)
        offset += copies*36
        tri = np.frombuffer(raw, "<u2", 3*f, offset).reshape(-1, 3)
        offset += (6*f + 3) & ~3
        rot = Rotation.from_quat(transforms[:, :4]).as_matrix().astype("f4")
        out = vertices[start:start + copies*n].reshape(copies, n, 6)
        out[:, :, :3] = (xyz @ rot.transpose(0, 2, 1)) * transforms[:, None, 7:8] + transforms[:, None, 4:7]
        out[:, :, 3:5] = uv
        out.view("u4")[:, :, 5] = transforms.view("u4")[:, 8:9]
        indices[face:face + copies*f] = (tri + (start + n*np.arange(copies))[:, None, None]).reshape(-1, 3)
        start += n*copies
        face += f*copies
    check((start, face, offset) == (nv, nf, len(raw)), name)
    return vertices, indices


def atlas(zone, surface):
    base = zone.removesuffix("-night")
    meshes = [static_mesh(base + ".scene")]
    if base == "dire-marsh":
        meshes.append(static_mesh(zone + ".detail"))
    if ground := surface.get("ground"):
        xyz, faces = unpack_land((ATLAS / (base + ".land.bin")).read_bytes())
        land = np.zeros((len(xyz), 6), "f4")
        land[:, :3] = xyz
        land[:, 3:5] = (xyz[:, :2] - ground["origin"]) / ground["span"]
        land.view("u4")[:, 5] = 0xFF000000
        meshes.append((land, faces))
    nav = unpack_mesh((ATLAS / (zone + ".nav.bin")).read_bytes(), 5)
    return meshes, nav


def arrays(data, code, stride):
    for match in re.finditer(re.escape(struct.pack("<I", 0x80800000 + code)), data):
        p = match.start()
        if p >= 12 and tag(data, p - 12) == "8080BFCD":
            yield from range(p + 8, p + 8 + u(data, p - 8)*stride, stride)


def material_color(data, colors=None):
    if colors is None:
        colors = np.array([struct.unpack_from("<4f", data, p) for p in arrays(data, 0x0090, 16)])
    rgb = np.array([.28, .29, .30])
    if len(colors) > 2:
        valid = (colors[:, 3] == 1) & (colors[:, :3].min(1) >= 0) & (colors[:, :3].max(1) <= 1.15)
        ramps = np.flatnonzero(valid[:-2] & valid[1:-1] & valid[2:])
        if len(ramps):
            rgb = colors[ramps[0], :3]
        elif len(colors) > 17 and valid[17] and colors[17, :3].min() > 0:
            rgb = colors[17, :3]
    return np.rint(np.clip(rgb, .005, 1)**(1/2.2)*255).astype("u1")


class Objects:
    """使用任务自身的放置变换、模型和材质槽，不按目标名挑选替代模型。"""
    def __init__(self, root):
        self.geo = Snapshot(root / "geo")
        self.files = root / "views" / "files"
        with (root / "geo" / "index.tsv").open() as index:
            self.buffers = {a: b for a, b, t, *_ in (line.split() for line in index) if t == "32"}
        self.tiles = {}

    @lru_cache(None)
    def model(self, handle):
        g = self.geo
        entity = g.handles.get(handle)
        if g.idx.get(entity, ("",))[0] != "8080BAAD":
            return None
        record = g(entity)
        for p in rows(record, 8, 12, 0xBAA2):
            part = g(tag(record, p))
            if len(part) < 192 or tag(part, 188 if tag(part, 164) == "8080BAC8" else 164) != "80808673":
                continue
            models = {tag(part, j) for j in range(0, len(part)-3, 4)
                      if g.idx.get(tag(part, j), ("",))[0] == "8080881C"}
            if len(models) != 1:
                continue
            palette = [tag(part, j) for j in arrays(part, 0x14, 4)]
            slots = tuple(palette[u(part, j) + u(part, j + 4) - 1] for j in arrays(part, 0x8681, 12))
            return models.pop(), slots

    def placement(self, point):
        key, offset = point.split("-")[-2:]
        entry = self.geo(key.upper())
        pos = int(offset)
        check(tag(entry, 40) == "8080B3F5" and pos >= 48 and (pos - 48) % 144 == 0, point)
        return self.model(q(entry, pos + 48)), struct.unpack_from("<8f", entry, pos)

    def read(self, key):
        return (self.files / (key + ".bin")).read_bytes()

    def texture_ids(self, material):
        if material in self.geo.idx:
            d = self.geo(material)
            for p in arrays(d, 0x86C6, 24):
                key = self.geo.handles.get(q(d, p + 16))
                if key in self.buffers:
                    yield key

    def sources(self, model):
        key, slots = model
        d = self.geo(key)
        check(tag(d, 296) == "808087CB" and u(d, 16) == 1, key)
        for a in (304, 308, 320):
            yield tag(d, a)
            yield self.buffers[tag(d, a)]
        for material in set(self.batches(d, slots).values()):
            for tex in self.texture_ids(material):
                yield tex
                yield self.buffers[tex]

    def batches(self, d, slots):
        parts = {}
        for p in rows(d, 336, 40, 0x87D1):
            if d[p+28] >= 7 or u(d, p+12) < 3:
                continue
            mat = tag(d, p)
            if mat == "FFFFFFFF" and h(d, p+4) < len(slots):
                mat = slots[h(d, p+4)]
            parts.setdefault((u(d, p+8), u(d, p+12), h(d, p+6)), mat)
        return parts

    @lru_cache(None)
    def material(self, mat):
        for key in self.texture_ids(mat):
            header = self.read(key)
            fmt = h(header, 4)
            if fmt not in (72, 99, 29) or key in ("80A5EB8B", "80A5EB82", "80A5EAA6", "80A5FCFF", "80BB570A"):
                continue
            if key == "80A5EB89":
                # 通用噪声只调制表面，底色取自设备自身的材质常量。
                return int.from_bytes(material_color(self.geo(mat)).tobytes() + b"\x01", "little")
            if key not in self.tiles:
                w, height = struct.unpack_from("<HH", header, 34)
                raw = self.read(self.buffers[key])
                if len(raw) < 16 or min(w, height) < 8:
                    continue
                while max(4, w)*max(4, height)*{72: .5, 99: 1, 29: 4}[fmt] > len(raw):
                    w, height = w//2, height//2
                    check(w > 0 and height > 0, key)
                if fmt == 29:
                    tile = Image.frombytes("RGBA", (w, height), raw)
                else:
                    decode = texture2ddecoder.decode_bc7 if fmt == 99 else texture2ddecoder.decode_bc1
                    tile = Image.frombytes("RGBA", (w, height), decode(raw, w, height), "raw", "BGRA")
                self.tiles[key] = tile.resize((256, 256), Image.Resampling.LANCZOS)
            return (128 + list(self.tiles).index(key)) << 24
        # 未解析的材质使用中性表面。
        return 0x00828282

    @lru_cache(None)
    def mesh(self, key, slots):
        d = self.geo(key)
        index_format = u(self.read(tag(d, 320)))
        check(h(self.read(tag(d, 304)), 4) == 24 and index_format in (1, 0x101), key)

        def data(p, dtype, count):
            return np.frombuffer(self.read(self.buffers[tag(d, p)]), dtype).reshape(-1, count)

        xyz = data(304, "<i2", 12)[:, :3].astype("f4") / 32767
        xyz = xyz * np.frombuffer(d, "<f4", 3, 160) + np.frombuffer(d, "<f4", 3, 176)
        uv = data(308, "<i2", 2).astype("f4") / 32767
        uv = uv * np.frombuffer(d, "<f4", 2, 192) + np.frombuffer(d, "<f4", 2, 200)
        idx = data(320, "<u4" if index_format == 0x101 else "<u2", 1).ravel()
        restart = np.iinfo(idx.dtype).max
        verts, cells, base = [], [], 0
        for (p, n, topology), mat in self.batches(d, slots).items():
            strip = idx[p:p+n]
            if topology == 3:
                tri = strip.reshape(-1, 3)
            else:
                check(topology == 5, key)
                tri = np.lib.stride_tricks.sliding_window_view(strip, 3)
                tri = tri[tri.max(1) != restart]
            ids, inv = np.unique(tri.ravel(), return_inverse=True)
            v = np.empty((len(ids), 6), "f4")
            v[:, :3], v[:, 3:5] = xyz[ids], uv[ids]
            v.view("u4")[:, 5] = self.material(mat)
            verts.append(v)
            cells.append(inv.reshape(-1, 3) + base)
            base += len(v)
        return np.vstack(verts), np.vstack(cells).astype("i4")

    def placed(self, info):
        model, transform = info
        if model:
            vertices, cells = self.mesh(*model)
            v = vertices.copy()
            v[:, :3] = (v[:, :3] @ Rotation.from_quat(transform[:4]).as_matrix().T) * transform[7] + transform[4:7]
            return v, cells
