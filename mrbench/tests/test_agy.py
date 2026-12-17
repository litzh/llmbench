"""Exercise the AGY host using small public fixtures and local file descriptors."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace

import pytest

from mrbench import agy
from mrbench.checkpoint import MAX_CHECKPOINTS, TOOL, prompt
from mrbench.cli import main
from mrbench.evaluator import score_items
from mrbench.storage import read_lines, write_lines

pytestmark = pytest.mark.skipif(os.name != "posix", reason="POSIX adapter")


@pytest.fixture
def public(tmp_path):
    path = tmp_path / "public/match.jsonl"
    write_lines(
        path,
        [
            dict(id=key, task="match", prompt="选项？", type="choice", images=["images/a.png"])
            for key in ("a", "b")
        ],
    )
    return path


def run(public, out, data, monkeypatch, key="a", timeout=5):
    r, w = os.pipe()
    with os.fdopen(w, "wb") as stream:
        stream.write(data)
    with os.fdopen(r) as stream, monkeypatch.context() as ctx:
        ctx.setattr(agy.sys, "stdin", stream)
        return main(["agy", "serve", str(public), key, "-o", str(out), "--timeout", str(timeout)])


def test_stdio_calls_and_isolation(public, tmp_path, monkeypatch, capsys):
    out = tmp_path / "predictions.jsonl"
    data = b'{"answer":"B"}\n{}\n{"final":"ANSWER: A"}\n'
    assert run(public, out, data, monkeypatch) == 0
    messages = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert [m["event"] for m in messages] == ["ready", "checkpoint", "checkpoint", "done"]
    assert messages[0]["tools"] == [TOOL]
    assert messages[0]["prompt"] == prompt("选项？", 5)
    assert messages[2]["saved_answer"] == "B"
    assert "correct" not in str(messages)
    assert run(public, out, data, monkeypatch) == 2
    assert run(public, out, data, monkeypatch, key="b", timeout=2) == 2
    assert run(public, out, b'{"final":"C"}\n', monkeypatch, key="b") == 0
    a, b = read_lines(out)
    assert a["response"] == "ANSWER: A"
    assert a["protocol"] == "checkpoint" and a["timeout_seconds"] == 5
    assert [cp["answer"] for cp in a["checkpoints"]] == ["B", None]
    assert b["response"] == "C" and b["checkpoints"] == []


def test_real_timer_closes_without_final(public, tmp_path, monkeypatch, capsys):
    out = tmp_path / "predictions.jsonl"
    assert run(public, out, b'{"answer":"B"}\n{"final":"A"', monkeypatch, timeout=1) == 0
    messages = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert messages[-1]["event"] == "done" and messages[-1]["status"] == "timeout"
    (row,) = read_lines(out)
    assert row["status"] == "timeout" and row["latency_seconds"] == 1
    assert row["response"] == ""
    item = dict(
        id="a",
        shape_id="shape",
        answer=["B"],
        type="choice",
        difficulty="easy",
        cube_count=4,
        segment_count=3,
        branch_count=0,
        angle=75,
        options=[{"kind": "correct", "label": "B"}, {"kind": "mirror", "label": "A"}],
    )
    report = score_items([item], "match", {"a": row})
    assert report["checkpoint"]["final_accuracy"] == 0
    assert report["checkpoint"]["budget_accuracy"] == 1
    assert report["details"][0]["recovered"]


def test_resume_does_not_buy_time(public, tmp_path, monkeypatch):
    out = tmp_path / "predictions.jsonl"
    now = [1]
    monkeypatch.setattr(agy, "time", SimpleNamespace(monotonic=lambda: now[0]))

    def interrupted(until, pending):
        now[0] = 2
        yield b'{"answer":"C"}'
        raise KeyboardInterrupt

    monkeypatch.setattr(agy, "_input", interrupted)
    with pytest.raises(KeyboardInterrupt):
        agy.serve(public, "a", out, 5)
    now[0] = 6
    with pytest.raises(ValueError, match="时限"):
        agy.serve(public, "a", out, 10)
    agy.serve(public, "a", out, 5)
    (row,) = read_lines(out)
    assert row["status"] == "timeout" and row["checkpoints"][0]["answer"] == "C"


def test_idle_host_reminders(public, tmp_path, monkeypatch, capsys):
    now = [0]
    monkeypatch.setattr(agy, "time", SimpleNamespace(monotonic=lambda: now[0]))

    def wait(until, pending):
        now[0] = until
        return ()

    monkeypatch.setattr(agy, "_input", wait)
    agy.serve(public, "a", tmp_path / "predictions.jsonl", 600)
    messages = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    timers = [(m["elapsed_seconds"], m["status"]) for m in messages if m["event"] == "timer"]
    assert timers == [(300, "reminder"), (480, "warning"), (570, "urgent")]


@pytest.mark.parametrize(
    "line",
    [
        b'{"answer":true}',
        b'{"tool":"foo"}',
        b'{"answer":"A","answer":"B"}',
        b'{"final":"A","answer":"A"}',
        b'{"elapsed_seconds":0}',
        b'{"answer":""}',
        b"[]",
    ],
)
def test_invalid_tool_requests(public, tmp_path, monkeypatch, line):
    out = tmp_path / "predictions.jsonl"
    assert run(public, out, line + b'\n{"final":"A"}\n', monkeypatch) == 0
    (row,) = read_lines(out)
    assert row["status"] == "tool_call" and not row["checkpoints"] and not row["response"]


def test_max_checkpoints_and_public_scope(public, tmp_path, monkeypatch):
    out = tmp_path / "predictions.jsonl"
    data = b"{}\n" * (MAX_CHECKPOINTS + 1) + b'{"final":"A"}\n'
    assert run(public, public.parent / "bad.jsonl", data, monkeypatch) == 2
    assert run(public, out, data, monkeypatch) == 0
    (row,) = read_lines(out)
    assert row["status"] == "tool_call"
    assert len(row["checkpoints"]) == MAX_CHECKPOINTS
    assert row["checkpoints"][-1]["status"] == "urgent"


def test_shared_output_parallel_questions(public, tmp_path, monkeypatch):
    out = tmp_path / "predictions.jsonl"
    barrier = Barrier(2, timeout=5)

    def simultaneous(until, pending):
        barrier.wait()
        yield b'{"answer":"C"}'
        yield b'{"final":"A"}'

    monkeypatch.setattr(agy, "_input", simultaneous)
    with ThreadPoolExecutor(2) as pool:
        jobs = [pool.submit(agy.serve, public, key, out, 15) for key in ("a", "b")]
        for job in jobs:
            job.result()
    rows = read_lines(out)
    assert sorted(r["id"] for r in rows) == ["a", "b"]
    assert all(r["response"] == "A" and len(r["checkpoints"]) == 1 for r in rows)


def test_deadline_and_partial_line(public, tmp_path, monkeypatch):
    out = tmp_path / "predictions.jsonl"
    now = [0]
    monkeypatch.setattr(agy, "time", SimpleNamespace(monotonic=lambda: now[0]))

    def parts(until, pending):
        if until == 5:
            pending.extend(b'{"answer":"')
            now[0] = until
        else:
            yield bytes(pending) + b'B"}'
            now[0] = 10
            yield b'{"final":"A"}'

    monkeypatch.setattr(agy, "_input", parts)
    agy.serve(public, "a", out, 10)
    (row,) = read_lines(out)
    assert row["status"] == "timeout" and row["response"] == ""
    assert row["checkpoints"] == [{"elapsed_seconds": 5, "answer": "B", "status": "reminder"}]
