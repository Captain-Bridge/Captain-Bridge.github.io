"""Export the TCIV guide from offline Tiger tag dumps for build 27320986.

Inputs and coordinate conventions are documented in source/map/README.md.
No game process, installation or network connection is used by this script.
"""

import argparse
import json
import math
import mmap
import re
import struct
import gzip
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
import numpy as np
import scipy.ndimage as nd
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial.transform import Rotation

from atlas_mesh import compact, make_overviews, pack, reindex

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("dump", type=Path, help="Offline export directory")
parser.add_argument(
    "--output",
    type=Path,
    default=Path(__file__).resolve().parents[1] / "source/map/atlas",
)
parser.add_argument("--places-only", action="store_true", help="Skip the geometry pass")
args = parser.parse_args()
base = args.dump
out = args.output
out.mkdir(exist_ok=True, parents=True)

fd = (base / "assets.bin").open("rb")
mm = mmap.mmap(fd.fileno(), 0, access=mmap.ACCESS_READ)
idx = {}
cs = defaultdict(list)
with (base / "index.tsv").open("r", encoding="utf8") as src:
    for line in src:
        k, c, t, y, n, g, p = line.split()
        k = int(k, 16)
        if t not in ("8", "11", "32", "40"):
            continue
        cls = c[4:] if t == "8" and c.startswith("8080") else t + "-" + y
        idx[k] = (int(c, 16), int(n), int(p), g.rsplit("_", 1)[0])
        cs[cls].append(k)


def read(k):
    r, n, p, g = idx[k]
    if p < 0:
        raise ValueError(f"Tag omitted from dump: {k:08X}")
    return mm[p : p + n]


def get(cls, group, sort=False):
    keys = [k for k in cs[cls] if idx[k][3] == group]
    return sorted(keys, key=lambda k: idx[k][1], reverse=True) if sort else keys


def ref(k):
    return idx[k][0]


zones = ["perimeter", "t4_marsh", "outpost", "marathon_deck_001", "sanctuary"]
slugs = ["perimeter", "dire-marsh", "outpost", "cryo-archive", "limbo"]


# Little-endian tag fields and Tiger relative array descriptors.
def u(d, p=0):
    return struct.unpack_from("<I", d, p)[0]


def h(d, p=0):
    return struct.unpack_from("<H", d, p)[0]


def q(d, p=0):
    return struct.unpack_from("<Q", d, p)[0]


def f(d, p=0):
    return struct.unpack_from("<f", d, p)[0]


def vec(d, p=0):
    return tuple(round(x, 3) for x in struct.unpack_from("<fff", d, p))


def key(x):
    return f"{x:08X}"


def tag(d, p=0):
    return key(u(d, p))


def rows(d, p, stride):
    start = p + 24 + u(d, p + 8)
    return range(start, start + u(d, p) * stride, stride)


def hits(d, value):
    return [m.start() for m in re.finditer(re.escape(struct.pack("<I", value)), d)]


with (base / "handles.tsv").open(encoding="utf8") as src:
    allhs = {int(a, 16): int(b, 16) for a, b in (line.split()[:2] for line in src)}
meta = {
    name: (base / "investment" / name).read_bytes()
    for name in ["80A84123", "80A8416A", "80A8418B"]
    + [key(i) for i in range(0x80ACAB36, 0x80ACAB51)]
}
pois0 = meta["80A8418B"]
if u(pois0, 8) != 33:
    raise ValueError("Game POI table changed. Check the new build before exporting.")


def table_entries(table, english=False):
    block = read(u(table, 24 if english else 60))
    for i in range(u(block, 56)):
        record = q(block, 64) + 80 + 16 * i
        delta, parts = struct.unpack_from("<qQ", block, record)
        chunks = []
        for part in range(record + delta, record + delta + parts * 32, 32):
            start = part + 8 + struct.unpack_from("<q", block, part + 8)[0]
            chunks.append(block[start : start + h(block, part + 20)].decode("utf8"))
        yield u(table, 112 + i * 4), "".join(chunks)


def strings(package, english=False):
    table = read(allhs[q(meta["80A84123"], 64 + package * 24)])
    for code, value in table_entries(table, english):
        yield (package, code), value


languages = (19, 20, 22, 23, 24, 993, 994, 995, 996)
zh = {k: v for pkg in languages for k, v in strings(pkg)}
en = {k: v for pkg in languages for k, v in strings(pkg, True)}


def tx(d, p, L=zh):
    return L.get((u(d, p), u(d, p + 4)), "")


langs = dict(zip(zones, [23, 19, 20, 22, 24]))


def triggers(g):
    for k in get("B1A7", g):
        d = read(k)
        for p in rows(d, 8, 144):
            if u(d, p + 120):
                i = p + 120 + u(d, p + 120)
                if i < len(d) and tag(d, i - 4) == "8080B5BC":
                    yield k, p, d, i


def ents(g):
    for k in get("B1A7", g):
        d = read(k)
        for p in rows(d, 8, 144):
            if not u(d, p + 120):
                t = allhs.get(q(d, p + 48), 0)
                if t:
                    yield k, p, t, vec(d, p + 16)


def doors(g):
    d = meta["80A8416A"]
    names = {
        u(d, p): tx(meta[tag(d, p + 16)], 196)
        for p in rows(d, 8, 32)
        if 0x80ACAB36 <= u(d, p + 16) <= 0x80ACAB50
    }
    door = {}
    for j in get("BADB", g):
        d = read(j)
        for p in hits(d, 0x0B14AE77):
            if len(d) >= p + 24 and u(d, p + 4) in names:
                door[q(d, p + 16)] = names[u(d, p + 4)]
    return door


