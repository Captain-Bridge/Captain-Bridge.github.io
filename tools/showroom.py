"""Static model previews for store and archive. Inputs are read from an offline dump."""
from importlib import import_module
import math

from numba import njit
import numpy as np
from PIL import Image, ImageFilter

from equipment_models import tag, typed_rows
from faction_materials import OFFSETS, view_basis
from showroom_dyes import FINISHES, finish_map, suit_color
from shell_pose import pose_mesh, POSES, SPECIAL

F = import_module('export-factions')


def shell_parts(renderer, entity):
    # The head and accessories use the same bind space as the suit.
    dump = renderer.dump
    root = dump.read(entity)
    meshes = [renderer.mesh_key(entity)]
    cloth = []
    for p in F.rows(root, 8, 12, 0x8080BAA2):
        resource = dump.read(tag(root, p))
        kind = tag(resource, 188 if tag(resource, 164) == '8080BAC8' else 164)
        if kind == '80808644':
            cloth.append((tag(resource, 2612), 'cloth'))
        if kind != '8080A317':
            continue
        for q in F.equipment.arrays(resource, 0x8080A322, 24):
            if not any(resource[q+16:q+24]):
                continue
            child = dump.hashes[resource[q+16:q+24][::-1].hex().upper()]
            # Alpha Lupi also mounts a rig with no render mesh.
            if 0x80808673 in renderer.resources(child):
                meshes.append(renderer.mesh_key(child))
    return [(key, None) for key in dict.fromkeys(meshes)] + cloth


def style_parts(renderer, entity, parent):
    main = (renderer.mesh_key(entity), None)
    if main[0] == '80ABE575':
        # 危害复合体 has a self-contained receiver. The standard Bully sight
        # and magazine both sit outside its bounds at their default mounts.
        return [main]
    base_style = renderer.dump.inventory_art(parent)[4]
    root = renderer.dump.equipment_entity(base_style)
    return [main, *renderer.attachments(root)]


def cloth_mesh(renderer, key):
    # The cloak has a separate float32 simulation mesh. The first pass has
    # the fabric surface. Subsequent passes cover the same triangles.
    dump = renderer.dump
    data = dump.read(key)

    def stream(offset, fmt, stride):
        return np.frombuffer(dump.read(dump.buffers[tag(data, offset)]), fmt).reshape(-1, stride)

    raw = stream(304, '<f4', 12)
    pts = raw[:, :3] * np.frombuffer(data, '<f4', 3, 160) + np.frombuffer(data, '<f4', 3, 176)
    uv = stream(308, '<i2', 2).astype(np.float32) / 32767
    uv = uv * np.frombuffer(data, '<f4', 2, 192) + np.frombuffer(data, '<f4', 2, 200)
    indices = stream(320, '<u2', 1).ravel()
    p = next(at for at in typed_rows(data, 336, 40, 0x808087D1) if data[at+28] == 3)
    start, count = F.u32(data, p+8), F.u32(data, p+12)
    faces = indices[start:start+count].reshape(-1, 3)
    return pts, raw[:, 4:7], raw[:, 8:12].copy(), uv, {tag(data, p): [faces]}


def hair_dye(data, pixels):
    # Strand shader stores root, middle and highlight colours in linear space.
    for p in F.equipment.arrays(data, 0x80800090, 16):
        if p > 3200 and tuple(np.frombuffer(data, '<f4', 3, p)) == (1, 1, 0):
            palette = np.frombuffer(data, '<f4', 12, p+32).reshape(3, 4)[:, :3]
            if np.all((palette >= -.5) & (palette <= 1)):
                palette = palette.copy()
                palette[1] = np.clip(palette[0]+palette[1], 0, 1)
                tints = np.maximum(palette**.45, .015) * 255
                lut = np.empty((256, 4), np.uint8)
                for j in range(3):
                    lut[:, 2-j] = np.interp(np.arange(256), [0, 115, 255], tints[[1, 0, 2], j])
                lut[:, 3] = 255
                return lut[pixels[:, :, 1]]
    return pixels


