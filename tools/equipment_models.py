"""从物品引用追踪到默认外观，使用模型、UV 和颜色贴图离线生成图鉴预览。"""
import math
import re
import struct
from functools import lru_cache

import numpy as np
import texture2ddecoder
from numba import njit
from PIL import Image

from equipment_panel import rows, uint, ushort


def tag(data, pos):
    return f'{uint(data, pos):08X}'


def typed_rows(data, pos, stride, schema):
    span = rows(data, pos, stride)
    if span and (span.stop > len(data) or uint(data, span.start-8) != schema
                 or uint(data, span.start-16) != len(span)):
        raise ValueError(f'模型资源表布局不符 {schema:08X}')
    return span


def transform(data, pos):
    """游戏内的 xyzw 四元数、平移和统一缩放。矩阵作用于列向量。"""
    x, y, z, w, tx, ty, tz, scale = struct.unpack_from('<8f', data, pos)
    if not math.isclose(x*x+y*y+z*z+w*w, 1., abs_tol=1e-4) or scale <= 0:
        raise ValueError(f'无效的模型变换 {pos}')
    matrix = np.array([
        [1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w), tx],
        [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w), ty],
        [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y), tz],
        [0, 0, 0, 1],
    ], dtype=np.float32)
    matrix[:3, :3] *= scale
    return matrix


def bind_pose(data):
    # 第一组 BF47 只覆盖部分骨骼。最后两组为完整的绑定姿态和对应逆矩阵。
    positions = [m.start() for m in re.finditer(re.escape(struct.pack('<I', 0x8080BF47)), data)
                 if m.start() >= 12 and uint(data, m.start()-12) == 0x8080BFCD]
    if len(positions) != 3:
        raise ValueError('绑定姿态布局发生变化')
    direct, inverse = positions[-2:]
    count = uint(data, direct-8)
    if count != uint(data, inverse-8):
        raise ValueError('绑定姿态数量不一致')
    poses = [transform(data, direct+8+i*32) for i in range(count)]
    for i, pose in enumerate(poses):
        if not np.allclose(pose @ transform(data, inverse+8+i*32), np.eye(4), atol=1e-5):
            raise ValueError(f'绑定姿态的逆矩阵校验失败 {i}')
    return poses


def anchors(data):
    result = {}
    for p in typed_rows(data, 608, 48, 0x80809F82):
        key = tag(data, p+40)
        if key in result:
            raise ValueError(f'重复的模型连接点 {key}')
        result[key] = uint(data, p+36), transform(data, p)
    return result


