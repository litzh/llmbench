"""3D Polycube geometry, 24 SO(3) rotations, chirality check, alignment & generator."""

from __future__ import annotations

import hashlib
import itertools
import random
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from mrbench.voxlang import DIRS, OPPOSITE_DIR, Vec3, Voxel


def _build_so3_rotations() -> list[np.ndarray]:
    """Build all 24 proper 3x3 integer rotation matrices of the cube (det = +1)."""
    rotations: list[np.ndarray] = []
    for perm in itertools.permutations((0, 1, 2)):
        for signs in itertools.product((-1, 1), repeat=3):
            mat = np.zeros((3, 3), dtype=int)
            for row, (col, sgn) in enumerate(zip(perm, signs, strict=True)):
                mat[row, col] = sgn
            if int(round(np.linalg.det(mat))) == 1:
                rotations.append(mat)
    assert len(rotations) == 24
    return rotations


SO3_ROTATIONS: list[np.ndarray] = _build_so3_rotations()


def seed_rng(seed_str: str) -> random.Random:
    digest = hashlib.sha256(seed_str.encode("utf-8")).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def apply_rot(mat: np.ndarray, pts: Sequence[Vec3]) -> list[Vec3]:
    if not pts:
        return []
    arr = np.asarray(pts, dtype=int) @ mat.T
    return [(int(r[0]), int(r[1]), int(r[2])) for r in arr]


def mirror_pts_x(pts: Sequence[Vec3]) -> list[Vec3]:
    return [(-x, y, z) for x, y, z in pts]


def normalize_key(pts: Sequence[Vec3]) -> tuple[Vec3, ...]:
    if not pts:
        return ()
    min_x = min(p[0] for p in pts)
    min_y = min(p[1] for p in pts)
    min_z = min(p[2] for p in pts)
    shifted = sorted((x - min_x, y - min_y, z - min_z) for x, y, z in pts)
    return tuple(shifted)


def canonical_key(pts: Sequence[Vec3]) -> tuple[Vec3, ...]:
    """Rotation- and translation-invariant canonical signature under SO(3)."""
    best: tuple[Vec3, ...] | None = None
    for rot in SO3_ROTATIONS:
        key = normalize_key(apply_rot(rot, pts))
        if best is None or key < best:
            best = key
    return best if best is not None else ()


def is_strictly_chiral(pts: Sequence[Vec3]) -> bool:
    return canonical_key(pts) != canonical_key(mirror_pts_x(pts))


@dataclass
class AlignmentResult:
    exact_match: bool
    mirror_match: bool
    iou: float
    overlap: int
    rot_idx: int
    translation: Vec3
    aligned_recon: list[Vec3]


def evaluate_alignment(target_pts: Sequence[Vec3], recon_pts: Sequence[Vec3]) -> AlignmentResult:
    """Exact maximum 3D IoU and SO(3) alignment over all 24 rotations and integer translations."""
    if not target_pts or not recon_pts:
        return AlignmentResult(False, False, 0.0, 0, 0, (0, 0, 0), [])

    target_canon = canonical_key(target_pts)
    mirror_canon = canonical_key(mirror_pts_x(target_pts))
    recon_canon = canonical_key(recon_pts)

    exact_match = target_canon == recon_canon
    mirror_match = (not exact_match) and (mirror_canon == recon_canon)

    best_overlap = -1
    best_rot_idx = 0
    best_trans: Vec3 = (0, 0, 0)

    for r_idx, rot in enumerate(SO3_ROTATIONS):
        r_pts = apply_rot(rot, recon_pts)
        counts: dict[Vec3, int] = {}
        for ax, ay, az in target_pts:
            for bx, by, bz in r_pts:
                t = (ax - bx, ay - by, az - bz)
                c = counts.get(t, 0) + 1
                counts[t] = c
                if c > best_overlap:
                    best_overlap = c
                    best_rot_idx = r_idx
                    best_trans = t

    union = len(target_pts) + len(recon_pts) - best_overlap
    iou = best_overlap / union if union > 0 else 0.0
    dx, dy, dz = best_trans
    aligned = [
        (x + dx, y + dy, z + dz) for x, y, z in apply_rot(SO3_ROTATIONS[best_rot_idx], recon_pts)
    ]

    return AlignmentResult(
        exact_match=exact_match,
        mirror_match=mirror_match,
        iou=iou,
        overlap=best_overlap,
        rot_idx=best_rot_idx,
        translation=best_trans,
        aligned_recon=aligned,
    )


@dataclass
class Polycube:
    voxels: list[Voxel]
    dsl: str
    segments: list[dict]

    @property
    def pts(self) -> list[Vec3]:
        return [v.pos for v in self.voxels]


def _count_adjacent(pt: Vec3, occupied: set[Vec3], ignore: Vec3) -> int:
    x, y, z = pt
    adj = 0
    for dx, dy, dz in DIRS.values():
        nb = (x + dx, y + dy, z + dz)
        if nb != ignore and nb in occupied:
            adj += 1
    return adj