def read_maps(renderer, material, shell, hair):
    dump = renderer.dump
    data = dump.read(material)
    color_maps, layers = {}, []
    for p in F.equipment.arrays(data, 0x808086C6, 24):
        key = dump.hashes.get(data[p+16:p+24][::-1].hex().upper())
        if key not in dump.buffers:
            continue
        h = dump.read(key)
        fmt, width = F.u16(h, 4), F.u16(h, 34)
        if fmt in (72, 99):
            color_maps[key] = width
        elif fmt == 98 and width >= 256 and int(key, 16) >= 0x80AB0000:
            # Only use the model's maps here, not the shared tiled detail library.
            layers.append(key)
    base = renderer.color_map(material, set(color_maps), True)
    if not base or color_maps.get(base, 0) <= 256:
        base = max(color_maps, key=color_maps.get, default=base)
    default = np.zeros((1, 1, 4), np.uint8)
    albedo = renderer.pixels(base) if base else np.array([[[51, 44, 41, 255]]], np.uint8)
    normal = np.array([[[255, 128, 128, 255]]], np.uint8)
    params = np.array([[[0, 236, 125, 255]]], np.uint8)
    dye = default
    for key in dict.fromkeys(layers):
        h = dump.read(key)
        payload = tag(h, 60)
        if payload == 'FFFFFFFF':
            payload = dump.buffers[key]
        if not (dump.raw / payload).is_file():
            continue
        pixels = renderer.pixels(key)
        b, g, r, a = pixels[::32, ::32].mean((0, 1))
        if b > 172 and abs(g - 128) < 28 and abs(r - 128) < 28:
            normal = pixels
        elif shell and g > 85 and a > 244 and b < 80:
            params = pixels
        elif dye is default or pixels.shape[0] > dye.shape[0]:
            dye = pixels
    if hair:
        albedo = hair_dye(data, albedo)
    return albedo, normal, params, dye


@njit(cache=True)
def sample(tex, s, t, filtered=False):
    h, w = tex.shape[:2]
    if not filtered or w == h == 1:
        return tex[math.floor(t*h) % h, math.floor(s*w) % w]
    x, y = s*w - .5, t*h - .5
    i, j = math.floor(x), math.floor(y)
    u, v = x-i, y-j
    result = np.empty(4, np.uint8)
    for k in range(4):
        top = tex[j % h, i % w, k]*(1-u) + tex[j % h, (i+1) % w, k]*u
        bottom = tex[(j+1) % h, i % w, k]*(1-u) + tex[(j+1) % h, (i+1) % w, k]*u
        result[k] = round(top*(1-v) + bottom*v)
    return result


@njit(cache=True)
def project(points, normals, tangents, faces, uv, maps, depth, directions, colors, masks, params,
            glass, filtered=False, ink=None):
    color, detail, surface, dye = maps
    height, width = depth.shape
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
                if d <= depth[j, i] - (1. if ink is not None else 0.):
                    continue
                old_depth = depth[j, i]
                s = w*uv[a, 0] + u*uv[b, 0] + v*uv[c, 0]
                t = w*uv[a, 1] + u*uv[b, 1] + v*uv[c, 1]
                if ink is not None:
                    # Project the print onto the existing surface. Transparent
                    # pixels must not write depth or replace its normal and AO.
                    coverage, cutoff, palette, emission = ink
                    if old_depth < -1e5 or sample(coverage, s, t, True)[2] <= cutoff:
                        continue
                    zone = math.floor(s)
                    if 0 <= zone < len(palette) and palette[zone, 3]:
                        for k in range(3):
                            colors[j, i, k] = palette[zone, k]
                    else:
                        paint = sample(color, s, t, True)
                        for k in range(3):
                            colors[j, i, k] = paint[2-k]
                    params[j, i, 2] = emission
                    continue
                depth[j, i] = d
                co = sample(color, s, t, filtered)
                ns = sample(detail, s, t, filtered)
                dm = sample(dye, s, t, filtered)
                sm = sample(surface, s, t, filtered)
                for k in range(4):
                    ch = 2-k if k != 3 else 3
                    if glass and k < 3 and d - old_depth < 160:
                        colors[j, i, k] = min(255., co[ch]*.64 + colors[j, i, k]*.62)
                    else:
                        colors[j, i, k] = co[ch]
                    masks[j, i, k] = dm[ch]
                    params[j, i, k] = sm[ch]
                # Tangent-space normal, including the sign on mirrored UV islands.
                dx = (ns[2] / 127.5 - 1) * .83
                dy = (ns[1] / 127.5 - 1) * .83 * tangents[a, 3]
                dz = math.sqrt(max(.01, 1-dx*dx-dy*dy))
                for k in range(3):
                    directions[j, i, k] = 0.
                    for m, f in ((a, w), (b, u), (c, v)):
                        q, r = (k+1)%3, (k+2)%3
                        bt = tangents[m, q]*normals[m, r] - tangents[m, r]*normals[m, q]
                        directions[j, i, k] += f * (normals[m, k]*dz + tangents[m, k]*dx + bt*dy)


