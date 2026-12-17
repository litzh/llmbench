"""Offline, read-only review of the public-facing metrics and individual responses."""

import json
import os
from importlib.resources import files
from pathlib import Path
from urllib.parse import quote

TASKS = ("match", "reconstruct", "describe", "build", "relay", "diagnostic")
SCORES = (
    "total",
    "valid",
    "correct",
    "accuracy",
    "accuracy_ci95",
    "exact_matches",
    "exact_match_rate",
    "exact_match_rate_ci95",
    "mean_3d_iou",
    "mirror_error_rate",
    "mirror_selection_rate",
    "valid_accuracy",
    "valid_exact_match_rate",
)
GROUPS = (
    "by_ability",
    "by_modality",
    "by_variant",
    "by_difficulty",
    "by_type",
    "by_angle",
    "by_cube_count",
    "by_segment_count",
    "by_branch_count",
)
USAGE = (
    "unmetered_requests",
    "estimated_input_tokens",
    "estimated_output_tokens",
    "input_tps",
    "output_tps",
    "requests",
    "cache_hits",
    "input_tokens",
    "output_tokens",
    "cost_usd",
    "elapsed_seconds",
    "unpriced_requests",
)
DETAILS = (
    "ability",
    "modality",
    "variant",
    "prompt",
    "id",
    "shape_id",
    "type",
    "difficulty",
    "status",
    "angle",
    "cube_count",
    "segment_count",
    "branch_count",
    "answer",
    "predicted",
    "selected_distractors",
    "iou",
    "mirror_iou",
    "missing_cubes",
    "extra_cubes",
    "response",
    "description",
    "reference_dsl",
    "error",
    "latency_seconds",
    "model",
)
CHECKPOINT = (
    "timeout_seconds",
    "final_accuracy",
    "budget_accuracy",
    "checkpoint_coverage",
    "timeouts",
    "recovered",
    "timeout_recovery",
    "first_answer_seconds",
    "revision_count",
    "revision_gain",
)


def protocol_info(summary: dict) -> dict:
    """Legacy reports used strict single-turn evaluation exclusively."""
    protocol = summary.get("protocol", "strict")
    if protocol == "strict" and "checkpoint" not in summary:
        return {"protocol": "strict"}
    metrics = summary.get("checkpoint")
    if protocol != "checkpoint" or not isinstance(metrics, dict):
        raise ValueError("报告的评测协议与检查点信息不一致")
    limit = metrics.get("timeout_seconds")
    if type(limit) not in (int, float) or not 0 < limit <= 3600:
        raise ValueError("检查点协议需要有效的整题时限")
    return {"protocol": protocol, "timeout_seconds": limit}


def _select(data: dict, keys: tuple[str, ...]) -> dict:
    """Keep only known display fields. Never serialize config, request or provider payloads."""
    return {
        key: data[key]
        for key in keys
        if key in data
        and (
            isinstance(data[key], str | int | float)
            or isinstance(data[key], list)
            and all(isinstance(x, str | int | float) for x in data[key])
        )
    }


def _image_url(run: Path, output: Path, value: str) -> str:
    # A source image may live in a sibling dataset. Only link relative PNG files,
    # never read files into the page or pass through a provider URL.
    if not isinstance(value, str) or ":" in value or "\\" in value or "\0" in value:
        raise ValueError("报告图片必须是相对实验目录的本地 PNG 路径")
    path = Path(value)
    if path.is_absolute() or path.suffix.lower() != ".png":
        raise ValueError("报告图片必须是相对实验目录的本地 PNG 路径")
    return quote(Path(os.path.relpath(run / path, output.parent)).as_posix(), safe="/")


def _payload(run: Path, output: Path) -> dict:
    summary = json.loads((run / "summary.json").read_text(encoding="utf-8"))
    if not isinstance(summary, dict) or summary.get("task") not in TASKS:
        raise ValueError("实验摘要缺少有效任务类型")
    rows = summary.get("details")
    if not isinstance(rows, list) or summary.get("total") != len(rows):
        raise ValueError("实验摘要的明细条数与总题数不符")
    data = _select(summary, ("task", "dataset_hash", *SCORES))
    data.update(protocol_info(summary))
    if data["protocol"] == "checkpoint":
        cp = summary["checkpoint"]
        data["checkpoint"] = {
            **_select(cp, CHECKPOINT),
            "budget_curve": [
                _select(p, ("seconds", "accuracy", "answered", "correct"))
                for p in cp.get("budget_curve", [])
            ],
        }
    data["run"] = run.name
    data["usage"] = _select(summary.get("usage", {}), USAGE)
    # Ordering is deliberate: Relay shows the encoder before the decoder.
    data["models"] = _select(summary.get("models", {}), TASKS)
    data["model_ids"] = _select(summary.get("model_ids", {}), data["models"].values())
    for group in GROUPS:
        if summary.get(group):
            data[group] = {
                label: _select(metrics, SCORES) for label, metrics in summary[group].items()
            }
    data["details"] = []
    for row in rows:
        if not isinstance(row, dict) or not row.get("id") or not row.get("status"):
            raise ValueError("实验明细缺少题号或状态")
        item = _select(row, DETAILS)
        if data["protocol"] == "checkpoint":
            item.update(_select(row, ("timed_out", "recovered", "first_answer_seconds")))
            item["checkpoints"] = [
                _select(e, ("elapsed_seconds", "answer", "status", "correct", "valid"))
                for e in row.get("checkpoints", [])
            ]
        elif "checkpoints" in row:
            raise ValueError("检查点明细与 strict 协议不匹配")
        for field in ("image", "diff_image"):
            if row.get(field):
                item[field] = _image_url(run, output, row[field])
        data["details"].append(item)
    return data


def write_report(run: Path, output: Path | None = None) -> Path:
    """Render a self-contained HTML app with local links to input and diff images."""
    output = output or run / "report.html"
    dest = output.resolve()
    if dest.suffix.lower() not in {".html", ".htm"} or "public" in dest.parts:
        raise ValueError("报告含答案，请指定 public 目录以外的 .html 或 .htm 文件")
    data = json.dumps(
        _payload(run.resolve(), dest), ensure_ascii=False, allow_nan=False, separators=(",", ":")
    )
    assets = files("mrbench").joinpath("assets")
    html = (
        assets.joinpath("report.html")
        .read_text(encoding="utf-8")
        .replace(
            "/* STYLE */",
            "\n".join(
                assets.joinpath(name).read_text(encoding="utf-8")
                for name in ("report.css", "report.checkpoint.css")
            ),
        )
        .replace(
            "/* SCRIPT */",
            "\n".join(
                assets.joinpath(name).read_text(encoding="utf-8")
                for name in ("diagnostic.js", "report.checkpoint.js", "report.js")
            ),
        )
        .replace("<!-- DATA -->", data.replace("<", "\\u003c"))
    )
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(html, encoding="utf-8")
    return output
