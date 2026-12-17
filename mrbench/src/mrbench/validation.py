"""Recompute geometry, labels, visibility and pose from the published data."""

from collections import Counter, defaultdict

import numpy as np
import yaml
from PIL import Image, ImageChops

from . import camera
from .audit import audit, extract_features
from .config import VIEWS, read_config
from .geometry import (
    canonical_key,
    evaluate_alignment,
    features,
    is_asymmetric,
    is_strictly_chiral,
    is_tree,
)
from .prompts import prompt
from .renderer import panel_boxes, render_item
from .storage import (
    content_files,
    digest,
    hash_map,
    image_path,
    item_id,
    load_items,
    manifest,
    within,
    write_json,
)
from .voxlang import parse_voxlang


def require(test, message):
    if not test:
        raise ValueError(message)


def check_integrity(root):
    meta = manifest(root)
    hashes = meta["hashes"]
    require(hash_map(hashes) == meta["dataset_hash"], "清单内容摘要错误")
    expected = {"config.yaml", "shapes.jsonl", "private/answers.jsonl"} | {
        p.relative_to(root).as_posix() for p in content_files(root / "public")
    }
    require(set(hashes) == expected, "清单与题库文件集合不符")
    for rel, expected_hash in hashes.items():
        path = within(root, root / rel)
        require(path.is_file() and digest(path) == expected_hash, f"缺失或内容已变化 {rel}")
    return meta


def check_shape(row, cfg, seen):
    pts = [tuple(p) for p in row["points"]]
    require(all(len(p) == 3 and all(type(x) is int for x in p) for p in pts), "需要整数三维坐标")
    require(
        is_tree(pts) and is_strictly_chiral(pts) and is_asymmetric(pts),
        "连通性、手性或旋转对称性不符合规范",
    )
    require(parse_voxlang(row["dsl"]).pts == pts, "参考 DSL 无法还原物体")
    key = canonical_key(pts)
    require(key not in seen, "存在旋转等价物体")
    seen.add(key)
    require(
        len(row["segments"]) == len(pts)
        and all(type(x) is int and x >= 0 for x in row["segments"]),
        "分段标记错误",
    )
    require(all(row[k] == v for k, v in features(pts).items()), "物体几何特征不一致")
    require(row["difficulty"] in cfg.levels, "难度不一致")
    (a, b), (c, d), forks, _ = cfg.limits(row["difficulty"])
    require(a <= len(pts) <= b and c <= row["segment_count"] <= d, "方块或段数越界")
    require(forks or not row["branch_count"], "意外分叉")
    require(
        not (forks and row["difficulty"] == "expert") or row["branch_count"], "专家难度缺少分叉"
    )


def check_match(row, cfg):
    target = [tuple(p) for p in row["points"]]
    match = cfg.tasks.match
    require(
        match and row["type"] == match.type and row["angle"] in match.angles, "Match 题型或角度不符"
    )
    binary = match.type == "binary"
    opts = row["options"]
    require([o["label"] for o in opts] == list("B" if binary else "ABCD"), "选项标签错误")
    found = []
    seen = set()
    for idx, opt in enumerate(opts, 1):
        pts = [tuple(p) for p in opt["points"]]
        kind = opt["kind"]
        require(
            len(pts) == len(target) and is_tree(pts) and is_strictly_chiral(pts), "干扰项结构非法"
        )
        fit = evaluate_alignment(target, pts)
        require(abs(fit.iou - opt["iou"]) < 1e-8, "选项 IoU 错误")
        require(
            (kind == "correct") == fit.exact_match and (kind == "mirror") == fit.mirror_match,
            "选项类型与几何不符",
        )
        if fit.exact_match:
            found.append(opt["label"])
        else:
            key = canonical_key(pts)
            require(kind in match.distractors and key not in seen, "干扰项重复或类型错误")
            seen.add(key)
        angle = camera.relative_angle(row["cameras"][0]["matrix"], row["cameras"][idx]["matrix"])
        require(
            abs(angle - row["angle"]) < 1e-5 and abs(angle - opt["actual_angle"]) < 1e-5,
            "实际旋转角度与标注不符",
        )
    if binary:
        found = ["YES" if found else "NO"]
    else:
        require(
            1 <= len(found) < 4 and (match.type == "multiple" or len(found) == 1), "正确项数量错误"
        )
    require(found == row["answer"], "正确答案错误")


def check_cameras(row, cfg):
    cams = row["cameras"]
    if row["task"] == "match":
        sets = [row["points"]] + [o["points"] for o in row["options"]]
    else:
        require(
            cfg.tasks.reconstruct and row["type"] in cfg.tasks.reconstruct.views, "重建视图未配置"
        )
        sets = [row["points"]] * VIEWS[row["type"]]
    require(len(cams) == len(sets), "相机数量错误")
    for i, (pts, cam) in enumerate(zip(sets, cams, strict=True)):
        mat = np.asarray(cam["matrix"], dtype=float)
        require(
            mat.shape == (3, 3)
            and np.allclose(mat @ mat.T, np.eye(3), rtol=0, atol=1e-8)
            and np.linalg.det(mat) > 0,
            "相机姿态不是保向旋转",
        )
        vis = camera.Projection(pts).visibility(mat)
        require(
            len(cam["visibility"]) == len(pts)
            and np.allclose(vis, cam["visibility"], atol=1e-8, rtol=0),
            "逐块可见率不一致",
        )
        if row["task"] == "reconstruct" and i:
            base = np.asarray(cams[0]["matrix"])
            expected = (
                np.array([-base[2], base[1], base[0]])
                if i == 1
                else np.array([base[0], -base[2], base[1]])
            )
            require(np.allclose(mat, expected), "辅助视角错误")
    coverage = (
        camera.coverage(cams)
        if row["task"] == "reconstruct"
        else min(camera.coverage([c]) for c in cams)
    )
    require(
        abs(coverage - row["coverage"]) < 1e-8 and coverage >= cfg.limits(row["difficulty"])[-1],
        "可见率不达标",
    )


