"""Matched, chiral four-way families with a single movable terminal cube."""

import hashlib
from collections import Counter
from itertools import combinations

import numpy as np

from . import camera
from .config import LEVELS
from .distractors import edits
from .generator import balanced
from .geometry import (
    SO3_ROTATIONS,
    adjacency,
    apply_rot,
    canonical_key,
    evaluate_alignment,
    features,
    generate_chiral_polycube,
    is_asymmetric,
    is_tree,
    mirror_pts_x,
    seed_rng,
)
from .svg import visible_ratios
from .voxlang import DIRS

LIMITS = {**LEVELS, "easy": ((6, 8), (3, 5), False, 0.35), "medium": ((9, 11), (4, 5), False, 0.28)}


def shape_key(pts):
    return hashlib.sha256(repr(canonical_key(pts)).encode()).hexdigest()[:16]


def directions(points):
    return tuple(b - a for a, b in zip(*points, strict=True))


def edges(pts):
    return [(a, b) for a, nbs in adjacency(pts).items() for b in nbs if a < b]


def parallel(first, second):
    return tuple(map(abs, directions(first))) == tuple(map(abs, directions(second)))


def pair_choices(pts, same):
    return [
        (a, b)
        for a, b in combinations(edges(pts), 2)
        if not set(a).intersection(b) and parallel(a, b) == same
    ]


def turns(pts):
    return sum(
        len(nbs) == 2 and not parallel((p, nbs[0]), (p, nbs[1]))
        for p, nbs in adjacency(pts).items()
    )


def distances(pts, start):
    graph = adjacency(pts)
    d = {start: 0}
    queue = [start]
    for a in queue:
        for b in graph[a]:
            if b not in d:
                queue.append(b)
                d[b] = d[a] + 1
    return d


def encode_tree(pts, order=None):
    """Re-root a tree independently for every panel, zipping colors to placement indices."""
    graph = adjacency(pts)
    priority = {pts[i]: n for n, i in enumerate(order if order is not None else range(len(pts)))}
    letters = {delta: name for name, delta in DIRS.items()}
    script, visited = ["START"], []

    def visit(p, parent):
        visited.append(p)
        children = sorted((q for q in graph[p] if q != parent), key=priority.get)
        mark = f"p{len(visited)}"
        if len(children) > 1:
            script.append("MARK " + mark)
        for i, q in enumerate(children):
            if i:
                script.append("GOTO " + mark)
            letter = letters[directions((p, q))]
            if script[-1].startswith(letter + " "):
                script[-1] = f"{letter} {int(script[-1].split()[1]) + 1}"
            else:
                script.append(letter + " 1")
            visit(q, p)

    visit(min(pts, key=priority.get), None)
    return "\n".join(script), visited


def symmetry(pts):
    """Best overlap with a non-identity proper grid rotation and any translation."""
    best = 0
    for matrix in SO3_ROTATIONS:
        if np.trace(matrix) == 3:
            continue
        rot = apply_rot(matrix, pts)
        counts = Counter((a - x, b - y, c - z) for a, b, c in pts for x, y, z in rot)
        best = max(best, max(counts.values()))
    return best / (2 * len(pts) - best)


def family_of(pts, other):
    # XOR 1 reflects either member; XOR 2 changes the corresponding terminal cube.
    return [pts, mirror_pts_x(pts), other, mirror_pts_x(other)]


def signature(pts):
    """Graph and collinearity at every degree-two vertex, in source index order."""
    graph = adjacency(pts)
    return [
        (sorted(pts.index(q) for q in nbs), len(nbs) == 2 and parallel((p, nbs[0]), (p, nbs[1])))
        for p, nbs in graph.items()
    ]


