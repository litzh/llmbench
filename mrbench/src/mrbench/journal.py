"""Append-only stage checkpoints and an optional local cache of encoder text."""

import json
import os
import time
from pathlib import Path
from tempfile import NamedTemporaryFile

from .checkpoint import prompt
from .experiment import fingerprint, needs_request


def atomic_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", dir=path.parent, delete=False, encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, allow_nan=False, indent=2)
        f.write("\n")
    os.replace(f.name, path)


def recover(path):
    """An interrupted append can leave at most one incomplete trailing record."""
    if not path.exists():
        return []
    rows = []
    with path.open("rb+") as f:
        while line := f.readline():
            if not line.endswith(b"\n"):
                f.seek(-len(line), os.SEEK_CUR)
                f.truncate()
                break
            rows.append(json.loads(line))
    return rows


def append(path, row):
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


def usage(log, elapsed):
    uncached = [r for r in log if not r["cached"]]
    events = [turn for r in uncached for turn in r.get("turns", [r])]
    requests = sum(r["attempts"] for r in events)
    priced = [r["cost_usd"] for r in events if r.get("cost_usd") is not None]
    inputs = sum(r.get("input_tokens") or 0 for r in events)
    outputs = sum(r.get("output_tokens") or 0 for r in events)
    approx_in = sum(r.get("estimated_input_tokens") or 0 for r in events)
    approx_out = sum(r.get("estimated_output_tokens") or 0 for r in events)
    return {
        "requests": requests,
        "cache_hits": len(log) - len(uncached),
        "input_tokens": inputs,
        "output_tokens": outputs,
        "total_tokens": inputs + outputs,
        "estimated_input_tokens": approx_in,
        "estimated_output_tokens": approx_out,
        "input_tps": round((inputs + approx_in) / elapsed, 2) if elapsed > 0 else None,
        "output_tps": round((outputs + approx_out) / elapsed, 2) if elapsed > 0 else None,
        "unmetered_requests": requests
        - sum(
            r.get("input_tokens") is not None and r.get("output_tokens") is not None for r in events
        ),
        "unpriced_requests": requests - len(priced),
        "cost_usd": round(sum(priced), 10) if priced or not requests else None,
        "elapsed_seconds": round(elapsed, 3),
    }


class Journal:
    def __init__(self, run, plan, elapsed=0):
        self.run = run
        self.plan = plan
        self.events = recover(run / "responses.jsonl")
        self.started = time.monotonic() - max(
            elapsed, self.events[-1].get("run_elapsed", 0) if self.events else 0
        )
        recover(run / "requests.jsonl")
        self.previous = {(r["id"], r["stage"]): r for r in self.events}
        self.unfinished = {}
        if plan.get("protocol") == "checkpoint":
            for event in recover(run / "checkpoints.jsonl"):
                self.unfinished.setdefault(event["signature"], []).append(event)
        self.cache = run.parent / ".mrbench-cache"

    async def call(self, endpoints, stage, key, text, png=None, image=None, *, spent=0.0):
        from .language import description_error

        alias = self.plan["models"][stage]
        checkpoint = self.plan.get("protocol") == "checkpoint"
        if checkpoint:
            timeout = endpoints[alias].spec.timeout_seconds
            text = prompt(text, timeout - spent)
        signature = fingerprint(
            {
                "version": self.plan["version"],
                "model": alias,
                "settings": self.plan["settings"][alias],
                "stage": stage,
                "item": key,
                "prompt": text,
                **({"protocol": "checkpoint"} if checkpoint else {}),
            }
        )
        old = self.previous.get((key, stage))
        if old and old["signature"] != signature:
            raise ValueError(f"题目 {key} 的 {stage} 阶段请求已变化，请新开实验")
        if not needs_request(old, self.plan.get("protocol")):
            return old
        identity = {"id": key, "stage": stage, "model": alias, "signature": signature}
        cacheable = not checkpoint and stage == "describe" and self.plan["selection"]["cache"]
        path = self.cache / f"{signature}.json"
        answer = None
        if cacheable and path.is_file():
            cached = json.loads(path.read_text(encoding="utf-8"))
            if cached.get("signature") == signature and not description_error(cached["response"]):
                answer = {
                    "response": cached["response"],
                    "status": "ok",
                    "cached": True,
                    "attempts": 0,
                    "latency_seconds": 0.0,
                }
        append(
            self.run / "requests.jsonl",
            {
                **identity,
                "prompt": text,
                "image": image,
                "cached": answer is not None,
                "stream": endpoints[alias].spec.stream,
            },
        )
        if answer is None:

            def persist(event, turn):
                append(
                    self.run / "checkpoints.jsonl",
                    {**identity, **event, "turn": turn, "saved_at": time.time()},
                )

            options = {}
            if checkpoint:
                options = dict(
                    on_checkpoint=persist,
                    spent=spent,
                    timeout=timeout,
                    prior=self.unfinished.get(signature, []),
                )
            answer = await endpoints[alias].answer(text, png, tag=f"{stage}/{key[:8]}", **options)
            answer["cached"] = False
            if stage == "describe" and answer["status"] == "ok":
                if reason := description_error(answer["response"]):
                    answer.update(status="invalid_description", error=reason)
        entry = {**identity, **answer, "run_elapsed": round(time.monotonic() - self.started, 4)}
        append(self.run / "responses.jsonl", entry)
        self.events.append(entry)
        if cacheable and entry["status"] == "ok" and not entry["cached"]:
            atomic_json(path, {"signature": signature, "response": entry["response"]})
        return entry
