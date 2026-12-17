"""Schema 3 multi-representation diagnostic banks, validated before publication."""

import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Literal

import numpy as np
import yaml
from PIL import Image, ImageChops
from pydantic import Field

from .config import Spec
from .diagnostic_geometry import (
    LIMITS,
    coverage,
    encode_tree,
    family_of,
    sample_family,
    schedule,
    shape_key,
    signature,
    symmetry,
)
from .diagnostic_items import ASK, cases, records
from .diagnostic_metrics import MODALITIES
from .geometry import evaluate_alignment, features, is_asymmetric, is_tree, mirror_pts_x
from .storage import (
    content_files,
    image_path,
    load_items,
    manifest,
    read_lines,
    staged_dataset,
    write_lines,
    write_manifest,
)
from .validation import require, validate
from .voxlang import parse_voxlang

SUITES = ("diagnostic", "quick", "core", "ceiling", "generalization", "contrast")
VARIANTS = (
    "base",
    "permute1",
    "permute2",
    "permute3",
    "view",
    "mirror",
    "edit",
    "mirror_edit",
    "path",
    "relative",
)


class DiagnosticConfig(Spec):
    suite: Literal["diagnostic"] = "diagnostic"
    name: str = "diagnostic-v1"
    seed: str | int = 2026
    count: int = Field(96, ge=1, le=10000)
    difficulty: Literal["easy", "medium", "hard", "expert", "mixed"] = "mixed"
    resolution: int = Field(256, ge=160, le=512)
    candidates: int = Field(4, ge=1, le=64)


def generate_diagnostic(cfg: DiagnosticConfig, out: Path, overwrite=False, progress=None):
    with staged_dataset(out, overwrite) as root:
        (root / "public/images").mkdir(parents=True)
        (root / "config.yaml").write_text(
            yaml.safe_dump(cfg.model_dump(), allow_unicode=True), encoding="utf-8"
        )
        shapes, public, private, seen = [], [], [], set()
        for i, (level, labels) in enumerate(schedule(cfg)):
            shape = sample_family(cfg, i, level, seen)
            shapes.append(shape)
            for stimuli, group, entries in cases(shape, labels, cfg):
                image = stimuli.raster(entries[0][0])
                for row, answer in records(stimuli, group, entries, image):
                    if row["images"]:
                        image.save(root / "public" / row["images"][0])
                    public.append(row)
                    private.append(answer)
            if progress:
                progress(i + 1)
        write_lines(root / "shapes.jsonl", shapes)
        write_lines(root / "public/diagnostic.jsonl", public)
        write_lines(root / "private/answers.jsonl", private)
        write_manifest(root, {"diagnostic": len(public)}, len(shapes))
        del public, private
        result = validate(root)
        if result["errors"]:
            raise ValueError("诊断题库校验失败，" + "，".join(result["errors"][:3]))
        return manifest(root), result


