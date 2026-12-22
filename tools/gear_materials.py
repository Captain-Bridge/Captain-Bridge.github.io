"""Inventory materials for the cores, implants and shields in build 27320986."""
from functools import lru_cache
import math

from numba import njit
import numpy as np
from PIL import Image

from collectibles import ambient, EMPTY
from equipment_models import raster, tag, typed_rows, uint, ushort
from faction_materials import OFFSETS, view_basis
from yokai_pack import display, linear, sample


CORE = '80A86FB9'
IMPLANTS = {'80A861E9', '80A86055', '80A869D0'}
SHIELDS = {'80A877B7', '80AAA6A8'}
FRAME, INSERT, EMBLEM, GLASS, BODY, GLYPH = range(6)
# Pixel shader, number of float4 registers and DXGI formats, in binding order.
LAYOUTS = {
    '80A86FBA': (FRAME, 62, (80,)),
    '80A86FC3': (INSERT, 50, ()),
    '80A862B5': (EMBLEM, 65, (99, 80)),
    '80A862C0': (GLASS, 142, (72,)),
    '80A86056': (BODY, 124, (72, 98, 29, 98, 80, 29, 98)),
    '80AAA6AA': (BODY, 125, (72, 98, 29, 98, 80, 29, 98)),
    '80A86067': (GLYPH, 53, (99,)),
}


def core_group(renderer, entity):
    """Resolve the entity's default 402E variant to the matching BACC mesh group."""
    dump = renderer.dump
    root = dump.read(entity)
    resources = (dump.read(tag(root, p)) for p in typed_rows(root, 8, 12, 0x8080BAA2))
    variant, = (b for b in resources if uint(b, 164) == 0x8080402E)
    row, = typed_rows(variant, 624, 48, 0x80804033)
    selector, = typed_rows(variant, row+16, 8, 0x8080BAD0)
    choice = tag(variant, selector), tag(variant, selector+4)
    group_key = tag(variant, row+4)
    model = renderer.resources(entity)[0x80808673]
    conditions = [{(tag(model, q), tag(model, q+4))
                   for q in typed_rows(model, p+8, 8, 0x8080BAD0)}
                  for p in typed_rows(model, 1592, 24, 0x8080BACC)]
    matched = [i for i, rule in enumerate(conditions) if ('4C58EF8F', group_key) in rule]
    if (len(matched) != 2 or matched[0] != 0 or not 1 <= matched[1] <= 9
            or len(conditions) != 13 or conditions[10] or conditions[11] != {choice}):
        raise ValueError(f'核心表面标记条件已变更 {entity}')
    return matched[1]


def geometry(renderer, entity, slots):
    mesh = renderer.mesh_key(entity)
    if mesh in IMPLANTS | SHIELDS:
        return renderer.mesh(mesh, material_slots=slots)
    if mesh != CORE:
        raise ValueError(f'未识别的装备模型 {mesh}')
    group = core_group(renderer, entity)
    xyz, normals, uv, batches = renderer.mesh(mesh, material_slots=slots, groups={0, 10})
    # 865C4 is the depth-only copy of both inserts. The two extra symbols
    # (Rescue and Destroyer) occur only in LOD 2. Never mix in other groups.
    del batches['80A865C4']
    _, _, _, marks = renderer.mesh(mesh, material_slots=slots, groups={group},
                                   lod=2 if group in (8, 9) else 1)
    if set(marks) != {'80A862BA'} or set(batches) != {*slots[:3], '80A86FA9'}:
        raise ValueError(f'核心模型材质已变更 {entity}')
    batches.update(marks)
    return xyz, normals, uv, batches


def material(renderer, key, layouts=LAYOUTS):
    dump = renderer.dump
    data = dump.read(key)
    shader = tag(data, 632)
    mode, count, formats = layouts[shader]
    textures = [dump.hashes[data[p+16:p+24][::-1].hex().upper()]
                for p in typed_rows(data, 640, 24, 0x808086C6)]
    if tuple(ushort(dump.read(t), 4) for t in textures) != formats:
        raise ValueError(f'装备贴图布局已变更 {key}')
    external = tag(data, 740)
    if shader == '80A86FC3':
        # The inline four numbers are not colours. PS 86FC3 reads register 3
        # from a separate constant buffer for each of the two solid surfaces.
        raw = dump.read(dump.buffers[external])
        cb = np.frombuffer(raw, '<f4').reshape(-1, 4)
    else:
        rows = typed_rows(data, 712, 16, 0x80800090)
        cb = np.frombuffer(data, '<f4', len(rows)*4, rows.start).reshape(-1, 4)
    if len(cb) != count or not np.isfinite(cb).all():
        raise ValueError(f'装备着色参数已变更 {key}')
    return mode, cb, textures

