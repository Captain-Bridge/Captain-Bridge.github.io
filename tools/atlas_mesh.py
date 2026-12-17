"""Shared atlas mesh codecs and small-scale context for the traversal view.

Rebuild the context meshes from the published, versioned source meshes with
python -B tools/atlas_mesh.py. No game installation or texture dump is required.
"""

import gzip
import struct
from pathlib import Path

import numpy as np


def reindex(v, a):
    ids, inv = np.unique(a.ravel(), return_inverse=True)
    return v[ids], inv.reshape(-1, 3).astype("i4")


def compact(v, a, err, target, lock=False):
    import meshoptimizer as mo

    f = np.ascontiguousarray(a.ravel(), dtype=np.uint32)
    out = np.empty_like(f)
    v = np.ascontiguousarray(v, dtype="f4")
    options = mo.SIMPLIFY_ERROR_ABSOLUTE | (
        mo.SIMPLIFY_LOCK_BORDER if lock else mo.SIMPLIFY_PRUNE
    )
    n = mo.simplify(
        out, f, v, target_index_count=target * 3, target_error=err, options=options
    )
    return reindex(v, out[:n].reshape(-1, 3))


def varints(x):
    x = x.astype(np.int32).ravel()
    y = ((x << 1) ^ (x >> 31)).astype(np.uint32)
    chunks = y[:, None] >> np.arange(0, 32, 7, dtype="u4")
    use = np.ones(chunks.shape, dtype=bool)
    use[:, 1:] = chunks[:, 1:] != 0
    return (
        ((chunks & 127) + np.where(chunks >= 128, 128, 0)).astype("u1")[use].tobytes()
    )


def interleave(x):
    x = x.astype("u8") & 0x1FFFFF
    x = (x | x << 32) & 0x1F00000000FFFF
    x = (x | x << 16) & 0x1F0000FF0000FF
    x = (x | x << 8) & 0x100F00F00F00F00F
    x = (x | x << 4) & 0x10C30C30C30C30C3
    return (x | x << 2) & 0x1249249249249249


def pack(v, a, scale):
    xyz = np.rint(v * scale).astype("i4")
    x, y, z = xyz.T - xyz.min(0)[:, None]
    order = np.argsort(
        interleave(x) + 2 * interleave(y) + 4 * interleave(z), kind="stable"
    )
    xyz = xyz[order]
    remap = np.empty(len(order), dtype="i4")
    remap[order] = np.arange(len(order))
    a = np.sort(remap[a], axis=1)
    a = a[np.lexsort((a[:, 2], a[:, 1], a[:, 0]))]
    # Triangle order and winding are immaterial (two-sided cartographic shading).
    coords = np.diff(xyz, axis=0, prepend=np.zeros((1, 3), dtype="i4"))
    stream = struct.pack("<4sIII", b"TCIV", len(xyz), len(a), scale) + varints(coords)
    stream += (
        varints(np.diff(a[:, 0], prepend=0))
        + varints(a[:, 1] - a[:, 0])
        + varints(a[:, 2] - a[:, 1])
    )
    return gzip.compress(stream, compresslevel=7, mtime=0), len(a)


def unpack_mesh(data, expected_scale):
    # Inverse of pack for stitched terrain and navigation. No resampling.
    raw = gzip.decompress(data)
    magic, n, count, scale = struct.unpack_from("<4sIII", raw)
    if magic != b"TCIV" or scale != expected_scale:
        raise ValueError("Expected a TCIV mesh with matching quantisation")
    stream = np.frombuffer(raw, "u1", offset=16)
    ends = np.flatnonzero(stream < 128)
    starts = np.r_[0, ends[:-1] + 1]
    if len(ends) != (n + count) * 3 or (ends - starts).max() > 4:
        raise ValueError("Invalid terrain deltas")
    shifts = np.arange(stream.size) - np.repeat(starts, ends - starts + 1)
    values = np.add.reduceat((stream & 127).astype("i8") << (7 * shifts), starts)
    values = ((values >> 1) ^ -(values & 1)).astype("i4")
    v = np.cumsum(values[: n * 3].reshape(-1, 3), axis=0).astype("f4") / scale
    a = values[n * 3 :].reshape(3, count).T
    a[:, 0] = np.cumsum(a[:, 0])
    # TCIV stores two-sided triangles in sorted order. Recover upward winding
    # so meshoptimizer sees shared edges before locking the open borders.
    a = np.cumsum(a, axis=1).astype("i4")
    p, q, r = v[a[:, 0], :2], v[a[:, 1], :2], v[a[:, 2], :2]
    reverse = (q[:, 0] - p[:, 0]) * (r[:, 1] - p[:, 1]) < (q[:, 1] - p[:, 1]) * (
        r[:, 0] - p[:, 0]
    )
    a[reverse] = a[reverse, ::-1]
    return v, a