def _compile_segments_to_dsl(segments: list[dict]) -> str:
    needed_marks: dict[int, str] = {}
    m_count = 0
    for i, seg in enumerate(segments):
        prev_end = 0 if i == 0 else segments[i - 1]["end_idx"]
        if seg["from_idx"] != prev_end and seg["from_idx"] not in needed_marks:
            m_count += 1
            needed_marks[seg["from_idx"]] = f"p{m_count}"

    lines = ["START"]
    if 0 in needed_marks:
        lines.append(f"MARK {needed_marks[0]}")

    cur_idx = 0
    for seg in segments:
        if seg["from_idx"] != cur_idx:
            lines.append(f"GOTO {needed_marks[seg['from_idx']]}")
            cur_idx = seg["from_idx"]

        step_accum = 0
        start_v = seg["end_idx"] - seg["len"] + 1
        for k in range(seg["len"]):
            v_idx = start_v + k
            step_accum += 1
            if v_idx in needed_marks and k < seg["len"] - 1:
                lines.append(f"{seg['dir']} {step_accum}")
                lines.append(f"MARK {needed_marks[v_idx]}")
                step_accum = 0
        if step_accum > 0:
            lines.append(f"{seg['dir']} {step_accum}")
        if seg["end_idx"] in needed_marks:
            lines.append(f"MARK {needed_marks[seg['end_idx']]}")
        cur_idx = seg["end_idx"]

    return "\n".join(lines)


def _try_generate_once(
    rng: random.Random,
    target_cubes: int,
    target_segs: int,
    allow_branching: bool,
) -> Polycube | None:
    remaining = target_cubes - 1
    if remaining < target_segs:
        return None

    seg_lengths = [1] * target_segs
    extra = remaining - target_segs
    while extra > 0:
        idx = rng.randrange(target_segs)
        seg_lengths[idx] += 1
        extra -= 1

    voxels: list[Voxel] = [Voxel((0, 0, 0), seg=0)]
    occupied: set[Vec3] = {(0, 0, 0)}
    segments: list[dict] = []
    cursor_idx = 0
    prev_dir: str | None = None
    dir_codes = list(DIRS.keys())

    for s_idx, length in enumerate(seg_lengths):
        if allow_branching and s_idx >= 2 and rng.random() < 0.45 and len(voxels) > 3:
            cursor_idx = rng.randint(1, len(voxels) - 2)
            prev_dir = None

        candidates = [
            d
            for d in dir_codes
            if prev_dir is None or (d != prev_dir and d != OPPOSITE_DIR[prev_dir])
        ]
        rng.shuffle(candidates)

        placed = False
        for d_code in candidates:
            dx, dy, dz = DIRS[d_code]
            bx, by, bz = voxels[cursor_idx].pos
            temp_pts: list[Vec3] = []
            prev_pt = (bx, by, bz)
            valid = True
            for step in range(1, length + 1):
                np_pt = (bx + dx * step, by + dy * step, bz + dz * step)
                if np_pt in occupied or _count_adjacent(np_pt, occupied, prev_pt) > 0:
                    valid = False
                    break
                temp_pts.append(np_pt)
                prev_pt = np_pt

            if valid:
                from_idx = cursor_idx
                for np_pt in temp_pts:
                    voxels.append(Voxel(np_pt, seg=s_idx))
                    occupied.add(np_pt)
                segments.append(
                    {
                        "dir": d_code,
                        "len": length,
                        "from_idx": from_idx,
                        "end_idx": len(voxels) - 1,
                    }
                )
                cursor_idx = len(voxels) - 1
                prev_dir = d_code
                placed = True
                break

        if not placed:
            return None

    pts = [v.pos for v in voxels]
    if len({p[0] for p in pts}) < 2 or len({p[1] for p in pts}) < 2 or len({p[2] for p in pts}) < 2:
        return None
    if not is_strictly_chiral(pts):
        return None

    dsl = _compile_segments_to_dsl(segments)
    return Polycube(voxels=voxels, dsl=dsl, segments=segments)


def generate_chiral_polycube(
    seed_str: str, target_cubes: int, target_segs: int, allow_branching: bool = False
) -> Polycube:
    """Satisfy the exact specification, or fail without substituting a stock object."""
    if not 3 <= target_segs < target_cubes <= 48:
        raise ValueError("手性结构需要至少 3 段且方块数必须多于段数")
    rng = seed_rng(f"{seed_str}|{target_cubes}|{target_segs}|{allow_branching}")
    for _ in range(120):
        poly = _try_generate_once(rng, target_cubes, target_segs, allow_branching)
        if poly is not None:
            return poly
    raise ValueError(f"无法生成 {target_cubes} 块 {target_segs} 段的手性结构")


def is_asymmetric(pts):
    original = normalize_key(pts)
    return sum(normalize_key(apply_rot(rot, pts)) == original for rot in SO3_ROTATIONS) == 1


def adjacency(pts):
    occupied = set(pts)
    return {
        p: [
            q
            for d in DIRS.values()
            if (q := tuple(a + b for a, b in zip(p, d, strict=True))) in occupied
        ]
        for p in pts
    }


def is_tree(pts):
    graph = adjacency(pts)
    if not graph or len(graph) != len(pts) or sum(map(len, graph.values())) != 2 * (len(pts) - 1):
        return False
    seen = {pts[0]}
    stack = [pts[0]]
    while stack:
        for nb in graph[stack.pop()]:
            if nb not in seen:
                stack.append(nb)
                seen.add(nb)
    return len(seen) == len(pts)


def features(pts):
    graph = adjacency(pts)
    straight = sum(
        len(nbs) == 2 and all(a + b == 2 * c for a, b, c in zip(*nbs, p, strict=True))
        for p, nbs in graph.items()
    )
    return {
        "cube_count": len(pts),
        "segment_count": len(pts) - 1 - straight,
        "branch_count": sum(len(nbs) > 2 for nbs in graph.values()),
        "span": [max(v) - min(v) + 1 for v in zip(*pts, strict=True)],
    }