# A964 exposes convex walk polygons with 3–6 vertices each in the first navigation layer.
def nav(k):
    d = read(k)
    v = np.frombuffer(d, "<i4", u(d, 72) * 3, u(d, 80) + 96).reshape(-1, 3) / 1024 * f(
        d, 160
    ) + vec(d, 128)
    a = np.frombuffer(d, "<i4", u(d, 56) * 16, u(d, 64) + 80).reshape(-1, 16)[:, :6]
    assert np.all(a[:, :3] >= 0) and np.max(a) < len(v)
    if k == 0x80B2A6F9:
        from cryo_access import cryo_faces

        return v.astype("f4"), cryo_faces(v, a)
    return (
        v.astype("f4"),
        np.concatenate([a[a[:, i] >= 0][:, [0, i - 1, i]] for i in range(2, 6)]).copy(),
    )


# A7F1 places 8635 objects in contiguous groups with bounds supplied by A7F5.
def instances(g):
    for scene in get("A7F1", g, 1):
        d = read(scene)
        t = np.frombuffer(d, "<f4", u(d, 64) * 24, u(d, 72) + 88).reshape(-1, 24)
        boxes = np.frombuffer(read(u(d, 24)), "<f4", len(t) * 12, 48).reshape(-1, 12)
        ids = np.frombuffer(d, "<u4", u(d, 120), u(d, 128) + 144)
        for p in rows(d, 136, 16):
            start, n, ix, flags = struct.unpack_from("<4I", d, p)
            obj = read(int(ids[ix]))
            model = u(obj, 8) if len(obj) > 12 else 0
            yield scene, int(ids[ix]), model, t[start : start + n], boxes[
                start : start + n
            ]


def parts(k):
    d = read(k)
    return [struct.unpack_from("<IIBBBB", d, i) for i in rows(d, 48, 12)]


def passes(obj):
    data = read(obj)
    d = read(u(data, 8))
    for p, s in zip(rows(d, 8, 6), rows(data, 16, 4), strict=True):
        yield (*struct.unpack_from("<HBBBB", d, p), u(data, s))


def arrays(m):
    d = read(m)
    for i in hits(d, 0x8080BFCD):
        if i + 20 <= len(d):
            yield i + 20, tag(d, i + 12)[4:], u(d, i + 4)


@lru_cache(None)
def diffuse(m):
    d = read(m)
    used = []
    for start, schema, n in arrays(m):
        if schema != "86C6":
            continue
        for i in range(n):
            k = allhs.get(q(d, start + i * 24 + 16))
            if k in idx and h(read(k), 4) in (99, 72, 29):
                used.append(k)
    return tuple(used)


def constants(m):
    d = read(m)
    ext = u(d, 740)
    if ext not in (0, 0xFFFFFFFF) and ext in idx:
        return np.frombuffer(read(ref(ext)), "<f4").reshape(-1, 4)
    blocks = [(p, n) for p, c, n in arrays(m) if c == "0090"]
    if not blocks:
        return np.empty((0, 4))
    p, n = blocks[-1]
    return np.frombuffer(d, "<f4", n * 4, p).reshape(-1, 4)


def rgb(t):
    from PIL import Image
    import texture2ddecoder as td

    d = read(t)
    w, ht = h(d, 34), h(d, 36)
    fmt = h(d, 4)
    buf = read(ref(t))
    if not buf:
        raise ValueError("Empty texture " + key(t))
    bpp = {72: 0.5, 71: 0.5, 80: 0.5, 28: 4, 29: 4, 61: 1}.get(fmt, 1)
    while max(4, w) * max(4, ht) * bpp > len(buf):
        w //= 2
        ht //= 2
        if w < 1 or ht < 1:
            return
    if fmt in [28, 29]:
        return Image.frombytes("RGBA", (w, ht), buf[: w * ht * 4])
    if fmt == 61:
        return Image.frombytes("L", (w, ht), buf[: w * ht]).convert("RGBA")
    fn = {
        99: td.decode_bc7,
        98: td.decode_bc7,
        72: td.decode_bc1,
        71: td.decode_bc1,
        80: td.decode_bc4,
        83: td.decode_bc5,
    }.get(fmt)
    if not fn:
        return
    return Image.frombytes("RGBA", (w, ht), fn(buf, w, ht), "raw", "BGRA")


def terrain_tile(k, lod=0):
    # 8567 stores XY in 1/64 m increments and splits Z into 8 m bands.
    d = read(k)
    geom = np.frombuffer(read(ref(u(d, 88))), "<i2").reshape(-1, 4).astype("f4")
    geom[:, :2] = (geom[:, :2] + 32768.0) / 64
    geom[:, 2] = (geom[:, 2] + 32768.0) / 8192 + geom[:, 3] * 8.0
    v = geom[:, :3] + np.frombuffer(d, "<f4", 3, 16)
    bounds = np.frombuffer(d, "<f4", 8, 16).reshape(2, 4)[:, :3]
    if not np.allclose(np.stack((v.min(0), v.max(0))), bounds, atol=0.01):
        raise ValueError("Invalid terrain bounds for " + key(k))
    ix = np.frombuffer(read(ref(u(d, 96))), "<u2")
    groups = []
    for p in rows(d, 72, 96):
        start, count = struct.unpack_from("<II", d, p + 48 + 8 * lod)
        if count < 3:
            continue
        # Index 65535 restarts the strip, including winding parity.
        tri = np.lib.stride_tricks.sliding_window_view(
            ix[start : start + count], 3
        ).copy()
        j = np.arange(len(tri))
        odd = (
            j - np.maximum.accumulate(np.where(tri[:, 0] == 65535, j + 1, 0))
        ) % 2 == 1
        tri[odd] = tri[odd, ::-1]
        groups.append(tri[(tri != 65535).all(1)])
    a = np.concatenate(groups).astype("i4")
    return v, a


