"""Offline world collectible previews, calibrated against the in-game archive (27320986)."""
import math

import numpy as np
from numba import njit
from PIL import Image, ImageFilter

from equipment_models import raster, tag, typed_rows, ushort
from faction_materials import OFFSETS, view_basis
from yokai_pack import display, sample


# Inventory art index -> yaw, elevation in model space. The archive and the
# pickup view don't always show the same side, particularly on the data cards.
VIEWS = {
    1205: (143, 8), 1206: (145, 14), 1207: (133, 16), 1208: (134, 21),
    1209: (86, -77), 1210: (126, 10), 1211: (48, 12), 1212: (137, 12),
    1213: (141, 12), 1214: (24, 69), 1215: (143, 10), 1216: (-150, 13),
    1217: (130, 17), 1218: (141, 17), 1219: (143, 11), 1220: (137, 12),
    1221: (122, 16), 1222: (48, 12), 1223: (28, 38), 1224: (-57, 49),
    1225: (48, 12), 1226: (134, 21), 1227: (138, 16), 1228: (130, 13),
    1230: (127, 14), 1231: (-72, 36), 1232: (28, 68), 1233: (24, 69),
    1234: (24, 69), 1235: (134, 21), 1236: (131, 14), 1237: (135, 13),
    1238: (143, 13), 1239: (86, -77), 1240: (4, 72), 1241: (48, 12),
    1243: (11, 73), 1244: (-57, 49), 1245: (139, 11), 1246: (143, 11),
    1247: (48, 12), 1248: (134, 19), 1249: (27, 67), 1250: (27, 67),
    1251: (38, 15), 1252: (26, 38), 1253: (135, 22), 1254: (135, 22),
    1255: (-59, 50), 1256: (135, 22), 1257: (54, 37),
}

# Several shaders bind multiple sRGB textures. Select the actual pass, not
# the first texture in the resource. Include vertex-stage masks for growth.
INK = {'80A862DD', '80A8693C', '80A647CC', '80A9E528'}
PRINT = {'80A8660E', '80A86BD1', '80A8636C', '80A86385', '80A9E576',
         '80A87CB5', '80A87A07', '80AAAB57', '80AAA66A', '80AAA136',
         '80AAADD7', '80A879EF', '80A879F5', '80A64900', '80A86C3D'}
WEAR = {'80A86910', '80A64908'}
GLASS = {'80A862C5', '80A647B8', '80A87E2C', '80A86B39', '80AAAC4C',
         '80A87C40', '80A875F7', '80A87C8A', '80A86BEF', '80A86C42', '80A648C5'}
SCREEN = {'80A862AC', '80A647A6', '80A86BFD'}
NORMAL_MAPPED = {'80A86B10', '80AAA5AE', '80A87C64', '80A87C54', '80A86BEA'}
OVERLAYS = INK | PRINT | WEAR | GLASS | {'80A87C54', '80A86BEA'}
# Validate the constant layouts used by the compiled pixel routines before
# entering Numba, which skips array bounds checks.
REGISTERS = {
    **dict.fromkeys(WEAR, 7),
    '80A862A3': 14, '80A6479D': 14, '80A86BFD': 70,
    '80A87C1C': 65, '80A86C52': 70,
}
MAPS = {
    **dict.fromkeys(INK, ('80A5EB8F',)),
    **dict.fromkeys(WEAR, ('80A64928',)),
    **dict.fromkeys(GLASS, ('80A5A9E6',)),
    **dict.fromkeys(SCREEN, ()),
    '80A86385': ('80A5EB91',),
    '80A87C1C': ('80A699B6', '80A699BF'),  # patterned synthetic fur
    '80A86B10': ('80A86B31', '80A86B2F'),  # Marathon hull
    '80AAA5AE': ('80AAA5BB', '80AAA5BE', '80AAA5C3'),  # rock
    '80A87C64': ('80A64923',),
    '80A87C54': ('80A5EA90', '80A5EB10'),
    '80AAAC38': ('80A5EB81',),
    '80A87C85': ('80A9E5C3',),
    '80A86BEA': ('80A86C2B', '80A86C30', '80A86C38'),
    '80A86C52': ('80A70070',),
}