class Models:
    def __init__(self, dump):
        self.dump = dump
        table = dump.read('80A84245')
        self.styles = {uint(table, m.start()-4): ushort(table, m.end())
                       for m in re.finditer(re.escape(struct.pack('<I', 0x80808FE1)), table)}
        self.rewards = dump.read('80A8424C')
        self.links = dump.read('80A8412B')
        self.assemblies = {}
        with (dump.raw.parent / 'catalog.tsv').open() as f:
            self.models = {line[:8] for line in f if line[9:17] == '8080881C'}

    @lru_cache(None)
    def resources(self, entity):
        root = self.dump.read(entity)
        result = {}
        for p in typed_rows(root, 8, 12, 0x8080BAA2):
            data = self.dump.read(tag(root, p))
            kind = uint(data, 164)
            if kind == 0x8080BAC8:
                kind = uint(data, 188)
            if kind in (0x80808673, 0x80804603, 0x80809FB6, 0x80809F75, 0x808032C5):
                if kind in result:
                    raise ValueError(f'实体 {entity} 有重复的资源类型 {kind:08X}')
                result[kind] = data
        return result

    def mesh_key(self, entity):
        data = self.resources(entity)[0x80808673]
        found = {key for p in range(0, len(data)-3, 4) if (key := tag(data, p)) in self.models}
        if len(found) != 1:
            raise ValueError(f'实体 {entity} 找到 {len(found)} 个模型')
        return found.pop()

    @lru_cache(None)
    def model(self, style):
        _, ui, config = self.dump.items[style]
        index = ushort(config, 128 + uint(config, 128) + 104)
        return self.mesh_key(self.style_entity(index)), self.dump.text(ui, 196)

    def style_entity(self, index):
        key = ushort(self.dump.assets, 48 + 72*index + 12)
        link = self.dump.read(tag(self.links, 52 + 8*key))
        return self.dump.hashes[link[16:24][::-1].hex().upper()]

    @lru_cache(None)
    def attachments(self, entity):
        resources = self.resources(entity)
        defaults = resources[0x80804603]
        poses = bind_pose(resources[0x80809FB6])
        mounts = anchors(resources[0x80809F75])
        result = []
        # 460A 的非空句柄只指向该系列的默认部件，不遍历可选模组池。
        for p in typed_rows(defaults, 1904, 32, 0x8080460A):
            if uint(defaults, p+20) == 1:
                continue
            child = self.dump.hashes[defaults[p+24:p+32][::-1].hex().upper()]
            parts = self.resources(child)
            if 0x80808673 not in parts:
                # 部分槽位只有逻辑实体，无可绘制网格。
                continue
            mesh = self.mesh_key(child)
            data = self.dump.read(mesh)
            if {data[q+28] for q in typed_rows(data, 336, 40, 0x808087D1)} == {2}:
                # 独行侠的这组网格只有效果面片，不能当作不透明实体绘制。
                continue
            link = parts[0x808032C5]
            slot = link.index(struct.pack('<I', 0x8080B606)) + 8
            pair = link.index(struct.pack('<I', 0x808032C9)) + 4
            if uint(link, slot) != uint(defaults, p):
                raise ValueError(f'实体 {child} 的连接槽与默认部件不符')
            bone, mount = mounts[tag(link, pair)]
            origin_bone, origin = anchors(parts[0x80809F75])[tag(link, pair+4)]
            if origin_bone != 0:
                raise ValueError(f'部件 {child} 使用了非根骨骼连接点')
            placement = poses[bone] @ mount @ np.linalg.inv(origin)
            result.append((mesh, placement))
        return result

    def resolve(self, i, members):
        style = ushort(self.rewards, 52 + 104*self.styles[i])
        if style not in members:
            raise ValueError(f'{i} 默认外观不在对应外观槽内')
        key, name = self.model(style)
        config = self.dump.items[i][2]
        index = ushort(config, 128 + uint(config, 128) + 104)
        parts = self.attachments(self.dump.equipment_entity(index))
        previous = self.assemblies.setdefault(key, parts)
        if len(previous) != len(parts) or any(
                a != b or not np.allclose(x, y, atol=1e-5)
                for (a, x), (b, y) in zip(previous, parts)):
            raise ValueError(f'同系列默认部件或连接位置不同 {i}')
        return dict(model=key, skin=name)

    @lru_cache(None)
    def texture(self, material):
        data = self.dump.read(material)
        for match in re.finditer(re.escape(struct.pack('<I', 0x808086C6)), data):
            p = match.start() + 24
            key = self.dump.hashes.get(data[p:p+8][::-1].hex().upper())
            if key in self.dump.buffers and ushort(self.dump.read(key), 4) == 99:
                return key
        return None

    def pixels(self, key):
        if not key:
            return np.full((1, 1, 4), 105, np.uint8)
        header = self.dump.read(key)
        w, h = struct.unpack_from('<HH', header, 34)
        large = tag(header, 60)
        payload = self.dump.read(large if large != 'FFFFFFFF' else self.dump.buffers[key])
        rgba = texture2ddecoder.decode_bc7(payload, w, h)
        return np.frombuffer(rgba, np.uint8).reshape(h, w, 4)

    def mesh(self, key, *, model_space=True, material_slots=(), groups=None, lod=1):
        model = self.dump.read(key)
        if uint(model, 16) != 1 or tag(model, 296) != '808087CB':
            raise ValueError(f'未知网格布局 {key}')
        vertices = self.dump.read(tag(model, 304))
        index_header = self.dump.read(tag(model, 320))
        # Larger shell meshes exceed 65,535 vertices and use 32-bit indices.
        index_format = {1: '<u2', 257: '<u4'}.get(uint(index_header, 0))
        if ushort(vertices, 4) != 24 or not index_format:
            raise ValueError(f'未知顶点或索引格式 {key}')
        coords = np.frombuffer(self.dump.read(self.dump.buffers[tag(model, 304)]), '<i2').reshape(-1, 12)
        indices = np.frombuffer(self.dump.read(self.dump.buffers[tag(model, 320)]), index_format)
        # 同一几何面会被多个材质通道引用。在所选精度内去除重复批次。
        parts = {}
        for p in typed_rows(model, 336, 40, 0x808087D1):
            if model[p+28] == lod and (groups is None or ushort(model, p+20) in groups):
                batch = uint(model, p+8), uint(model, p+12), ushort(model, p+6)
                if not parts.get(batch):
                    material = tag(model, p)
                    if material_slots and material == 'FFFFFFFF':
                        material = material_slots[ushort(model, p+4)]
                    parts[batch] = self.texture(material)
        batches = {}
        for (p, n, topology), texture in sorted(parts.items()):
            if n < 3:
                continue
            if p+n > len(indices):
                raise ValueError(f'模型 {key} 的索引范围越界')
            if topology == 3:
                faces = indices[p:p+n].reshape(-1, 3)
            elif topology == 5:
                faces = np.lib.stride_tricks.sliding_window_view(indices[p:p+n], 3)
                faces = faces[np.max(faces, axis=1) != np.iinfo(indices.dtype).max]
            else:
                raise ValueError(f'模型 {key} 使用未知的图元类型 {topology}')
            if faces.size and faces.max() >= len(coords):
                raise ValueError(f'模型 {key} 引用了无效顶点')
            batches.setdefault(texture, []).append(faces)
        uv = np.frombuffer(self.dump.read(self.dump.buffers[tag(model, 308)]), '<i2').reshape(-1, 2)
        scale = np.frombuffer(model, '<f4', 2, 192)
        offset = np.frombuffer(model, '<f4', 2, 200)
        uv = uv.astype(np.float32) / 32767 * scale + offset
        if len(uv) != len(coords) or not batches:
            raise ValueError(f'模型 {key} 的 UV 或网格批次不完整')
        # 单网格直接保留原量化精度。合成多个网格时还原各自的比例和中心。
        points = coords[:, :3].astype(np.float32)
        if model_space:
            points /= 32767
        points *= np.frombuffer(model, '<f4', 3, 160)
        if model_space:
            points += np.frombuffer(model, '<f4', 3, 176)
        normals = coords[:, 4:7].astype(np.float32) / 32767
        return points, normals, uv, batches

    def render(self, key):
        parts = self.assemblies[key]
        points, normals, uv, batches = self.mesh(key, model_space=bool(parts))
        for child, placement in parts:
            vertices, directions, texcoords, materials = self.mesh(child)
            linear = placement[:3, :3]
            for texture, groups in materials.items():
                # 合并后顶点数可能超过单个网格的 16 位索引范围。
                batches.setdefault(texture, []).extend(g.astype(np.int32) + len(points) for g in groups)
            points = np.vstack((points, vertices @ linear.T + placement[:3, 3]))
            normals = np.vstack((normals, directions @ linear.T))
            uv = np.vstack((uv, texcoords))
        return preview(points, normals, uv, batches, self.pixels)