def _check_shape(shape, level, seen, size):
    for key in ("points", "edit"):
        shape[key] = [tuple(p) for p in shape[key]]
        require(
            all(len(p) == 3 and all(type(v) is int for v in p) for p in shape[key]), "需要整数坐标"
        )
    pts, edit = shape["points"], shape["edit"]
    family = family_of(pts, edit)
    keys = set(map(shape_key, family))
    require(len(keys) == 4 and not keys.intersection(seen), "四项存在重复结构或非手性结构")
    seen.update(keys)
    require(
        is_tree(pts) and is_tree(edit) and is_asymmetric(pts) and is_asymmetric(edit), "非法结构"
    )
    require(
        len(set(pts) ^ set(edit)) == 2 and signature(pts) == signature(edit), "单块编辑或共线性错误"
    )
    require(
        shape["difficulty"] == level and shape["shape_id"] == shape_key(pts), "形状标识或难度不一致"
    )
    require(all(shape[k] == v for k, v in features(pts).items()), "几何特征不一致")
    (a, b), (c, d), forks, threshold = LIMITS[level]
    require(
        a <= len(pts) <= b
        and c <= shape["segment_count"] <= d
        and (forks or not shape["branch_count"])
        and (level != "expert" or shape["branch_count"]),
        "超出难度约束",
    )
    require(
        shape["dsl"] == encode_tree(pts)[0]
        and shape_key(parse_voxlang(shape["dsl"]).pts) == shape["shape_id"],
        "参考 VoxLang 错误",
    )
    require(
        shape["symmetry"] == symmetry(pts)
        and shape["mirror_similarity"] == evaluate_alignment(pts, mirror_pts_x(pts)).iou
        and shape["edit_iou"] == evaluate_alignment(pts, edit).iou,
        "相似度错误",
    )
    values = []
    for frames, targets in zip(
        shape["frames"], [family, [pts], *[[p] for p in family]], strict=True
    ):
        main, right = np.asarray(frames, dtype=float)
        require(
            main.shape == (3, 3)
            and np.allclose(main @ main.T, np.eye(3), atol=1e-8, rtol=0)
            and np.linalg.det(main) > 0
            and np.array_equal(right, [-main[2], main[1], main[0]]),
            "双视图相机不合法",
        )
        values.extend(coverage(p, frames, size) for p in targets)
    require(min(values) >= threshold, "双视图可见率不足")
    return min(values)


def _audit_target_group(groups, row, answer, image, size):
    """Check model-visible options, not just the intended candidate identities."""
    variant = answer["variant"]
    if answer["ability"] != "discrimination" or variant not in (
        "base",
        "mirror",
        "edit",
        "mirror_edit",
    ):
        return
    modality = answer["modality"]
    if modality == "png":
        options = image.crop((0, size + 40, image.width, image.height)).tobytes()
    else:
        marker = "\nA / MAIN\n" if modality == "svg" else "\nA\n"
        options = row["prompt"].split(marker, 1)[1]
    group = groups[modality]
    if group:
        require(group[0][0] == options, "反事实组的选项受目标变化影响")
    group.append((options, answer["answer"][0]))


def _svg_baseline(options, letter):
    parts = re.split(r"\n[B-D] / MAIN\n", options)
    scores = {}
    for name, values in (
        ("chars", list(map(len, parts))),
        ("polygons", [p.count("<polygon") for p in parts]),
    ):
        for extreme in (max, min):
            best = extreme(values)
            scores[f"svg_{name}_{extreme.__name__}"] = int(
                values["ABCD".index(letter)] == best
            ) / values.count(best)
    return scores