@njit(cache=True)
def triplanar(texture, cb, index, point, normal):
    # Follow the shader's object-space wear projection. In particular the
    # small UV patches on the core emblems select inks, not wear coordinates.
    scale, offset = cb[index], cb[index+1]
    sharpness = cb[index+2, 0]
    su, sv, ou, ov = cb[index+3]
    a = scale[0]*point[0]+offset[0]
    b = scale[1]*point[1]+offset[1]
    c = scale[2]*point[2]+offset[2]
    x, y, z = abs(normal[0])**sharpness, abs(normal[1])**sharpness, abs(normal[2])**sharpness
    total = x*sample(texture, b*su+ou, c*sv+ov, 2)
    total += y*sample(texture, a*su+ou, c*sv+ov, 2)
    total += z*sample(texture, a*su+ou, b*sv+ov, 2)
    return total/max(x+y+z, 1e-16)


@njit(cache=True)
def finish(mode, cb, base, mask, wear, u, v, x, y, z, point, normal):
    # Work in linear RGB up to the display transfer. Material inputs are BGRA.
    if mode == BODY:
        # The three selector channels identify paint regions. The yellow region
        # uses tint 3, the cyan display uses tint 5. The alpha stores roughness.
        shift = len(cb)-124
        red = sample(mask, u, v, 2) >= .5
        green = sample(mask, u, v, 1) >= .5
        blue = sample(mask, u, v, 0) >= .5
        region = (0, 1, 4, 3, 2, 6, 5, 6)[int(red)+2*int(green)+4*int(blue)]
        tint = cb[43+shift+region]
        wear_amount = triplanar(wear, cb, 9+shift, point, normal) if region != 5 else 0.
        multiplier = 21.11213 * (cb[15+shift, 0]+cb[16+shift, 0]*wear_amount)
        r = linear(sample(base, u, v, 2))*tint[0]*multiplier
        g = linear(sample(base, u, v, 1))*tint[1]*multiplier
        b = linear(sample(base, u, v, 0))*tint[2]*multiplier
        gloss = 1.-sample(mask, u, v, 3)
    elif mode == FRAME:
        multiplier = 4.59479*(cb[9, 0]+cb[10, 0]*triplanar(base, cb, 3, point, normal))
        r, g, b = cb[11, 0]*multiplier, cb[11, 1]*multiplier, cb[11, 2]*multiplier
        gloss = 1.-cb[59, 0]
    elif mode == EMBLEM:
        # The symbol is geometry with UVs in the colour strip of the print atlas.
        multiplier = 4.59479*(cb[14, 0]+cb[15, 0]*triplanar(mask, cb, 8, point, normal))
        r = linear(sample(base, u, v, 2))*multiplier
        g = linear(sample(base, u, v, 1))*multiplier
        b = linear(sample(base, u, v, 0))*multiplier
        gloss = 1.-cb[62, 0]
    else:
        r, g, b = cb[3, 0], cb[3, 1], cb[3, 2]
        gloss = cb[49, 0] if mode == INSERT else .31

    # Fixed inventory lighting. Leave enough separation between the two
    # inserts and preserve small dark labels on light and saturated paint.
    key = max(0., -.41*x-.73*y+.54*z)
    edge = max(0., .83*x-.54*y-.13*z)
    bounce = max(0., -.91*x+.4*y+.09*z)
    light = .56+.78*key+.31*edge+.14*bounce
    reflection = max(0., -.26*x-.51*y+.82*z)**(9+42*gloss)
    spec = gloss*(.21*reflection+.28*edge**6+.14*(1.-abs(z))**3)
    return display(r*light+spec), display(g*light+spec), display(b*light+spec*1.06)