def _candidate(seed, level, seen):
    (lo, hi), (low, high), forks, _ = LIMITS[level]
    rng = seed_rng(seed)
    n = rng.randint(lo, hi)
    try:
        poly = generate_chiral_polycube(seed, n, rng.randint(low, min(n - 1, high)), forks)
    except ValueError:
        return
    pts = poly.pts
    stats = features(pts)
    if not low <= stats["segment_count"] <= high or (
        level == "expert" and not stats["branch_count"]
    ):
        return
    if not is_asymmetric(pts) or any(shape_key(q) in seen for q in [pts, mirror_pts_x(pts)]):
        return
    if not pair_choices(pts, True) or not pair_choices(pts, False):
        return
    original = signature(pts)
    for other in edits(poly, "endpoint", rng):
        if other == pts or not is_tree(other) or signature(other) != original:
            continue
        if (
            not is_asymmetric(other)
            or not pair_choices(other, True)
            or not pair_choices(other, False)
        ):
            continue
        family = family_of(pts, other)
        keys = set(map(shape_key, family))
        if len(keys) != 4 or keys.intersection(seen):
            continue
        i = rng.randrange(4)
        target, edit = family[i], family[i ^ 2]
        return target, edit


def _cameras(family, threshold, rng, size):
    """Hold target cameras fixed even for changed geometry. All views are paired."""

    def sample(shapes):
        for _ in range(160):
            cams = camera.sample(shapes[0], rng, threshold, views=2, attempts=8)
            if not cams:
                continue
            frames = [cam["matrix"] for cam in cams]
            if all(coverage(s, frames, size) >= threshold for s in shapes):
                return frames
        return None

    frames = [sample(family), sample(family[:1]), *(sample([s]) for s in family)]
    if all(frames):
        return frames


def coverage(pts, frames, size):
    return float(np.max([visible_ratios(pts, m, size=size) for m in frames], axis=0).min())


def schedule(cfg):
    """Balance labels within each difficulty, independent of shape sampling."""
    levels = list(LEVELS) if cfg.difficulty == "mixed" else [cfg.difficulty]
    design = balanced(levels, cfg.count, seed_rng(f"{cfg.seed}/levels"))
    keys = (
        "color",
        "count",
        "adjacency",
        "distance",
        "topology",
        "direction",
        "rotation",
        "chirality",
        "discrimination",
    )
    binary = {"adjacency", "direction", "rotation", "chirality"}
    # Randomized Latin squares keep a four-shape mixed screen balanced as well
    # as every full block within a single difficulty.
    rows = [{} for _ in design]
    for key in keys:
        rng = seed_rng(f"{cfg.seed}/labels/{key}")
        width = 2 if key in binary else 4
        for start in range(0, len(design), width * len(levels)):
            offset = balanced(range(width), len(levels), rng)
            shift = rng.sample(range(width), width)
            for index in range(start, min(start + width * len(levels), len(design))):
                cycle = (index - start) // len(levels)
                rows[index][key] = (offset[levels.index(design[index])] + shift[cycle]) % width
    yield from zip(design, rows, strict=True)


def sample_family(cfg, index, level, seen):
    candidates = []
    seed = f"{cfg.seed}/family/{index}"
    for attempt in range(480):
        found = _candidate(f"{seed}/{attempt}", level, seen)
        if not found:
            continue
        target, edit = found
        s = symmetry(target)
        m = evaluate_alignment(target, mirror_pts_x(target)).iou
        # Rank the whole family, never bias which of the four becomes the target.
        rank = s + m + symmetry(edit) + evaluate_alignment(edit, mirror_pts_x(edit)).iou
        candidates.append((rank, s, m, target, edit))
        if len(candidates) >= cfg.candidates:
            break
    if not candidates:
        raise ValueError(
            f"第 {index + 1} 个 {level} 物体无法满足四项不同手性、等分段与单块编辑要求，请减少数量或改变难度"
        )
    for _, s, m, target, edit in sorted(candidates, key=lambda c: c[0], reverse=True):
        family = family_of(target, edit)
        frames = _cameras(family, LIMITS[level][-1], seed_rng(seed + "/camera"), cfg.resolution)
        if not frames:
            continue
        seen.update(map(shape_key, family))
        return dict(
            shape_id=shape_key(target),
            points=target,
            edit=edit,
            difficulty=level,
            dsl=encode_tree(target)[0],
            frames=frames,
            symmetry=s,
            mirror_similarity=m,
            edit_iou=(len(target) - 1) / (len(target) + 1),
            **features(target),
        )
    raise ValueError(f"{level} 无可用双视角，请调整种子")