def join_tiles(g, lod=0):
    vv = []
    ff = []
    n = 0
    for k in get("8567", g):
        x, a = terrain_tile(k, lod)
        vv.append(x)
        ff.append(a + n)
        n += len(x)
    v = np.concatenate(vv)
    a = np.concatenate(ff)
    bad = (a[:, 0] == a[:, 1]) | (a[:, 1] == a[:, 2]) | (a[:, 2] == a[:, 0])
    a = a[~bad]
    _, ii, inv = np.unique(
        np.ascontiguousarray(v).view("V12").ravel(),
        return_index=True,
        return_inverse=True,
    )
    v = v[ii]
    a = inv.ravel()[a].astype("i4")
    return v, a


def components(n, a):
    start = a.ravel()
    end = a[:, [1, 2, 0]].ravel()
    graph = csr_matrix((np.ones(len(start), "u1"), (start, end)), shape=(n, n))
    return connected_components(graph, directed=False)[1]


def placements(g, navid, omit=()):
    # Restrict whole instances to playable vicinity.
    vn, _ = nav(navid)
    low = np.floor(vn.min(0)[:2]).astype("i4") - 40
    high = np.ceil(vn.max(0)[:2]).astype("i4") + 40
    mask = np.ones(high - low, "u1")
    mask[tuple(np.rint(vn[:, :2] - low).astype("i4").T)] = 0
    dist = nd.distance_transform_edt(mask)
    floor, top = vn[:, 2].min() - 12, vn[:, 2].max() + 33
    transforms = defaultdict(list)
    decoration = {
        # Dense bushes and tree canopies obscure the roads in the map view.
        "t4_marsh": {
            0x80B4BFA6,
            0x80B4C486,
            0x80B50D02,
            0x80B4D47D,
            0x80B4CE37,
            0x80B4D2E4,
        },
        "outpost": {0x80AFAC27},  # Scattered debris off the edge of the platform
        "sanctuary": {
            0x80AA804B,
            0x80AA8DB8,
            0x80AA928F,
            0x80AA8E02,
        },  # Detached backdrop panels
    }.get(g, set())
    for scene, obj, k, t, b in instances(g):
        if scene in omit or k in decoration:
            continue
        width = np.sort(b[:, 4:7] - b[:, :3], axis=1)
        mid = (b[:, :3] + b[:, 4:7]) * 0.5
        x, y = np.clip(np.round(mid[:, :2] - low).astype("i4"), 0, high - low - 1).T
        gap = dist[x, y] + np.linalg.norm(mid[:, :2] - low - np.c_[x, y], axis=1)
        ok = (
            (width[:, 2] >= 1.32)
            & (width[:, 1] >= 0.52)
            & (width[:, 2] < 560)
            & (gap < width[:, 2] * 0.62 + 20)
            & (b[:, 2] < top)
            & (b[:, 6] > floor)
        )
        if ok.any():
            transforms[k].append((obj, t[ok, :8].copy()))

    for k, items in transforms.items():
        by_obj = defaultdict(list)
        for obj, t in items:
            by_obj[obj].append(t)
        yield k, {
            obj: np.unique(np.concatenate(ts), axis=0) for obj, ts in by_obj.items()
        }


def geometry(k):
    d = read(k)
    if not u(d, 64) or not u(d, 48):
        return
    p = next(iter(rows(d, 64, 16)))
    ib, vb, ub = struct.unpack_from("<III", d, p)
    v = np.frombuffer(read(ref(vb)), "<i2").reshape(-1, 8)[:, :3].astype("f4") * (
        f(d, 92) / 32767
    ) + np.frombuffer(d, "<f4", 3, 80)
    uv = np.frombuffer(read(ref(ub)), "<i2").reshape(-1, 2).astype("f4") * (
        f(d, 96) / 32767
    ) + np.frombuffer(d, "<f4", 2, 100)
    ix = np.frombuffer(read(ref(ib)), "<u4" if read(ib)[1] else "<u2")
    ps = parts(k)
    top = max(p[4] for p in ps)
    lod = 1 << (top.bit_length() - 1) if top else 0
    slots = {
        i: ix[s : s + n].reshape(-1, 3)
        for i, (s, n, _, _, l, _) in enumerate(ps)
        if (not lod or l & lod) and n
    }
    return v, uv, slots


def area_vectors(v, a):
    triangles = v[a]
    return (
        np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
        * 0.5
    )


def restore_seams(pts, raw_uv, weld, original, simplified):
    # A position on two sides of a wall can have two unrelated UVs. Collapse
    # topology first, then choose the original texture corner on the same side.
    from scipy.spatial import cKDTree

    def corners(tris):
        normals = area_vectors(pts, tris)
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-10)
        rays = pts[tris].mean(1)[:, None, :] - pts[tris]
        rays /= np.maximum(np.linalg.norm(rays, axis=2, keepdims=True), 1e-10)
        return np.column_stack(
            [
                tris.ravel() * 10.0,
                np.repeat(normals, 3, axis=0),
                rays.reshape(-1, 3) * 0.25,
            ]
        )

    source = cKDTree(corners(weld[original]))
    nearest = source.query(corners(simplified))[1]
    refs = original.ravel()[nearest]
    ids, remap = np.unique(refs, return_inverse=True)
    return pts[weld[ids]], raw_uv[ids], remap.reshape(-1, 3).astype("u2")