def unpack_land(data):
    return unpack_mesh(data, 32)


def context_instances(raw):
    """Use large visible components only. Keep the native placements and colours."""
    import meshoptimizer as mo

    magic, groups, _, _ = struct.unpack_from("<4sIII", raw)
    if magic != b"TCI3":
        raise ValueError("Expected TCI3 models")
    out = bytearray(16)
    batches = vertices = faces = 0
    pos = 16
    for _ in range(groups):
        tag, n, f, copies = struct.unpack_from("<4I", raw, pos)
        pos += 16
        v = np.frombuffer(raw, "<f4", n * 3, pos).reshape(-1, 3)
        pos += 12 * n
        uv = np.frombuffer(raw, "<u4", n, pos)
        pos += 4 * n
        mat = np.frombuffer(raw, "<f4", copies * 9, pos).reshape(-1, 9)
        pos += 36 * copies
        a = np.frombuffer(raw, "<u2", f * 3, pos).reshape(-1, 3)
        pos += (f * 6 + 3) & ~3
        ext = np.sort(np.ptp(v, axis=0))
        # Assess world size separately for small and large placements of the same object.
        keep = (mat[:, 7] * ext[2] >= 4.0) & (mat[:, 7] ** 2 * ext[2] * ext[1] >= 17)
        if not keep.any():
            continue
        mat = mat[keep]
        scale = np.median(mat[:, 7])
        # Varying UVs on the same positions shouldn't stop a distant edge collapse.
        _, ix, inv = np.unique(
            np.rint(v * 1000).astype("i4").view("V12").ravel(),
            return_index=True,
            return_inverse=True,
        )
        xyz = v[ix]
        geom = inv.ravel()[a]
        tile = np.sort(geom, axis=1)
        geom = geom[(tile[:, 0] != tile[:, 1]) & (tile[:, 1] != tile[:, 2])]
        if not len(geom):
            continue
        cells = np.ascontiguousarray(geom.ravel(), dtype="u4")
        buf = np.empty_like(cells)
        size = mo.simplify(
            buf,
            cells,
            xyz,
            target_index_count=6,
            target_error=0.72 / scale,
            options=mo.SIMPLIFY_ERROR_ABSOLUTE | mo.SIMPLIFY_PRUNE,
        )
        if not size:
            continue
        ids, remap = np.unique(buf[:size], return_inverse=True)
        ref = ix[ids]
        out.extend(struct.pack("<4I", tag, len(ref), size // 3, len(mat)))
        out.extend(v[ref].tobytes())
        out.extend(uv[ref].tobytes())
        out.extend(mat.tobytes())
        out.extend(remap.astype("<u2").tobytes())
        if len(out) % 4:
            out.extend(b"\0\0")
        batches += 1
        vertices += len(ref) * len(mat)
        faces += size // 3 * len(mat)
    if not batches or pos != len(raw):
        raise ValueError("Invalid TCI3 blocks")
    struct.pack_into("<4sIII", out, 0, b"TCI3", batches, vertices, faces)
    return bytes(out), faces


def make_overviews(root):
    for path in sorted(root.glob("*.scene.bin")):
        slug = path.name.split(".")[0]
        raw, faces = context_instances(gzip.decompress(path.read_bytes()))
        data = gzip.compress(raw, compresslevel=7, mtime=0)
        (root / (slug + ".blocks.bin")).write_bytes(data)
        print(slug, "blocks", faces, len(data))
        ground = root / (slug + ".land.bin")
        if ground.exists():
            v, a = unpack_land(ground.read_bytes())
            v, a = compact(v, a, 1.1, 34000, True)
            data, faces = pack(v, a, 16)
            (root / (slug + ".base.bin")).write_bytes(data)
            print(slug, "base", faces, len(data))


if __name__ == "__main__":
    make_overviews(Path(__file__).resolve().parents[1] / "source/map/atlas")
