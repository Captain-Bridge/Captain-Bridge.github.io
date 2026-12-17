"""Offline material passes for the store backpack 妖怪之担 (build 27320986)."""
import math

import numpy as np
from numba import njit
from PIL import Image

from equipment_models import raster, tag, typed_rows, ushort
from faction_materials import OFFSETS, view_basis
from showroom import light

ITEM = '233D2C9E'
BODY = '80AB81F6'
PRINT = '80AB81FE'


def material(renderer, key, shader, expected, registers):
    """Keep the 86C6 texture bindings in pixel shader order, including both BC1 maps."""
    dump = renderer.dump
    data = dump.read(key)
    textures = [dump.hashes[data[p+16:p+24][::-1].hex().upper()]
                for p in typed_rows(data, 640, 24, 0x808086C6)]
    bindings = textures[:len(expected)]
    layout = [(t, ushort(dump.read(t), 4)) for t in bindings]
    if tag(data, 632) != shader or layout != expected:
        raise ValueError(f'背包材质或贴图布局已变更 {key}')
    rows = typed_rows(data, 712, 16, 0x80800090)
    if len(rows) != registers:
        raise ValueError(f'背包染色参数布局已变更 {key}')
    cb = np.frombuffer(data, '<f4', len(rows)*4, rows.start).reshape(-1, 4)
    return cb, tuple(renderer.pixels(t) for t in bindings)


@njit(cache=True)
def sample(image, u, v, channel):
    # Bilinear wrap. Fractional UVs select a texel, the integer part selects
    # the material variant and must survive interpolation until that decision.
    h, w = image.shape[:2]
    x, y = u*w-.5, v*h-.5
    i, j = math.floor(x), math.floor(y)
    s, t = x-i, y-j
    a = image[j % h, i % w, channel]*(1-s) + image[j % h, (i+1) % w, channel]*s
    b = image[(j+1) % h, i % w, channel]*(1-s) + image[(j+1) % h, (i+1) % w, channel]*s
    return (a*(1-t)+b*t)/255.


@njit(cache=True)
def linear(s):
    return s/12.92 if s <= .04045 else ((s+.055)/1.055)**2.4


@njit(cache=True)
def display(value):
    s = 12.92*value if value <= .0031308 else 1.055*value**(1/2.4)-.055
    return round(255*min(1., max(0., s)))


@njit(cache=True)
def body_color(cb, base, wave, u, v, red, green, blue, alpha):
    # The red and blue masks each select two finishes. Green takes priority
    # over both and uses blue cloth with a separate wave frequency.
    if alpha > cb[6, 0]:
        return cb[5, 0], cb[5, 1], cb[5, 2]
    if green > cb[13, 0]:
        mix = linear(sample(wave, u*cb[9, 0]+cb[9, 2], v*cb[9, 1]+cb[9, 3], 2))
        r = cb[7, 0]*(1-mix) + cb[8, 0]*mix
        g = cb[7, 1]*(1-mix) + cb[8, 1]*mix
        b = cb[7, 2]*(1-mix) + cb[8, 2]*mix
        saturation = cb[12, 0]
        gray = (.3*r+.59*g+.11*b)*(1-saturation)
        return gray+r*saturation, gray+g*saturation, gray+b*saturation
    if blue > cb[16, 0]:
        k = 14 if blue < cb[17, 0] else 15
        return cb[k, 0], cb[k, 1], cb[k, 2]
    if red >= cb[23, 0]:
        return cb[21, 0], cb[21, 1], cb[21, 2]
    if red > cb[22, 0]:
        mix = 0. if v > 1 else linear(sample(wave, u*cb[20, 0]+cb[20, 2], v*cb[20, 1]+cb[20, 3], 2))
        return (cb[18, 0]*(1-mix)+cb[19, 0]*mix, cb[18, 1]*(1-mix)+cb[19, 1]*mix,
                cb[18, 2]*(1-mix)+cb[19, 2]*mix)
    return linear(sample(base, u, v, 2)), linear(sample(base, u, v, 1)), linear(sample(base, u, v, 0))