def frame(renderer, index, entity, category, parent, size, camera=None, head_turn=None, rig=None):
    """Pose the parts together, then fit a single camera to the assembled model."""
    shell = parent is None and category != 39
    if category == 39:
        pieces = [(renderer.mesh_key(entity), None)]
        basis = view_basis(np.eye(3, dtype=np.float32), *(camera or (78, 10)))
    elif shell:
        pose = SPECIAL.get(index, POSES[category])
        basis = view_basis(np.eye(3, dtype=np.float32), *(camera or pose[:2]))
        pieces = shell_parts(renderer, entity)
    else:
        pieces = style_parts(renderer, entity, parent)
        if category == 7:
            basis = view_basis(np.eye(3, dtype=np.float32), 10, 4)
            roll = -73
        else:
            basis = view_basis(np.eye(3, dtype=np.float32), *(camera or (138, 9)))
            roll = 2
        c, s = math.cos(math.radians(roll)), math.sin(math.radians(roll))
        basis = basis @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], np.float32)
    parts = []
    for j, (key, placement) in enumerate(pieces):
        fabric = isinstance(placement, str)
        if fabric:
            pts, ns, tangent, uv, batches = cloth_mesh(renderer, key)
        else:
            pts, ns, uv, batches = renderer.mesh(key)
            dump = renderer.dump
            raw = np.frombuffer(dump.read(dump.buffers[tag(dump.read(key), 304)]), '<i2').reshape(-1, 12)
            tangent = raw[:, 8:12].astype(np.float32) / 32767
        if shell and not fabric:
            head = j > 0 and pts[:, 2].min() > 1.35
            pts, ns, tangent[:, :3] = pose_mesh(
                dump, key, pts, ns, tangent[:, :3], pose, head=head, head_turn=head_turn, rig=rig)
        elif not shell and placement is not None:
            linear = placement[:3, :3].T
            pts = pts @ linear + placement[:3, 3]
            ns = ns @ linear
            tangent[:, :3] = tangent[:, :3] @ linear
        tangent[:, :3] = tangent[:, :3] @ basis
        parts.append(((pts @ basis).astype(np.float32), (ns @ basis).astype(np.float32),
                      tangent, uv, batches, key, j, fabric))
    all_pts = np.vstack([part[0] for part in parts])
    mid = (all_pts.max(0) + all_pts.min(0)) * .5
    distance = max(np.ptp(all_pts, axis=0)) * (3.8 if shell else 2.2)
    for view, *_ in parts:
        view -= mid
        view[:, :2] *= distance / (distance - view[:, 2:])
    all_pts = np.vstack([part[0] for part in parts])
    low = all_pts.min(0)
    extent = np.ptp(all_pts, axis=0)
    scale = size / max(extent[:2])
    pad = math.ceil(size * .025)
    width, height = (2*(math.ceil(span * scale / 2) + pad) for span in extent[:2])
    for view, *_ in parts:
        view[:] = (view - low) * scale + pad
    return parts, height, width


