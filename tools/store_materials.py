"""Offline store previews, game build 27320986. Only use the offline resource dump."""
import math

import numpy as np
import texture2ddecoder
from numba import njit

from equipment_models import tag, typed_rows, ushort
from faction_materials import OFFSETS
from shell_pose import preview_rig
from showroom import finish, frame, hair_dye, project
from showroom_dyes import FINISHES, finish_map


def solid(r, g, b, a=255):
    return np.array([[[b, g, r, a]]], np.uint8)


FLAT = solid(128, 128, 255)
DEFAULT_SURFACE = solid(135, 235, 0)
EMPTY = solid(0, 0, 0, 0)

# The thresholds and colours are rows of the particular material's local
# constant buffer. RGB selections can overlap. Later layers have priority.
# Tuples are (BGRA channel, threshold register, colour register).
ZONES = {
    '80AB8476': [(0, 11, 9), (1, 8, 7)],  # CRUSH COFFIN shin and numerals
    '80AB84A4': [(0, 7, 5), (0, 8, 6)],
    '80AB85EF': [(3, 6, 5), (0, 9, 7), (0, 10, 8)],
    '80AB97A6': [(0, 6, 5)],
    '80AB97B2': [(1, 6, 5)],
    '80AB9BA4': [(0, 14, 5)], '80AB9D1C': [(0, 14, 5)],
    '80AB8C2E': [(3, 6, 5)], '80AB8C46': [(1, 12, 5)],
    '80AB8C5D': [(1, 6, 5)], '80AB8D0D': [(3, 6, 5)],
    '80AB94BA': [(0, 7, 5), (0, 8, 6)],
    '80AB94D2': [(3, 6, 5), (2, 8, 7)],
    '80AB94DE': [(0, 7, 5), (0, 8, 6)],
    '80AB94EA': [(3, 10, 5)],
    '80ABA3D9': [(1, 6, 5), (0, 8, 7)],
    '80ABA3E5': [(1, 6, 5)], '80ABA3F1': [(3, 6, 5)],
    '80ABA413': [(3, 6, 5), (1, 8, 7)],
    '80ABA443': [(0, 7, 5), (0, 8, 6)],
    '80AB7E22': [(3, 15, 5), (1, 17, 16)],  # Assassin forearm
    '80AB7E52': [(1, 15, 5)], '80AB7E16': [(1, 15, 5)],
    '80AB7E3A': [(1, 8, 7)], '80AB7E0A': [(3, 6, 5), (0, 16, 15)],
    '80ABE800': [(1, 34, 32)], '80ABEA06': [(0, 11, 13)],
    '80ABEB3A': [(1, 6, 5)],
    '80ABFA2D': [(3, 10, 5)], '80ABFA39': [(3, 10, 5)],
    '80ABFA5A': [(3, 11, 5)],
    '80AC04C3': [(1, 13, 5)], '80AC049F': [(1, 13, 5)],
    '80AC04FB': [(0, 7, 5), (0, 8, 6), (2, 11, 9), (2, 12, 10)],
}

# Surface precedes dye on these passes, including Fire Wheel's jacket.
SURFACE_FIRST = {
    '80ABE9E2', '80ABC2A0', '80AB74F6', '80AB7504', '80AB7510', '80AB751C',
    '80AB7533', '80AB75B4', '80AB75C9', '80ABF923', '80ABF938', '80ABF944',
    '80ABF950', '80ABF95C', '80ABF968', '80ABF974', '80ABF980', '80ABF9D3',
    '80AB90F4', '80AB9100', '80AB910A', '80AB9116', '80AB9137', '80AB9143',
    '80AB914F', '80AB9159',
}

CAMERAS = {1: (8, -2), 2: (58, -2), 3: (121, -3), 4: (99, -2), 5: (62, -3),
           6: (121, -2), 43: (104, -2)}
