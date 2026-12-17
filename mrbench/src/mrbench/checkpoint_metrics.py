"""Score a finished checkpoint trace offline. The tool never imports this module."""

from __future__ import annotations

import math
from statistics import median

from .checkpoint import MAX_CHECKPOINTS, feedback, validate_answer
from .evaluator import VALID, _match, _reconstruct, _score_items
from .language import description_error

SUCCESS = {"correct", "exact_match", "described"}


def _seconds(value):
    return type(value) in (int, float) and 0 <= value <= 3600 and math.isfinite(value)


def _candidate(item, task, text):
    if task == "describe":
        return "invalid_description" if description_error(text) else "described"
    if task == "match" or (task == "diagnostic" and item["type"] != "reconstruct"):
        return _match(item, text)["status"]
    return _reconstruct(item, text, None)["status"]


def _trace(item, task, row, timeout):
    events = row.get("checkpoints", [])
    latency = row.get("latency_seconds")
    if (
        not isinstance(events, list)
        or len(events) > MAX_CHECKPOINTS
        or not _seconds(latency)
        or latency > timeout
        or (latency == timeout and row.get("status") in (None, "ok"))
    ):
        raise ValueError(f"{item['id']} 检查点次数、耗时或提交时间无效")
    last = 0
    trace = []
    for i, event in enumerate(events, 1):
        if not isinstance(event, dict):
            raise ValueError("检查点需要 JSON 对象")
        t = event.get("elapsed_seconds")
        if (
            not _seconds(t)
            or not last <= t <= latency
            or t >= timeout
            or (trace and trace[-1]["status"] == "urgent")
        ):
            raise ValueError(f"{item['id']} 检查点时间超出预算或顺序错误")
        answer = event.get("answer")
        validate_answer(answer)
        state = feedback(t, timeout, None, i)["status"]
        candidate = {"elapsed_seconds": t, "answer": answer, "status": state}
        if answer is not None:
            score = _candidate(item, task, answer)
            candidate.update(valid=score in VALID, correct=score in SUCCESS)
        trace.append(candidate)
        last = t
    return trace


def checkpoint_metrics(details, timeout):
    total = len(details)
    timeouts = sum(r["timed_out"] for r in details)
    recovered = sum(r["recovered"] for r in details)
    first = []
    revisions = []
    # Replay the latest valid submission at each cutoff, never the best past score.
    cutoffs = sorted({x for x in (30, 60, 120, 300, 600, timeout) if x <= timeout})
    curve = {t: {"seconds": t, "answered": 0, "correct": 0} for t in cutoffs}
    for row in details:
        saved = [e for e in row["checkpoints"] if e.get("valid")]
        valid = row["status"] in VALID
        final = valid and not row["timed_out"]
        row["final_correct"] = final and row["status"] in SUCCESS
        row["first_answer_seconds"] = (
            saved[0]["elapsed_seconds"] if saved else row["latency_seconds"] if final else None
        )
        if row["first_answer_seconds"] is not None:
            first.append(row["first_answer_seconds"])
        if saved and final:
            revisions.append(int(row["final_correct"]) - int(saved[0]["correct"]))
        for t, point in curve.items():
            if row["latency_seconds"] <= t:
                point["answered"] += valid
                point["correct"] += row["status"] in SUCCESS
            else:
                prior = next((e for e in reversed(saved) if e["elapsed_seconds"] <= t), None)
                if prior:
                    point["answered"] += 1
                    point["correct"] += prior["correct"]
    for point in curve.values():
        point["accuracy"] = point["correct"] / total
    return {
        "timeout_seconds": timeout,
        "final_accuracy": sum(r["final_correct"] for r in details) / total,
        "budget_accuracy": curve[timeout]["accuracy"],
        "checkpoint_coverage": sum(
            any(e["answer"] is not None for e in r["checkpoints"]) for r in details
        )
        / total,
        "timeouts": timeouts,
        "recovered": recovered,
        "timeout_recovery": recovered / timeouts if timeouts else None,
        "first_answer_seconds": median(first) if first else None,
        "revision_count": len(revisions),
        "revision_gain": sum(revisions) / len(revisions) if revisions else None,
        "budget_curve": list(curve.values()),
    }


def score_checkpoint(items, task, rows, diff_dir):
    timeout = next(iter(rows.values())).get("timeout_seconds")
    if not _seconds(timeout) or timeout <= 0:
        raise ValueError("checkpoint 预测需要统一的 timeout_seconds（0 到 3600 秒，不能为 0）")
    adjusted, traces = {}, {}
    for item in items:
        key = item["id"]
        if key not in rows:
            traces[key] = []
            continue
        row = rows[key]
        if (
            row.get("protocol") != "checkpoint"
            or not _seconds(row.get("timeout_seconds"))
            or row["timeout_seconds"] != timeout
        ):
            raise ValueError("不允许混合评测协议或单题时限")
        trace = traces[key] = _trace(item, task, row, timeout)
        adjusted[key] = row
        if row.get("status") == "timeout":
            candidate = next((e for e in reversed(trace) if e.get("valid")), None)
            if candidate:
                adjusted[key] = dict(row, status="ok", response=candidate["answer"])
    report = _score_items(items, task, adjusted, diff_dir)
    for detail in report["details"]:
        key = detail["id"]
        row = rows.get(key, {})
        timed_out = row.get("status") == "timeout"
        recovered = timed_out and detail["status"] in VALID
        detail.update(
            checkpoints=traces[key],
            timed_out=timed_out,
            recovered=recovered,
            latency_seconds=row.get("latency_seconds", timeout),
        )
        if recovered:
            detail["response"] = adjusted[key]["response"]
    report.update(protocol="checkpoint", checkpoint=checkpoint_metrics(report["details"], timeout))
    return report