def layers(renderer, index, entity, category, parent=None, size=1536):
    shell = parent is None
    parts, height, width = frame(renderer, index, entity, category, parent, size)
    depth = np.full((height, width), -1e6, np.float32)
    directions = np.zeros((height, width, 3), np.float32)
    colors = np.zeros((height, width, 4), np.uint8)
    masks, params = np.zeros_like(colors), np.zeros_like(colors)
    for view, normals, tangent, uv, batches, key, slot, fabric in parts:
        for mat, groups in batches.items():
            if mat == '80AB6CFF':  # overlapping depth pre-pass
                continue
            count = sum(map(len, groups))
            hair = category in (1, 4) and slot > 1 and not fabric and count > 1800
            maps = read_maps(renderer, mat, shell, hair)
            if category == 43 and count == 294:
                # Visor glass has no diffuse texture. Its linear tint is in
                # the material's constant table, after the reflection factors.
                blob = renderer.dump.read(mat)
                glass = np.frombuffer(blob, '<f4', 3, 2944)
                if not glass.any():
                    glass = np.array([.26, .004, .015])
                glass = (np.clip(glass, 0, 1)**.45 * 210).astype(np.uint8)
                albedo = np.array([[[*glass[::-1], 255]]], np.uint8)
                surface = np.array([[[41, 250, 28, 255]]], np.uint8)
                maps = albedo, maps[1], surface, maps[3]
            if category == 49 and count == 8:
                # Untextured face display.
                if index == 595:
                    display = np.frombuffer(renderer.dump.read(mat), '<f4', 3, 1248)
                    face = np.round(np.clip(display, 0, 1)**.45 * 225)
                else:
                    face = ((76, 71, 199), (206, 45, 89), (61, 205, 72), (222, 204, 68),
                            (222, 41, 65), (158, 86, 224), (221, 99, 31))[index-596]
                albedo = np.array([[[*face[::-1], 255]]], np.uint8)
                surface = np.array([[[155, 252, 38, 255]]], np.uint8)
                maps = albedo, maps[1], surface, maps[3]
            if mat == '80AB7510':
                # The light on the thief's wrist uses the brightest inlay.
                lamp = maps[0][:, :, 1] > 145
                surface = np.array([[[0, 255, 80, 255]]], np.uint8)
                surface = np.broadcast_to(surface, maps[0].shape).copy()
                surface[lamp, 0] = 250
                maps = maps[0], maps[1], surface, maps[3]
            tint = FINISHES.get((index, key))
            if tint and maps[0].shape[0] > 64:
                maps = (finish_map(maps[0], tint), *maps[1:])
            project(view, normals, tangent, np.vstack(groups).astype(np.int32), uv,
                    maps, depth, directions, colors, masks, params, category == 43 and count == 294)
    return depth, directions, colors, masks, params


