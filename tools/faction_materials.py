"""Render faction costs and unlocks from the inventory entities in a local game dump."""
from functools import lru_cache
import math
import re
import struct

import numpy as np
from PIL import Image
import texture2ddecoder

from equipment_models import Models, anchors, raster, shade, tag, uint, ushort


# Normal maps in this build use BC7 UNORM, distinct from the sRGB color maps.
# The two ores store their color as a linear RGB constant in the material.
BUMP_MAPS = {
    '80A87759': ('80A87774', None),
    '80A6487E': ('80A64923', None),
    '80AAAC8A': ('80A7EBDA', '80A5E01D'),
    '80A87E99': ('80A5E011', '80A5E00E'),
}
# Random rewards omit the faction-specific meshes in the same model.
PLAIN_GROUPS = {'80A86825': {0}, '80A86FB9': {0, 10}}
SOLID_TINT = {
    '80A8682C': 1360, '80A8685D': 1360, '80A86861': 1360,
    '80A862AC': 1184, '80A647A6': 1184, '80A87C1C': 1360,
    **dict.fromkeys(('80A86FF2', '80A86FF3', '80A86FF4', '80A86FEF', '80A86FC0',
                     '80A86FEE', '80A86FF1', '80A86FF0', '80A86FED'), 1280),
}
# The transparent case and suspended specimen have separate shader constants.
GLASS_TINT = {
    '80A86FA9': 2336, '80AAAC4C': 2256, '80AAAC38': 2720,
    '80A87C40': 2352, '80A71367': 2864,
}
SIDE = 512
OFFSETS = np.array([(round(math.cos(i*2.4)*r), round(math.sin(i*2.4)*r))
                    for i in range(32) for r in (2+22*(i/32)**2,)], np.int32)


def tint(data, offset):
    rgb = np.frombuffer(data, '<f4', 3, offset)
    if not np.all((rgb >= 0) & (rgb <= 1)):
        raise ValueError(f'未知材质颜色格式 {offset}')
    return np.round(255 * rgb ** (1/2.2)).astype(np.uint8)


def view_basis(rotation, yaw=27, elevation=25):
    yaw, elevation = math.radians(yaw), math.radians(elevation)
    a, b, c, d = math.cos(yaw), math.sin(yaw), math.cos(elevation), math.sin(elevation)
    camera = np.array([[a, b, 0], [b*d, -a*d, -c], [b*c, -a*c, d]], dtype=np.float32)
    return (camera @ rotation).T


