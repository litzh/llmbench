"""Offline scoring. Full-dataset metrics count failed and invalid requests as zero."""

from __future__ import annotations

import json
import math
import os
import re
from collections import Counter, defaultdict
from pathlib import Path

from mrbench.checkpoint import prompt as checkpoint_prompt
from mrbench.geometry import adjacency, evaluate_alignment, is_tree, mirror_pts_x
from mrbench.renderer import render_alignment_diff
from mrbench.storage import image_path, load_items, within, write_json
from mrbench.voxlang import Vec3, parse_voxlang

TASKS = ("match", "reconstruct", "describe", "build", "relay", "diagnostic")
VALID = {"correct", "incorrect", "exact_match", "mirror_error", "structural_mismatch", "described"}
FAILURES = {
    "api_error",
    "timeout",
    "tool_call",
    "invalid_description",
    "empty_response",
    "truncated",
    "invalid_response",
}


def _read_predictions(path: Path, known: set[str]) -> dict[str, dict]:
    rows = {}
    with path.open(encoding="utf-8-sig") as f:
        for n, line in enumerate(f, 1):
            if not line.strip():
                continue
            location = f"{path} 第 {n} 行"
            try:
                row = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError(f"{location}，无效的 JSON") from exc
            key = row.get("id") if isinstance(row, dict) else None
            if not key or not isinstance(key, str):
                raise ValueError(f"{location}，需要包含字符串 id 的 JSON 对象")
            if key not in known:
                raise ValueError(f"{location}，当前任务不存在 id {key!r}")
            if key in rows:
                raise ValueError(f"{location}，重复的预测 id {key!r}")
            if row.get("status") not in (None, "ok", *FAILURES):
                raise ValueError(f"{location}，无效的请求状态")
            if row.get("response") is not None and not isinstance(row["response"], str):
                raise ValueError(f"{location}，response 必须是字符串")
            rows[key] = row
    return rows


def _unwrap(text: str) -> str:
    for left, right in (("**", "**"), ("`", "`"), ("(", ")"), ("[", "]")):
        if text.startswith(left) and text.endswith(right):
            text = text[len(left) : -len(right)].strip()
    return text


def _match(item: dict, response: str) -> dict:
    """Only the final nonblank line is authoritative, including after self-correction."""
    line = _unwrap(response.strip().splitlines()[-1].strip().upper().rstrip(".。"))
    value = _unwrap(re.sub(r"^(?:ANSWER|答案)\s*[:：]\s*", "", line))
    binary = item["type"] == "binary"
    valid = {"YES", "NO"} if binary else {opt["label"] for opt in item["options"]}
    labels = re.split(r"\s*[,，、]\s*", value)
    if not set(labels) <= valid:
        # Do not read initial letters of "cannot", "ambiguous", etc. as guesses.
        tokens = re.findall(r"(?<![A-Z])(?:YES|NO|[A-D])(?![A-Z])", value)
        ambiguous = len(valid.intersection(tokens)) > 1
        return {"status": "ambiguous_answer" if ambiguous else "syntax_error"}
    if len(set(labels)) != len(labels) or (len(labels) != 1 and item["type"] != "multiple"):
        return {"status": "ambiguous_answer"}

    correct = set(labels) == set(item["answer"])
    chosen = [
        opt["kind"]
        for opt in item["options"]
        if opt["kind"] != "correct" and (opt["label"] in labels or (binary and labels == ["YES"]))
    ]
    return {
        "status": "correct" if correct else "incorrect",
        "predicted": sorted(labels),
        "selected_distractors": chosen,
        "missed": sorted(set(item["answer"]) - set(labels)),
    }


def _tree_code(points: list[Vec3]) -> str | None:
    """Canonical unrooted adjacency tree. Both DSL and target shapes are connected."""
    if not is_tree(points):
        return None  # Extra face contacts introduce cycles absent in the reference.
    neighbors = adjacency(points)

    def rooted(p, parent=None):
        branches = sorted(rooted(q, p) for q in neighbors[p] if q != parent)
        return "(" + "".join(branches) + ")"

    # Targets contain at most 48 cubes. Trying every root is cheap at this scale.
    return min(rooted(p) for p in points)