@njit(cache=True)
def apply_material(depth, coords, normals, tangents, cb, maps, print_depth, print_uv, ink, decals):
    base, wave, dye, surface, grain, weave, detail = maps
    paint, coverage = decals
    colors = np.zeros((*depth.shape, 4), np.uint8)
    finish = np.zeros_like(colors)
    for j in range(depth.shape[0]):
        for i in range(depth.shape[1]):
            if depth[j, i] < -1e5:
                continue
            u, v, sign = coords[j, i]
            red = sample(dye, u, v, 2)
            green = sample(dye, u, v, 1)
            blue = sample(dye, u, v, 0)
            alpha = sample(dye, u, v, 3)
            rgb = body_color(cb, base, wave, u, v, red, green, blue, alpha)
            roughness = sample(surface, u, v, 2)
            occlusion = sample(surface, u, v, 1)

            # The normal XY map contains the sculpted face and seams. Its B
            # channel limits roughness. Tiled detail uses per-zone UV transforms.
            dx = cb[64, 0]*sample(detail, u, v, 2)+cb[64, 1]
            dy = cb[64, 0]*sample(detail, u, v, 1)+cb[64, 1]
            roughness = min(roughness, sample(detail, u, v, 0)+cb[64, 2], cb[65, 0])
            if green <= cb[13, 0] and alpha <= cb[6, 0]:
                a, b, k = 38, 39, 41
                if blue > cb[16, 0]:
                    a, b, k = (44, 45, 46) if blue < cb[17, 0] else (47, 48, 50)
                elif red > cb[22, 0]:
                    a, b, k = (53, 54, 55) if red < cb[23, 0] else (56, 57, 58)
                tile = weave if k == 50 or k == 55 else grain
                s = cb[a, 0]*u + cb[a, 1]*v + cb[a, 2]
                t = cb[b, 0]*u + cb[b, 1]*v + cb[b, 2]
                dx += sample(tile, s, t, 2)*cb[k, 0]+cb[k, 1]
                dy += sample(tile, s, t, 1)*cb[k, 0]+cb[k, 1]
                roughness = min(roughness, sample(tile, s, t, 0)+cb[k, 2])
            dz = math.sqrt(max(0., 1-dx*dx-dy*dy))
            x, y, z = normals[j, i]
            tx, ty, tz = tangents[j, i]
            normals[j, i, 0] = dz*x+dx*tx+dy*sign*(ty*z-tz*y)
            normals[j, i, 1] = dz*y+dx*ty+dy*sign*(tz*x-tx*z)
            normals[j, i, 2] = dz*z+dx*tz+dy*sign*(tx*y-ty*x)

            # The second mesh is a decal, not an opaque bag. Keep the underlying
            # surface normal, reject occluded faces and cut the ink with BC4.
            if print_depth[j, i] >= depth[j, i] - 1.:
                s, t = print_uv[j, i, :2]
                if sample(coverage, s, t, 2) > ink[10, 0]:
                    zone = int(s)
                    if zone == 0:
                        rgb = (linear(sample(paint, s, t, 2)), linear(sample(paint, s, t, 1)),
                               linear(sample(paint, s, t, 0)))
                    elif zone in (1, 2):
                        rgb = ink[zone+4, 0], ink[zone+4, 1], ink[zone+4, 2]
                    roughness = ink[11, 0]
            for k in range(3):
                colors[j, i, k] = display(rgb[k])
            colors[j, i, 3] = round(255*occlusion)
            finish[j, i, 3] = round(255*min(1., roughness))
    return colors, finish


def render(renderer, index, entity, size=768):
    mesh = renderer.mesh_key(entity)
    points, normals, uv, batches = renderer.mesh(mesh)
    if mesh != '80AB8205' or set(batches) != {BODY, PRINT}:
        raise ValueError(f'妖怪之担模型已变更 {entity} / {mesh}')
    cb, maps = material(renderer, BODY, '80AB81F0', [
        ('80AB8211', 72), ('80AB81EE', 72), ('80AB820C', 98), ('80AB820E', 71),
        ('80A71845', 98), ('80A70083', 98), ('80AB8213', 98)], 172)
    ink, decals = material(renderer, PRINT, '80AB81F7', [('80AB820A', 72), ('80AB8215', 80)], 25)
    dump = renderer.dump
    stream = dump.buffers[tag(dump.read(mesh), 304)]
    raw = np.frombuffer(dump.read(stream), '<i2').reshape(-1, 12)
    tangents = raw[:, 8:12].astype(np.float32)/32767
    texcoords = np.column_stack((uv, tangents[:, 3]))
    basis = view_basis(np.eye(3, dtype=np.float32), -61, 23)
    side = size*2
    view = points @ basis
    extent = np.ptp(view, axis=0)
    view = (view-view.min(0)-extent*.5)*(.95*side/max(extent[:2]))+side*.5
    placeholder = np.zeros((1, 1, 4), np.uint8)
    unused = np.empty((side, side, 3), np.uint8)

    def project(key, attributes):
        depth = np.full((side, side), -1e6, np.float32)
        values = np.zeros((side, side, 3), np.float32)
        raster(view, attributes, np.vstack(batches[key]), uv, placeholder, depth, values, unused)
        return depth, values

    depth, coords = project(BODY, texcoords)
    _, directions = project(BODY, normals @ basis)
    _, tangents = project(BODY, tangents[:, :3] @ basis)
    print_depth, print_uv = project(PRINT, texcoords)
    colors, finish = apply_material(depth, coords, directions, tangents, cb, maps,
                                    print_depth, print_uv, ink, decals)
    rgba, _ = light(depth, directions, colors, finish, finish, OFFSETS, False, index)
    return Image.fromarray(rgba).resize((size, size), Image.Resampling.LANCZOS)
