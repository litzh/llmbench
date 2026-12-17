"""No external network. Exercise the timer and actual httpx stream lifetime."""

import asyncio
import io
import json

import httpx
import pytest
from rich.console import Console

from mrbench.client import Endpoint, payload
from mrbench.journal import usage
from mrbench.models import Model
from mrbench.monitor import Meter, monitor


def model(**kw):
    return Model(
        base_url="https://mock.test/v1", model="fake", pricing={"input": 2, "output": 4}, **kw
    )


def event(data):
    return ("data: " + json.dumps(data, ensure_ascii=False) + "\r\n\r\n").encode()


def delta(reason=None, **fields):
    return event({"choices": [{"index": 0, "delta": fields, "finish_reason": reason}]})


DONE = b"data: [DONE]\n\n"
USAGE = event({"usage": {"prompt_tokens": 107, "completion_tokens": 28}, "choices": []})


class Body(httpx.AsyncByteStream):
    def __init__(self, iterator):
        self.iterator = iterator
        self.closed = False

    async def __aiter__(self):
        async for chunk in self.iterator:
            yield chunk

    async def aclose(self):
        self.closed = True
        await self.iterator.aclose()


def send(iterator, meter=None, **kwargs):
    stream = Body(iterator)
    calls = []

    def respond(request):
        calls.append(json.loads(request.content))
        return httpx.Response(200, stream=stream, headers={"Content-Type": "text/event-stream"})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            return await Endpoint(model(**kwargs), client, None, meter=meter).answer(
                "问题", None, tag="test"
            )

    result = asyncio.run(run())
    assert stream.closed and len(calls) == 1
    assert calls[0]["stream"] is True and calls[0]["stream_options"] == {"include_usage": True}
    assert not set(calls[0]).intersection({"tools", "functions", "tool_choice"})
    return result


def test_in_flight_counts_keepalive_and_final_correction():
    now = [0]
    meter = Meter(lambda: now[0])

    async def chunks():
        now[0] = 2
        yield b": ping\r\n\r\n" + delta(role="assistant")
        assert meter.snapshot()["idle"] == 2
        assert meter.snapshot()["phases"] == {"等首段": 1}
        yield delta(reasoning_content="NEVER_PERSIST")
        assert meter.snapshot()["idle"] == 0
        assert meter.snapshot()["out_tps"] > 0
        assert meter.snapshot()["outputs"] > 0
        assert "NEVER_PERSIST" not in repr(meter.active)
        now[0] = 3
        raw = delta(content="答案")
        # Deliberately split a UTF-8 character, an SSE field and a CRLF.
        for n in raw:
            yield bytes([n])
        yield delta("stop", content=[{"type": "text", "text": " A"}])
        assert meter.snapshot()["phases"] == {"生成": 1}
        yield USAGE
        assert meter.snapshot()["outputs"] == 28
        assert meter.snapshot()["inputs"] == 107
        assert meter.snapshot()["pending"] == [False, False]
        yield DONE

    reply = send(chunks(), meter)
    assert reply["response"] == "答案 A" and reply["status"] == "ok"
    assert "NEVER_PERSIST" not in str(reply)
    assert reply["cost_usd"] == pytest.approx(326 / 1e6)
    assert meter.snapshot()["inputs"] == 107 and not meter.active
    assert meter.snapshot()["outputs"] == 28
    assert "estimated_input_tokens" not in reply
    now[0] = 14
    assert meter.snapshot()["out_tps"] == 0


@pytest.mark.parametrize(
    "raw,status",
    [
        (delta(content="A") + DONE, "ok"),
        (delta("stop", content="A"), "ok"),
        (delta("length", content="A") + DONE, "truncated"),
        (delta(tool_calls=[{"id": "x"}]) + DONE, "tool_call"),
        (delta(content=[{"type": "tool_use"}]), "tool_call"),
        (delta("function_call"), "tool_call"),
        (delta("stop", reasoning_content="secret") + DONE, "empty_response"),
        (delta(content="A"), "api_error"),
        (delta(content="A") + b"data: bad-json\n\n", "api_error"),
        (event({"error": {"message": "secret"}}) + DONE, "api_error"),
        (DONE, "api_error"),
    ],
)
def test_response_boundary(raw, status):
    async def chunks():
        yield raw

    result = send(chunks())
    assert result["status"] == status
    assert "secret" not in str(result)
    if status == "api_error":
        assert not result["response"]


def test_incomplete_stream_not_resubmitted_or_scored():
    meter = Meter()

    async def partial():
        yield delta(content="ANSWER: B")
        raise httpx.ReadTimeout("private")

    result = send(partial(), meter, max_retries=2)
    assert result["status"] == "timeout" and result["attempts"] == 1
    assert result["response"] == "" and not meter.active
    assert result["estimated_output_tokens"] > 0