EMPTY = np.zeros((1, 1, 4), np.uint8)
EMPTY.setflags(write=False)


def material(renderer, key):
    dump = renderer.dump
    data = dump.read(key)
    rows = typed_rows(data, 712, 16, 0x80800090)
    if key in REGISTERS and len(rows) != REGISTERS[key]:
        raise ValueError(f'收藏品材质常量已变更 {key}')
    cb = np.frombuffer(data, '<f4', len(rows)*4, rows.start).reshape(-1, 4)
    inputs = renderer.inputs(key)
    if key in MAPS:
        keys = MAPS[key]
        if not inputs.issuperset(keys):
            raise ValueError(f'收藏品贴图引用已变更 {key}')
    else:
        keys = tuple(t for t in inputs if t in dump.buffers and ushort(dump.read(t), 4) in (72, 99))
        if len(keys) != 1:
            raise ValueError(f'无法唯一确定收藏品底色 {key}: {keys}')
    maps = tuple(renderer.pixels(t) for t in keys)
    return cb, maps + (EMPTY,) * (3 - len(maps))


@njit(cache=True)
def clamp(x):
    return max(0., min(1., x))


@njit(cache=True)
def surface(mat, asset, cb, maps, u, v, x, y, z, position):
    """sRGB diffuse, coverage, highlight strength, emission."""
    base, detail, noise = maps
    r = 255 * sample(base, u, v, 2)
    g = 255 * sample(base, u, v, 1)
    b = 255 * sample(base, u, v, 0)
    alpha = sample(base, u, v, 3)
    gloss, glow = .48, 0.
    if mat == 0x80A87C1C:
        # Fur shader 87C16 combines the raised channels and the tiled tracks
        # in linear colour space. CB9 stores the second UV transform.
        tracks = sample(detail, u*cb[9, 0]+cb[9, 2], v*cb[9, 1]+cb[9, 3], 2)
        yarn = (cb[11, 0]+tracks*cb[12, 0])*cb[13, 0]*4.5948*r/255
        r = g = b = 42+.87*display(yarn)
        gloss = .08
    elif mat == 0x80A86C52:
        r, g, b = display(cb[17, 0]), display(cb[17, 1]), display(cb[17, 2])
        r, g, b = r*1.38, g*1.17, b*1.28
        glow = .27
    elif mat in (0x80A862AC, 0x80A647A6, 0x80A86BFD):
        if mat == 0x80A86BFD:
            return display(cb[3, 0]), 12., display(cb[3, 2]), 1., .3, .86
        if asset == 1247:
            return 75., 214., 238., 1., .18, .56
        return 3., 122., 150., 1., .2, .38
    elif mat in (0x80A862A3, 0x80A6479D):
        # Lit slot below the LCD. Some glow cards have transparent backgrounds.
        return r*cb[5, 0], g*cb[5, 1], b*cb[5, 2], alpha, .08, .13
    elif mat == 0x80A86B10:
        r, g, b = r*.32, g*.31, b*.61
        # Fade the overhead reflection in above the long, dark central spine.
        reflection = clamp((position[2]-.136)/.014)*clamp((-y+.24*z)*1.9)
        fill = .32 + .68*clamp((position[2]-.034)/.027)
        r, g, b = r*fill+118*reflection, g*fill+112*reflection, b*fill+91*reflection
        gloss = .87
    elif mat == 0x80AAA5AE:
        grain = sample(noise, u*2.8, v*2.8, 2)
        value = (r+g+b)/3 * (1.18+.58*grain)
        r, g, b, gloss = value*1.02, value, value*1.06, .09
    elif mat == 0x80A87C85:
        meniscus = max(0., -y)**6
        return 108.+g*.26, 8.+r*.11+38*meniscus, 28.+b*.10+53*meniscus, 1., .52, .17
    elif mat == 0x80A87C64:
        return 13., 11., 19., 1., .52, .0
    elif mat == 0x80A87C54:
        # A second, slightly expanded surface carries the iridescent highlights.
        frost = sample(base, u*3, v*3, 2)
        shine = clamp((r/255+frost-.63)*2.8) * clamp(-y*1.85+.23)
        shine += .63*max(0., -.24*x-.59*y+.77*z)**13
        return 6+shine*168, 4+shine*(108+r*.63), 8+shine*231, .96, 1.25, .24
    elif mat == 0x80AAAC38:
        ring = (1-abs(z))**3
        return 4+r*.039, 8+r*.049, 17+r*.13, .73+ring*.19, .34, 0.
    elif mat == 0x80A86BEA:
        fibers = sample(detail, u, v, 2)
        tissue = sample(noise, u*.73, v*.73, 2)
        if asset == 1243:
            # The raised crown is pink, the thinner tips show the lit slide.
            crown = math.hypot(position[0]-.085, position[1]-.043)
            core = clamp((.063-crown)*39)*clamp((position[2]-.019)*55)
            coverage = clamp((alpha+.18*fibers-.14)*7+core)
            return 193.-core*29, 190.-core*84, 181.-core*69, coverage, .04, .17
        transition = clamp((.074-position[0])*11 + (fibers-.5)*.84)
        return 215.-transition*104, 158+tissue*56, 48.+fibers*71, .95, .12, .28
    elif asset in (1219, 1246) and mat == 0x80A862B3:
        if asset == 1246:
            return 69., 174., 95., 1., .26, .27
        return r*.34, g*.83, b*.57, 1., .56, .08
    elif asset in (1217, 1221, 1236):
        gloss = .055
        if asset == 1221:
            r, g, b = r*1.14, g, b
    elif asset in (1209, 1231, 1239):
        glow = .12
        gloss = .3
    elif asset in (1214, 1223, 1232, 1233, 1234, 1240, 1249, 1250, 1255):
        gloss = .12
        glow = .055
    elif asset == 1210:
        gloss = .89
        if mat == 0x80A648BE:
            r, g, b = r*.92, g*.94, b*1.08
    elif mat in (0x80A862B3, 0x80A647AD, 0x80A9E503):
        gloss = .76
    return r, g, b, 1., gloss, glow