def surface(v, uv, faces, scale, threshold, textured):
    import meshoptimizer as mo

    # Keep material slots independent. Join only their coincident UV seams.
    vi, inv = np.unique(faces.ravel(), return_inverse=True)
    points = v[vi]
    cells = np.ascontiguousarray(np.rint(points * 1000).astype("i4"))
    _, sel, weld = np.unique(
        cells.view("V12").ravel(), return_index=True, return_inverse=True
    )
    pts = points[sel]
    source = vi[sel]
    a = weld.ravel()[inv.ravel()].reshape(-1, 3).astype("i4")
    a = a[
        np.unique(np.sort(a, axis=1).copy().view("V12").ravel(), return_index=True)[1]
    ]
    vectors = area_vectors(pts, a)
    areas = np.linalg.norm(vectors, axis=1) * scale**2
    valid = areas > 1e-6
    if not valid.any():
        return
    a = a[valid]
    areas = areas[valid]
    vectors = vectors[valid]
    if len(a) > 4:
        labels = components(len(pts), a)[a[:, 0]]
        retain = np.bincount(labels, areas)[labels] >= threshold
        a = a[retain]
        vectors = vectors[retain]
        areas = areas[retain]
    if not len(a):
        return
    aligned = np.abs(vectors).max(1) * scale**2 >= areas * 0.9995
    flat = areas[aligned].sum() / areas.sum()
    dims = np.sort(np.ptp(pts[a.ravel()], axis=0) * scale)
    if dims[2] < 2.85 and (flat < 0.65 or areas.sum() < 0.47):
        return
    if flat > 0.78:
        error = 0.025
    elif flat > 0.35:
        error = 0.092
    else:
        error = 0.23
    if len(a) > 4:
        faces_u = np.ascontiguousarray(a.ravel(), dtype=np.uint32)
        buf = np.empty_like(faces_u)
        n = mo.simplify(
            buf,
            faces_u,
            pts,
            target_index_count=6,
            target_error=error / scale,
            options=mo.SIMPLIFY_ERROR_ABSOLUTE,
        )
        reduced = buf[:n].reshape(-1, 3)
        if n and flat > 0.62 and dims[2] >= 2.85:
            # Verify projected coverage on the dominant architectural plane.
            # Redo a collapse if it opened a gap or rounded a horizontal slab.
            axis = np.argmax(np.abs(vectors).sum(0))
            original_area = np.abs(vectors[aligned, axis]).sum()
            # Ignore sub-tile differences on repeated trim and fasteners.
            tolerance = max(original_area * 0.015, 0.24 / scale**2)

            def lost_coverage(tris):
                after = area_vectors(pts, tris)
                parallel = (
                    np.abs(after[:, axis]) >= np.linalg.norm(after, axis=1) * 0.9995
                )
                return original_area - np.abs(after[parallel, axis]).sum() > tolerance

            if lost_coverage(reduced):
                n = mo.simplify(
                    buf,
                    faces_u,
                    pts,
                    target_index_count=6,
                    target_error=0.003 / scale,
                    options=mo.SIMPLIFY_ERROR_ABSOLUTE,
                )
                reduced = buf[:n].reshape(-1, 3)
                if lost_coverage(reduced):
                    n = 0
        if n:
            a = reduced
    if textured and len(pts) < len(points):
        return restore_seams(pts, uv[vi], weld.ravel(), inv.reshape(-1, 3), a)
    ids, remap = np.unique(a.ravel(), return_inverse=True)
    return pts[ids], uv[source[ids]], remap.reshape(-1, 3).astype("u2")


def build_meshes(g, navid, omit=()):
    groups = []
    for k, trans in placements(g, navid, omit):
        m = geometry(k)
        if not m:
            continue
        v, uv, slots = m
        scale = np.median(np.concatenate(list(trans.values()))[:, 7])
        if scale <= 1e-5:
            continue
        # 8628 stage zero is the visible pass. Other passes overlap these ranges.
        colors = {}
        for obj in trans:
            colors[obj] = {
                i: m
                for i, stage, _, _, _, m in passes(obj)
                if stage == 0 and i in slots and m != 0xFFFFFFFF
            }
        use = sorted(set(i for entries in colors.values() for i in entries))
        surfaces = {}
        for slot in use:
            textured = any(
                slot in table and paint(table[slot])[0] not in (0, GRAIN)
                for table in colors.values()
            )
            piece = surface(v, uv, slots[slot], scale, 0.35, textured)
            if piece:
                surfaces[slot] = piece
        if surfaces:
            groups.append((k, surfaces, trans, colors))
    return groups


# These are material test palettes and channel masks, not surface artwork.
PALETTES = {0x80A5EB8B, 0x80A5EB82, 0x80BB570A, 0x80A5FCFF, 0x80A5EAA6}
GRAIN = 0x80A5EB89


@lru_cache(None)
def paint(m):
    c = constants(m)
    # Several environment shaders store a three-colour linear paint ramp.
    # Repeated models in adjacent rooms can have different ramps.
    color = None
    if len(c) > 2:
        ok = (c[:, 3] == 1) & (c[:, :3].min(1) >= 0) & (c[:, :3].max(1) <= 1.15)
        choices = np.flatnonzero(ok[:-2] & ok[1:-1] & ok[2:])
        if len(choices):
            color = c[choices[0], :3]
    use = [t for t in diffuse(m) if t not in PALETTES and t != GRAIN]
    texid = use[0] if use else GRAIN if GRAIN in diffuse(m) else 0
    if texid and texid != GRAIN:
        # Color maps retain sRGB values. Decal sheets use their original alpha.
        return texid, (255, 255, 255)
    if color is None:
        color = np.array([0.28, 0.29, 0.30])
        if (
            len(c) > 17
            and c[17, 3] == 1
            and (c[17, :3] > 0).all()
            and c[17, :3].max() <= 1
        ):
            color = c[17, :3]
    return texid, tuple(
        np.rint(np.clip(color, 0.005, 1) ** (1 / 2.2) * 255).astype(int)
    )