def inspect_diagnostic(root, meta, result, rerender):
    cfg = DiagnosticConfig.model_validate(
        yaml.safe_load((root / "config.yaml").read_text(encoding="utf-8"))
    )
    require(meta["shape_count"] == cfg.count, "配置与物体数量不符")
    # Check public and private records separately so that shadowed fields cannot escape review.
    items = load_items(root)
    public = iter(read_lines(root / "public/diagnostic.jsonl"))
    private = iter(read_lines(root / "private/answers.jsonl"))
    shapes = read_lines(root / "shapes.jsonl")
    seen, paths, positions = set(), set(), Counter()
    minimum = {}
    baseline, contrast = Counter(), Counter()
    for shape, (level, labels) in zip(shapes, schedule(cfg), strict=True):
        groups = defaultdict(list)
        floor = _check_shape(shape, level, seen, cfg.resolution)
        minimum[level] = min(minimum.get(level, 1), floor)
        for stimuli, group, entries in cases(shape, labels, cfg):
            first = next(public, None)
            require(first and len(first["images"]) == 1, f"{group} 缺少 PNG 基准图")
            path = image_path(root, first["images"][0])
            require(path not in paths, "重复的题图")
            paths.add(path)
            with Image.open(path) as image:
                require(image.format == "PNG" and image.mode == "RGB", "题图格式不符")
                if rerender:
                    expected = stimuli.raster(entries[0][0])
                    require(
                        image.size == expected.size
                        and not ImageChops.difference(image, expected).getbbox(),
                        f"{group} PNG 重渲染不一致",
                    )
                for i, (row, answer) in enumerate(records(stimuli, group, entries, image)):
                    require(
                        (next(public, None) if i else first) == row,
                        f"{group} 题号、输入表征或提示词不一致",
                    )
                    require(next(private, None) == answer, f"{group} 选项、答案或分组不一致")
                    _audit_target_group(groups, row, answer, image, cfg.resolution)
                    if (answer["ability"], answer["modality"], answer["variant"]) == (
                        "discrimination",
                        "png",
                        "base",
                    ):
                        positions.update(answer["answer"])
        for modality in MODALITIES:
            require(
                sorted(label for _, label in groups[modality]) == list("ABCD"),
                "反事实组未覆盖四个正确选项",
            )
        baseline.update(_svg_baseline(*groups["svg"][0]))
        for pair in groups["svg"]:
            contrast.update(_svg_baseline(*pair))
    require(next(public, None) is None and next(private, None) is None, "存在额外诊断记录")
    require(
        set(content_files(root / "public")) == paths | {root / "public/diagnostic.jsonl"},
        "公开目录有额外文件",
    )
    result.update(
        dataset_hash=meta["dataset_hash"],
        shapes=len(shapes),
        items=len(items),
        tasks=meta["tasks"],
        positions=dict(positions),
        shortcuts={
            "count": len(shapes),
            "chance": 0.25,
            "accuracy": {k: round(v / len(shapes), 6) for k, v in baseline.items()},
            "contrast_accuracy": {k: round(v / (4 * len(shapes)), 6) for k, v in contrast.items()},
            "verified_fixed_option_groups": len(shapes) * len(MODALITIES),
        },
        rerendered=rerender,
        min_coverage_by_difficulty=minimum,
        difficulty=dict(Counter(r["difficulty"] for r in shapes)),
        modalities=dict(Counter(r["modality"] for r in items)),
        abilities=dict(Counter(r["ability"] for r in items)),
        variants=dict(Counter(r["variant"] for r in items)),
        unique_candidates=len(seen),
        similarity={
            k: [min(r[k] for r in shapes), max(r[k] for r in shapes)]
            for k in ("symmetry", "mirror_similarity", "edit_iou")
        },
    )


def _parse(value, options, key):
    if not value:
        return set(options)
    names = {s.strip() for s in value.split(",")}
    if not names <= set(options):
        raise ValueError(f"--{key} 可选值为 {', '.join(options)}")
    return names


def select_diagnostic(items, *, suite=None, modality=None, ability=None, variant=None):
    if suite and suite not in SUITES:
        raise ValueError(f"--suite 可选值为 {', '.join(SUITES)}")
    modalities = _parse(modality, MODALITIES, "modality")
    abilities = _parse(ability, ASK, "ability")
    variants = _parse(variant, VARIANTS, "variant")
    quick_ids = set(list(dict.fromkeys(r["shape_id"] for r in items))[:4])

    def selected(row):
        a, m, v = row["ability"], row["modality"], row["variant"]
        if a not in abilities or m not in modalities or v not in variants:
            return False
        if suite == "quick":
            return row["shape_id"] in quick_ids and (
                (m == "png" and v == "base")
                or (
                    a == "discrimination"
                    and (
                        v == "base"
                        or (v == "relative" and m == "svg")
                        or (m == "png" and v in ("mirror", "permute1"))
                    )
                )
            )
        if suite == "core":
            return v == "base"
        if suite == "ceiling":
            return a in ("chirality", "discrimination", "reconstruct")
        if suite == "contrast":
            return a == "discrimination" and v in ("base", "mirror", "edit", "mirror_edit")
        if suite == "generalization":
            return a in ("discrimination", "reconstruct") or m == "svg"
        return True

    return [row for row in items if selected(row)]