def _reconstruct(item: dict, response: str, diff_dir: Path | None) -> dict:
    parsed = parse_voxlang(response)
    if parsed.error:
        return {"status": parsed.error_kind, "error": parsed.error}

    target = [tuple(p) for p in item["points"]]
    recon = parsed.pts
    target_code = _tree_code(target)
    if target_code is None:
        raise ValueError(f"{item['id']} 参考结构不是树形图")
    fit = evaluate_alignment(target, recon)
    reflected = evaluate_alignment(mirror_pts_x(target), recon)
    if fit.exact_match:
        status = "exact_match"
    elif fit.mirror_match:
        status = "mirror_error"
    else:
        status = "structural_mismatch"
    detail = {
        "status": status,
        "iou": fit.iou,
        "mirror_iou": reflected.iou,
        "overlap_cubes": fit.overlap,
        "recon_cubes": len(recon),
        "cube_count_error": len(recon) - len(target),
        "missing_cubes": len(target) - fit.overlap,
        "extra_cubes": len(recon) - fit.overlap,
        "topology_match": len(target) == len(recon) and target_code == _tree_code(recon),
        "rotation_index": fit.rot_idx,
        "translation": list(fit.translation),
    }
    if diff_dir is not None and not fit.exact_match:
        key = item["id"]
        if not re.fullmatch(r"[\w.-]+", key):
            raise ValueError(f"无法为非法题号 {key!r} 输出差异图")
        diff_dir.mkdir(parents=True, exist_ok=True)
        path = within(diff_dir, diff_dir / f"{key}_diff.png")
        render_alignment_diff(
            key, target, fit.aligned_recon, fit.iou, status.replace("_", " ").upper()
        ).save(path)
        detail["diff_image"] = str(path)
    return detail


def _wilson(successes: int, total: int) -> list[float]:
    """Two-sided 95% Wilson interval for an observed success fraction."""
    z = 1.959963984540054
    p = successes / total
    center = p + z * z / (2 * total)
    margin = z * math.sqrt((p * (1 - p) + z * z / (4 * total)) / total)
    scale = 1 + z * z / total
    return [
        round(max(0.0, (center - margin) / scale), 6),
        round(min(1.0, (center + margin) / scale), 6),
    ]


def _summary(rows: list[dict], task: str) -> dict:
    counts = Counter(row["status"] for row in rows)
    total = len(rows)
    valid = sum(counts[k] for k in VALID)
    if task == "describe":
        return {
            "total": total,
            "valid": valid,
            "valid_rate": valid / total,
            "invalid_rate": (total - valid) / total,
            "status_counts": dict(counts),
        }
    match = task == "match"
    key = "accuracy" if match else "exact_match_rate"
    correct = counts["correct"] if match else counts["exact_match"]
    summary = {
        "total": total,
        "valid": valid,
        "status_counts": dict(counts),
        "invalid_rate": (total - valid) / total,
        "correct" if match else "exact_matches": correct,
        key: correct / total,
        f"valid_{key}": correct / valid if valid else None,
        f"{key}_ci95": _wilson(correct, total),
    }
    if match:
        errors = Counter(kind for row in rows for kind in row.get("selected_distractors", []))
        summary.update(
            distractor_counts=dict(errors),
            mirror_selection_rate=errors["mirror"] / total,
        )
        binary = [r for r in rows if r["type"] == "binary" and r["status"] in VALID]
        if binary:
            matrix = {
                truth: {
                    guess: sum(r["answer"] == [truth] and r["predicted"] == [guess] for r in binary)
                    for guess in ("YES", "NO")
                }
                for truth in ("YES", "NO")
            }
            tp = matrix["YES"]["YES"]
            fp, fn = matrix["NO"]["YES"], matrix["YES"]["NO"]
            summary.update(
                binary_confusion=matrix,
                precision=tp / (tp + fp) if tp + fp else None,
                recall=tp / (tp + fn) if tp + fn else None,
                f1=(2 * tp) / (2 * tp + fp + fn) if 2 * tp + fp + fn else None,
            )
    else:
        iou = sum(row.get("iou", 0) for row in rows)
        summary.update(
            mean_3d_iou=iou / total,
            valid_mean_3d_iou=iou / valid if valid else None,
            mean_mirror_iou=sum(row.get("mirror_iou", 0) for row in rows) / total,
            mirror_error_rate=counts["mirror_error"] / total,
            topology_match_rate=sum(row.get("topology_match", False) for row in rows) / total,
            syntax_valid_rate=(valid + counts["geometry_error"]) / total,
            geometry_valid_rate=valid / total,
            valid_mean_absolute_cube_count_error=(
                sum(abs(row.get("cube_count_error", 0)) for row in rows) / valid if valid else None
            ),
        )
    return summary


def select_items(items: list[dict], task: str) -> list[dict]:
    """Language tasks reuse existing shapes. Build has one text-only item per shape."""
    if task not in TASKS:
        raise ValueError(f"任务需为 {', '.join(TASKS)}")
    if items and items[0]["task"] == "diagnostic" and task != "diagnostic":
        raise ValueError("诊断题库需要 --task diagnostic")
    if task == "build":
        unique = {row["shape_id"]: row for row in items}
        return [
            dict(row, id=f"build-{key}", task=task, type="text", images=[])
            for key, row in unique.items()
        ]
    source = "reconstruct" if task in ("describe", "relay") else task
    return [row for row in items if row["task"] == source]