@njit(cache=True)
def composite(mode, cb, base, mask, wear, depth, front, layer, coords, normals, points, basis, rgba):
    side = len(layer)
    for j in range(side):
        for i in range(side):
            d = layer[j, i]
            if d < -1e5 or d < depth[j, i] - (.0007*side if mode in (GLYPH, EMBLEM) else 0.):
                continue
            uq, vq, q = coords[j, i]
            u, v = uq/q, vq/q
            normal = normals[j, i]
            x = normal[0]*basis[0, 0]+normal[1]*basis[1, 0]+normal[2]*basis[2, 0]
            y = normal[0]*basis[0, 1]+normal[1]*basis[1, 1]+normal[2]*basis[2, 1]
            z = normal[0]*basis[0, 2]+normal[1]*basis[1, 2]+normal[2]*basis[2, 2]
            length = max(.001, math.sqrt(x*x+y*y+z*z))
            x, y, z = x/length, y/length, z/length
            if mode == GLASS:
                if z <= 0.:
                    continue
                edge = (1.-z)**3
                scratch = sample(base, u, v, 2)
                strip = math.exp(-((x-.33*(i/side-.5)+.52)*27)**2)
                shine = .08*scratch+.34*edge+.29*strip+.19*max(0., -.82*y+.56*z)**20
                a = min(.94, .05+shine)
                tint = cb[27, 0]+(cb[28, 0]-cb[27, 0])*edge
                r = g = b = display(tint)
            else:
                a = 1.
                if mode == GLYPH:
                    # The game discards pixels below the symbol's alpha threshold.
                    if sample(base, u, v, 3) < cb[6, 0]:
                        continue
                r, g, b = finish(mode, cb, base, mask, wear, u, v, x, y, z, points[j, i], normal)
                if mode != GLYPH:
                    depth[j, i] = d
                    front[j, i, 0], front[j, i, 1], front[j, i, 2] = x, y, z
            rgba[j, i, 0] = r*a+rgba[j, i, 0]*(1-a)
            rgba[j, i, 1] = g*a+rgba[j, i, 1]*(1-a)
            rgba[j, i, 2] = b*a+rgba[j, i, 2]*(1-a)
            rgba[j, i, 3] = a+rgba[j, i, 3]*(1-a)


@lru_cache(maxsize=16)
def render(renderer, entity, slots):
    mesh = renderer.mesh_key(entity)
    xyz, normals, uv, batches = geometry(renderer, entity, slots)
    layers = {k: material(renderer, k) for k in batches}
    modes = sorted(m for m, _, _ in layers.values())
    expected = ([FRAME, INSERT, INSERT, EMBLEM, GLASS] if mesh == CORE else
                [BODY, GLYPH] if mesh in IMPLANTS else [BODY])
    if modes != expected:
        raise ValueError(f'缺少装备材质 {entity}')
    angle = (27, 35) if mesh == CORE else (105, 46) if mesh in IMPLANTS else (27, 31)
    basis = view_basis(np.eye(3, dtype='f'), *angle)
    side = 1024
    view = xyz @ basis
    view -= (view.min(0)+view.max(0))*.5
    q = 1/(1-view[:, 2:]/(6*np.ptp(view, axis=0)[:2].max()))
    view *= q
    view -= (view.min(0)+view.max(0))*.5
    view = view*(.93*side/np.ptp(view, axis=0)[:2].max())+side/2
    uvq = np.hstack((uv*q, q))
    depth = np.full((side, side), -1e6, 'f')
    front = np.zeros((side, side, 3), 'f')
    rgba = np.zeros((side, side, 4), 'f')
    layer = np.empty_like(depth)
    coords, normal, points = np.empty_like(front), np.empty_like(front), np.empty_like(front)
    scratch = np.empty(front.shape, np.uint8)

    def draw(key):
        mode, cb, tex = layers[key]
        pixels = renderer.pixels
        base = pixels(tex[0]) if tex else EMPTY
        mask = pixels(tex[3]) if mode == BODY else pixels(tex[1]) if mode == EMBLEM else EMPTY
        wear = pixels(tex[4]) if mode == BODY else EMPTY
        faces = np.vstack(batches[key])
        for values, dest in ((normals, normal), (uvq, coords), (xyz, points)):
            layer.fill(-1e6)
            raster(view, values, faces, uv, EMPTY, layer, dest, scratch)
        composite(mode, cb, base, mask, wear, depth, front, layer, coords, normal, points, basis, rgba)

    for key in sorted(layers, key=lambda k: layers[k][0]):
        if layers[key][0] != GLASS:
            draw(key)
    ambient(depth, front, rgba, np.rint(OFFSETS*(side/640)).astype(np.int32))
    for key, (mode, _, _) in layers.items():
        if mode == GLASS:
            draw(key)
    rgba[:, :, :3] /= np.maximum(.001, rgba[:, :, 3:])
    rgba[:, :, 3] *= 255
    image = Image.fromarray(rgba.round().clip(0, 255).astype(np.uint8))
    return image.resize((512, 512), Image.Resampling.LANCZOS)
