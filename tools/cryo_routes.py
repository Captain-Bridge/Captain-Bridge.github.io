"""Hub routes and adjacent-sector passages for Cryo Archive (game coordinates)."""

from dataclasses import dataclass
from itertools import combinations
from math import dist

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree


CONTROL = 23
RING = (20, 21, 22, 26, 25, 24)
NEIGHBOURS = {tuple(sorted(pair)) for pair in zip(RING, RING[1:] + RING[:1])}


def contains(points, poi):
    """Same convex prisms and height test as routeVia in the viewer."""
    x, y, z = points.T
    inside = np.zeros(len(points), dtype=bool)
    for region in poi["regions"]:
        low, high = region["z"]
        mask = (low <= z) & (z <= high)
        outline = region["outline"]
        for (a, b), (c, d) in zip(outline, outline[1:] + outline[:1]):
            mask &= (c - a) * (y - b) >= (d - b) * (x - a)
        inside |= mask
    return inside


def landings(graph, pois):
    # The Biostock label is on a detached prop. Keep both directions and
    # all alternatives anchored to the same nearby floor inside each sector.
    hub = graph.snap(pois[CONTROL]["xyz"])
    connected = graph.component == graph.component[hub]
    result = {}
    for key, poi in pois.items():
        p = poi["xyz"]
        delta = graph.c - p
        ids = np.flatnonzero(connected & (np.abs(delta[:, 2]) < 2)
                             & (np.linalg.norm(delta, axis=1) < 10))
        ids = ids[contains(graph.c[ids], poi)]
        if not len(ids):
            raise ValueError(f"No connected landing at {key}")
        result[key] = ids[np.linalg.norm(delta[ids] * [1, 1, 1.4], axis=1).argmin()]
    return result


def passages(tree, access):
    # The static floor continues beside each pillar at y=13.5, but there
    # is no navigation edge. Keep these as explicit, unverified steps.
    upper = []
    sides = {}
    for sign, pair in [(1, (20, 21)), (-1, (24, 25))]:
        approach = [62.27, 13.47, 11.4] if sign > 0 else [-61.93, 13.67, 11.4]
        error, (inner, outer) = tree.query([approach, [sign * 64.4, 13.5, 11.4]])
        if max(error) > .2:
            raise ValueError("Recheck the upper Control corridor")
        upper.append((inner, outer, dict(type="passage")))
        # Match each actual ladder and its two walkable landings separately.
        ladder = next(p for p in access["ladders"]
                      if dist(p, [sign * 131, 103.6, -.77, 11.24]) < .2)
        x, y, low, high = ladder
        error, (bottom, top) = tree.query([[x, y, low], [x, y, high]])
        if max(error) > 1.7:
            raise ValueError("Recheck the side passage ladder")
        sides[pair] = [(bottom, top, dict(type="ladder", at=ladder))]
    return upper, sides


def intersections(start, end, gate, span):
    """Intersect a segment with the finite door opening in its own frame."""
    origin = np.asarray(gate[:3])
    dx, dy = span
    half = np.hypot(dx, dy)
    tangent = np.array([dx, dy, 0]) / half
    normal = np.array([dy, -dx, 0]) / half
    # First discard segments wholly on the same side of the door plane.
    left = (start - origin) @ normal
    right = (end - origin) @ normal
    idx = np.flatnonzero((left < 0) != (right < 0))
    fraction = left[idx] / (left[idx] - right[idx])
    hit = start[idx] + (end[idx] - start[idx]) * fraction[:, None] - origin
    # Exclude the jambs, parallel corridors and passages on other floors.
    ok = (np.abs(hit @ tangent - half) < half - .1) & (np.abs(hit[:, 2] - .35) < .8)
    return idx[ok], fraction[ok]


def gate_costs(graph, doors):
    levels = np.zeros(len(graph.i), dtype="u1")
    tree = cKDTree(graph.c)
    for gate, span in doors:
        # Limit the segment test to a neighbourhood of the actual doorway.
        faces = np.zeros(graph.n, dtype=bool)
        faces[tree.query_ball_point(gate[:3], 12)] = True
        ids = np.flatnonzero(faces[graph.i] | faces[graph.j])
        cross, _ = intersections(graph.c[graph.i[ids]], graph.c[graph.j[ids]], gate, span)
        levels[ids[cross]] = np.maximum(levels[ids[cross]], gate[3])
    return levels


