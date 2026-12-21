"""Build landmark routes from the same TCIV triangles as the web viewer.

Run python -B tools/atlas_routes.py after updating the atlas. Only shared
edges are traversable; disconnected components are never joined as walkable.
"""

import gzip
import json
from itertools import combinations
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

from atlas_mesh import unpack_mesh
from cryo_routes import cryo_paths


def length(points):
    return np.linalg.norm(np.diff(points, axis=0), axis=1)


class Network:
    def __init__(self, v, f):
        self.v = v.astype("f8")
        p, q, r = self.v[f].transpose(1, 0, 2)
        area = (
            np.abs(
                (q[:, 0] - p[:, 0]) * (r[:, 1] - p[:, 1])
                - (q[:, 1] - p[:, 1]) * (r[:, 0] - p[:, 0])
            )
            * 0.5
        )
        self.f = np.sort(f[area > 0.0001], axis=1)
        self.c = self.v[self.f].mean(axis=1)
        self.n = len(self.c)
        # TCIV vertex indices in a face are sorted. A shared corner does
        # not make a portal. Reject non-manifold edges rather than guessing.
        edges = self.f[:, [[0, 1], [0, 2], [1, 2]]].reshape(-1, 2)
        key = edges[:, 0].astype("i8") * len(v) + edges[:, 1]
        ids = np.argsort(key)
        k = key[ids]
        at = np.flatnonzero(k[1:] == k[:-1])
        at = at[(k[np.maximum(0, at - 1)] != k[at]) | (at == 0)]
        at = at[(k[np.minimum(len(k) - 1, at + 2)] != k[at]) | (at + 2 == len(k))]
        self.i = ids[at] // 3
        self.j = ids[at + 1] // 3
        portals = edges[ids[at]]
        self.portal = csr_matrix(
            (np.arange(len(portals)) + 1, (self.i, self.j)), shape=(self.n, self.n)
        )
        self.portal += self.portal.T
        self.edges = portals
        mid = self.v[portals].mean(axis=1)
        self.cost = np.linalg.norm(self.c[self.i] - mid, axis=1) + np.linalg.norm(
            self.c[self.j] - mid, axis=1
        )
        self.graph = self.matrix(self.cost)
        _, self.component = connected_components(self.graph, directed=False)
        self.size = np.bincount(self.component, weights=area[area > 0.0001])
        self.boundaries = {}
        self.crossings = {}

    def matrix(self, weights):
        return csr_matrix((weights, (self.i, self.j)), shape=(self.n, self.n))

    def snap(self, p):
        # Prefer a broad landing over a tiny prop at the same height. A remote
        # corridor cannot replace the actual entrance of a detached landmark.
        dist = np.linalg.norm((self.c - p) * [1, 1, 1.4], axis=1)
        candidates = np.flatnonzero(dist < dist.min() + 4.5)
        sizes = self.size[self.component[candidates]]
        score = dist[candidates] + np.maximum(0, 4.6 - np.log10(np.maximum(sizes, 1)))
        return int(candidates[np.argmin(score)])

    def closest(self, a, b):
        # Locate the nearest pair of real surface samples, but never convert
        # that interval into a graph edge. It is an explicit break in the UI.
        ca, cb = int(self.component[a]), int(self.component[b])
        if (ca, cb) in self.crossings:
            return self.crossings[ca, cb]
        for k in (ca, cb):
            if k not in self.boundaries:
                ids = np.flatnonzero(self.component == k)
                self.boundaries[k] = ids, cKDTree(self.c[ids])
        aa, ta = self.boundaries[ca]
        bb, tb = self.boundaries[cb]
        if len(aa) > len(bb):
            y, x = self.closest(b, a)
            return x, y
        d, near = tb.query(self.c[aa])
        h = d.argmin()
        x, y = int(aa[h]), int(bb[near[h]])
        self.crossings[ca, cb] = (x, y)
        self.crossings[cb, ca] = (y, x)
        return x, y

    def corridor(self, pred, target):
        path = [target]
        while pred[path[-1]] >= 0:
            path.append(int(pred[path[-1]]))
        return np.array(path[::-1], dtype="i4")

    def line(self, path):
        # Start and end inside the requested triangles. Each interior point
        # stays on its shared edge, so every leg lies in a single convex face.
        if len(path) == 1:
            return self.c[path]
        ids = np.asarray(self.portal[path[:-1], path[1:]]).ravel() - 1
        if (ids < 0).any():
            raise ValueError("Non-adjacent triangles in route")
        u, v = self.v[self.edges[ids]].transpose(1, 0, 2)
        axis = v - u
        width = np.linalg.norm(axis, axis=1)
        axis /= width[:, None]
        inset = np.minimum(width * 0.19, 0.16)
        points = np.vstack([self.c[path[0]], (u + v) / 2, self.c[path[-1]]])
        # Unfold adjacent faces about their common edge. Alternate even and
        # odd portals to shorten zigzags without ever cutting through a wall.
        for _ in range(6):
            for k in (0, 1):
                t = slice(k, None, 2)
                p = points[:-2][t] - u[t]
                q = points[2:][t] - u[t]
                x = np.einsum("ij,ij->i", p, axis[t])
                y = np.einsum("ij,ij->i", q, axis[t])
                dp = np.linalg.norm(p - axis[t] * x[:, None], axis=1)
                dq = np.linalg.norm(q - axis[t] * y[:, None], axis=1)
                offset = np.clip(
                    (x * dq + y * dp) / np.maximum(dp + dq, 1e-8),
                    inset[t],
                    width[t] - inset[t],
                )
                points[1:-1][t] = u[t] + offset[:, None] * axis[t]
        return points