def texture_strip(sets, path):
    from PIL import Image

    used = {
        table[j]
        for groups in sets
        for k, pieces, trans, colors in groups
        for table in colors.values()
        for j in pieces
        if j in table
    }
    tiles = sorted({paint(m)[0] for m in used} - {0, GRAIN})
    tiles.insert(0, GRAIN)
    ids = {0: 0}
    size = 256
    if len(tiles) > 63:
        raise ValueError("Texture strip is too tall for WebP")
    strip = Image.new("RGBA", (size, size * len(tiles)))
    for j, t in enumerate(tiles):
        image = rgb(t)
        if image is None:
            raise ValueError("Missing texture " + key(t))
        tile = image.resize((size, size), Image.Resampling.LANCZOS)
        # Most terrain and metal maps pack roughness in alpha. Only cut out
        # textures with a real transparent background.
        if np.mean(np.asarray(image)[:, :, 3] < 4) < 0.14:
            tile.putalpha(255)
        strip.paste(tile, (0, j * size))
        ids[t] = j + 1
    strip.save(path, quality=91, method=5)
    return ids, dict(tiles=list(map(key, tiles)), materials=len(used))


def instancefile(groups, ids):
    # A block carries a visible model range, its own UVs and one paint per
    # placement. No shadow-only or occlusion-only geometry enters the stream.
    buf = bytearray(16)
    batches = verts = faces = 0
    for k, pieces, transforms, colors in groups:
        for j, (v, uv, a) in pieces.items():
            placements = []
            for obj, t in transforms.items():
                m = colors[obj].get(j)
                if m is None:
                    continue
                texid, color = paint(m)
                data = np.empty((len(t), 9), "<f4")
                data[:, :8] = t
                data.view("u1")[:, 32:] = (*color, ids[texid])
                placements.append(data)
            if not placements:
                continue
            matrix = np.unique(np.vstack(placements).view("V36").ravel())
            n = len(matrix)
            if len(v) > 65535 or a.max() >= len(v):
                raise ValueError("Invalid model " + key(k))
            buf.extend(struct.pack("<IIII", k, len(v), len(a), n))
            buf.extend(np.asarray(v, "<f4").tobytes())
            buf.extend(np.asarray(uv, "<f2").tobytes())
            buf.extend(matrix.tobytes())
            buf.extend(np.asarray(a, "<u2").tobytes())
            if len(buf) % 4:
                buf.extend(b"\0\0")
            batches += 1
            verts += len(v) * n
            faces += len(a) * n
    struct.pack_into("<4sIII", buf, 0, b"TCI3", batches, verts, faces)
    return gzip.compress(buf, compresslevel=7, mtime=0)


def land_colors(g, dest):
    # Use the high-detail drawing ranges to recover the material for each
    # vertex and sample the 64x64 layer mask using that sector's own UV scale.
    from scipy.spatial import cKDTree
    from PIL import Image

    mats = {u(read(k), p) for k in get("8567", g) for p in rows(read(k), 112, 12)}
    layers = sorted({t for m in mats for t in diffuse(m)})
    points = []
    strength = []
    for k in get("8567", g):
        d = read(k)
        coords = np.frombuffer(read(ref(u(d, 88))), "<i2").reshape(-1, 4)
        xy = (coords[:, :2].astype("f4") + 32768) / 64 + np.frombuffer(d, "<f4", 2, 16)
        uv = (
            np.frombuffer(read(ref(u(d, 92))), "<f2")
            .reshape(-1, 6)[:, 4:6]
            .astype("f4")
        )
        ix = np.frombuffer(read(ref(u(d, 96))), "<u2")
        for field in rows(d, 112, 12):
            if d[field + 11] != 0:
                continue
            m, start, count, sector, _ = struct.unpack_from("<IIHBB", d, field)
            p = rows(d, 72, 96)[sector]
            indices = np.unique(ix[start : start + count])
            indices = indices[indices != 65535]
            if not len(indices):
                continue
            mask_id = u(d, p + 80)
            mask = (
                np.zeros((64, 64, 4), "f4")
                if mask_id == 0xFFFFFFFF
                else np.asarray(rgb(mask_id), dtype="f4") / 255
            )
            scale = np.frombuffer(d, "<f4", 4, p + 32)
            sample = ((uv[indices] * scale[:2] + scale[2:]) * 64 - 0.5)[:, ::-1].T
            weights = np.zeros((len(indices), len(layers)), "f4")
            channels = diffuse(m)
            for j, t in enumerate(channels):
                weights[:, layers.index(t)] += nd.map_coordinates(
                    mask[:, :, j], sample, order=1, mode="nearest"
                )
            weights[:, layers.index(channels[0])] += np.clip(1 - weights.sum(1), 0, 1)
            weights /= weights.sum(1, keepdims=True)
            points.append(xy[indices])
            strength.append(weights)
    xy = np.vstack(points)
    values = np.vstack(strength)
    corner = np.floor(xy.min(0)) - 1
    span = int(np.ceil(np.max(xy.max(0) - corner))) + 1
    # Bake a continuous top-down color field for the simplified land mesh.
    # Sub-metre UV detail remains on the instanced buildings.
    size = 2048
    grid = 512
    tree = cKDTree(xy)
    a = np.arange(grid) * span / grid + span / (grid * 2)
    sample = np.stack(np.meshgrid(a + corner[0], a + corner[1]), axis=2)
    distance, pick = tree.query(sample, k=3)
    falloff = 1 / (0.05 + distance)
    weights = (values[pick] * falloff[:, :, :, None]).sum(2) / falloff.sum(2)[
        :, :, None
    ]
    weights = nd.gaussian_filter(weights.astype("f4"), (0.48, 0.48, 0))
    result = np.zeros((size, size, 3), dtype="f4")
    for j, t in enumerate(layers):
        texture = np.asarray(rgb(t).convert("RGB"))
        # Seven metres per repeat for the map preview. Original material
        # programs include procedural blending that isn't present in WebGL.
        s = (np.arange(size) + 0.5) * span / size / 7
        x = np.floor(s * texture.shape[1]).astype("i4") % texture.shape[1]
        y = np.floor(s * texture.shape[0]).astype("i4") % texture.shape[0]
        weight = Image.fromarray(weights[:, :, j]).resize(
            (size, size), Image.Resampling.BILINEAR
        )
        result += texture[y[:, None], x[None, :]] * np.asarray(weight)[:, :, None]
    Image.fromarray(np.clip(result, 0, 255).astype("u1")).save(
        dest, quality=86, method=4
    )
    return dict(
        origin=corner.astype(int).tolist(), span=span, layers=list(map(key, layers))
    )