HEAD_TURNS = {2: -28, 3: 33, 5: -19, 43: 10}
EYES = {
    '80AB86CB': 12, '80AB989C': 13, '80AB9C99': 11, '80AB9E7C': 6, '80AB7DC9': 26,
    '80AB8D25': 14, '80AB9552': 12, '80ABB5BA': 19, '80ABB7AD': 6, '80ABB9D3': 12,
    '80ABDB07': 12, '80ABB69A': 6, '80ABDC67': 6, '80ABDC7B': 6, '80ABDD34': 15,
    '80ABDE16': 13, '80ABE8C6': 6, '80ABE9AD': 12, '80ABEAE5': 12, '80ABEC36': 20,
    '80AB75A8': 12, '80AB9FE5': 12, '80ABC333': 12, '80ABC349': 12, '80ABFABE': 12,
}


def bindings(dump, data):
    """Resolve the pixel shader's resource list in order, preserving repeated slots."""
    result = []
    for p in typed_rows(data, 640, 24, 0x808086C6):
        key = dump.hashes[data[p+16:p+24][::-1].hex().upper()]
        header = dump.read(key)
        result.append((key, ushort(header, 4), ushort(header, 34)))
    rows = typed_rows(data, 712, 16, 0x80800090)
    cb = np.frombuffer(data, '<f4', len(rows)*4, rows.start).reshape(-1, 4)
    return result, cb


# Alatavectus. Each material selects its own mask, colour pair, warp and
# frequency registers. The static preview freezes the animated phase.
WAVES = {
    # channel, colour, UV, warp amount, frequency
    '80ABB7A3': (1, 5, 12, 16, 24), '80ABB711': (1, 5, 20, 23, 31),
    '80ABB726': (3, 5, 18, 21, 29), '80ABB73E': (1, 5, 18, 21, 29),
    '80ABB5F1': (1, 5, 16, 19, 27), '80ABB5FD': (1, 5, 20, 23, 31),
    '80ABB643': (1, 5, 18, 21, 29), '80ABF944': (0, 15, 28, 31, 39),
    '80ABF95C': (0, 24, 39, 42, 50), '80ABF980': (1, 44, 51, 53, 55),
    '80ABC535': (3, 5, 18, 21, 29), '80ABC54D': (1, 5, 20, 23, 31),
    '80ABC565': (1, 5, 18, 21, 29),
}


def distortion(renderer, key):
    dump = renderer.dump
    head = dump.read(key)
    w, h = ushort(head, 34), ushort(head, 36)
    payload = tag(head, 60)
    raw = dump.read(dump.buffers[key] if payload == 'FFFFFFFF' else payload)
    if ushort(head, 4) == 35:
        return np.frombuffer(raw, '<u2', w*h*2).reshape(h, w, 2)[:, :, 0].astype(np.float32)/65535
    if ushort(head, 4) == 83:
        pixels = np.frombuffer(texture2ddecoder.decode_bc5(raw, w, h), np.uint8)
        return pixels.reshape(h, w, 4)[:, :, 2].astype(np.float32)/255
    raise ValueError(f'未知扭曲贴图 {key}')