@njit(cache=True)
def glass(mat, asset, texture, u, v, x, y, z, sx, sy):
    # Model a pair of studio strip lights. A low alpha over empty space
    # preserves the site background, while grazing angles reflect the rim.
    wear = sample(texture, u, v, 2)
    edge = (1.-abs(z))**3
    # A broad reflection and a narrow glint displaced by the viewing angle.
    rx = x - .13*(sx-.5)
    strip = math.exp(-((rx+.57)*21)**2) + .54*math.exp(-((rx-.8)*38)**2)
    strip += .25*math.exp(-((rx+.53)*7)**2)+.14*math.exp(-((rx-.55)*8)**2)
    top = max(0., -.83*y+.55*z)**32
    spec = .58*strip + .65*top + .64*edge + .075*wear
    r, g, b, alpha = 19., 27., 57., .34
    if mat in (0x80A862C5, 0x80A647B8):
        r, g, b, alpha = 4., 113., 133., .19
        spec *= .32
        if asset == 1247:
            r, g, b, alpha = 168., 244., 255., .33
    elif mat == 0x80A87E2C:
        r, g, b, alpha = 16., 23., 54., .54
    elif mat == 0x80A648C5:
        r, g, b, alpha = 5., 3., 8., .77
        spec = .34*top+.1*edge+.04*wear+math.exp(-((x+.32)*76)**2)*max(0., 1.-8*abs(sy-.42))
    elif mat == 0x80A86B39:
        r, g, b, alpha = 10., 12., 72., .60
        spec *= .65
    elif mat == 0x80A87C8A:
        r, g, b, alpha = 47., 5., 26., .39
        spec = spec*.58 + .22*math.exp(-((rx-.11)*24)**2)
    elif mat == 0x80A86C42:
        r, g, b, alpha = 86., 130., 211., .24
        spec += .42*strip+.18*edge+.47*math.exp(-((rx-.06)*16)**2)
    elif mat == 0x80A87C40:
        r, g, b, alpha = 7., 9., 24., .29
        spec *= .16
    elif mat == 0x80A86BEF:
        r, g, b, alpha = 149., 22., 250., .57
        spec += .70*edge+.16
    elif asset == 1246:
        r, g, b, alpha = 104., 130., 209., .24
        spec = .41*spec+.38*wear+.24*max(0., -y)**4
    else:
        spec *= .25
    if mat in (0x80A875F7, 0x80AAAC4C):
        spec += (.67 if asset == 1246 else .46)*math.exp(-((rx+.16)*15)**2)
        spec += .24*math.exp(-((rx+.27)*20)**2)+.09*max(0., -y)**4
        spec += .20*math.exp(-((rx+.24)*5)**2)+.15*math.exp(-((rx-.15)*22)**2)
    return r+184*spec, g+184*spec, b+215*spec, clamp(alpha+.76*spec)


