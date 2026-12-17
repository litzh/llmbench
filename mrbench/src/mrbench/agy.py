"""One public question per process. JSONL on stdio, all timing owned by the host."""

from __future__ import annotations

import json
import os
import re
import select
import sys
import time
from pathlib import Path

import typer

from .checkpoint import MAX_ARGUMENTS, MAX_CHECKPOINTS, TOOL, feedback, parse_call, prompt
from .journal import append, recover

app = typer.Typer(no_args_is_help=True, help="AGY 等外部宿主的单题计时与暂存适配器。")


def _question(public, key):
    if not re.fullmatch(r"[\w-]{1,128}", key):
        raise ValueError("请使用完整的公开题号")
    with public.open(encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            if not isinstance(row, dict) or set(row) != {"id", "task", "type", "prompt", "images"}:
                raise ValueError("只接受 public 下的公开题面 JSONL")
            if row["id"] == key:
                if not isinstance(row["prompt"], str) or not isinstance(row["images"], list):
                    raise ValueError("公开题面字段格式错误")
                for image in row["images"]:
                    if not isinstance(image, str):
                        raise ValueError("图片路径格式错误")
                    path = Path(image)
                    if (
                        path.parent != Path("images")
                        or path.suffix != ".png"
                        or not (public.parent / path)
                        .resolve()
                        .is_relative_to(public.parent.resolve())
                    ):
                        raise ValueError("仅允许相对 PNG 图片路径")
                return row
    raise ValueError("公开题面中没有此题号")


def _send(event, **fields):
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


def _input(until, pending):
    """Read complete lines while retaining timer wakeups even during a partial write."""
    fd = sys.stdin.fileno()
    while (remaining := until - time.monotonic()) > 0:
        if not select.select([fd], [], [], remaining)[0]:
            break
        chunk = os.read(fd, 65536)
        if not chunk:
            # A disconnected host cannot supply another answer. The timer still runs.
            time.sleep(max(0, until - time.monotonic()))
            break
        pending.extend(chunk)
        while (end := pending.find(b"\n")) != -1:
            yield bytes(pending[:end])
            del pending[: end + 1]
        if len(pending) > MAX_ARGUMENTS:
            yield bytes(pending)
            return


def _request(line):
    if len(line) > MAX_ARGUMENTS:
        raise ValueError("输入过长")
    raw = line.decode("utf-8")
    # Keep duplicate keys visible. Only a single final field is a host submission.
    obj = json.loads(raw, object_pairs_hook=list)
    if isinstance(obj, list) and len(obj) == 1 and isinstance(obj[0], tuple):
        key, value = obj[0]
        if key == "final" and isinstance(value, str):
            value.encode("utf-8")
            return True, value
    call = {"type": "function", "id": "agy", "function": {"name": "checkpoint", "arguments": raw}}
    return False, parse_call([call])[1]


def _session(question, state, started, timeout, events):
    """Only a complete line received before the absolute deadline can change state."""
    saved = next((e["answer"] for e in reversed(events) if e["answer"] is not None), None)
    row = dict(
        id=question["id"],
        protocol="checkpoint",
        timeout_seconds=timeout,
        checkpoints=events,
        status="timeout",
        latency_seconds=timeout,
        response="",
    )
    remaining = started + timeout - time.monotonic()
    if remaining <= 0:
        return row
    _send(
        "ready",
        id=question["id"],
        prompt=prompt(question["prompt"], timeout),
        images=question["images"],
        tools=[TOOL],
        timeout_seconds=timeout,
        checkpoints=events,
        remaining_seconds=remaining,
    )
    pending = bytearray()
    notified = None
    for fraction in (0.5, 0.8, 0.95, 1):
        for line in _input(started + fraction * timeout, pending):
            elapsed = time.monotonic() - started
            if elapsed >= timeout:
                return row
            try:
                final, answer = _request(line)
                if final:
                    if not answer.strip():
                        return dict(row, status="empty_response", latency_seconds=elapsed)
                    return dict(row, status="ok", latency_seconds=elapsed, response=answer)
                if len(events) >= MAX_CHECKPOINTS or (events and events[-1]["status"] == "urgent"):
                    raise ValueError("检查点次数已用完")
            except (ValueError, RecursionError):
                return dict(row, status="tool_call", latency_seconds=elapsed)
            if answer is not None:
                saved = answer
            result = feedback(elapsed, timeout, saved, len(events) + 1)
            event = dict(elapsed_seconds=elapsed, answer=answer, status=result["status"])
            append(state, event)
            events.append(event)
            _send("checkpoint", **result)
        elapsed = time.monotonic() - started
        if elapsed >= timeout:
            break
        info = feedback(elapsed, timeout, saved, len(events))
        if info["status"] != notified:
            info.pop("saved_answer")
            _send("timer", **info)
            notified = info["status"]
    return row


def _record(path, key, timeout, result=None):
    """Serialize only short file transactions. Other questions may run simultaneously."""
    import fcntl

    with path.open("a+", encoding="utf-8") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        f.seek(0)
        for line in f:
            row = json.loads(line)
            if (
                not isinstance(row, dict)
                or row.get("protocol") != "checkpoint"
                or row.get("timeout_seconds") != timeout
                or not line.endswith("\n")
            ):
                raise ValueError("预测文件格式、协议或时限不一致")
            if row.get("id") == key:
                raise ValueError("该题已完成，请更换题号或输出文件")
        if result is not None:
            f.write(json.dumps(result, ensure_ascii=False) + "\n")
            f.flush()
            os.fsync(f.fileno())


@app.command("serve")
def serve(
    public: Path = typer.Argument(..., exists=True, dir_okay=False, help="公开题面 JSONL。"),
    item_id: str = typer.Argument(..., help="完整题号，一个进程只处理此题。"),
    out: Path = typer.Option(..., "--out", "-o", help="追加到此预测 JSONL，可由多题共用。"),
    timeout: int = typer.Option(600, min=1, max=3600, help="整题总时限，单位为秒。"),
):
    """通过标准输入输出逐行交换 JSON，记录可供 score 复核的限时预测。"""
    if os.name != "posix":
        raise ValueError("AGY 适配器需要 macOS 或 Linux")
    import fcntl

    question = _question(public, item_id)
    out = out.resolve()
    if out.suffix != ".jsonl" or "public" in out.parts or out == public.resolve():
        raise ValueError("输出需为 public 目录外的独立 JSONL 文件")
    folder = out.parent / f".{out.name}.agy"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    state = folder / f"{item_id}.jsonl"
    with state.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("此题正在运行") from None
        _record(out, item_id, timeout)
        records = recover(state)
        if records:
            meta, *events = records
            started = meta["started"]
            if timeout != meta["timeout"] or str(public.resolve()) != meta["public"]:
                raise ValueError("不能更换进行中题目的时限或题面")
            if time.monotonic() - started < (events[-1]["elapsed_seconds"] if events else 0):
                raise ValueError("计时基准发生变化，请新建一次实验")
        else:
            started, events = time.monotonic(), []
            append(state, dict(started=started, timeout=timeout, public=str(public.resolve())))
        result = _session(question, state, started, timeout, events)
        _record(out, item_id, timeout, result)
    _send("done", id=item_id, status=result["status"])