def crop_ground(v, a, navid, reach):
    # Keep the playable landscape and a rim of scenery. Fill enclosed courtyards
    # and smooth only the XY mask, not the elevations or cave openings.
    vn, _ = nav(navid)
    low = np.floor(vn.min(0)[:2]).astype("i4") - reach - 64
    high = np.ceil(vn.max(0)[:2]).astype("i4") + reach + 64
    mask = np.ones(high - low, "u1")
    mask[tuple(np.rint(vn[:, :2] - low).astype("i4").T)] = 0
    region = nd.binary_fill_holes(nd.distance_transform_edt(mask) < reach)
    field = nd.gaussian_filter(region.astype("f4"), 14)
    dist = nd.map_coordinates(field, (v[:, :2] - low).T, order=1) - 0.5
    # Keep geometry untouched inside the outline. Cut each crossing edge once,
    # using a shared vertex for both incident triangles to avoid cracks.
    inside = dist >= 0
    counts = inside[a].sum(axis=1)
    faces = a[counts == 3]
    cut = a[(counts == 1) | (counts == 2)]
    splits = {}
    verts = []
    extra = []
    for tri in cut:
        poly = []
        for i, j in zip(tri, tri[[1, 2, 0]]):
            if inside[i]:
                poly.append(i)
            if inside[i] == inside[j]:
                continue
            e = (min(i, j), max(i, j))
            if e not in splits:
                splits[e] = len(v) + len(verts)
                verts.append(v[i] + (v[j] - v[i]) * (dist[i] / (dist[i] - dist[j])))
            poly.append(splits[e])
        for i in range(2, len(poly)):
            extra.append((poly[0], poly[i - 1], poly[i]))
    if extra:
        v = np.vstack([v, verts])
        faces = np.vstack([faces, np.asarray(extra, "i4")])
    return reindex(v, faces)


def export_ground(index):
    g = zones[index]
    v, a = join_tiles(g)
    # Retain the continuous landscape. The other components on Perimeter
    # are sub-metre slivers with at most 33 triangles.
    labels = components(len(v), a)
    counts = np.bincount(labels[a[:, 0]])
    if np.max(counts) < len(a) * 0.99:
        raise ValueError(f"Unexpected terrain disconnection in {g}")
    a = a[labels[a[:, 0]] == np.argmax(counts)]
    v, a = crop_ground(v, a, level_keys[index], [61, 72, 52][index])
    # Simplify the stitched surface with all open borders locked.
    v, a = compact(v, a, 0.085, 215000, True)
    return v, a


def write_mesh(slug, pair, kind):
    data, n = pack(*pair, 5 if kind == "nav" else 32)
    (out / (slug + "." + kind + ".bin")).write_bytes(data)
    print(slug, kind, n, len(data), flush=True)


def write_instances(slug, groups, ids, kind="scene"):
    data = instancefile(groups, ids)
    (out / (slug + "." + kind + ".bin")).write_bytes(data)
    print(slug, kind, len(groups), len(data), flush=True)


names0 = ["外围区域", "恐怖沼泽", "前哨", "低温档案室", "间域"]
eng = ["PERIMETER", "DIRE MARSH", "OUTPOST", "CRYO ARCHIVE", "LIMBO"]
level_keys = [0x80AE1BC2, 0x80B61549, 0x80B04BB3, 0x80B2A6F9, 0x80AACDFA]
# These are manually checked classes shared by all placements of these scene objects.
shared = {
    0x80B3A7E2: ("exit", "撤离点"),
    0x80B3B70F: ("device", "DCON"),
    0x80B3C826: ("device", "空投补给"),
    0x80B39BF2: ("cache", "管控资源"),
    0x80B40251: ("cache", "装备储藏箱"),
    0x80B3C7A3: ("device", "异常物质聚合装置"),
}
night_only = {
    0x80BB786F: ("device", "网络信号塔"),
    0x80B3C57C: ("device", "异常物质"),
    0x80B72ECC: ("cache", "UESC T3锁箱"),
}
cryo = {
    0x80B43E81: ("device", "DNA测序仪"),
    0x80B3B3A4: ("device", "DNA凭证编码器"),
    0x80B43FEA: ("device", "DNA凭证编码器"),
    0x80B38E78: ("device", "电池输入"),
    0x80B38DCD: ("device", "低温填充站"),
}


