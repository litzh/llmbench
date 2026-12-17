"""One independent context per item, or two isolated stages for Relay."""

from __future__ import annotations

import asyncio
import json
import os
import time
from pathlib import Path

import httpx

from .client import Endpoint
from .evaluator import review_details, score_items
from .journal import Journal, atomic_json, usage
from .language import build_prompt, describe_prompt, standard_description
from .report import write_report
from .storage import image_path, write_lines


async def solve(item, journal, endpoints):
    task = journal.plan["task"]
    key = item["id"]
    root = Path(journal.plan["dataset"])
    description = None
    if task == "build":
        description = standard_description(item["dsl"])
        answer = await journal.call(endpoints, "build", key, build_prompt(description))
        calls = [answer]
    elif task == "diagnostic" and not item["images"]:
        answer = await journal.call(endpoints, task, key, item["prompt"])
        calls = [answer]
    else:
        image = item["images"][0]
        png = image_path(root, image).read_bytes()
        stage = "describe" if task == "relay" else task
        prompt = describe_prompt(item["type"]) if stage == "describe" else item["prompt"]
        answer = await journal.call(endpoints, stage, key, prompt, png, image)
        calls = [answer]
        if task == "relay":
            description = answer["response"]
            if answer["status"] == "ok":
                # New text-only message. No image, previous messages, gold data or solver feedback.
                answer = await journal.call(
                    endpoints,
                    "build",
                    key,
                    build_prompt(description),
                    spent=answer["latency_seconds"],
                )
                calls.append(answer)
    result = {k: answer[k] for k in ("id", "model", "response", "status", "error") if k in answer}
    if description is not None:
        result["description"] = description
    result["latency_seconds"] = sum(c["latency_seconds"] for c in calls)
    if journal.plan.get("protocol") == "checkpoint":
        result.update(
            protocol="checkpoint",
            timeout_seconds=answer["timeout_seconds"],
            checkpoints=answer["checkpoints"] if task != "relay" or len(calls) == 2 else [],
        )
    else:
        result["latency_seconds"] = round(result["latency_seconds"], 4)
    return result


def summarize(run, plan, items, results, usage_stats):
    task = plan["task"]
    root = Path(plan["dataset"])
    report = score_items(items, task, results, run / "diffs")
    review_details(report, items, results, root, run)
    for row in report["details"]:
        reply = results[row["id"]]
        for field in ("model", "description", "error", "latency_seconds"):
            if row.get("recovered") and field == "error":
                continue
            if field in reply:
                row[field] = reply[field]
    if task == "diagnostic":
        report["dataset_total"] = plan["dataset_total"]
    report.update(
        usage=usage_stats,
        models=plan["models"],
        model_ids={alias: spec["model"] for alias, spec in plan["settings"].items()},
        dataset_hash=plan["dataset_hash"],
        scorer_version=plan["version"],
    )
    fields = ("id", "response", "status")
    if plan.get("protocol") == "checkpoint":
        fields += ("protocol", "timeout_seconds", "latency_seconds", "checkpoints")
    write_lines(
        run / "predictions.jsonl", [{k: results[key][k] for k in fields} for key in plan["ids"]]
    )
    write_lines(run / "scores.jsonl", report["details"])
    atomic_json(run / "summary.json", report)
    write_report(run)
    if task == "diagnostic":
        from .comparison import compare_runs

        compare_runs([run], run / "profile.html")
    return report


async def execute(
    run, plan, items, specs, *, resume=False, transport=None, progress=None, meter=None
):
    """Only retry transport failures on resume. Successes and wrong answers stay fixed."""
    root = Path(plan["dataset"])
    run = run.resolve()
    if run.is_relative_to(root):
        raise ValueError("请在题库目录外保存实验，防止泄露答案")
    keys = {name: model.credential() for name, model in specs.items()}
    if not resume:
        if run.exists():
            raise ValueError(f"实验目录已存在，请使用 --resume 或更换路径 {run}")
        run.mkdir(mode=0o700, parents=True)
        atomic_json(run / "config.json", plan)
    with (run / "config.json").open("rb") as lock:
        if os.name == "posix":
            import fcntl

            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise ValueError("该实验正在运行，不能同时续跑") from exc
        return await _run_locked(run, plan, items, specs, keys, resume, transport, progress, meter)


async def _run_locked(run, plan, items, specs, keys, resume, transport, progress, meter):
    elapsed = 0
    if resume and (run / "summary.json").exists():
        elapsed = json.loads((run / "summary.json").read_text(encoding="utf-8"))["usage"][
            "elapsed_seconds"
        ]
    journal = Journal(run, plan, elapsed)
    if meter:
        for entry in journal.events:
            meter.record(entry)
    results = {}
    async with httpx.AsyncClient(
        transport=transport, timeout=None, follow_redirects=False
    ) as client:
        endpoints = {
            name: Endpoint(model, client, keys[name], meter=meter) for name, model in specs.items()
        }
        pending = iter(items)

        async def worker():
            for item in pending:
                results[item["id"]] = await solve(item, journal, endpoints)
                if meter:
                    meter.completed = len(results)
                if progress:
                    progress(len(results))

        workers = min(len(items), sum(m.concurrency for m in specs.values()))
        await asyncio.gather(*(worker() for _ in range(workers)))
    stats = usage(journal.events, time.monotonic() - journal.started)
    return summarize(run, plan, items, results, stats)
