"""用原始可见模型替换近处的地图简化网格。保留导航与地形，远处仍用地图网格。"""
import mmap
import struct
from functools import lru_cache

import numpy as np
from scipy.spatial.transform import Rotation
from scipy.spatial import cKDTree

from contract_places import SCENES, ZONES
from contract_scenery import arrays, material_color
from contract_tables import h, rows, tag, u, q

# 与 export-atlas 的远景及日夜分组一致。
OMIT = {"80AD9B7B", "80B5FAF8", "80B03A59", "80B29978"}
# Alpha-tested foliage can be drawn in the contract render even when the
# overhead atlas intentionally omits it. Keep the outpost occluder excluded.
FOLIAGE = {"80B4BFA6", "80B4C486", "80B50D02", "80B4D47D", "80B4CE37", "80B4D2E4"}
NEAR = 54


class Surfaces:
    def __init__(self, root, geo):
        self.geo = geo
        with (root / "assets.bin").open("rb") as f:
            self.data = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        with (root / "index.tsv").open() as f:
            self.index = {key: (ref, int(size), int(offset))
                          for key, ref, _, _, size, _, offset in (line.split() for line in f)
                          if int(offset) >= 0}

    def buffer(self, key, dtype, stride):
        payload = self.index[key][0]
        _, size, offset = self.index[payload]
        return np.frombuffer(self.data, dtype, size//np.dtype(dtype).itemsize, offset).reshape(-1, stride)

    @lru_cache(None)
    def constants(self, mat):
        d = self.geo(mat)
        ext = tag(d, 740)
        if ext in self.index:
            return self.buffer(ext, "<f4", 4)
        # Vertex and pixel constants have separate register numbering.
        blocks = [p for p in arrays(d, 0x0090, 16) if tag(d, p-8) == "80800090"]
        if not blocks:
            return np.empty((0, 4), "f4")
        start = blocks[-1]
        return np.frombuffer(d, "<f4", u(d, start-16)*4, start).reshape(-1, 4)

    @lru_cache(None)
    def color(self, mat):
        d = self.geo(mat)
        colors = self.constants(mat)
        textures = [self.geo.handles.get(q(d, p + 16)) for p in arrays(d, 0x86C6, 24)]
        return material_color(colors), textures

    @lru_cache(maxsize=8192)
    def geometry(self, key):
        d = self.geo(key)
        p = rows(d, 64, 16, 0x8626)[0]
        ib, vb, ub = (tag(d, p + i) for i in (0, 4, 8))
        index = self.buffer(ib, "<u4" if self.data[self.index[ib][2]+1] else "<u2", 1).ravel()
        v = self.buffer(vb, "<i2", 8)[:, :3].astype("f4")
        v = v * (struct.unpack_from("<f", d, 92)[0]/32767) + np.frombuffer(d, "<f4", 3, 80)
        uv = self.buffer(ub, "<i2", 2).astype("f4")
        uv = uv * (struct.unpack_from("<f", d, 96)[0]/32767) + np.frombuffer(d, "<f4", 2, 100)
        spans = rows(d, 48, 12, 0x8627)
        lod = max((d[j+10] for j in spans), default=0).bit_length()
        groups = {}
        for i, j in enumerate(spans):
            if lod and not d[j+10] & (1 << (lod-1)):
                continue
            offset, n = u(d, j), u(d, j+4)
            if n:
                ids, order = np.unique(index[offset:offset+n], return_inverse=True)
                groups[i] = (v[ids], uv[ids], order.reshape(-1, 3).astype("i4"))
        return groups


class Detail:
    def __init__(self, data, zone):
        self.data = data
        self.cache = {}
        geo = data.geo
        zone_id = next(i for i, name in ZONES.items() if name == zone)
        omit = OMIT | {"80B6133A" if zone.endswith("-night") else "80B4B0C5"}
        positions, bounds, refs, foliage = [], [], [], []
        for key, (cls, _, _, group) in geo.idx.items():
            if cls != "8080A7F1" or zone_id not in SCENES.get(group, ()) or key in omit:
                continue
            d = geo(key)
            tx = np.frombuffer(d, "<f4", u(d, 64)*24, u(d, 72)+88).reshape(-1, 24)
            boxes = np.frombuffer(geo(tag(d, 24)), "<f4", len(tx)*12, 48).reshape(-1, 12)
            ids = rows(d, 120, 4, 0xA802)
            for p in rows(d, 136, 16, 0x8618):
                start, count, index = struct.unpack_from("<III", d, p)
                obj = tag(d, ids[index])
                model = tag(geo(obj), 8)
                if not count or model == "80AFAC27":
                    continue
                foliage.extend([model in FOLIAGE]*count)
                positions.append(tx[start:start+count, :8])
                bounds.append(boxes[start:start+count, :7])
                refs.extend([obj]*count)
        bounds = np.vstack(bounds)
        self.xyz = (bounds[:, :3] + bounds[:, 4:7])*.5
        self.extent = (bounds[:, 4:7] - bounds[:, :3])*.5
        self.ref = refs
        self.foliage = np.array(foliage)
        self.tx = np.vstack(positions)
        self.tree = cKDTree(self.xyz)
        self.large = np.flatnonzero(np.max(self.extent, axis=1) > 15)

    def model(self, obj):
        if obj in self.cache:
            return self.cache[obj]
        g = self.data.geo
        d = g(obj)
        key = tag(d, 8)
        model = g(key)
        result = []
        if u(model, 64) and u(model, 48):
            geometry = self.data.geometry(key)
            slots = {}
            for p, j in zip(rows(model, 8, 6, 0x8628), rows(d, 16, 4, 0x14), strict=True):
                if not model[p+2] and h(model, p) in geometry and tag(d, j) != "FFFFFFFF":
                    slots[h(model, p)] = tag(d, j)
            for slot, mat in slots.items():
                xyz, uv, indices = geometry[slot]
                result.append((xyz, uv, indices, self.data.materials.material(mat)))
        self.cache[obj] = result
        return result

    def tower(self, point):
        # The signal trigger is inside the foundation. The tower shell is a
        # separate static assembly, always one frame and three paired panels.
        nearby = self.tree.query_ball_point(point, 7)
        parts = []
        for ref, count in (("80B4BEE5", 1), ("80B4BE7C", 2), ("80B4BE66", 2), ("80B4BE5E", 2)):
            found = [i for i in nearby if self.ref[i] == ref]
            if len(found) != count:
                return None
            parts.extend(found)
        center = self.xyz[parts[0]].astype("f8")
        if np.linalg.norm(center - point - [0, 0, 4.55]) < .1:
            return center, parts

    def around(self, eye, exclude=None, focus=None):
        # Only expand native instances touching the near field. Allow for large
        # spans (bridges, foundations and entire walls) with distant origins.
        radius = NEAR if focus is not None else 23
        ids = np.union1d(np.asarray(self.tree.query_ball_point(eye, radius+28), "i4"), self.large)
        sep = np.abs(self.xyz[ids]-eye) - self.extent[ids]
        distance = np.linalg.norm(np.maximum(0, sep), axis=1)
        keep = (distance < radius+1) & (self.extent[ids].max(1) < 280)
        if focus is not None:
            # Retain nearby shadow casters, limit more distant meshes to the view cone.
            direction = (focus-eye) / np.linalg.norm(focus-eye)
            depth = (self.xyz[ids]-eye) @ direction + self.extent[ids] @ abs(direction)
            keep &= (distance < 24) | (depth > .55*distance)
        else:
            keep &= ~self.foliage[ids]
        ids = ids[keep]
        if exclude is not None:
            ids = np.setdiff1d(ids, exclude)
        return self.instances(ids)

    def instances(self, ids):
        if not len(ids):
            return None
        tx = self.tx[ids]
        matrices = Rotation.from_quat(tx[:, :4]).as_matrix().transpose(0, 2, 1).astype("f4")*tx[:, 7:8, None]
        parts = [(r, t, p) for r, t, i in zip(matrices, tx[:, 4:7], ids)
                 for p in self.model(self.ref[i])]
        if not parts:
            return None
        v = np.empty((sum(len(p[0]) for _, _, p in parts), 6), "f4")
        faces = np.empty((sum(len(p[2]) for _, _, p in parts), 3), "i4")
        start = face = 0
        for r, t, (xyz, uv, cells, paint) in parts:
            row = v[start:start+len(xyz)]
            row[:, :3] = xyz @ r + t
            row[:, 3:5] = uv
            row.view("u4")[:, 5] = paint
            faces[face:face+len(cells)] = cells + start
            start += len(xyz)
            face += len(cells)
        return v, faces
