"""Resolve a run before sending anything. Snapshots exclude authentication values."""

from __future__ import annotations

import hashlib
import json
from collections import Counter
from pathlib import Path

from . import __version__
from .checkpoint import MAX_CHECKPOINTS
from .checkpoint import prompt as checkpoint_prompt
from .evaluator import select_items
from .models import load_models
from .storage import load_items
from .validation import check_integrity


def fingerprint(record):
    return hashlib.sha256(
        json.dumps(record, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def stages(task, model, encoder, decoder):
    if task == "relay":
        if model and not (encoder or decoder):
            return {"describe": model, "build": model}
        if encoder and decoder and not model:
            return {"describe": encoder, "build": decoder}
        raise ValueError("relay 请给出 --model 或同时给出 --encoder、--decoder")
    if not model or encoder or decoder:
        raise ValueError(f"{task} 需要一个 --model")
    return {task: model}


def prepare(
    dataset,
    models_file,
    task,
    aliases,
    *,
    limit=None,
    view=None,
    difficulty=None,
    concurrency=None,
    max_retries=None,
    timeout=None,
    cache=True,
    offset=0,
    suite=None,
    ability=None,
    modality=None,
    variant=None,
    stream=None,
    protocol="strict",
):
    if protocol not in ("strict", "checkpoint"):
        raise ValueError("protocol 应为 strict 或 checkpoint")
    if task in ("match", "build", "diagnostic") and view:
        raise ValueError("仅重建、描述与 Relay 可按视图筛选")
    if limit is not None and limit < 1 or offset < 0:
        raise ValueError("limit 应为正整数，offset 不能为负数")
    if concurrency is not None and not 1 <= concurrency <= 64:
        raise ValueError("concurrency 取值 1–64")
    root = dataset.resolve()
    meta = check_integrity(root)
    items = select_items(load_items(root), task)
    filters = dict(suite=suite, ability=ability, modality=modality, variant=variant)
    if task == "diagnostic":
        from .diagnostic import select_diagnostic

        items = select_diagnostic(items, **filters)
    elif any(filters.values()):
        raise ValueError("仅诊断题库支持 --suite、--ability、--modality 和 --variant")
    items = [
        i
        for i in items
        if (not view or i["type"] == view) and (not difficulty or i["difficulty"] == difficulty)
    ][offset:][:limit]
    if not items:
        raise ValueError(f"当前题库和筛选条件下没有可运行的 {task} 题目")
    registry = load_models(models_file)
    endpoints = {}
    for stage, name in aliases.items():
        if name not in registry:
            raise ValueError(f"模型别名 {name} 未配置")
        spec = registry[name]
        if stage != "build" and not spec.vision and any(i["images"] for i in items):
            if task == "diagnostic":
                raise ValueError(
                    f"{name} 是文本模型，选题含 PNG。可指定 --modality svg,voxlang,coordinates"
                )
            raise ValueError(f"{name} 未启用图片输入，无法执行 {stage}")
        overrides = {
            "stream": stream,
            "concurrency": concurrency,
            "max_retries": max_retries,
            "timeout_seconds": timeout,
        }
        spec = spec.model_copy(update={k: v for k, v in overrides.items() if v is not None})
        endpoints[name] = spec
    if protocol == "checkpoint":
        if len({spec.timeout_seconds for spec in endpoints.values()}) > 1:
            raise ValueError("检查点协议的 Relay 共用题目时限，请用 --timeout 指定统一秒数")
        cache = False
    snapshots = {}
    for name, spec in endpoints.items():
        snapshots[name] = {
            **spec.model_dump(exclude={"base_url"}, exclude_none=True),
            "endpoint_hash": fingerprint(spec.endpoint),
        }
    plan = {
        "version": __version__,
        "protocol": protocol,
        "dataset": str(root),
        "dataset_hash": meta["dataset_hash"],
        "models_file": str(models_file.resolve()),
        "task": task,
        "models": aliases,
        "settings": snapshots,
        "selection": {
            **({"stream": stream} if stream is not None else {}),
            "limit": limit,
            "offset": offset,
            "view": view,
            "difficulty": difficulty,
            "concurrency": concurrency,
            **({"max_retries": max_retries} if max_retries is not None else {}),
            **({"timeout": timeout} if timeout is not None else {}),
            "cache": cache,
        },
        "ids": [i["id"] for i in items],
    }
    if task == "diagnostic":
        plan["selection"].update(filters)
        plan["dataset_total"] = meta["item_count"]
        prompt_sizes = [len(i["prompt"]) for i in items]
        if protocol == "checkpoint":
            seconds = endpoints[aliases["diagnostic"]].timeout_seconds
            prompt_sizes = [len(checkpoint_prompt(i["prompt"], seconds)) for i in items]
        plan["input_summary"] = {
            "by_modality": dict(Counter(i["modality"] for i in items)),
            "by_ability": dict(Counter(i["ability"] for i in items)),
            "max_prompt_chars": max(prompt_sizes),
            "total_prompt_chars": sum(prompt_sizes),
        }
    return plan, items, endpoints


def restore(run: Path, models_file: Path | None):
    old = json.loads((run / "config.json").read_text(encoding="utf-8"))
    config = models_file or Path(old["models_file"])
    plan, items, endpoints = prepare(
        Path(old["dataset"]),
        config,
        old["task"],
        old["models"],
        protocol=old.get("protocol", "strict"),
        **old["selection"],
    )
    # A slower gateway may need a larger timeout. Preserve the original request
    # identities, but allow the operator to change transport settings on resume.
    operational = {"timeout_seconds", "concurrency", "rpm", "max_retries", "stream", "stream_usage"}
    if plan["protocol"] == "checkpoint":
        operational.remove("timeout_seconds")
    for alias, settings in plan["settings"].items():
        original = old["settings"][alias]
        if {k: v for k, v in settings.items() if k not in operational} == {
            k: v for k, v in original.items() if k not in operational
        }:
            plan["settings"][alias] = original
    if plan != {**old, "models_file": str(config.resolve())}:
        raise ValueError("题库、版本或模型参数与原记录不一致，请新开实验")
    return plan, items, endpoints


def needs_request(entry, protocol):
    """Timeout is a scored outcome under a fixed budget, even without a candidate."""
    if entry is None:
        return True
    if protocol == "checkpoint":
        return entry["status"] == "api_error" and not entry.get("checkpoints")
    return entry["status"] in ("timeout", "api_error")


def forecast(plan, endpoints, input_tokens=None, output_tokens=None, *, resume=None):
    if (input_tokens is None) != (output_tokens is None):
        raise ValueError("请同时提供每次请求的输入和输出 token 估计")
    n = len(plan["ids"])
    previous = {}
    if resume and (resume / "responses.jsonl").is_file():
        with (resume / "responses.jsonl").open(encoding="utf-8") as f:
            for line in f:
                if line.endswith("\n"):
                    entry = json.loads(line)
                    previous[entry["id"], entry["stage"]] = entry
    remaining = dict.fromkeys(plan["models"], 0)
    for key in plan["ids"]:
        for stage in plan["models"]:
            entry = previous.get((key, stage))
            if needs_request(entry, plan.get("protocol")):
                remaining[stage] += 1
            elif entry["status"] != "ok":
                break
    totals = {
        "task": plan["task"],
        "protocol": plan.get("protocol", "strict"),
        "models": plan["models"],
        "items": n,
        "planned_requests": sum(remaining.values()),
        "requests_by_stage": remaining,
        "stream": {name: model.stream for name, model in endpoints.items()},
        "estimated_cost_usd": None,
    }
    if totals["protocol"] == "checkpoint":
        totals.update(
            timeout_seconds=next(iter(endpoints.values())).timeout_seconds,
            max_checkpoints_per_stage=MAX_CHECKPOINTS,
            max_requests_before_retries=totals["planned_requests"] * (1 + MAX_CHECKPOINTS),
            estimate_basis="每阶段一轮的基线估计，后续检查点轮次和重试会增加用量",
        )
    if "input_summary" in plan:
        totals["input_summary"] = plan["input_summary"]
    if input_tokens is not None:
        prices = [
            (endpoints[name].pricing, remaining[stage])
            for stage, name in plan["models"].items()
            if remaining[stage]
        ]
        if all(price for price, _ in prices):
            totals["estimated_cost_usd"] = (
                sum(
                    count * (p.input * input_tokens + p.output * output_tokens)
                    for p, count in prices
                )
                / 1e6
            )
    return totals