@njit(cache=True)
def stripes(base, dye, noise, affine, amplitude, frequency, channel, dark, bright, gun):
    result = base.copy()
    h, w = base.shape[:2]
    for j in range(h):
        v = (j+.5)/h
        for i in range(w):
            if gun:
                if base[j, i, 2] < base[j, i, 1]*1.65 or base[j, i, 2] < 60:
                    continue
            elif dye[j*dye.shape[0]//h, i*dye.shape[1]//w, channel] <= 76:
                continue
            u = (i+.5)/w
            x = affine[0, 0]*u + affine[0, 1]*v + affine[0, 2]
            y = affine[1, 0]*u + affine[1, 1]*v + affine[1, 2]
            warp = noise[math.floor(y*noise.shape[0]) % noise.shape[0],
                         math.floor(x*noise.shape[1]) % noise.shape[1]]
            t = (u+(warp-.5)*amplitude)*2
            phase = (1-abs(t % 1-.5)*2)*frequency
            mix = min(1., max(0., 25.5-125*abs(phase % 1-.5)))
            for k in range(3):
                result[j, i, 2-k] = (1-mix)*dark[k]+mix*bright[k]
    return result


def pattern(renderer, key, cb, base, dye):
    channel, first, uv, amplitude, freq = WAVES[key]
    affine = cb[uv:uv+2, :3].copy()
    if uv+2 != amplitude:
        affine = np.array([[cb[uv, 0], 0., cb[uv, 2]], [0., cb[uv, 1], cb[uv, 3]]])
    noise = distortion(renderer, '80A5CEEA')
    result = stripes(base, dye, noise, affine, cb[amplitude, 0], cb[freq, 0], channel,
                     tint(cb, first), tint(cb, first+1), False)
    if key == '80ABF980':
        # Keep the lower trim and boots unpainted.
        preserve = expand((dye[:, :, channel] < 153) | (dye[:, :, 0] > 100), base)
        result[preserve] = base[preserve]
    return result


def tint(cb, row):
    return np.rint(np.clip(cb[row, :3], 0, 1)**(1/2.2)*255).astype(np.uint8)


def screen(mask, color, power=85):
    mix = mask[:, :, 2:3].astype(np.float32)/255
    base = np.empty_like(mask)
    base[:, :, :3] = (1-mix)*[19, 12, 9] + mix*color[::-1]
    base[:, :, 3] = 255
    surface = np.broadcast_to(solid(50, 254, 0), mask.shape).copy()
    surface[:, :, 0] = mix[:, :, 0]*power
    return base, FLAT, surface, EMPTY


def decal(renderer, key, textures, cb):
    # BC4 holds the cutout, including masked logos on multi-tile decals.
    palette = np.zeros((16, 4), np.uint8)
    if key in ('80ABF74B', '80AB7CF4', '80AB7D45', '80ABA060'):
        # White Rabbit's moving visor and these suit markings are BC7 sRGB
        # with embedded coverage. Black outside a sprite is transparent.
        paint = renderer.pixels(next(k for k, fmt, _ in textures if fmt == 99))
        coverage = paint.copy()
        coverage[:, :, 2] = paint[:, :, 3]
        emission = 64 if key == '80ABF74B' else 0
        return (paint, FLAT, DEFAULT_SURFACE, EMPTY), (coverage, 100., palette, emission)
    masks = [k for k, fmt, _ in textures if fmt == 80 and not k.startswith(('80A5', '80A7'))]
    if not masks:
        return None
    base = next((k for k, fmt, _ in textures if fmt == 72), None)
    emission, cutoff = 0, 8.
    if key == '80ABC9E1':  # Destroyer helmet and shoulders
        paint = solid(*tint(cb, 16))
        emission = 94
    elif base:
        paint = renderer.pixels(base)
        if len(cb) == 9:
            cutoff = 255*cb[7, 0]
    else:
        paint = solid(174, 175, 183)
        if len(cb) > 10:
            first = 8 if textures[0][0] == '80A7006A' else 3
            for n, color in enumerate(cb[first:first+16, :3]):
                if np.all((color > 0) & (color <= 1)):
                    palette[n] = (*tint(cb, first+n), 255)
    return (paint, FLAT, DEFAULT_SURFACE, EMPTY), (renderer.pixels(masks[-1]), cutoff, palette, emission)


def shell_maps(renderer, key, data, textures, cb):
    local = [k for k, fmt, _ in textures if fmt == 98 and not k.startswith(('80A5', '80A7'))]
    if key in EYES:
        pupil = next(k for k, fmt, _ in textures if fmt in (72, 80))
        return screen(renderer.pixels(pupil), tint(cb, EYES[key]), 242)
    if key in ('80AC04AB', '80AB9122', '80ABC559'):
        # Sentry display. Select a single icon frame from the animated signal.
        row = {'80AC04AB': 35, '80AB9122': 47, '80ABC559': 46}[key]
        return screen(renderer.pixels(textures[1][0]), tint(cb, row), 54)
    if key == '80ABCCEE':
        return screen(renderer.pixels(textures[0][0]), tint(cb, 10))
    if key == '80ABA09E':
        return solid(*tint(cb, 4)), FLAT, solid(38, 252, 155), EMPTY
    if any(k == '80A7193E' for k, _, _ in textures):
        base = hair_dye(data, renderer.pixels('80A7193E'))
        return base, renderer.pixels(local[-1]) if local else FLAT, DEFAULT_SURFACE, EMPTY
    if len(local) < 2:
        return None
    # The character passes bind dye, surface (roughness/AO/emission), then
    # the sculpted normal. Tiled library textures are interleaved between them.
    bases = [(w, k) for k, fmt, w in textures if fmt == 72]
    if not bases:
        return None
    base = renderer.pixels(max(bases)[1])
    normal = renderer.pixels(local[-1])
    surface = renderer.pixels(local[1 if len(local) > 2 else 0])
    dye = renderer.pixels(local[0]) if len(local) > 2 else EMPTY
    if key in SURFACE_FIRST:
        surface, dye = dye, surface
    if key in ZONES:
        base = paint_zones(base, dye, [(channel, cb[threshold, 0], tint(cb, color))
                                     for channel, threshold, color in ZONES[key]])
    if key in WAVES:
        base = pattern(renderer, key, cb, base, dye)
    if key == '80AB7510':
        surface = np.broadcast_to(solid(80, 255, 0), base.shape).copy()
        lamp = base[:, :, 1] > 133
        surface[lamp, 0] = 255
        base = base.copy()
        base[lamp, :3] = (202, 211, 255)
    if key == '80ABB5AE':
        # Preserve the dark gaps between the illuminated links of the mail.
        links = base[:, :, 1] > 72
        base = base.copy()
        base[links, :3] = (115, 148, 220)
        surface = np.broadcast_to(solid(83, 215, 0), base.shape).copy()
        surface[links, 0] = 88
    if key in ('80ABDD40', '80AB7A03', '80ABDCBF', '80ABDCEE'):
        # Freeze the Sanctum effect on the lit phase of its patterned mask.
        row = {'80ABDD40': 36, '80AB7A03': 17, '80ABDCBF': 17, '80ABDCEE': 21}[key]
        pattern_mask = renderer.pixels('80AB79F9')[:, :, 2]
        y, x = (np.arange(n)*m*5//n % m for n, m in zip(dye.shape, pattern_mask.shape))
        band = (dye[:, :, 1] > 150) & (pattern_mask[y[:, None], x] > 128)
        surface = surface.copy()
        surface[expand(band, surface), 0] = 179
        base = base.copy()
        base[expand(band, base), :3] = tint(cb, row)[::-1]
    return base, normal, surface, dye


def expand(mask, base):
    if mask.shape == base.shape[:2]:
        return mask
    y, x = (np.arange(n)*m//n for n, m in zip(base.shape, mask.shape))
    return mask[y[:, None], x]


def paint_zones(base, dye, zones):
    result = base.copy()
    for channel, cutoff, rgb in zones:
        mask = expand(dye[:, :, channel] > cutoff*255, base)
        result[mask, :3] = rgb[::-1]
    return result


@njit(cache=True)
def detail_layer(packed, pattern, scale, contrast):
    """Microfinish in the selected paint regions. Keep albedo and printed text intact."""
    result = packed.copy()
    h, w = packed.shape[:2]
    for j in range(h):
        for i in range(w):
            if packed[j, i, 1] < 128:
                continue
            u, v = (i+.5)/w, (j+.5)/h
            x = u*scale[0]*pattern.shape[1]
            y = v*scale[1]*pattern.shape[0]
            grain = pattern[int(y) % pattern.shape[0], int(x) % pattern.shape[1], 2]/255.
            result[j, i, 3] = min(255., max(0., packed[j, i, 3]+(grain-.5)*contrast))
    return result


def weapon_maps(renderer, data, textures, cb, index, mesh):
    if tag(data, 632) in ('80AB64AA', '80AB6ACD'):
        return solid(255, 31, 15), FLAT, solid(65, 255, 255), EMPTY
    base = next((k for k, fmt, _ in textures if fmt in (99, 72)), None)
    color = renderer.pixels(base) if base else solid(30, 29, 34)
    # Weapon base alpha is occlusion. The second BC7 UNORM is finish/roughness.
    channels = [k for k, fmt, _ in textures if fmt == 98 and k != '80A5CFE1']
    normal, packed = FLAT, solid(0, 0, 0, 145)
    if len(channels) >= 2:
        normal = renderer.pixels(channels[0])
        packed = renderer.pixels(channels[1])
    elif len(channels) == 1 and base and tag(data, 632) in ('80ABCC6C', '80ABCBF1'):
        # Pendant models bind the packed finish directly after the base.
        packed = renderer.pixels(channels[0])
    accent = FINISHES.get((index, mesh))
    if accent and color.shape[0] > 64 and channels:
        color = finish_map(color, accent)
        if mesh == '80AB6715':
            # The Avenger box and the narrow feed cover use different finishes.
            panel = expand(packed[:, :, 1] < 100, color)
            shell = finish_map(renderer.pixels(base), (34, 28, 32))
            color[panel] = shell[panel]
    if len(channels) >= 2:
        for tex, _, _ in textures[4:]:
            if tex in ('80AC3886', '80ABBA5A', '80ABAFAC', '80AB817B', '80AC24D4', '80A5CEEE'):
                slot = 20 if tag(data, 632) == '80ABBA53' else 15
                if tex == '80A5CEEE':
                    slot = 48 if tag(data, 632) == '80AC3773' else 46
                packed = detail_layer(packed, renderer.pixels(tex), cb[slot, :2], 106.)
            if tex == '80AB81EE':
                packed = detail_layer(packed, renderer.pixels(tex), np.diag(cb[15:17, :2]), 152.)
    if any(k == '80A69A28' for k, _, _ in textures):
        warp = distortion(renderer, '80A69A28')
        color = stripes(color, packed, warp, np.diag([2., 3., 1.]), cb[57, 0], cb[72, 0],
                        1, np.array([102, 10, 8]), np.array([231, 144, 120]), True)
    return color, normal, DEFAULT_SURFACE, packed


def layers(renderer, index, entity, category, parent, size):
    shell = parent is None and category != 39
    camera = CAMERAS.get(category) if shell else (136, 11)
    # White Rabbit V2 has separate item and mesh IDs but shares the original
    # colours, maps and visible geometry. Show the front detail of that suit.
    if index == 448:
        camera = (49, -2)
    if category == 39:
        camera = (-102, 10) if index == 385 else (78, 10)
    head_turn = HEAD_TURNS.get(category) if shell else None
    rig = preview_rig(renderer.dump, category) if shell else None
    parts, height, width = frame(renderer, index, entity, category, parent, size, camera, head_turn, rig)
    depth = np.full((height, width), -1e6, np.float32)
    directions = np.zeros((height, width, 3), np.float32)
    colors = np.zeros((height, width, 4), np.uint8)
    target = depth, directions, colors, np.zeros_like(colors), np.zeros_like(colors)
    prints = []
    for points, normals, tangent, uv, batches, mesh, _, _ in parts:
        for key, groups in batches.items():
            data = renderer.dump.read(key)
            if tag(data, 632) in ('FFFFFFFF', '80AB8037', '80AB892D'):
                # Depth pre-pass and transparent cornea, which otherwise hide
                # the iris material beneath an untextured opaque surface.
                continue
            textures, cb = bindings(renderer.dump, data)
            geo = points, normals, tangent, np.vstack(groups).astype(np.int32), uv
            if shell:
                maps = shell_maps(renderer, key, data, textures, cb)
                if maps is None:
                    ink = decal(renderer, key, textures, cb)
                    if ink:
                        prints.append((geo, *ink))
                        continue
                    base = next((k for k, fmt, _ in textures if fmt in (72, 99)), None)
                    color = renderer.pixels(base) if base else solid(27, 25, 32)
                    maps = color, FLAT, DEFAULT_SURFACE, EMPTY
                if key == '80AB7533':
                    # Fire Wheel shares one UV set across both greaves. Resolve
                    # the side in bind space so it stays correct as the pose changes.
                    bind = renderer.mesh(mesh)[0]
                    faces = geo[3]
                    right = bind[faces, 1].mean(axis=1) > 0
                    red = paint_zones(maps[0], maps[3], [(1, cb[48, 0], tint(cb, 47))])
                    project(points, normals, tangent, faces[right], uv, (red, *maps[1:]),
                            *target, False, True)
                    geo = points, normals, tangent, faces[~right], uv
            elif category == 39 and key in ('80AB67F0', '80ABCC42', '80ABCC39', '80ABCC02'):
                maps = solid(69, 66, 76), FLAT, DEFAULT_SURFACE, solid(0, 0, 0, 74)
            else:
                maps = weapon_maps(renderer, data, textures, cb, index, mesh)
            project(*geo, maps, *target, False, True)
    for geo, maps, ink in prints:
        project(*geo, maps, *target, False, True, ink)
    return target


@njit(cache=True)
def visibility(depth, i, j, x, y, z, offsets, scale):
    """Short range ambient occlusion and visibility of the overhead softbox."""
    h, w = depth.shape
    d = depth[j, i]
    occ = 0.
    for sx, sy in offsets:
        dx, dy = round(sx*scale), round(sy*scale)
        if 0 <= i+dx < w and 0 <= j+dy < h:
            dz = depth[j+dy, i+dx]-d
            if -64*scale < dz < 100*scale:
                length = max(.01, math.sqrt(dx*dx+dy*dy+dz*dz))
                occ += max(0., (x*dx+y*dy+z*dz)/length-.13)/(1+.023*length/scale)
    ao = max(.26, 1-3.65*occ/len(offsets))
    shadow = 0.
    for slope in (.28, .82, 1.5):
        blocked = 0.
        for step in (3, 6, 10, 15, 22, 31, 43, 60, 84, 116):
            v = step*scale
            dx, dy = round(v*slope), round(v)
            if dx > i or dy > j:
                break
            dz = depth[j-dy, i-dx] - d
            if dz > v*.73 and dz < 215*scale:
                blocked = max(blocked, min(1., dz/v-.73)/(1+step*.01))
        shadow += blocked
    return ao, 1-.17*shadow


@njit(cache=True)
def edge_light(depth, i, j, scale, shell):
    # The rear strip can reach the silhouette and raised bevels. Taper it
    # across the light's angular extent, including at interior depth steps.
    d = depth[j, i]
    value = 0.
    for sx, sy in ((1, 2), (2, 1), (4, 3), (6, 1), (9, 4), (14, 3)):
        dx, dy = (sx, sy) if shell else (sy, sx)
        gap = d-depth[max(0, j-round(dy*scale)), max(0, i-round(dx*scale))]
        value += min(1., max(0., (gap/scale-2*sx)/16.))
    return (value/6)**2


@njit(cache=True)
def light(depth, directions, colors, masks, params, offsets, shell, index):
    h, w = depth.shape
    rgba = np.zeros((h, w, 4), np.uint8)
    glow = np.zeros((h, w, 3), np.uint8)
    scale = max(h, w)/1600
    for j in range(h):
        row = j/h
        for i in range(w):
            if depth[j, i] < -1e5:
                continue
            x, y, z = directions[j, i]
            n = max(.001, math.sqrt(x*x+y*y+z*z))
            x, y, z = x/n, y/n, z/n
            ao, key = visibility(depth, i, j, x, y, z, offsets, scale)
            r, g, b, a = colors[j, i]
            pr, pg, pb, pa = params[j, i]
            strength = pb/255.
            # Half vectors of strip lights. Keep the specular lobes off the
            # camera axis so lettering, black polymers and metal read separately.
            left = max(0., -.889*x-.188*y+.416*z)
            right = max(0., .935*x-.180*y+.305*z)
            top = max(0., -.078*x-.673*y+.735*z)
            box = max(0., -.456*x-.324*y+.829*z)
            border = edge_light(depth, i, j, scale, shell)
            if shell:
                gloss = 1-pr/255.
                fade = 1.15-.65*row
                falloff = min(1.12, 1.48-1.09*i/w)
                ao *= (.59+.41*pg/255.)*fade
                diffuse = (.19+.80*max(0., -.82*x-.44*y+.37*z)*key)*falloff
                diffuse += .12*max(0., -.2*x-.1*y+.96*z)
                spec = ((11+101*gloss)*box**(47+245*gloss)
                        + (12+128*gloss)*top**(54+157*gloss))*key
                rim = (109+159*gloss)*left**(52+80*gloss) + 49*right**68
                rim += 90*max(0., -.97*x-.14*y-.18*z)**11
                rim *= falloff*(1.13-.45*row)
                if 444 <= index <= 449:
                    rim *= .57
                    spec *= .67
                if index in (447, 448, 531, 532, 533, 553):
                    diffuse *= 1.14
                    spec *= .78
                    rim *= .83
                rim += (38+188*gloss)*border*falloff*(1.2-.54*row)
                if max(r, g, b) > 165:
                    rim *= .81
                if 444 <= index <= 449 and row > .45:
                    diffuse *= .78
                if 507 <= index <= 513 and row < .16:
                    diffuse *= .67
                if 444 <= index <= 449 and row < .46:
                    diffuse *= 1.15
                if index in (447, 448, 530, 532, 553) and max(r, g, b) > 125:
                    diffuse *= .87
                    rim *= .69
                    spec *= .70
                if 507 <= index <= 513 and row < .162 and max(r, g, b) < 145:
                    diffuse *= .58
                    spec *= .52
                if index in (486, 487, 488, 464, 465, 467, 507, 508, 509, 510, 535, 555, 581):
                    if row > .45:
                        diffuse *= 1.-min(.36, (row-.45)*2.)
                if index in (467, 510, 554, 583) and r > g*1.75:
                    strength = max(strength, .14)
                if index == 534:
                    diffuse *= .82
                if index == 552 and r > 165 and r > g*2:
                    strength = max(strength, .135)
                if index in (486, 487, 488, 489, 490, 581, 582, 583):
                    diffuse *= .86
                    rim *= 1.3
                cool = 1.1
            else:
                gloss = 1-masks[j, i, 3]/255.
                ao *= .57+.43*a/255.
                diffuse = .42+key*(.76*max(0., .04*x-.72*y+.69*z)
                                    +.19*max(0., .47*x-.74*y+.46*z))
                if max(r, g, b) < 95:
                    diffuse *= .59+.33*max(r, g, b)/95.
                if 606 <= index < 1000:
                    diffuse *= .78
                if index in (1042, 1091, 1095, 1096, 1098, 1101, 1132, 1150, 1167,
                             1170, 1214, 1247, 1252, 1280, 1327, 1377, 1380, 1386):
                    diffuse *= .76
                if index in (1036, 1094, 1127, 1158, 1159, 1286, 1321, 1324, 1326):
                    if r > 150 and b > g*1.15:
                        strength = max(strength, .085)
                if index in (1048, 1050, 1056, 1059, 1353) and r > 141 and g < r*.66:
                    diffuse *= .87
                if index in (1081, 1087, 1213, 1244, 1246, 1279, 1282, 1285, 1378, 1383, 1385):
                    diffuse *= 1.115
                spec = (10+67*gloss)*box**(38+130*gloss)*key
                spec += (48+175*gloss)*top**(37+118*gloss)*key
                rim = 49*left**28+81*right**30+162*max(0., -y)**12
                rim += (46+50*gloss)*border
                cool = .5
            peak = max(r, g, b)
            spec *= .64+.36*peak/255.
            for k in range(3):
                albedo = float(colors[j, i, k])
                albedo = max(0., albedo-(peak-albedo)*(.112 if shell else .15))
                direct = albedo*diffuse + spec
                light_color = (.97, .94, 1.02) if shell else (1., .958, .935)
                lit = (direct*light_color[k] + rim*(1., .88, 1.11)[k])*ao
                lit += cool*(3., 5., 15.)[k]*(.52+.48*ao)
                emission = strength*albedo
                linear = lit+emission
                if linear > 209:
                    linear = 255 - 46*math.exp((209-linear)/46)
                rgba[j, i, k] = min(255., max(0., linear))
                glow[j, i, k] = min(255., max(0., lit-156.)*.77 + emission*1.13)
            rgba[j, i, 3] = 255
    return rgba, glow


def render(renderer, index, entity, category, parent=None, size=2048):
    if category == 39:
        size = 1280
    passes = layers(renderer, index, entity, category, parent, size)
    return finish(*light(*passes, OFFSETS, parent is None and category != 39, index))