def gate_stops(line, doors):
    # Recheck actual smoothed segments. Proximity to a nearby reader alone
    # must never raise the route's clearance or interrupt a walkthrough.
    s = np.r_[0, np.linalg.norm(np.diff(line, axis=0), axis=1).cumsum()]
    hits = []
    for gate, span in doors:
        indices, fractions = intersections(line[:-1], line[1:], gate, span)
        for i, t in zip(indices, fractions):
            hits.append((s[i] + (s[i + 1] - s[i]) * t, gate))
    if not hits:
        return [line], []

    def at(t):
        return [np.interp(t, s, axis) for axis in line.T]

    parts, links = [], []
    start = 0
    for position, gate in sorted(hits):
        if position - start < .65 or s[-1] - position < .65:
            raise ValueError(f"Recheck the approach to {gate}")
        stop = position - .6
        parts.append(np.vstack([at(start), line[(s > start) & (s < stop)], at(stop)]))
        links.append(dict(type="gate", at=gate))
        start = position + .6
    parts.append(np.vstack([at(start), line[s > start]]))
    return parts, links


def approaches(graph, sector):
    """Alternative entrances, selected by cross sections of the Control hall.

    No synthetic waypoints: temporarily exclude competing branches at the
    split and search the original shared edges all the way to the landing.
    """
    x, y, z = graph.c.T
    if sector in (21, 25):
        # Steerage and Revival have a second corridor on the opposite side
        # of the pillar. The tier 2 branch needs no pillar transfer at all.
        side = x if sector == 21 else -x
        yield "pillar", 0, True, None
        yield "hall2", 2, False, None
        yield "hall3", 3, True, (side > 47) & (side < 51) & (y < 22) & (z > 9)
    elif sector in (20, 24):
        split = (y > 23) & (y < 31)
        side = x if sector == 20 else -x
        yield "flank", 0, False, split & (side < 10)
        yield "middle", 0, False, split & (np.abs(x) > 12)
    else:
        split = (y < -23) & (y > -31)
        yield "flank", 0, False, split & (x < 10)
        yield "middle", 2, False, split & (np.abs(x) > 10)
        if sector == 26:
            yield "opposite", 0, False, split & (x > -10)


def join_spokes(first, second):
    # Both traces end at the same Control landing. Turn at their first
    # shared face instead of following the common tail out and back.
    positions = {face: j for j, face in enumerate(second)}
    i = next(i for i, face in enumerate(first) if face in positions)
    j = positions[first[i]]
    return np.r_[first[:i], second[:j + 1][::-1]]


@dataclass
class Route:
    length: float
    path: np.ndarray
    parts: list
    links: list
    branch: str

    @property
    def tier(self):
        return max((p["at"][3] for p in self.links if p["type"] == "gate"), default=0)

    @property
    def unverified(self):
        return any(p["type"] == "passage" for p in self.links)