@njit(cache=True)
def finish_surface(asset, r, g, b, gloss, glow, x, y, z):
    key = max(0., -.47*x-.84*y+.27*z)
    rim = max(0., .78*x-.59*y-.21*z)
    left = max(0., -.89*x-.36*y-.26*z)
    softbox = max(0., -.37*x-.60*y+.71*z)
    spec = gloss*(139*softbox**(7+42*gloss) + 61*max(0., -.94*y+.34*z)**16)
    spec += (gloss*84+22)*(rim**4+.74*left**4) + 18*(1-abs(z))**4
    diffuse = .63+.64*key+.31*rim+.14*left
    if asset in (1217, 1221, 1236, 1220):
        diffuse += .10 + .27*(1.-abs(z))**2
    if asset in (1209, 1231, 1239):
        diffuse = .71
    if asset in (1219, 1246):
        diffuse -= .14
    if asset == 1207:
        diffuse *= .62
        spec *= .53
    if asset in (1210, 1228, 1227, 1208, 1226, 1235, 1253, 1256):
        diffuse *= .79 if max(r, g, b) > 132 else .52
        spec *= .55
        if asset == 1210:
            spec += 150*max(0., -.38*x-.78*y+.49*z)**48
    if asset in (1211, 1212, 1216, 1222, 1225, 1241, 1247) and max(r, g, b) < 156:
        diffuse *= .68
        spec *= .44
    if asset in (1211, 1222, 1225, 1241, 1247) and -y > .87 and max(r, g, b) > 186:
        diffuse *= .53
    if asset in (1214, 1223, 1232, 1233, 1234, 1240, 1249, 1250, 1255):
        spec += 18
        diffuse *= .94
    if asset in (1215, 1238) and r > 160 and g < 90:
        b *= .63
    if asset == 1206:
        diffuse *= 1.34
    if asset in (1220, 1236, 1230):
        diffuse = min(.99, diffuse*.91)
        if max(r, g, b) < 100:
            diffuse *= .70
        spec *= .48
    if asset in (1217, 1221):
        diffuse = min(1.19, diffuse)
    if asset == 1243:
        diffuse = min(.99, diffuse)
        spec *= .36
    factor = diffuse + glow
    return (r*factor+spec+2, g*factor*.962+spec*.95+1, b*factor+spec*1.12+6)