def inspect_dataset(root, result, rerender):
    meta = check_integrity(root)
    if meta["schema_version"] == 3:
        from .diagnostic import inspect_diagnostic

        return inspect_diagnostic(root, meta, result, rerender)
    cfg = read_config(root / "config.yaml")
    require(meta["shape_count"] == cfg.count, "配置与物体数量不符")
    items = load_items(root)
    shapes = {}
    used = defaultdict(set)
    seen = set()
    positions = Counter()
    angles = Counter()
    angle_errors = []
    distractors = Counter()
    min_coverage = {}
    primary_frames = {}
    examples = []
    paths = set()
    for row in items:
        key = row["id"]
        shape_id = row["shape_id"]
        task, kind = row["task"], row["type"]
        try:
            if shape_id not in shapes:
                check_shape(row, cfg, seen)
                shapes[shape_id] = row
            require((task, kind) not in used[shape_id], "同一物体重复出题")
            used[shape_id].add((task, kind))
            require(row["prompt"] == prompt(task, kind), "提示词不匹配")
            check_cameras(row, cfg)
            level = row["difficulty"]
            min_coverage[level] = min(row["coverage"], min_coverage.get(level, 1.0))
            if task == "match":
                check_match(row, cfg)
                angles[row["angle"]] += 1
                positions.update(row["answer"])
                distractors.update(op["kind"] for op in row["options"] if op["kind"] != "correct")
                angle_errors.extend(
                    abs(
                        camera.relative_angle(row["cameras"][0]["matrix"], cam["matrix"])
                        - row["angle"]
                    )
                    for cam in row["cameras"][1:]
                )
            else:
                first = row["cameras"][0]["matrix"]
                require(
                    first == primary_frames.setdefault(shape_id, first),
                    "同一物体的重建主视角发生变化",
                )
            path = image_path(root, row["images"][0])
            require(path not in paths, "重复使用图像路径")
            paths.add(path)
            with Image.open(path) as image:
                require(
                    image.format == "PNG"
                    and image.mode == "RGB"
                    and image.size == panel_boxes(kind, cfg.render.resolution)[0],
                    "图片格式或尺寸错误",
                )
                image.load()
                require(item_id(row["prompt"], image) == key, "题号与题图或提示词不一致")
                if rerender:
                    expected = render_item(row, row, cfg.render)
                    require(
                        ImageChops.difference(image, expected).getbbox() is None,
                        "重新渲染与原图不一致",
                    )
                if kind == "choice":
                    examples.append(
                        (extract_features(image, cfg.render.resolution), row["answer"][0])
                    )
        except (KeyError, ValueError, TypeError, IndexError, OSError, OverflowError) as exc:
            result["errors"].append(f"{key} · {exc}")
    expected = set()
    if cfg.tasks.match:
        match = cfg.tasks.match
        expected.add(("match", match.type))
        counts = [angles[a] for a in match.angles]
        require(max(counts) - min(counts) <= 1, "角度未均衡分配")
        if match.type != "multiple":
            counts = [
                positions[label] for label in (["YES", "NO"] if match.type == "binary" else "ABCD")
            ]
            require(max(counts) - min(counts) <= 1, "答案位置未均衡分配")
    if cfg.tasks.reconstruct:
        expected.update(("reconstruct", view) for view in cfg.tasks.reconstruct.views)
    require(all(tasks == expected for tasks in used.values()), "每个物体的题型或视图集合不完整")
    require(
        set(content_files(root / "public"))
        == paths | {root / "public" / f"{task}.jsonl" for task in meta["tasks"]},
        "公开目录存在额外文件",
    )
    shortcuts = audit(examples)
    result.update(
        dataset_hash=meta["dataset_hash"],
        shapes=len(shapes),
        items=len(items),
        tasks=meta["tasks"],
        positions=dict(positions),
        angles=dict(angles),
        max_angle_error_deg=max(angle_errors, default=None),
        min_coverage_by_difficulty=min_coverage,
        distractors=dict(distractors),
        rerendered=rerender,
        difficulty=dict(Counter(row["difficulty"] for row in shapes.values())),
        shortcuts=shortcuts,
    )
    if shortcuts.get("small_sample"):
        result["warnings"].append("单选不足 40 题，捷径测试仅供参考")
    if shortcuts.get("alerts"):
        result["warnings"].append(
            "无题干规则准确率偏高，建议检查 " + ", ".join(shortcuts["alerts"])
        )


def validate(root, *, rerender=False, save=True):
    result = {"errors": [], "warnings": []}
    try:
        inspect_dataset(root, result, rerender)
    except (
        ValueError,
        OSError,
        KeyError,
        TypeError,
        IndexError,
        AttributeError,
        OverflowError,
        yaml.YAMLError,
    ) as exc:
        result["errors"].append(str(exc))
    result["status"] = "FAIL" if result["errors"] else "WARN" if result["warnings"] else "PASS"
    if save and root.is_dir() and (root / "manifest.json").is_file():
        write_json(within(root, root / "validation.json"), result)
    return result
