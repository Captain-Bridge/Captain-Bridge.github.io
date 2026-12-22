"""Orthographic inventory preview for weapon chips, build 27320986."""
from functools import lru_cache
import math

from numba import njit
import numpy as np
from PIL import Image

from collectibles import EMPTY, ambient
from equipment_models import raster
from faction_materials import OFFSETS
from gear_materials import material, triplanar
from yokai_pack import display, linear, sample


PAINT, INK, WINDOW = range(3)
LAYOUTS = {
    '80A70144': (PAINT, 67, (99, 80)),
    '80A7014A': (PAINT, 67, (99, 80)),
    '80A7013B': (INK, 11, (99,)),
    '80A70151': (WINDOW, 145, (72,)),
}


@njit(cache=True)
def coat(mode, cb, atlas, wear, coords, points, normals, layer, depth, front, rgba, gloss):
    for j in range(len(depth)):
        for i in range(len(depth)):
            d = layer[j, i]
            if d < -1e5 or d < depth[j, i] - (.001 if mode == INK else 0.):
                continue
            u, v = coords[j, i, 0], coords[j, i, 1]
            if mode == INK:
                # The decal pass retains the normal of the surface below it.
                if depth[j, i] < -1e5:
                    continue
                alpha = sample(atlas, u, v, 3)*(1.-cb[5, 0])*cb[10, 1]
                roughness = cb[6, 0]
                factor = 1.
            else:
                normal = normals[j, i]
                amount = triplanar(wear, cb, 8, points[j, i], normal)
                mix = cb[66, 0]+cb[66, 1]*amount
                roughness = min(1., max(0., cb[64, 0]+mix*(cb[65, 0]-cb[64, 0])))
                factor = 4.59479*min(1., cb[14, 0]+amount*cb[15, 0])
                alpha = 1.
                depth[j, i] = d
                front[j, i, 0], front[j, i, 1], front[j, i, 2] = normal[1], -normal[2], normal[0]
            for c in range(3):
                value = linear(sample(atlas, u, v, 2-c))*factor
                rgba[j, i, c] += alpha*(value-rgba[j, i, c])
            rgba[j, i, 3] = 1.
            gloss[j, i] += alpha*(1.-roughness-gloss[j, i])