@njit(cache=True)
def composite(mat, asset, mode, cb, maps, layer, coords, normals, tangent, position, depth, rgba):
    base, detail, _ = maps
    side = len(layer)
    for j in range(side):
        for i in range(side):
            d = layer[j, i]
            if d < -1e5 or d < depth[j, i] - (.0006*side if mode else 0.):
                continue
            uq, vq, q = coords[j, i]
            u, v = uq/q, vq/q
            x, y, z = normals[j, i]
            if asset in (1205, 1212, 1215) and z < 0 and mat in (0x80A862B3, 0x80A862BA):
                continue  # Don't display the backs of seals through their glass.
            # Normal and tangent are transformed in the same camera basis.
            if mat in (0x80A86B10, 0x80AAA5AE, 0x80A87C64, 0x80A87C54, 0x80A86BEA):
                tx, ty, tz, sign = tangent[j, i]
                normal = base if mat == 0x80A87C64 else detail
                strength = .41 if mat == 0x80AAA5AE else .87
                dx = (sample(normal, u, v, 2)*2-1)*strength
                dy = (sample(normal, u, v, 1)*2-1)*strength*sign
                dz = math.sqrt(max(.01, 1-dx*dx-dy*dy))
                x, y, z = (dz*x+dx*tx+dy*(ty*z-tz*y), dz*y+dx*ty+dy*(tz*x-tx*z),
                           dz*z+dx*tz+dy*(tx*y-ty*x))
            length = max(.001, math.sqrt(x*x+y*y+z*z))
            x, y, z = x/length, y/length, z/length
            if mode == 1:
                r, g, b, a = glass(mat, asset, base, u, v, x, y, z, i/side, j/side)
            elif mode == 2:
                # Signed-distance glyphs use G. The UV tile selects dark paper
                # ink or pale lettering, so don't wrap before testing it.
                if z < 0:
                    continue
                a = clamp((sample(base, u, v, 1)-.5)*32+.5)
                if v > 1. or mat == 0x80A8693C or asset in (1211, 1222, 1225, 1241, 1247):
                    r, g, b, a = 44., 36., 44., a*.65
                else:
                    r, g, b, a = 218., 220., 230., a*(.37 if asset in (1212, 1216, 1219, 1246) else .64)
            elif mode == 3:
                a = sample(base, u, v, 3)*cb[6, 0]
                r, g, b = display(cb[5, 0]), display(cb[5, 1]), display(cb[5, 2])
            elif mode == 4:
                a = sample(base, u, v, 3)
                r, g, b = (sample(base, u, v, 2)*239, sample(base, u, v, 1)*228,
                           sample(base, u, v, 0)*238)
                if asset in (1214, 1223, 1232, 1233, 1234, 1249, 1250, 1255):
                    a *= .86
            else:
                r, g, b, a, gloss, glow = surface(mat, asset, cb, maps, u, v, x, y, z, position[j, i])
                r, g, b = finish_surface(asset, r, g, b, gloss, glow, x, y, z)
            if a <= .001:
                continue
            if a > .5 or mode == 1:
                depth[j, i] = max(d, depth[j, i])
            # Premultiply before filtering. In particular, ink on an otherwise
            # transparent face should not turn its entire quad opaque.
            rgba[j, i, 0] = r*a + rgba[j, i, 0]*(1-a)
            rgba[j, i, 1] = g*a + rgba[j, i, 1]*(1-a)
            rgba[j, i, 2] = b*a + rgba[j, i, 2]*(1-a)
            rgba[j, i, 3] = a + rgba[j, i, 3]*(1-a)


@njit(cache=True)
def ambient(depth, normals, rgba, offsets):
    for j in range(len(depth)):
        for i in range(len(depth)):
            d = depth[j, i]
            if d < -1e5:
                continue
            x, y, z = normals[j, i]
            occ = 0.
            for dx, dy in offsets:
                if 0 <= i+dx < len(depth) and 0 <= j+dy < len(depth):
                    dz = depth[j+dy, i+dx] - d
                    if abs(dz) < .15*len(depth):
                        dist = math.sqrt(dx*dx+dy*dy+dz*dz)
                        occ += max(0., (x*dx+y*dy+z*dz)/max(1., dist)-.10)/(1+.014*dist)
            ao = max(.36, 1.-3.65*occ/len(offsets))
            for k in range(3):
                rgba[j, i, k] *= ao


def scatter(rgba, asset):
    # Project the specimen's own silhouette onto its case before drawing
    # the glass. The two growths illuminate their containers differently.
    rgb = rgba[:, :, :3]
    if asset == 1246:
        source = rgb[:, :, 0] - .75*rgb[:, :, 2]
        color = (242, 39, 92)
    else:
        source = rgb[:, :, 2] - rgb[:, :, 1]
        color = (233, 54, 247)
    mask = Image.fromarray(np.clip(source*1.6, 0, 255).astype(np.uint8))
    radius = len(rgba)*.085
    glow = np.asarray(mask.filter(ImageFilter.GaussianBlur(radius)), 'f')[:, :, None]/255
    weight = np.maximum(0, 1.-rgba[:, :, 3:]*.89)*glow*1.72
    rgb += color*weight
    rgba[:, :, 3:] += (1.-rgba[:, :, 3:])*glow