def distinct(path, others):
    if length(path).sum() > length(others[0]).sum() * 1.8:
        return False
    for prev in others:
        d, _ = cKDTree(prev).query(path)
        if np.sum(length(path)[d[1:] > 4]) < min(36, 0.16 * length(path).sum()):
            return False
    return True


def encode(line):
    # Delta cm, relative to the previous point in this continuous section.
    coords = np.rint(line * 100).astype("i4")
    return (
        np.diff(coords, axis=0, prepend=np.zeros((1, 3), dtype="i4")).ravel().tolist()
    )


def landmark_paths(graph, pois, ids):
    faces = [graph.snap(p["xyz"]) for p in pois]
    # The second cost function prefers less vertical travel when feasible.
    depth = np.abs(graph.c[graph.i, 2] - graph.c[graph.j, 2])

    def paths(weights):
        return dijkstra(
            graph.matrix(weights),
            directed=False,
            indices=faces,
            return_predecessors=True,
        )[1]

    primary = paths(graph.cost)
    gentle = paths(graph.cost + 4 * depth)
    routes = {}
    for ia, ib in combinations(range(len(faces)), 2):
        a, b = faces[ia], faces[ib]
        key = str(ids[ia]) + "-" + str(ids[ib])
        options = routes[key] = []
        if graph.component[a] != graph.component[b]:
            x, y = graph.closest(a, b)
            first = graph.line(graph.corridor(primary[ia], x))
            last = graph.line(graph.corridor(primary[ib], y)[::-1])
            options.append([encode(first), encode(last)])
            continue
        corridor = graph.corridor(primary[ia], b)
        lines = [graph.line(corridor)]
        # Discourage reuse of the same local corridor for a second itinerary.
        used = np.zeros(graph.n, dtype=bool)
        used[corridor] = True
        for _ in range(4):
            adjacent = used[graph.i] | used[graph.j]
            used[graph.i[adjacent]] = True
            used[graph.j[adjacent]] = True
        _, pred = dijkstra(
            graph.matrix(graph.cost * (1 + 3 * adjacent)),
            directed=False,
            indices=a,
            return_predecessors=True,
        )
        for trace in [gentle[ia], pred]:
            line = graph.line(graph.corridor(trace, b))
            if distinct(line, lines):
                lines.append(line)
        lines.sort(key=lambda l: length(l).sum())
        options.extend([[encode(line)] for line in lines])
    return routes


def atlas_routes(zone, root):
    slug = zone["slug"]
    cryo = slug == "cryo-archive"
    mesh = unpack_mesh((root / (slug + ".nav.bin")).read_bytes(), 5)
    graph = Network(*mesh)
    pois = [p for p in zone["points"] if p["kind"] == "poi"]
    ids = [int(p["source"].split("/")[1]) for p in pois]
    payload = dict(build=zone.get("build"), ids=ids)
    if cryo:
        routes, payload["plans"] = cryo_paths(graph, dict(zip(ids, pois)), zone["access"], encode)
    else:
        routes = landmark_paths(graph, pois, ids)
    payload["paths"] = routes
    gaps = sum(all(len(parts) > 1 for parts in options) for options in routes.values())
    data = json.dumps(payload, separators=(",", ":")).encode()
    dest = root / (slug + ".routes.gz")
    dest.write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
    print(
        slug,
        len(routes),
        "pairs",
        gaps,
        "gaps",
        sum(map(len, routes.values())),
        "candidates",
        dest.stat().st_size,
        "bytes",
        flush=True,
    )


def make_routes(root):
    meta = json.loads((root / "zones.json").read_text(encoding="utf-8"))
    for zone in meta["zones"]:
        atlas_routes(dict(zone, build=meta["build"]), root)


if __name__ == "__main__":
    make_routes(Path(__file__).resolve().parents[1] / "source/map/atlas")