@njit(cache=True)
def illuminate(depth, front, gloss, rgba):
    # Fixed inventory rig. The raised bezel casts a short shadow over both
    # the case below it and the recessed circuit under the top of the window.
    side = len(depth)
    for j in range(side):
        for i in range(side):
            d = depth[j, i]
            if d < -1e5:
                continue
            x, y, z = front[j, i]
            visibility = 1.
            for dx in (-.46, -.19, .08, .35, .62):
                for distance in range(2, side//12, 3):
                    ix, iy = round(i+dx*distance), j-distance
                    if iy < 0 or ix < 0 or ix >= side:
                        break
                    dz = depth[iy, ix]-d
                    if dz > distance*.54+side*.002:
                        visibility -= min(.2, max(0., dz/distance-.54)*.22)
                        break
            key = max(0., .13*x-.85*y+.51*z)
            edge = max(0., -.88*x-.43*y+.18*z)
            diffuse = .48+.94*key*visibility+.10*edge
            shine = gloss[j, i]*(.32*edge**5+.45*max(0., .09*x-.5*y+.86*z)**32)
            for c in range(3):
                rgba[j, i, c] = rgba[j, i, c]*diffuse+shine


@njit(cache=True)
def window(cb, scratches, uv, layer, depth, rgba, scale):
    # PS 70151 takes nine screen-space samples of the opaque pass. Register
    # 26 specifies their spacing. Registers 27 and 28 are the two glass tints.
    side = len(layer)
    step = round(side*cb[26, 0])
    alpha = cb[30, 0]*cb[144, 0]
    below = rgba.copy()
    for j in range(step, side-step):
        for i in range(step, side-step):
            if layer[j, i] < -1e5 or depth[j, i] < -1e5 or layer[j, i] < depth[j, i]:
                continue
            gap = (layer[j, i]-depth[j, i])/scale
            mix = min(1., max(0., gap*cb[29, 0]+cb[29, 1]))
            u, v = uv[j, i, 0], uv[j, i, 1]
            scratch = linear(sample(scratches, u, v, 2))
            # Static approximation of the two reflection lobes in the UI.
            tilt = (i/side-.5)*.32+(j/side-.5)*.84
            narrow = max(0., 1.-(tilt+.29)**2)**(.5*cb[44, 0])*cb[45, 0]
            broad = max(0., 1.-(tilt-.2)**2)**(.5*cb[48, 0])*cb[49, 0]
            for c in range(3):
                value = 0.
                for dy in (-step, 0, step):
                    for dx in (-step, 0, step):
                        value += below[j+dy, i+dx, c]
                tint = cb[27, c]+mix*(cb[28, c]-cb[27, c])
                reflection = .017*(narrow*cb[43, c]+broad*cb[47, c])+.09*scratch
                rgba[j, i, c] += alpha*(value*tint*cb[143, 0]/9.+reflection-below[j, i, c])


@njit(cache=True)
def output(rgba):
    # Static display response calibrated on R, Ax, KA and 11a inventory tiles.
    pixels = np.zeros(rgba.shape, np.uint8)
    for j in range(len(rgba)):
        for i in range(len(rgba)):
            if rgba[j, i, 3]:
                for c in range(3):
                    v = rgba[j, i, c]
                    toe = .023*max(0., 1.-((v-.085)*7.)**2)
                    pixels[j, i, c] = display(max(.0052, 1.30*v/(1.+v)-.045-toe))
                pixels[j, i, 3] = 255
    return pixels


@lru_cache(maxsize=8)
def render(renderer, entity, slots):
    mesh = renderer.mesh_key(entity)
    xyz, normals, uv, batches = renderer.mesh(mesh, material_slots=slots)
    layers = {k: material(renderer, k, LAYOUTS) for k in batches}
    expected = [PAINT, PAINT, INK, WINDOW]
    if mesh != '80A701A6':
        expected.insert(0, PAINT)
    if sorted(mode for mode, _, _ in layers.values()) != expected:
        raise ValueError(f'芯片材质布局已变更 {mesh}')

    side = 1024
    view = xyz[:, [1, 2, 0]].copy()
    view[:, 1] *= -1
    scale = side*.93/max(np.ptp(view, axis=0)[:2])
    view = (view-(view.min(0)+view.max(0))*.5)*scale+side/2
    depth = np.full((side, side), -1e6, 'f')
    layer, gloss = np.empty_like(depth), np.zeros_like(depth)
    front = np.zeros((side, side, 3), 'f')
    normal, coords, points = np.empty_like(front), np.empty_like(front), np.empty_like(front)
    scratch = np.empty(front.shape, np.uint8)
    uvw = np.column_stack((uv, np.ones(len(uv), 'f')))
    rgba = np.zeros((side, side, 4), 'f')
    for key in sorted(layers, key=lambda k: layers[k][0]):
        mode, cb, textures = layers[key]
        faces = np.vstack(batches[key])
        base = renderer.pixels(textures[0])
        layer.fill(-1e6)
        raster(view, uvw, faces, uv, EMPTY, layer, coords, scratch)
        if mode == WINDOW:
            ambient(depth, front, rgba, np.rint(OFFSETS*side/640).astype(np.int32))
            illuminate(depth, front, gloss, rgba)
            window(cb, base, coords, layer, depth, rgba, scale)
        else:
            if mode == PAINT:
                layer.fill(-1e6)
                raster(view, normals, faces, uv, EMPTY, layer, normal, scratch)
                layer.fill(-1e6)
                raster(view, xyz, faces, uv, EMPTY, layer, points, scratch)
            wear = renderer.pixels(textures[1]) if mode == PAINT else EMPTY
            coat(mode, cb, base, wear, coords, points, normal, layer, depth, front, rgba, gloss)
    image = Image.fromarray(output(rgba))
    return image.resize((512, 512), Image.Resampling.LANCZOS)