def finish(rgba, size):
    # Soft rolloff leaves the paper, pale plastic and the bright display legible.
    rgb, alpha = rgba[:, :, :3], rgba[:, :, 3:]
    bright = Image.fromarray(np.clip((rgb-147)*.79, 0, 255).astype(np.uint8))
    radius = len(rgba)/225
    halo = np.asarray(bright.filter(ImageFilter.GaussianBlur(radius)), 'f')*.39
    halo += np.asarray(bright.filter(ImageFilter.GaussianBlur(radius*4.3)), 'f')*.77
    alpha = np.maximum(alpha, halo.max(2, keepdims=True)/255)
    rgb = (rgb+halo)/np.maximum(.001, alpha)
    rgb = np.minimum(213, rgb) + 42*(1-np.exp(-np.maximum(rgb-213, 0)/57))
    image = Image.fromarray(np.dstack((rgb, alpha*255)).round().clip(0, 255).astype(np.uint8))
    return image.resize((size, size), Image.Resampling.LANCZOS)


def render(renderer, asset, entity, size=768):
    key = renderer.mesh_key(entity)
    xyz, normals, uv, batches = renderer.mesh(key)
    basis = view_basis(np.eye(3, dtype='f'), *VIEWS[asset])
    side = size*2
    view = xyz @ basis
    view -= (view.min(0)+view.max(0))*.5
    extent = np.ptp(view, axis=0)[:2].max()
    # Mild perspective, with reciprocal depth for perspective-correct labels.
    q = 1/(1-view[:, 2:]/(5.4*extent))
    view *= q
    view -= (view.min(0)+view.max(0))*.5
    view = view * (.92*side/np.ptp(view, axis=0)[:2].max()) + side/2
    directions = normals @ basis
    uvq = np.hstack((uv*q, q))
    depth = np.full((side, side), -1e6, 'f')
    rgba = np.zeros((side, side, 4), 'f')
    front = np.zeros((side, side, 3), 'f')
    layer = np.empty_like(depth)
    coords = np.empty_like(front)
    normal = np.empty_like(front)
    position = np.zeros_like(front)
    scratch = np.empty(front.shape, np.uint8)
    tangent = np.zeros_like(rgba)
    materials = {m: material(renderer, m) for m in batches}
    if '80A87C54' in materials:
        # The outer coat and ore core have matching UVs. Reflect the sculpted
        # normal of the underlying stone through the perturbed outer coating.
        cb, (noise, film, _) = materials['80A87C54']
        relief = materials['80A87C64'][1][0]
        combined = (relief*.83 + film*.17).astype(np.uint8)
        combined.setflags(write=False)
        materials['80A87C54'] = cb, (noise, combined, EMPTY)

    def draw(m, mode):
        faces = np.vstack(batches[m])
        cb, maps = materials[m]

        def project(values, dest):
            layer.fill(-1e6)
            raster(view, values, faces, uv, EMPTY, layer, dest, scratch)

        if m in ('80A86B10', '80A86BEA'):
            project(xyz, position)
        if m in NORMAL_MAPPED:
            stream = tag(renderer.dump.read(key), 304)
            vertex = np.frombuffer(renderer.dump.read(renderer.dump.buffers[stream]), '<i2').reshape(-1, 12)
            frame = vertex[:, 8:12].astype('f')/32767
            project(frame[:, :3] @ basis, tangent[:, :, :3])
            project(np.repeat(frame[:, 3:], 3, axis=1), coords)
            tangent[:, :, 3] = coords[:, :, 0]
        project(uvq, coords)
        project(directions, normal)
        if mode == 0:
            np.copyto(front, normal, where=(layer > depth)[:, :, None])
        composite(int(m, 16), asset, mode, cb, maps, layer, coords, normal, tangent, position, depth, rgba)

    for m in batches:
        if m not in OVERLAYS:
            draw(m, 0)
    for m in ('80A87C54', '80A86BEA'):
        if m in batches:
            draw(m, 0)
    ambient(depth, front, rgba, np.rint(OFFSETS*(side/650)).astype(np.int32))
    if asset in (1243, 1246):
        scatter(rgba, asset)
    # LCD glyphs are inside the cover. On the cases the print sits outside.
    passes = [(GLASS, 1), (PRINT, 4), (WEAR, 3), (INK, 2)]
    if batches.keys() & SCREEN:
        passes.append(passes.pop(0))
    for group, mode in passes:
        for m in batches:
            if m in group:
                draw(m, mode)
    return finish(rgba, size)