@njit(cache=True)
def raster(points, normals, faces, uv, pixels, depth, normal_map, albedo):
    height, width = depth.shape
    h, wtex = pixels.shape[:2]
    for a, b, c in faces:
        x, y, z = points[a]
        bx, by, bz = points[b]
        cx, cy, cz = points[c]
        det = (bx-x)*(cy-y) - (by-y)*(cx-x)
        if abs(det) < 1e-5:
            continue
        for j in range(max(0, math.ceil(min(y, by, cy))), min(height, math.floor(max(y, by, cy))+1)):
            for i in range(max(0, math.ceil(min(x, bx, cx))), min(width, math.floor(max(x, bx, cx))+1)):
                u = ((i-x)*(cy-y)-(j-y)*(cx-x)) / det
                v = ((j-y)*(bx-x)-(i-x)*(by-y)) / det
                w = 1-u-v
                if min(u, v, w) < -1e-6:
                    continue
                d = w*z + u*bz + v*cz
                if d <= depth[j, i]:
                    continue
                depth[j, i] = d
                tx = math.floor((w*uv[a, 0] + u*uv[b, 0] + v*uv[c, 0])*wtex) % wtex
                ty = math.floor((w*uv[a, 1] + u*uv[b, 1] + v*uv[c, 1])*h) % h
                for k in range(3):
                    albedo[j, i, k] = pixels[ty, tx, 2-k]
                    normal_map[j, i, k] = w*normals[a, k] + u*normals[b, k] + v*normals[c, k]