def test_deadline_covers_the_entire_stream():
    async def stalled():
        yield delta(content="ANSWER: A")
        await asyncio.sleep(2)
        yield DONE

    result = send(stalled(), timeout_seconds=0.03)
    assert result["status"] == "timeout" and not result["response"]


def test_estimates_are_separate_from_usage_and_cost():
    async def chunks():
        yield delta(content="回答") + delta("stop", content="完成") + DONE

    result = send(chunks())
    assert result["input_tokens"] is result["output_tokens"] is result["cost_usd"] is None
    assert result["estimated_output_tokens"] == 4
    stats = usage(
        [dict(result, cached=False), {"cached": True, "input_tokens": 11, "output_tokens": 11}], 2
    )
    assert stats["output_tokens"] == stats["input_tokens"] == stats["total_tokens"] == 0
    assert stats["estimated_output_tokens"] == 4 and stats["output_tps"] == 2
    assert stats["estimated_input_tokens"] == 2 and stats["input_tps"] == 1
    assert stats["unmetered_requests"] == 1 and stats["cost_usd"] is None


def test_legacy_and_no_usage_request_options():
    legacy = payload(model(stream=False), "hello", None)
    assert legacy == {
        "model": "fake",
        "stream": False,
        "messages": [{"role": "user", "content": "hello"}],
    }
    plain = payload(model(stream_usage=False), "hello", None)
    assert plain["stream"] and "stream_options" not in plain


def test_partial_usage_keeps_reported_counts():
    async def chunks():
        yield delta("stop", content="样例")
        yield event({"usage": {"prompt_tokens": 108}, "choices": []})
        yield DONE

    reply = send(chunks())
    assert reply["input_tokens"] == 108 and "estimated_input_tokens" not in reply
    assert reply["output_tokens"] is None and reply["estimated_output_tokens"] == 2
    assert usage([dict(reply, cached=False)], 4)["unmetered_requests"] == 1


def test_live_bar_does_not_clip_throughput():
    buf = io.StringIO()
    console = Console(file=buf, width=80)
    meter = Meter()
    meter.completed = 5
    console.print(meter.display("diagnostic", 12, 80))
    assert "输入" in buf.getvalue() and "输出" in buf.getvalue() and "合计" in buf.getvalue()


def test_longest_silence_parallel_resume_and_rate_expiry():
    now = [0]
    meter = Meter(lambda: now[0])
    meter.record({"input_tokens": 20, "output_tokens": 30, "attempts": 1, "status": "ok"})
    meter.record({"cached": True, "output_tokens": 987})
    assert meter.snapshot()["out_tps"] == 0 and meter.snapshot()["outputs"] == 30
    slow = meter.add("slow")
    fast = meter.add("fast")
    meter.start(slow, "hello", True, True, 90)
    meter.start(fast, "你好", False, True, 60)
    now[0] = 35
    meter.delta(fast, 12)
    tokens, status, snapshot = meter.lines()
    assert "最长静默 35s" in status and "slow" in status and "距超时 55s" in status
    assert "等首段 1" in status and "生成 1" in status
    assert "≈" in tokens and "图待计" in tokens and "合计" in tokens
    assert snapshot["outputs"] == 42 and snapshot["out_tps"] == 1.2
    assert snapshot["in_tps"] == 0
    now[0] = 46
    assert meter.snapshot()["out_tps"] == 0
    slow.phase = "重试等待"
    assert meter.snapshot()["tag"] == "fast"
    meter.start(slow, "hello", True, False, 90)
    assert "非流式" in meter.lines()[1]


def test_terminal_refresh_and_cleanup(monkeypatch):
    monkeypatch.setenv("TERM", "xterm-256color")
    stream = io.StringIO()
    console = Console(file=stream, force_terminal=True, width=100, color_system=None)

    async def run():
        async with monitor(console, "diagnostic", 4) as meter:
            req = meter.add("item")
            meter.start(req, "hello", False, True, 600)
            await asyncio.sleep(0.03)
            assert "等首段" in stream.getvalue()
            meter.delta(req, 5)
            await asyncio.sleep(0.3)
            assert "生成" in stream.getvalue()

    asyncio.run(run())
    assert "TPS" in stream.getvalue() and "diagnostic" in stream.getvalue()


def test_dumb_terminal_falls_back_to_lines(monkeypatch):
    monkeypatch.setenv("TERM", "dumb")
    stream = io.StringIO()
    console = Console(file=stream, force_terminal=True, width=180, color_system=None)

    async def run():
        async with monitor(console, "match", 2) as meter:
            req = meter.add("slow")
            meter.start(req, "demo", False, True, 60)
            await asyncio.sleep(0.01)

    asyncio.run(run())
    assert (
        "等首段" in stream.getvalue()
        and "TPS" in stream.getvalue()
        and "\x1b" not in stream.getvalue()
    )