# A map marker carries its own localized string-table handle. Identical string
# hashes in other tables (notably contract descriptions) can mean different things.
# Keep only concrete categories. Placeholder, path, reward and delivery anchors
# must not be displayed as separate loot or spawn points.
marker_kinds = {
    "device": {
        "安全室门控", "可骇入终端", "安全接口", "排气口", "目标锁定装置",
        "高压灭菌燃料转换器", "实验室电梯", "保险库入口", "扫描站", "受损监控",
        "DNA编码器", "低温罐补给站", "离心机", "提取机", "秘密实验室",
    },
    "cache": {
        "储藏箱", "锁箱", "UESC-FB保险箱", "军需箱", "医疗柜", "武器储藏箱",
        "装备储藏箱", "补给储藏箱", "保险箱", "高端保险箱", "至臻保险箱",
        "保险库凭证", "休眠室凭证", "泵站凭证", "低温罐", "运输箱",
    },
    "mission": {"合约目标", "团队目标终端", "毒素清除", "异常裂隙", "UESC扫描矿区"},
    "enemy": {"高价值目标", "看守者位置"},
    "hazard": {"毒素爆炸物危害"},
}
marker_kind = {name: kind for kind, names in marker_kinds.items() for name in names}


@lru_cache(None)
def localized_table(k, english=False):
    return dict(table_entries(read(k), english))


@lru_cache(None)
def entity_marker(entity):
    if entity not in idx or idx[entity][2] < 0:
        return
    d = read(entity)
    refs = sorted({
        u(d, offset) for offset in range(0, len(d) - 3, 4)
        if u(d, offset) in idx and ref(u(d, offset)) == 0x8080BADB
        and idx[u(d, offset)][1] >= 384 and idx[u(d, offset)][2] >= 0
    })
    for tag_id in refs:
        record = read(tag_id)
        table_id = allhs.get(q(record, 360))
        if table_id not in idx or ref(table_id) != ref(0x80A5A9D3):
            continue
        code = u(record, 336)
        name = localized_table(table_id).get(code, "").lstrip("\uef36").strip()
        kind = marker_kind.get(name)
        if kind:
            return kind, name, {
                "en": localized_table(table_id, True).get(code, "").lstrip("\uef36").strip(),
                "marker": key(tag_id),
            }


def extra_markers(g, vertices, points, add, reserved):
    from scipy.spatial import cKDTree

    tree = cKDTree(vertices)
    # Some placement tables contain distant prototypes and zero-origin templates.
    # Validate against the matching day/night mesh, without snapping the marker.
    def accessible(xyz):
        return (abs(xyz[0]) + abs(xyz[1]) > 0.2 and
                tree.query(xyz, distance_upper_bound=8)[0] < 8)

    for k, p, entity, pos in ents(g):
        if entity in reserved or entity == 0x80B3CEA2:
            continue
        marker = entity_marker(entity)
        if not marker or not accessible(pos):
            continue
        kind, name, fields = marker
        if kind == "mission" and name == "合约目标":
            # Only link this to the general objective marker. A particular
            # faction, contract or phase is not implied by a location.
            fields = {**fields, "text": "合约交互的候选位置。具体目标与当前合约及步骤有关。"}
        if any(j["name"] == name and math.dist(pos, j["xyz"]) < 0.75 for j in points):
            continue
        add(kind, name, pos, key(k) + "/" + str(p), **fields)


def landmark_shapes(g, points):
    # Each B5BC volume is a set of convex sub-shapes. Project the original
    # transformed hulls separately so concavities and multi-room POIs survive.
    from scipy.spatial import ConvexHull

    shapes = defaultdict(list)
    by_name = defaultdict(list)
    for point in points:
        if point["kind"] == "poi":
            by_name[point["name"]].append(point)
    for _, p, d, i in triggers(g):
        name = zh.get((langs[g], u(d, i + 36)))
        if name not in by_name:
            continue
        shape = u(d, i + 88)
        blob = read(shape)
        rot = Rotation.from_quat(np.frombuffer(d, "<f4", 4, p)).as_matrix()
        pos = np.array(vec(d, p + 16))
        head = blob.rfind(b"ITEM") + 4
        size = int.from_bytes(blob[head - 8 : head - 4], "big") % 0x40000000
        for kind, off, count in struct.iter_unpack(
            "<III", blob[head : head + size - 8]
        ):
            if kind & 65535 != 28:
                continue
            xyz = (
                np.frombuffer(blob, "<f4", 4 * count, off + 96)
                .reshape(-1, 4)[:, :3]
                .astype("f8")
            )
            xyz = xyz @ rot.T + pos
            xy = np.unique(xyz[:, :2].round(2), axis=0)
            if len(xy) < 3 or np.linalg.matrix_rank(xy - xy[0]) < 2:
                continue
            hull = xy[ConvexHull(xy).vertices]
            rec = dict(
                shape=key(shape),
                outline=hull.tolist(),
                z=[round(float(z), 2) for z in (xyz[:, 2].min(), xyz[:, 2].max())],
            )
            if rec not in shapes[name]:
                shapes[name].append(rec)
    for name, items in by_name.items():
        pending = shapes[name]
        for point in items:
            x, y, z = point["xyz"]

            def distance(rec):
                a = np.array(rec["outline"])
                b = np.roll(a, -1, axis=0)
                # Point distance to each convex footprint, independent of its size.
                side = np.cross(b - a, np.array([x, y]) - a) / np.linalg.norm(
                    b - a, axis=1
                )
                return max(0, -min(side)) + max(0, rec["z"][0] - z, z - rec["z"][1])

            candidates = sorted(pending, key=distance)
            if not candidates:
                continue
            if len(items) > 1:
                candidates = candidates[:1]
                pending.remove(candidates[0])
            point["regions"] = candidates


