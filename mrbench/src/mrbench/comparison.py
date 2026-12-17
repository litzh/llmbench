"""Offline comparison on matched question IDs. Never export prompts or responses."""

import json
import math
from collections import defaultdict
from importlib.resources import files
from pathlib import Path
from statistics import median

from .checkpoint import MAX_CHECKPOINTS
from .checkpoint_metrics import SUCCESS, checkpoint_metrics
from .diagnostic_metrics import profile
from .evaluator import VALID
from .report import protocol_info
from .storage import write_json

_DIMENSIONS = ("shape_id", "ability", "difficulty", "modality", "variant", "group_id", "type")
_USAGE = (
    "estimated_input_tokens",
    "estimated_output_tokens",
    "input_tps",
    "output_tps",
    "requests",
    "input_tokens",
    "output_tokens",
    "unmetered_requests",
    "cost_usd",
    "unpriced_requests",
    "elapsed_seconds",
)


def _number(value) -> bool:
    return type(value) in (int, float) and value >= 0 and math.isfinite(value)


def _check_trace(row, timeout):
    """Require scored, timed events before replaying the shared subset."""
    latency = row.get("latency_seconds")
    trace = row.get("checkpoints")
    if (
        not _number(latency)
        or latency > timeout
        or not isinstance(trace, list)
        or len(trace) > MAX_CHECKPOINTS
        or not isinstance(row.get("timed_out"), bool)
        or not isinstance(row.get("recovered"), bool)
        or row["recovered"] != (row["timed_out"] and row["valid"])
        or not isinstance(row.get("status"), str)
        or (row["status"] == "timeout") != (row["timed_out"] and not row["recovered"])
        or row["correct"] != (row["status"] in SUCCESS)
        or row["valid"] != (row["status"] in VALID)
    ):
        raise ValueError("检查点报告缺少有效的限时作答明细")
    last = 0
    for event in trace:
        if not isinstance(event, dict):
            raise ValueError("检查点记录无效")
        t = event.get("elapsed_seconds")
        if not _number(t) or not last <= t <= latency or t >= timeout or "answer" not in event:
            raise ValueError("检查点记录无效")
        last = t
        if event["answer"] is None:
            if event.get("valid") or event.get("correct"):
                raise ValueError("查询时间不能计分")
        elif (
            not isinstance(event["answer"], str)
            or type(event.get("valid")) is not bool
            or type(event.get("correct")) is not bool
            or (event["correct"] and not event["valid"])
        ):
            raise ValueError("候选答案缺少有效的评分字段")


