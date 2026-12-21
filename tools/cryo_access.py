"""Cryo Archive navigation landmarks, from the offline B1A7 and A7F1 exports."""

from collections import defaultdict
from math import dist

import numpy as np
from scipy.spatial.transform import Rotation


# Door interaction scripts use 0x85D65D80 + tier in table 80A5A9E7.
# Exclude scanners, readers and doors without the open interaction.
GATES = {
    0x80B38A9C: 4, 0x80B38AAF: 3, 0x80B38AB1: 2, 0x80B38ABC: 2,
    0x80B38ABE: 1, 0x80B38ADD: 2, 0x80B38B52: 3, 0x80B38B54: 3,
}
RUNGS = {0x80A82CAD, 0x80A82CB5, 0x80B183F7, 0x80B183FF}
# Model-local centre lines. The 1.5 m hollow duct sections have a common
# socket 0.625 m above the local origin. Elbows and tees turn at y = -1.
STRAIGHT = {
    0x80A83969: .25, 0x80B17534: .25, 0x80A83940: .5,
    0x80B12B44: .5, 0x80B144A7: .5, 0x80B19682: .5,
    0x80B124DC: 1, 0x80B142CE: 1, 0x80A839A4: 2, 0x80B142C6: 2,
    0x80A839AC: 4, 0x80B19272: 4,
}
TURNS = {
    0x80A83948: [(1, 0)], 0x80A83958: [(-1, 0)],
    0x80A83950: [(-1, 0), (1, 0)],
    0x80B18FEB: [(-1, 0), (1, 0)],
    0x80B12EC8: [(0, 1)], 0x80B1752C: [(0, 1)],
}


def duct_lines(edges):
    # Collapse degree-two runs, retaining every bend and every junction.
    # Never join nearby parallel ducts or infer a through path across a gap.
    adjacent = defaultdict(set)
    # Adjacent couplings overlap by up to 25 cm. Split at their actual
    # sockets so the overlap is included just once.
    axes = defaultdict(set)
    for p in {p for edge in edges for p in edge}:
        for i in range(3):
            axes[i, p[:i] + p[i + 1:]].add(p)
    for a, b in edges:
        a, b = sorted((a, b))
        change = [i for i in range(3) if a[i] != b[i]]
        vertices = [a, b]
        if len(change) == 1:
            i = change[0]
            vertices = sorted(p for p in axes[i, a[:i] + a[i + 1:]] if a <= p <= b)
        for u, v in zip(vertices, vertices[1:]):
            if u != v:
                adjacent[u].add(v)
                adjacent[v].add(u)
    lines = []
    for start in sorted(adjacent):
        if len(adjacent[start]) == 2:
            continue
        for nxt in sorted(adjacent[start]):
            path = [start, nxt]
            while len(adjacent[path[-1]]) == 2:
                prev, cur = path[-2:]
                path.append(next(p for p in adjacent[cur] if p != prev))
            if path[-1] <= start or sum(map(dist, path, path[1:])) < 2.5:
                continue
            lines.append([path[0]])
            for a, b, c in zip(path, path[1:], path[2:]):
                if dist(a, b) + dist(b, c) - dist(a, c) > .02:
                    lines[-1].append(b)
            lines[-1].append(path[-1])
    return lines


def cryo_faces(vertices, polygons):
    # A964 stores convex polygons. A fan at the first vertex can flatten
    # boundary edges of the same polygon into a zero-area triangle, severing
    # the neighbouring door. Keep every original corner and boundary edge.
    xyz = np.rint(vertices * 5).astype("i8")
    sizes = (polygons >= 0).sum(axis=1)
    triangles = []
    for n in range(3, 7):
        original = polygons[sizes == n, :n]
        faces = original.copy()
        best = np.full(len(faces), np.inf)
        for pivot in range(n):
            # Corners can be at different heights on a ramp. Keep the first
            # valid fan up to 45 degrees, otherwise use the gentlest available
            # maximum slope. This avoids near-vertical slivers across stairs.
            fan = np.roll(original, pivot, axis=1)
            legs = xyz[fan[:, 1:]] - xyz[fan[:, :1]]
            x, y, z = np.cross(legs[:, :-1], legs[:, 1:]).transpose(2, 0, 1)
            grade = np.where(z > 0, (x*x + y*y) / np.maximum(z*z, 1), np.inf).max(axis=1)
            use = (grade < best) & (best > 1)
            faces[use], best[use] = fan[use], grade[use]
        triangles.extend(faces[:, [0, j - 1, j]] for j in range(2, n))
    return np.concatenate(triangles)


def extract_access(entities, instances, vertices, read):
    batteries, gates = set(), {}
    for tag, offset, entity, pos in entities:
        xyz = tuple(round(float(x), 2) for x in pos)
        if entity == 0x80A602D5:  # 拾取 / 电池, not the battery receptacle
            batteries.add(xyz)
        elif entity in GATES:
            # B1A7 places the interaction origin at the jamb. Local +Y
            # points along the opening, not along the direction of travel.
            q = np.frombuffer(read(tag), "<f4", 4, offset)
            half = 2 if entity in (0x80B38ADD, 0x80B38AAF) else 1
            span = Rotation.from_quat(q).apply([0, half, 0])
            gates[(*xyz, GATES[entity])] = [round(float(v), 3) for v in span[:2]]
    columns = defaultdict(list)
    edges = []
    for scene, _, model, transforms, boxes in instances:
        if scene == 0x80B29978:
            continue
        if model in RUNGS:
            for b in boxes:
                xy = tuple(round(float(a), 1) for a in (b[:2] + b[4:6]) / 2)
                columns[xy].append((float(b[2]), float(b[6])))
        elif model in STRAIGHT or model in TURNS:
            local = [(0, 0, .625), (0, -STRAIGHT.get(model, 1), .625)]
            local.extend((x, -1, z + .625) for x, z in TURNS.get(model, []))
            for t in transforms:
                world = Rotation.from_quat(t[:4]).apply(local) * t[7] + t[4:7]
                ports = list(map(tuple, (np.rint(world * 40) / 40).tolist()))
                edges.extend((ports[1], p) for p in ports[:1] + ports[2:])
    ladders = []
    for xy, pieces in sorted(columns.items()):
        last = None
        for lo, hi in sorted(pieces):
            if last is None or lo > last + .08:
                ladders.append([*xy, round(lo, 2), round(hi, 2)])
                last = hi
            else:
                last = max(last, hi)
                ladders[-1][-1] = round(last, 2)
    # The scene includes three copies of a duct beyond the playable bounds.
    # The bottom of a shaft can extend below the lowest walkable floor.
    minimum, maximum = np.floor(vertices.min(0)), np.ceil(vertices.max(0))
    ducts = [line for line in duct_lines(edges)
             if np.all(line >= minimum) and np.all(line <= maximum)]
    return dict(batteries=sorted(batteries), gates=sorted(gates),
                gateSpans=[gates[key] for key in sorted(gates)],
                ladders=ladders, ducts=ducts)