def score_dataset(
    root: Path,
    task: str,
    predictions: Path,
    output: Path | None = None,
    diff_dir: Path | None = None,
    *,
    suite=None,
    modality=None,
    ability=None,
    variant=None,
    difficulty=None,
    offset=0,
    limit=None,
    review_dir=None,
) -> dict:
    """Validate predictions, score every requested item and optionally persist results."""
    if task in {"match", "describe"} and diff_dir is not None:
        raise ValueError("仅重建类任务可以生成重建差异图")
    if output is not None and output.resolve() == predictions.resolve():
        raise ValueError("报告路径不能与预测文件相同")
    items = select_items(load_items(root), task)
    if task == "diagnostic":
        from .diagnostic import select_diagnostic

        items = select_diagnostic(
            items, suite=suite, modality=modality, ability=ability, variant=variant
        )
    elif any((suite, modality, ability, variant)):
        raise ValueError("仅诊断题库支持表征、能力和变体筛选")
    if offset < 0 or (limit is not None and limit < 1):
        raise ValueError("limit 应为正整数，offset 不能为负数")
    items = [r for r in items if not difficulty or r["difficulty"] == difficulty][offset:][:limit]
    if not items:
        raise ValueError(f"题库不包含 {task} 任务")
    keys = {row["id"] for row in items}
    if len(keys) != len(items):
        raise ValueError(f"{task} 题目 id 重复")
    rows = _read_predictions(predictions, keys)
    report = score_items(items, task, rows, diff_dir)
    if report["protocol"] == "checkpoint" and (review_dir or output):
        review_details(report, items, rows, root, review_dir or output.parent)
    if output is not None:
        write_json(output, report)
    return report


def review_details(report, items, predictions, root, directory):
    """Keep live and external review pages aligned, even after recovering a timeout."""
    root, directory = root.resolve(), directory.resolve()
    task = report["task"]
    for item, row in zip(items, report["details"], strict=True):
        submitted = predictions.get(item["id"], {})
        if not row.get("recovered") and submitted.get("response") is not None:
            row["response"] = submitted["response"]
        if item["images"]:
            row["image"] = os.path.relpath(image_path(root, item["images"][0]), directory)
        if row.get("diff_image"):
            row["diff_image"] = os.path.relpath(Path(row["diff_image"]).resolve(), directory)
        if task == "diagnostic":
            row["prompt"] = item["prompt"]
            if report["protocol"] == "checkpoint":
                row["prompt"] = checkpoint_prompt(
                    item["prompt"], report["checkpoint"]["timeout_seconds"]
                )
            if item["type"] == "reconstruct":
                row["reference_dsl"] = item["dsl"]
        elif task != "match":
            row["reference_dsl"] = item["dsl"]


def score_items(items, task, rows, diff_dir=None):
    """Use exactly the experiment selection as denominator, including failed calls."""
    if not items:
        raise ValueError("没有待评分的题目")
    if any(
        row.get("protocol", "strict") != "strict" or "checkpoints" in row for row in rows.values()
    ):
        from .checkpoint_metrics import score_checkpoint

        return score_checkpoint(items, task, rows, diff_dir)
    return {"protocol": "strict", **_score_items(items, task, rows, diff_dir)}


def _score_items(items, task, rows, diff_dir):
    if task == "diagnostic":
        from .diagnostic_metrics import diagnostic_score

        return diagnostic_score(items, rows, diff_dir)
    details = []
    for item in items:
        detail = {
            k: item[k]
            for k in (
                "id",
                "shape_id",
                "difficulty",
                "type",
                "cube_count",
                "segment_count",
                "branch_count",
            )
        }
        if task == "match":
            detail.update(angle=item["angle"], answer=item["answer"])
        row = rows.get(item["id"], {})
        if row.get("status") in FAILURES:
            detail["status"] = row["status"]
        elif not (response := row.get("response")) or not response.strip():
            detail["status"] = "missing_response"
        elif task == "match":
            detail.update(_match(item, response))
        elif task == "describe":
            from .language import description_error

            error = description_error(response)
            if error:
                detail.update(status="invalid_description", error=error)
            else:
                detail.update(status="described")
        else:
            detail.update(_reconstruct(item, response, diff_dir))
        details.append(detail)

    report = {"task": task, **_summary(details, task), "details": details}
    dimensions = ["difficulty", "type", "cube_count", "segment_count", "branch_count"]
    if task == "match":
        dimensions.append("angle")
    for dimension in dimensions:
        groups = defaultdict(list)
        for detail in details:
            groups[detail[dimension]].append(detail)
        report[f"by_{dimension}"] = {
            str(key): _summary(group, task) for key, group in sorted(groups.items())
        }

    return report