def _read(source: Path) -> tuple[dict, dict]:
    data = json.loads(source.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("task") != "diagnostic":
        raise ValueError(f"{source.name} 需要 diagnostic 诊断实验或评分报告")
    if not isinstance(data.get("dataset_hash"), str) or not data["dataset_hash"]:
        raise ValueError(f"{source.name} 缺少题库摘要")
    details = data.get("details")
    if not isinstance(details, list) or not details or data.get("total") != len(details):
        raise ValueError(f"{source.name} 明细缺失或题数不匹配")

    protocol = protocol_info(data)
    rows = {}
    for row in details:
        if (
            not isinstance(row, dict)
            or not all(isinstance(row.get(k), str) and row[k] for k in ("id", *_DIMENSIONS))
            or not isinstance(row.get("correct"), bool)
            or not isinstance(row.get("valid"), bool)
            or (row["correct"] and not row["valid"])
            or not _number(row.get("chance"))
            or row["chance"] >= 1
            or (row["valid"] and not isinstance(row.get("selected_key"), str))
        ):
            raise ValueError(f"{source.name} 明细缺少有效的诊断字段")
        if row["id"] in rows:
            raise ValueError(f"{source.name} 题号重复")
        if protocol["protocol"] == "checkpoint":
            _check_trace(row, protocol["timeout_seconds"])
        elif "checkpoints" in row:
            raise ValueError("检查点明细与 strict 协议不匹配")
        rows[row["id"]] = row

    # Only forward explicit display fields, even for imported offline scores.
    model = data["models"].get("diagnostic") if isinstance(data.get("models"), dict) else None
    model = model if isinstance(model, str) else None
    model_id = data["model_ids"].get(model) if isinstance(data.get("model_ids"), dict) else None
    usage = data.get("usage") or {}
    if not isinstance(usage, dict):
        raise ValueError(f"{source.name} 用量格式不正确")
    latency = [r["latency_seconds"] for r in details if _number(r.get("latency_seconds"))]
    return {
        **protocol,
        "run": source.parent.name if source.name == "summary.json" else source.stem,
        "dataset_hash": data["dataset_hash"],
        "dataset_total": data.get("dataset_total"),
        "model": model,
        "model_id": model_id if isinstance(model_id, str) else None,
        "usage": {k: usage[k] for k in _USAGE if _number(usage.get(k))},
        "median_latency_seconds": median(latency) if latency else None,
    }, rows


def _stats(rows: list[dict], timeout=None) -> dict:
    """Keep transfer on harder tasks visible even when basic tasks dominate the sample."""
    result = profile(rows)
    if timeout is not None:
        result["checkpoint"] = checkpoint_metrics(rows, timeout)
    groups = defaultdict(list)
    for row in rows:
        groups[row["ability"]].append(row)
    result["paired_by_ability"] = {}
    for ability, group in groups.items():
        subset = profile(group) if len(groups) > 1 else result
        result["paired_by_ability"][ability] = {
            key: subset[key] for key in ("pairs", "transfer", "all_permutations", "all_targets")
        }
    return result


def _comparison(sources: list[Path]) -> dict:
    runs = []
    indexes = []
    metadata = {}
    for path in sources:
        run, rows = _read(path)
        if runs and run["dataset_hash"] != runs[0]["dataset_hash"]:
            raise ValueError("只能对比同一题库的实验，请核对 dataset_hash")
        if runs and run["protocol"] != runs[0]["protocol"]:
            raise ValueError("不能混合比较 strict 与 checkpoint，请分别按协议生成报告")
        if runs and run.get("timeout_seconds") != runs[0].get("timeout_seconds"):
            raise ValueError("检查点实验的整题时限不一致，请分别比较相同时限的实验")
        for key, row in rows.items():
            signature = tuple(row[k] for k in (*_DIMENSIONS, "chance"))
            if metadata.setdefault(key, signature) != signature:
                raise ValueError(f"同一题号的诊断条件不一致 {key}")
        runs.append(run)
        indexes.append(rows)

    totals = [r["dataset_total"] for r in runs if r["dataset_total"] is not None]
    total = totals[0] if totals else None
    if any(type(t) is not int or t < len(metadata) or t != total for t in totals):
        raise ValueError("题库总题数与实验范围不一致")
    common = set(indexes[0])
    for rows in indexes[1:]:
        common.intersection_update(rows)
    ids = sorted(common)
    baseline = indexes[0]
    for run, rows in zip(runs, indexes, strict=True):
        run["coverage"] = len(rows) / len(metadata)
        run["dataset_coverage"] = len(rows) / total if total else None
        timeout = run.get("timeout_seconds")
        run["profile"] = _stats(list(rows.values()), timeout)
        run["common"] = None
        if not common:
            continue
        run["common"] = (
            run["profile"]
            if len(common) == len(rows)
            else _stats([rows[key] for key in ids], timeout)
        )
        # All runs use the same denominator, including failures and invalid answers.
        run["vs_first"] = {
            "gained": sum(rows[k]["correct"] and not baseline[k]["correct"] for k in ids),
            "lost": sum(not rows[k]["correct"] and baseline[k]["correct"] for k in ids),
        }
    return {
        "task": "diagnostic",
        "protocol": runs[0]["protocol"],
        "timeout_seconds": runs[0].get("timeout_seconds"),
        "dataset_hash": runs[0]["dataset_hash"],
        "dataset_total": total,
        "union_total": len(metadata),
        "common_total": len(ids),
        "common_ids": ids,
        "runs": runs,
    }


def compare_runs(runs: list[Path], out: Path) -> dict:
    """Write a standalone HTML report and companion JSON from run directories or scores."""
    if not runs:
        raise ValueError("请提供至少一个实验目录或评分报告")
    sources = [(p / "summary.json" if p.is_dir() else p).resolve() for p in runs]
    if len(set(sources)) != len(sources):
        raise ValueError("输入的实验重复")
    dest = out.resolve()
    sidecar = dest.with_suffix(".json")
    if dest.suffix.lower() not in {".html", ".htm"} or "public" in dest.parts:
        raise ValueError("请选择 public 目录以外的 .html 或 .htm 文件")
    if (
        out.is_symlink()
        or sidecar.is_symlink()
        or sidecar in sources
        or any(
            dest.parent == p.parent
            and dest.stem.lower() in {"summary", "config", "report"}
            and p.name == "summary.json"
            for p in sources
        )
    ):
        raise ValueError("对比报告不能覆盖输入、实验文件或符号链接")

    result = _comparison(sources)
    payload = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    assets = files("mrbench").joinpath("assets")
    html = (
        assets.joinpath("compare.html")
        .read_text(encoding="utf-8")
        .replace(
            "/* STYLE */",
            "\n".join(
                assets.joinpath(name).read_text(encoding="utf-8")
                for name in ("compare.css", "report.checkpoint.css")
            ),
        )
        .replace(
            "/* SCRIPT */",
            "\n".join(
                assets.joinpath(name).read_text(encoding="utf-8")
                for name in ("report.checkpoint.js", "compare.js")
            ),
        )
        .replace("<!-- DATA -->", payload.replace("<", "\\u003c"))
    )
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(html, encoding="utf-8")
    write_json(sidecar, result)
    return result
