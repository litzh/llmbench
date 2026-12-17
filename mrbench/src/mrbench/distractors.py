"""Edits on an oriented polycube. Candidate labels describe the actual edit."""

from itertools import permutations

from .geometry import (
    adjacency,
    canonical_key,
    evaluate_alignment,
    is_strictly_chiral,
    is_tree,
    mirror_pts_x,
)
from .voxlang import DIRS, parse_voxlang


def add(p, d):
    return tuple(x + y for x, y in zip(p, d, strict=True))


def shift(p, a, b):
    return tuple(x + y - z for x, y, z in zip(p, b, a, strict=True))


def edits(base, kind, rng):
    """Every candidate preserves the count and order of the source voxels."""
    pts = base.pts
    if kind == "mirror":
        yield mirror_pts_x(pts)
        return

    graph = adjacency(pts)
    indices = list(range(len(pts)))
    directions = list(DIRS.values())
    rng.shuffle(indices)
    rng.shuffle(directions)
    if kind == "endpoint":
        for i in indices:
            if len(graph[pts[i]]) == 1:
                for d in directions:
                    trial = pts.copy()
                    trial[i] = add(graph[pts[i]][0], d)
                    yield trial
    elif kind == "bend":
        # Redirect an interior link together with its entire downstream subtree.
        for i in indices:
            if not i or len(graph[pts[i]]) < 2:
                continue
            parent = next(p for p in graph[pts[i]] if p in pts[:i])
            downstream = {pts[i]}
            for p in pts[i + 1 :]:
                if downstream.intersection(graph[p]):
                    downstream.add(p)
            for d in directions:
                end = add(parent, d)
                yield [shift(p, pts[i], end) if p in downstream else p for p in pts]
    elif kind == "length" and all(len(n) < 3 for n in graph.values()):
        steps = [(s["dir"], s["len"]) for s in base.segments]
        pairs = list(permutations(range(len(steps)), 2))
        rng.shuffle(pairs)
        for src, dst in pairs:
            if steps[src][1] < 2:
                continue
            script = ["START"] + [
                f"{d} {n + (k == dst) - (k == src)}" for k, (d, n) in enumerate(steps)
            ]
            result = parse_voxlang("\n".join(script))
            if not result.error:
                yield result.pts
    elif kind == "branch":
        for i in indices:
            joint = pts[i]
            if len(graph[joint]) < 3:
                continue
            for root, other in permutations(graph[joint], 2):
                if len(graph[other]) != 2:
                    continue
                side = {root}
                queue = [root]
                while queue:
                    for nb in graph[queue.pop()]:
                        if nb != joint and nb not in side:
                            queue.append(nb)
                            side.add(nb)
                yield [shift(p, joint, other) if p in side else p for p in pts]


def alternatives(poly, kinds, count, rng):
    """Choose distinct, nonplanar, connected alternatives. Return None to resample."""
    if count == 0:
        return []
    other = mirror_pts_x(poly.pts)
    banned = {canonical_key(poly.pts), canonical_key(other)}
    result = []
    order = [k for k in kinds if k != "mirror"]
    rng.shuffle(order)
    if "mirror" in kinds and count > 1:
        order.insert(0, "mirror")
    elif "mirror" in kinds:
        order.insert(rng.randrange(len(order) + 1), "mirror")
    for kind in order:
        if kind == "mirror":
            chosen = other
        else:
            pool = []
            for edit in ["endpoint", "bend", "length", "branch"] if kind == "similar" else [kind]:
                for pts in edits(poly, edit, rng):
                    if len(pts) != len(poly.pts) or not is_tree(pts):
                        continue
                    key = canonical_key(pts)
                    if key in banned or not is_strictly_chiral(pts):
                        continue
                    pool.append(pts)
                    if kind != "similar" or len(pool) >= 8:
                        break
                if pool and kind != "similar" or len(pool) >= 8:
                    break
            if not pool:
                continue
            chosen = (
                max(pool, key=lambda pts: evaluate_alignment(poly.pts, pts).iou)
                if kind == "similar"
                else pool[0]
            )
            banned.add(canonical_key(chosen))
        result.append((kind, chosen))
        if len(result) == count:
            return result
    return None