def cryo_paths(graph, pois, access, encode):
    if set(pois) != {*RING, CONTROL}:
        raise ValueError("Recheck Cryo landmark IDs")
    anchors = landings(graph, pois)
    regions = {k: contains(graph.c, p) for k, p in pois.items()}
    upper, sides = passages(cKDTree(graph.c), access)
    doors = list(zip(access["gates"], access["gateSpans"], strict=True))
    tiers = gate_costs(graph, doors)
    direct = np.linalg.norm(graph.c[graph.i] - graph.c[graph.j], axis=1)

    def find(a, b, branch, level=4, pillar=True, blocked=None, through=None):
        shortcut = branch == "shortcut"
        other = [v for k, v in regions.items() if k not in (a, b, CONTROL)]
        allowed = ~np.logical_or.reduce(other)
        if shortcut:
            allowed &= ~regions[CONTROL]
            links = sides.get((a, b), [])
        else:
            # The Revival access hall crosses an unlabelled strip between
            # triggers. Permit that strip while excluding all other wings.
            if CONTROL not in (a, b):
                x, y, z = graph.c.T
                hall = (x > -88) & (x < -48) & (y > -26) & (y < 10) & (z > 9) & (z < 13)
                allowed &= regions[a] | regions[b] | regions[CONTROL] | hall
            links = upper if pillar else []
        if blocked is not None:
            allowed &= ~blocked
        keep = allowed[graph.i] & allowed[graph.j] & (tiers <= level)
        i, j = graph.i[keep], graph.j[keep]
        transitions = {(u, v): link for u, v, link in links if allowed[u] and allowed[v]}
        candidates = [] if through is None else [through]
        for weights in (graph.cost, direct):
            matrix = csr_matrix((weights[keep], (i, j)), shape=graph.graph.shape)
            if transitions:
                u, v = np.array(list(transitions)).T
                costs = np.linalg.norm(graph.c[u] - graph.c[v], axis=1)
                matrix += csr_matrix((costs, (u, v)), shape=matrix.shape)
            _, pred = dijkstra(matrix, directed=False, indices=anchors[a], return_predecessors=True)
            path = graph.corridor(pred, anchors[b])
            if path[0] == anchors[a]:
                candidates.append(path)

        best = None
        for path in candidates:
            parts, steps = [], []
            start = 0
            for pos, (u, v) in enumerate(zip(path, path[1:]), 1):
                link = transitions.get((u, v)) or transitions.get((v, u))
                if link:
                    parts.append(graph.line(path[start:pos]))
                    steps.append(link)
                    start = pos
            parts.append(graph.line(path[start:]))
            points = np.vstack(parts)
            via = {k for k, p in pois.items() if k not in (a, b) and contains(points, p).any()}
            if via != (set() if shortcut else {CONTROL} - {a, b}):
                continue
            # Preserve the order of all real door crossings and transfers.
            walk, actions = [], []
            for index, line in enumerate(parts):
                legs, gates = gate_stops(line, doors)
                walk.extend(legs)
                actions.extend(gates)
                if index < len(steps):
                    actions.append(steps[index])
            length = np.linalg.norm(np.diff(np.vstack(walk), axis=0), axis=1).sum()
            candidate = Route(length, path, walk, actions, branch)
            if candidate.tier <= level and (best is None or length < best.length):
                best = candidate
        return best

    spokes = {}
    for k in RING:
        pair = tuple(sorted((k, CONTROL)))
        options = []
        for spec in approaches(graph, k):
            route = find(*pair, *spec)
            if not route or route.tier != spec[1]:
                raise ValueError(f"Recheck Control approach {k} / {spec[0]}")
            options.append(route)
        spokes[pair] = sorted(options, key=lambda r: r.length)

    def inward(k, level, pillar):
        choices = spokes[tuple(sorted((k, CONTROL)))]
        for r in choices:
            if r.tier <= level and (pillar or not r.unverified):
                return r.path if k < CONTROL else r.path[::-1]
        return None

    def connecting(a, b):
        # Compare actual lengths again after smoothing. A lower-clearance
        # corridor can be shorter than the unrestricted graph's first pick.
        choices = []
        for level, pillar in [(4, True), (0, True), (2, False)]:
            first, second = inward(a, level, pillar), inward(b, level, pillar)
            through = None if first is None or second is None else join_spokes(first, second)
            candidate = find(a, b, "main", level, pillar, through=through)
            if candidate:
                choices.append(candidate)
        if not any(r.tier == 0 for r in choices):
            raise ValueError(f"Recheck the ungated route for {a}-{b}")
        options = []
        for r in sorted(choices, key=lambda c: c.length):
            if any(p.tier <= r.tier and p.unverified <= r.unverified for p in options):
                continue
            if options:
                r.branch = "bypass" if not r.tier else "hall2"
            options.append(r)
        if (a, b) in NEIGHBOURS:
            alt = find(a, b, "shortcut")
            if alt and alt.length < options[0].length:
                options.insert(1, alt)
        return options

    paths, plans = {}, {}
    for a, b in combinations(sorted(pois), 2):
        key = f"{a}-{b}"
        options = spokes.get((a, b)) or connecting(a, b)
        paths[key] = [[encode(part) for part in r.parts] for r in options]
        plans[key] = [dict(kind="shortcut" if r.branch == "shortcut" else "control",
                           branch=r.branch, links=r.links) for r in options]
    return paths, plans