# Do not cache a compiled copy of the palette function across edits to
# showroom_dyes.py. Numba's file cache only tracks this source file.
@njit
def light(depth, directions, colors, masks, params, offsets, shell, index):
    h, w = depth.shape
    output = np.zeros((h, w, 4), np.uint8)
    bright = np.zeros((h, w, 3), np.uint8)
    for j in range(h):
        row = j / h
        for i in range(w):
            d = depth[j, i]
            if d < -1e5:
                continue
            x, y, z = directions[j, i]
            n = max(.001, math.sqrt(x*x+y*y+z*z))
            x, y, z = x/n, y/n, z/n
            occ = 0.
            for dx, dy in offsets:
                if 0 <= i+dx < w and 0 <= j+dy < h:
                    dz = depth[j+dy, i+dx] - d
                    if -90 < dz < 120:
                        dist = math.sqrt(dx*dx+dy*dy+dz*dz)
                        occ += max(0., (x*dx+y*dy+z*dz)/dist-.10) / (1+dist*.018)
            ao = max(.20, 1-3.7*occ/len(offsets))
            # Left softbox, lavender rear light and cool reflected fill.
            key = max(0., -.73*x-.64*y+.24*z)
            line = max(0., -.89*x-.33*y-.31*z)
            edge = max(0., .86*x-.35*y-.36*z)
            half = max(0., -.47*x-.41*y+.78*z)
            top = max(0., -.67*y+.74*z)
            cr, cg, cb, ca = colors[j, i]
            mr, mg, mb, ma = masks[j, i]
            pr, pg, pb, pa = params[j, i]
            amount = 0.
            if shell:
                r, g, b, amount = suit_color(index, row, i/w, colors[j, i], masks[j, i], params[j, i])
                gloss = 1 - pr/255.
                ao *= .45 + .55*pg/255.
                diffuse = .31 + .90*key + .14*edge
                spec = (17+82*gloss)*half**(12+52*gloss) + 24*gloss*top**24
                spec += 195*line**4 + 55*edge**5 + 12*(1-abs(z))**3
                if index in (584, 585, 586, 587, 588, 589, 590, 592, 593) and row < .16:
                    spec += 142*top**16 + 155*half**19
                if 596 <= index <= 602:
                    spec += 71*key**4
                if index == 534 and pb == 250:
                    amount = 1.35
            else:
                r, g, b = float(cr), float(cg), float(cb)
                gloss = 1 - ma/255.
                ao *= .62 + .38*ca/255.
                diffuse = .57 + .95*max(0., -.4*x-.8*y+.55*z)
                spec = (21+106*gloss)*half**(12+60*gloss) + (30+110*gloss)*top**40
                spec += 75*line**5 + 40*edge**4 + 68*max(0., -y)**5
                # Saturation loss from specular reflection depends on the surface.
                if index >= 1000:
                    avg = (r+g+b)/3
                    saturation = 1.33 if max(r, g, b) < 180 else 1.18
                    r, g, b = max(0., avg+(r-avg)*saturation), max(0., avg+(g-avg)*saturation), max(0., avg+(b-avg)*saturation)
                    if max(r, g, b) < 76:
                        diffuse *= .66
                if index in (1041, 1081, 1087, 1160, 1244, 1246, 1279, 1282, 1285, 1378, 1380, 1385) and max(r, g, b) > 70:
                    r, g, b = r*1.26, g*1.21, b*1.16
                if index == 1247 and r > 110 and g > 110 and b < g:
                    amount = .24
                if index in (1048, 1050, 1056, 1059, 1353) and r > g*1.6:
                    r, g, b = r*1.12, .54*g, .59*b
                if index in (1158, 1321, 1324, 1326) and max(r, g, b) > 165:
                    amount = .17
                if cr > 160 and cb > 68 and cg < .52*cr:
                    amount = .13
            for k in range(3):
                color = (r, g, b)[k]
                lit = (color*diffuse + spec) * ao
                if shell and 507 <= index <= 524 and row < .16 and max(r, g, b) < 56:
                    lit *= .50
                if shell:
                    lit = lit * (.90 if k == 0 else .89 if k == 1 else 1.02)
                    lit += (1., 2., 9.)[k] + (1., 1., 7.)[k]*key
                else:
                    lit *= (1., .96, 1.03)[k]
                emission = amount * color
                output[j, i, k] = min(255., max(0., lit+emission))
                bright[j, i, k] = min(255., max(0., (lit-153.)*.48) + emission*1.7)
            output[j, i, 3] = 255
    return output, bright


def finish(rgba, bloom):
    # Keep the halo in premultiplied colour until the transparent edges are resolved.
    blur = Image.fromarray(bloom)
    radius = max(blur.size) / 200
    glow = np.asarray(blur.filter(ImageFilter.GaussianBlur(radius)), np.float32)*.60
    glow += np.asarray(blur.filter(ImageFilter.GaussianBlur(radius*3)), np.float32)*.55
    alpha = np.maximum(rgba[:, :, 3:], glow.max(axis=2, keepdims=True))
    rgb = (rgba[:, :, :3]+glow)*255/np.maximum(1, alpha)
    out = np.dstack((np.minimum(255, rgb), alpha)).astype(np.uint8)
    image = Image.fromarray(out)
    return image.resize((image.width // 2, image.height // 2), Image.Resampling.LANCZOS)


def render(renderer, index, entity, category, parent=None, size=1536):
    passes = layers(renderer, index, entity, category, parent, size)
    return finish(*light(*passes, OFFSETS, parent is None, index))
