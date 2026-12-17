"""Deterministic design, constrained geometry sampling, then rendering and publication."""

import hashlib
from dataclasses import dataclass
from pathlib import Path

import yaml

from . import camera
from .config import VIEWS, Config
from .distractors import alternatives
from .geometry import (
    canonical_key,
    evaluate_alignment,
    features,
    generate_chiral_polycube,
    is_asymmetric,
    seed_rng,
)
from .prompts import prompt
from .renderer import render_item
from .storage import item_id, manifest, staged_dataset, write_lines, write_manifest
from .validation import validate


@dataclass(frozen=True)
class Plan:
    level: str
    angle: float
    answer: tuple[str, ...]


def balanced(values, n, rng):
    seq = []
    while len(seq) < n:
        block = list(values)
        rng.shuffle(block)
        seq.extend(block)
    return seq[:n]


def plans(cfg):
    rng = seed_rng(f"{cfg.seed}/design")
    levels = balanced(cfg.levels, cfg.count, rng)
    match = cfg.tasks.match
    if not match:
        return [Plan(level, 0, ()) for level in levels]
    angles = balanced(match.angles, cfg.count, rng)
    if match.type == "multiple":
        candidates = [
            tuple(c for j, c in enumerate("ABCD") if mask & (1 << j)) for mask in range(1, 15)
        ]
        answers = balanced(candidates, cfg.count, rng)
    else:
        labels = ["YES", "NO"] if match.type == "binary" else list("ABCD")
        answers = balanced([(c,) for c in labels], cfg.count, rng)
    # Keep schedule and file order independent of prompt features.
    rng.shuffle(levels)
    rng.shuffle(angles)
    rng.shuffle(answers)
    return [Plan(*x) for x in zip(levels, angles, answers, strict=True)]


def make_match(poly, plan, spec, threshold, rng):
    labels = "B" if spec.type == "binary" else "ABCD"
    correct = set(plan.answer)
    if spec.type == "binary":
        correct = {"B"} if plan.answer == ("YES",) else set()
    variants = alternatives(poly, spec.distractors, len(labels) - len(correct), rng)
    if variants is None:
        return None
    rng.shuffle(variants)
    base = camera.sample(poly.pts, rng, threshold)
    if not base:
        return None
    cameras = base.copy()
    mat = base[0]["matrix"]
    options = []
    for label in labels:
        kind, pts = ("correct", poly.pts) if label in correct else variants.pop()
        cam = camera.sample(pts, rng, threshold, base=mat, angle=plan.angle)
        if not cam:
            return None
        actual = camera.relative_angle(mat, cam[0]["matrix"])
        if abs(actual - plan.angle) > 1e-5:
            raise ValueError("相机相对姿态超出角度容差")
        cameras.extend(cam)
        options.append(
            dict(
                label=label,
                kind=kind,
                points=pts,
                actual_angle=actual,
                iou=evaluate_alignment(poly.pts, pts).iou,
            )
        )
    return dict(
        task="match",
        type=spec.type,
        angle=plan.angle,
        answer=list(plan.answer),
        options=options,
        cameras=cameras,
        coverage=min(camera.coverage([c]) for c in cameras),
    )


def make_reconstruction(poly, spec, threshold, rng):
    # Nested views allow controlled ablations. Only the smallest requested set
    # must cover every voxel, each additional panel is an orthogonal view.
    smallest = min(VIEWS[v] for v in spec.views)
    largest = max(VIEWS[v] for v in spec.views)
    cameras = camera.sample(poly.pts, rng, threshold, views=largest, required=smallest)
    if not cameras:
        return None
    return [
        dict(
            task="reconstruct",
            type=v,
            cameras=cameras[: VIEWS[v]],
            coverage=camera.coverage(cameras[: VIEWS[v]]),
        )
        for v in spec.views
    ]


def make_shape(cfg, plan, index, seen):
    (cmin, cmax), (smin, smax), forks, threshold = cfg.limits(plan.level)
    for attempt in range(160):
        seed = f"{cfg.seed}/{index}/{attempt}"
        rng = seed_rng(seed)
        count = rng.randint(cmin, cmax)
        segments = rng.randint(smin, min(smax, count - 1))
        try:
            poly = generate_chiral_polycube(seed, count, segments, forks)
        except ValueError:
            continue
        stats = features(poly.pts)
        if not smin <= stats["segment_count"] <= smax:
            continue
        if plan.level == "expert" and forks and not stats["branch_count"]:
            continue
        key = canonical_key(poly.pts)
        if key in seen or not is_asymmetric(poly.pts):
            continue
        tasks = []
        if cfg.tasks.match:
            match = make_match(poly, plan, cfg.tasks.match, threshold, seed_rng(seed + "/match"))
            if match is None:
                continue
            tasks.append(match)
        if cfg.tasks.reconstruct:
            recon = make_reconstruction(
                poly, cfg.tasks.reconstruct, threshold, seed_rng(seed + "/recon")
            )
            if not recon:
                continue
            tasks.extend(recon)
        seen.add(key)
        shape_id = hashlib.sha256(repr(key).encode()).hexdigest()[:16]
        shape = dict(
            shape_id=shape_id,
            difficulty=plan.level,
            points=poly.pts,
            dsl=poly.dsl,
            segments=[v.seg for v in poly.voxels],
            **stats,
        )
        return shape, tasks
    raise ValueError(
        f"第 {index + 1} 个物体（{plan.level}）尝试 160 次仍无法满足唯一性、干扰项或可见性约束。请减少数量、放宽几何范围或调整可见率。"
    )


def generate(cfg: Config, out: Path, overwrite=False, progress=None):
    with staged_dataset(out, overwrite) as root:
        (root / "public/images").mkdir(parents=True)
        (root / "config.yaml").write_text(
            yaml.safe_dump(cfg.model_dump(mode="json"), allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        public = {}
        answers = []
        shapes = []
        seen = set()
        for i, plan in enumerate(plans(cfg)):
            shape, items = make_shape(cfg, plan, i, seen)
            shapes.append(shape)
            for item in items:
                task, kind = item["task"], item["type"]
                picture = render_item(shape, item, cfg.render)
                key = item_id(prompt(task, kind), picture)
                img = f"images/{key}.png"
                picture.save(root / "public" / img)
                public.setdefault(task, []).append(
                    dict(id=key, task=task, type=kind, prompt=prompt(task, kind), images=[img])
                )
                answers.append(dict(id=key, shape_id=shape["shape_id"], **item))
            if progress:
                progress(i + 1)
        write_lines(root / "shapes.jsonl", shapes)
        for task, rows in public.items():
            write_lines(root / "public" / f"{task}.jsonl", rows)
        write_lines(root / "private/answers.jsonl", answers)
        write_manifest(root, {task: len(rows) for task, rows in public.items()}, len(shapes))
        result = validate(root)
        if result["errors"]:
            raise ValueError("题库校验失败，" + "，".join(result["errors"][:3]))
        return manifest(root), result