def extract(index, night=False):
    g = zones[index]
    slug = slugs[index] + ("-night" if night else "")
    layer = 0x80B4B88B if night else level_keys[index]
    pts = []
    used = set()

    def add(type_, name, pos, origin, **extra):
        x, y, z = [round(float(v), 2) for v in pos]
        sig = (name, round(x, 1), round(y, 1), round(z, 1))
        if sig in used:
            return
        used.add(sig)
        pts.append(dict(kind=type_, name=name, xyz=[x, y, z], source=origin, **extra))

    for j, p in enumerate(rows(pois0, 8, 80)):
        if u(pois0, p + 8) != langs[g]:
            continue
        name = tx(pois0, p + 8)
        add(
            "poi",
            name,
            vec(pois0, p + 32),
            "80A8418B/" + str(j),
            en=tx(pois0, p + 8, en),
            text=tx(pois0, p + 16).lstrip("”").replace("\r", "").strip(),
        )
    major = {i["name"] for i in pts}
    # Use the nearest navigation surface inside the oriented volume for region labels.
    v, a = nav(layer)
    known = set()
    for k, p, d, i in triggers(g):
        code = u(d, i + 36)
        n = zh.get((langs[g], code))
        shape = u(d, i + 88)
        if (
            not n
            or n in major
            or n in (names0[index], "赛博艾克米数字领域")
            or (n, shape) in known
        ):
            continue
        known.add((n, shape))
        b = read(shape)
        lo = np.array(vec(b, 240))
        hi = np.array(vec(b, 256))
        mid = (lo + hi) * 0.5
        rot = Rotation.from_quat(np.frombuffer(d, "<f4", 4, p)).as_matrix()
        offset = np.array(vec(d, p + 16))
        local = (v - offset) @ rot
        inside = np.all((local >= lo - 0.25) & (local <= hi + 0.25), axis=1)
        ids = np.flatnonzero(inside)
        if len(ids):
            pos = v[
                ids[
                    np.argmin(
                        np.sum(((local[ids] - mid) * [1.0, 1.0, 0.65]) ** 2, axis=1)
                    )
                ]
            ]
        else:
            pos = offset + rot @ mid
        if any(
            j["name"] == n and np.linalg.norm(np.subtract(pos, j["xyz"])) < 7
            for j in pts
        ):
            continue
        add(
            "vault" if re.search(r"0[1-7]$", n) and index == 3 else "area",
            n,
            pos,
            key(k) + "/" + str(p),
            en=en.get((langs[g], code), ""),
        )
    locks = doors(g)
    items = shared.copy()
    if night:
        items.update(night_only)
    if index == 3:
        items.update(cryo)
    for k, p, t, v0 in ents(g):
        if t == 0x80B3CEA2:
            n = locks[q(read(k), p + 112)].removesuffix("钥匙")
            add("lock", n, v0, key(k) + "/" + str(p))
        elif t in items:
            kind, n = items[t]
            add(kind, n, v0, key(k) + "/" + str(p))
    extra_markers(g, v, pts, add, shared | cryo | night_only)
    for item in pts:
        item["id"] = item["source"].lower().replace("/", "-")
        if item["kind"] != "poi":
            nearest = min(
                (pt for pt in pts if pt["kind"] == "poi"),
                key=lambda pt: np.linalg.norm(np.subtract(pt["xyz"], item["xyz"])),
            )
            item["near"] = nearest["name"]
    print(slug, len(pts), Counter(p["kind"] for p in pts), v.min(0), v.max(0))
    landmark_shapes(g, pts)
    access = {}
    if slug == "cryo-archive":
        from cryo_access import extract_access

        access["access"] = extract_access(ents(g), instances(g), v, read)
    return dict(
        slug=slug,
        name=names0[index] + ("（夜间）" if night else ""),
        en=eng[index] + (" NIGHT" if night else ""),
        scene=slugs[index],
        nav=key(layer),
        bounds=[
            np.floor(v.min(0)).astype(int).tolist(),
            np.ceil(v.max(0)).astype(int).tolist(),
        ],
        points=pts,
        **access,
    )


results = [
    extract(i, n) for i in range(5) for n in ([False, True] if i == 1 else [False])
]
target = out / "zones.json"
target.write_text(
    json.dumps(dict(build="27320986", zones=results), ensure_ascii=False, indent=1)
    + "\n",
    encoding="utf-8",
)


# Day and night share the large marsh instances. Their two smaller
# scene groups and their navigation meshes are loaded separately.
def export_geometry():
    surfaces = {}
    for index, g in enumerate(zones):
        slug = slugs[index]
        k = level_keys[index]
        # Exclude distant scenery sets and split the two marsh variants.
        omit = {
            "perimeter": {0x80AD9B7B},
            "t4_marsh": {0x80B4B0C5, 0x80B6133A, 0x80B5FAF8},
            "outpost": {0x80B03A59},
            "marathon_deck_001": {0x80B29978},
        }.get(g, set())
        main = build_meshes(g, k, omit)
        details = {}
        if index == 1:
            for navid, extra, name in [
                (0x80B4B88B, 0x80B4B0C5, "dire-marsh-night"),
                (0x80B61549, 0x80B6133A, "dire-marsh"),
            ]:
                omit = set(get("A7F1", g)) - {extra}
                details[name] = build_meshes(g, navid, omit)
                write_mesh(name, nav(navid), "nav")
        else:
            write_mesh(slug, nav(k), "nav")
        ids, manifest = texture_strip(
            [main, *details.values()], out / (slug + ".paint.webp")
        )
        write_instances(slug, main, ids)
        for name, groups in details.items():
            write_instances(name, groups, ids, "detail")
        if index < 3:
            write_mesh(slug, export_ground(index), "land")
            manifest["ground"] = land_colors(g, out / (slug + ".land.webp"))
        surfaces[slug] = manifest
    (out / "surfaces.json").write_text(
        json.dumps(surfaces, indent=2) + "\n", encoding="utf8"
    )


if not args.places_only:
    from atlas_routes import make_routes

    export_geometry()
    make_overviews(out)
    make_routes(out)