@njit(cache=True)
def shade(depth, normals, albedo, offsets):
    height, width = depth.shape
    colors = np.zeros((height, width, 4), np.uint8)
    for j in range(height):
        for i in range(width):
            d = depth[j, i]
            if d < -1e5:
                continue
            x, y, z = normals[j, i]
            n = max(.001, math.sqrt(x*x+y*y+z*z))
            x, y, z = x/n, y/n, z/n
            # 邻近表面的遮蔽和边缘光使小尺寸的预览仍然清晰。
            occ = 0.
            for dx, dy in offsets:
                if 0 <= i+dx < width and 0 <= j+dy < height:
                    dz = depth[j+dy, i+dx]-d
                    if -100 < dz < 135:
                        dist = math.sqrt(dx*dx+dy*dy+dz*dz)
                        occ += max(0., (x*dx+y*dy+z*dz)/dist-.10) / (1+dist*.018)
            key = max(0., -.32*x-.79*y+.52*z)
            sheen = max(0., -.19*x-.44*y+.877*z)**18
            rim = max(0., .72*x-.59*y-.37*z)**3
            ao = max(.22, 1-3.4*occ/len(offsets))
            specular = 64*sheen+95*rim+38*(1-abs(z))**3
            for k in range(3):
                colors[j, i, k] = min(255., ((albedo[j, i, k]+11)*(.70+.98*key)+specular)*ao)
            colors[j, i, 3] = 255
    return colors


def preview(points, normals, uv, batches, pixels):
    if np.ptp(points[:, 2]) > 2 * np.ptp(points[:, 0]):
        # 近战外观以竖轴为长轴。
        points = points[:, [2, 1, 0]] * [-1, 1, 1]
        normals = normals[:, [2, 1, 0]] * [-1, 1, 1]
    yaw, elevation = .23, .16
    a, b, c, d = math.cos(yaw), math.sin(yaw), math.cos(elevation), math.sin(elevation)
    basis = np.array([[a, b, 0], [b*d, -a*d, -c], [b*c, -a*c, d]], np.float32).T
    view = points @ basis
    low, high = view.min(axis=0), view.max(axis=0)
    scale = min(2100/(high[0]-low[0]), 1080/(high[1]-low[1]))
    w, h = [2*math.ceil(v*scale/2)+16 for v in (high-low)[:2]]
    view = ((view-low)*scale+8).astype(np.float32)
    depth = np.full((h, w), -1e6, np.float32)
    lighting = np.zeros((h, w, 3), np.float32)
    albedo = np.zeros((h, w, 3), np.uint8)
    view_normals = (normals @ basis).astype(np.float32)
    for key, groups in batches.items():
        raster(view, view_normals, np.vstack(groups), uv, pixels(key), depth, lighting, albedo)
    offsets = np.array([(round(math.cos(i*2.4)*r), round(math.sin(i*2.4)*r))
                        for i in range(48) for r in (2+54*(i/48)**2,)], np.int32)
    output = Image.fromarray(shade(depth, lighting, albedo, offsets))
    return output.resize((w//2, h//2), Image.Resampling.LANCZOS)