class MaterialRenderer(Models):
    def texture(self, material):
        # Keep the first material of each mesh batch. Different surfaces can
        # share the same texture while using different tints or transparency.
        return material

    @lru_cache(maxsize=8)
    def pixels(self, key):
        if not key:
            return super().pixels(key)
        data = self.dump.read(key)
        fmt = ushort(data, 4)
        if fmt in (98, 99):
            return super().pixels(key)
        # BC1 UNORM carries packed channels, BC1 sRGB carries color. BC4 masks
        # are returned in the red component of the decoder's BGRA output.
        if fmt not in (71, 72, 80):
            raise ValueError(f'未识别的材料贴图 {key} / {fmt}')
        width, height = ushort(data, 34), ushort(data, 36)
        large = tag(data, 60)
        payload = self.dump.read(self.dump.buffers[key] if large == 'FFFFFFFF' else large)
        decoder = texture2ddecoder.decode_bc4 if fmt == 80 else texture2ddecoder.decode_bc1
        bgra = decoder(payload, width, height)
        return np.frombuffer(bgra, np.uint8).reshape(height, width, 4)

    def inputs(self, material):
        data = self.dump.read(material)
        textures = set()
        for match in re.finditer(re.escape(struct.pack('<I', 0x808086C6)), data):
            start = match.start() + 8
            if start < 20 or uint(data, start-20) != 0x8080BFCD:
                continue
            for p in range(start, start + uint(data, start-16) * 24, 24):
                textures.add(self.dump.hashes[data[p+16:p+24][::-1].hex().upper()])
        return textures

    def color_map(self, material, inputs, allow_bc1):
        color = super().texture(material)
        if color or not allow_bc1:
            return color
        # Bags and protection gear use BC1 sRGB for the base color.
        colors = [key for key in inputs if key in self.dump.buffers
                  and ushort(self.dump.read(key), 4) == 72]
        return colors[0] if len(colors) == 1 else None

    def is_decal(self, key):
        if not key:
            return False
        header = self.dump.read(key)
        width = ushort(header, 34)
        return (ushort(header, 4) == 99 and width == ushort(header, 36)
                and width in (64, 120, 128) and self.pixels(key)[:, :, :3].min() >= 254)

    def bump(self, mesh, basis, view, normals, faces, uv, normal_key, side):
        # Tangent, handedness and UV come from the same vertex streams as the mesh.
        vertex_key = tag(self.dump.read(mesh), 304)
        vertices = np.frombuffer(self.dump.read(self.dump.buffers[vertex_key]), '<i2').reshape(-1, 12)
        directions = vertices[:, 8:12].astype(np.float32) / 32767
        tangent = directions[:, :3] @ basis
        bitangent = np.cross(tangent, normals) * directions[:, 3:]
        depth = np.full((side, side), -1e6, np.float32)
        t = np.zeros((side, side, 3), np.float32)
        b = np.zeros_like(t)
        samples = np.zeros(t.shape, np.uint8)
        texture = self.pixels(normal_key)
        raster(view, tangent, faces, uv, texture, depth, t, samples)
        depth.fill(-1e6)
        raster(view, bitangent, faces, uv, texture, depth, b, samples)
        s = samples.astype(np.float32) / 127.5 - 1
        return t * s[:, :, :1] + b * s[:, :, 1:2], s[:, :, 2:]

    @lru_cache(maxsize=16)
    def thumbnail(self, entity, material_slots=None, *, backpack=False, size=128, angle=None):
        mesh = self.mesh_key(entity)
        points, normals, uv, batches = self.mesh(
            mesh, material_slots=material_slots, groups=PLAIN_GROUPS.get(mesh))
        placement = self.resources(entity).get(0x80809F75)
        mounts = anchors(placement) if placement else {}
        rotation = mounts['1588D3E8'][1][:3, :3] if '1588D3E8' in mounts else np.eye(3, dtype=np.float32)
        surfaces = {m: self.inputs(m) for m in batches}
        # Cost items can use a BC1 mask without any BC1 base color.
        colors = {m: self.color_map(m, refs, allow_bc1=material_slots is not None)
                  for m, refs in surfaces.items()}
        # The small symbol is on a horizontal surface. Face it towards the reader.
        decals = {key for key in colors.values() if self.is_decal(key)}
        if angle is not None:
            basis = view_basis(np.eye(3, dtype=np.float32), *angle)
        elif decals:
            basis = view_basis(np.eye(3, dtype=np.float32), 105, 56)
        elif mesh == '80A86FB9':
            basis = view_basis(np.eye(3, dtype=np.float32), 27, 31)
        elif mesh == '80A86825':
            basis = view_basis(np.eye(3, dtype=np.float32), 6, 72)
        elif backpack:
            basis = view_basis(rotation, -61, 23)
        else:
            basis = view_basis(rotation)
        view = points @ basis
        low, high = view.min(axis=0), view.max(axis=0)
        side = SIDE * 2 if size > 256 else SIDE
        scale = side // SIDE
        view = (view - (low + high) / 2) * ((side - 28 * scale) / max((high - low)[:2])) + side / 2
        normals = normals @ basis
        depth = np.full((side, side), -1e6, np.float32)
        lighting = np.zeros((side, side, 3), np.float32)
        albedo = np.zeros((side, side, 3), np.uint8)
        opaque, translucent = {}, []
        for material, groups in batches.items():
            inputs = surfaces[material]
            if '80A5A9E6' in inputs or '80A64928' in inputs:
                translucent.append((material, np.vstack(groups), inputs))
                continue
            if material in BUMP_MAPS:
                faces = np.vstack(groups)
                normal_key, color_key = BUMP_MAPS[material]
                if normal_key not in inputs or (color_key and color_key not in inputs):
                    raise ValueError(f'材质引用不匹配 {material}')
                if color_key:
                    texture = self.pixels(color_key)
                else:
                    color = tint(self.dump.read(material), 1328)
                    texture = np.array([[[*color[::-1], 255]]], np.uint8)
                prior = depth.copy()
                raster(view, normals, faces, uv, texture, depth, lighting, albedo)
                delta, z = self.bump(mesh, basis, view, normals, faces, uv, normal_key, side)
                visible = depth > prior
                lighting[visible] = (lighting * z + delta)[visible]
            elif material in SOLID_TINT:
                color = tint(self.dump.read(material), SOLID_TINT[material])
                texture = np.array([[[*color[::-1], 255]]], np.uint8)
                raster(view, normals, np.vstack(groups), uv, texture, depth, lighting, albedo)
            else:
                opaque.setdefault(colors[material], []).extend(groups)
        for key, groups in opaque.items():
            if key in decals or (decals and not key):
                continue
            pixels = self.pixels(key)
            raster(view, normals, np.vstack(groups), uv, pixels, depth, lighting, albedo)
        rgba = shade(depth, lighting, (albedo * .67).astype(np.uint8), OFFSETS * scale)
        for key in decals:
            # RGB is solid white. Project the symbol's alpha onto the rendered body.
            mask = self.pixels(key)[:, :, 3:]
            layer = np.full_like(depth, -1e6)
            samples = np.zeros_like(albedo)
            raster(view, normals, np.vstack(opaque[key]), uv, np.repeat(mask, 4, axis=2),
                   layer, lighting, samples)
            visible = (layer > -1e5) & (layer >= depth - .01)
            alpha = samples[visible, :1].astype(np.float32) / 255
            panel = rgba[visible, :3]
            if None in opaque:
                # The boost's second, untextured quad is the dark display backing.
                panel = panel * .24 + 18
                rgba[visible, 3] = 255
            rgba[visible, :3] = 245 * alpha + panel * (1 - alpha)
            rgba[visible, 3] = np.maximum(rgba[visible, 3], samples[visible, 0])
        for material, faces, inputs in translucent:
            self.overlay(material, faces, inputs, view, normals, uv, depth, rgba)
        image = Image.fromarray(rgba)
        if not image.getbbox():
            raise ValueError(f'材料模型为空 {entity}')
        return image.resize((size, size), Image.Resampling.LANCZOS)

    def overlay(self, material, faces, inputs, view, normals, uv, depth, rgba):
        # Approximate the glass using its two shader tints and the viewing angle.
        # The shell ID has a separate wear mask that must not obscure the emblem.
        data = self.dump.read(material)
        wear = '80A64928' in inputs
        layer = np.full_like(depth, -1e6)
        lighting = np.zeros((*depth.shape, 3), np.float32)
        samples = np.zeros(lighting.shape, np.uint8)
        pixels = self.pixels('80A64928' if wear else None)
        raster(view, normals, faces, uv, pixels, layer, lighting, samples)
        visible = (layer > -1e5) & (layer >= depth - .01)
        if wear:
            weight = samples[:, :, :1] / 255 * .48
            rgb = tint(data, 1184)
            inside = rgba[:, :, :3]
        else:
            edge = (1 - np.clip(np.abs(lighting[:, :, 2:]), 0, 1)) ** 2
            offset = GLASS_TINT.get(material, 2288)
            color = tint(data, offset + 16) * edge + tint(data, offset) * (1 - edge)
            samples[:] = color * .57
            rgb = shade(layer, lighting, samples, OFFSETS * (depth.shape[0] // SIDE))[:, :, :3]
            # Tint transmitted light, with more reflection at grazing angles.
            inside = rgba[:, :, :3] * (.18 + .82 * color / np.maximum(1, color.max(axis=2, keepdims=True)))
            weight = .24 + .72 * edge
        weight = np.where(rgba[:, :, 3:] == 0, 1, weight)
        rgba[visible, :3] = (rgb * weight + inside * (1 - weight))[visible]
        rgba[visible, 3] = 255
