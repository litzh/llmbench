"""Protocol, transport and scoring tests use only synthetic replies."""

import asyncio
import json

import httpx
import pytest

from mrbench.checkpoint import MAX_CHECKPOINTS, feedback, parse_call, prompt
from mrbench.client import Endpoint
from mrbench.evaluator import score_items
from mrbench.journal import usage
from mrbench.models import Model
from mrbench.monitor import Meter


def call(answer="A", ident="c1", name="checkpoint"):
    return {
        "id": ident,
        "type": "function",
        "function": {
            "name": name,
            "arguments": json.dumps({"answer": answer} if answer is not None else {}),
        },
    }


def reply(*calls, content=None, tokens=True):
    message = {"content": content, "reasoning_content": "NEVER_REPLAY"}
    if calls:
        message["tool_calls"] = calls
    data = {"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]}
    if tokens:
        data["usage"] = {"prompt_tokens": 7, "completion_tokens": 4}
    return httpx.Response(200, json=data)


def send(handler, **settings):
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            endpoint = Endpoint(model, client, "secret", meter=meter)
            return await endpoint.answer(
                prompt("选择题", model.timeout_seconds),
                None,
                on_checkpoint=lambda e, _: saved.append(e),
            )

    saved = []
    meter = Meter()
    model = Model(
        model="mock", base_url="https://mock.test", pricing={"input": 1, "output": 2}, **settings
    )
    result = asyncio.run(run())
    assert saved == result["checkpoints"] and not meter.active
    assert "secret" not in str(result) and "NEVER_REPLAY" not in str(result)
    return result, meter


@pytest.mark.parametrize(
    "t,status",
    [(0, "normal"), (299, "normal"), (300, "reminder"), (480, "warning"), (570, "urgent")],
)
def test_advice(t, status):
    info = feedback(t, 600, "A", 1)
    assert info["remaining_seconds"] == 600 - t and info["status"] == status
    assert info["saved_answer"] == "A" and "correct" not in info


def test_tool_only_receives_time_and_own_candidate():
    requests = []

    def respond(req):
        body = json.loads(req.content)
        requests.append(body)
        assert "NEVER_REPLAY" not in str(body)
        assert [x["function"]["name"] for x in body["tools"]] == ["checkpoint"]
        if len(requests) == 1:
            assert len(body["messages"]) == 1
            return reply(call())
        assistant, tool = body["messages"][-2:]
        assert tool["role"] == "tool" and tool["tool_call_id"] == assistant["tool_calls"][0]["id"]
        feedback = json.loads(tool["content"])
        assert feedback["saved_answer"] == "A" and "correct" not in feedback
        if len(requests) == 2:
            return reply(call(None, "c2"))
        return reply(content="ANSWER: B")

    result, meter = send(respond, stream=False)
    assert result["response"] == "ANSWER: B" and result["status"] == "ok"
    assert len(requests) == 3 and result["attempts"] == 3
    assert meter.snapshot()["inputs"] == 21 and meter.snapshot()["outputs"] == 12
    assert meter.checkpoints == 2 and not meter.failures
    stats = usage([dict(result, cached=False)], 3)
    assert stats["cost_usd"] == pytest.approx(45e-6)
    assert stats["requests"] == 3 and stats["cache_hits"] == stats["unmetered_requests"] == 0
    restored = Meter()
    restored.record(result)
    assert restored.snapshot()["outputs"] == 12


@pytest.mark.parametrize(
    "invalid",
    [
        [call(name="python")],
        [call(), call("B", "c2")],
        [call({"answer": "B"})],
        [call("")],
        [call(4)],
        [call("A", ident="")],
        [call(" " * 3)],
        [dict(call(), function={"name": "checkpoint", "arguments": '{"answer":"A","x":true}'})],
        [dict(call(), function={"name": "checkpoint", "arguments": '{"answer":"A","answer":"B"}'})],
        [dict(call(), function={"name": "checkpoint", "arguments": "{"})],
    ],
)
def test_forbidden_and_malformed(invalid):
    with pytest.raises(ValueError):
        parse_call(invalid)
    result, _ = send(lambda _: reply(*invalid))
    assert result["status"] == "tool_call" and result["attempts"] == 1


def test_limit_and_sensitive_values():
    calls = []

    def respond(req):
        body = json.loads(req.content)
        calls.append(body)
        if len(calls) > MAX_CHECKPOINTS:
            assert body["tool_choice"] == "none"
            assert json.loads(body["messages"][-1]["content"])["status"] == "urgent"
        return reply(call("secret", str(len(calls))))

    result, _ = send(respond)
    assert result["status"] == "tool_call" and len(calls) == MAX_CHECKPOINTS + 1
    assert "secret" not in str(calls)


def test_real_deadline_expires_across_rounds():
    async def respond(req):
        body = json.loads(req.content)
        if len(body["messages"]) == 1:
            await asyncio.sleep(0.06)
            return reply(call())
        await asyncio.sleep(0.09)
        return reply(content="B")

    result, _ = send(respond, timeout_seconds=0.12)
    assert result["status"] == "timeout" and result["attempts"] == 2
    assert result["latency_seconds"] == 0.12 and len(result["checkpoints"]) == 1


def test_throttling_consumes_budget():
    result, _ = send(lambda _: reply(call()), rpm=1, timeout_seconds=0.04)
    assert result["status"] == "timeout" and result["attempts"] == 1


def test_assembled_tool_stream_and_estimates():
    def chunk(delta, reason=None):
        data = {"choices": [{"delta": delta, "finish_reason": reason}]}
        return ("data: " + json.dumps(data) + "\n\n").encode()

    def respond(req):
        if len(json.loads(req.content)["messages"]) == 1:
            return httpx.Response(
                200,
                content=b"".join(
                    [
                        chunk({"reasoning": "NEVER_REPLAY"}),
                        chunk(
                            {
                                "tool_calls": [
                                    dict(call(), function={"name": "check", "arguments": ""})
                                ]
                            }
                        ),
                        chunk(
                            {
                                "tool_calls": [
                                    {
                                        "index": 0,
                                        "function": {"name": "point", "arguments": '{"ans'},
                                    }
                                ]
                            }
                        ),
                        chunk(
                            {"tool_calls": [{"index": 0, "function": {"arguments": 'wer":"A"}'}}]}
                        ),
                        chunk({}, "tool_calls"),
                        b"data: [DONE]\n\n",
                    ]
                ),
            )
        return reply(content="A")

    result, meter = send(respond)
    assert result["status"] == "ok" and result["checkpoints"][0]["answer"] == "A"
    stats = usage([dict(result, cached=False)], 1)
    assert stats["requests"] == 2 and stats["unmetered_requests"] == 1
    assert stats["output_tokens"] == 4 and stats["estimated_output_tokens"] > 0
    assert meter.snapshot()["outputs"] == 4 + stats["estimated_output_tokens"]


def question(key):
    return dict(
        id=key,
        shape_id=key,
        difficulty="easy",
        type="binary",
        cube_count=8,
        segment_count=4,
        branch_count=1,
        angle=60,
        answer=["YES"],
        options=[],
    )


def trace(*events, final=None, status=None):
    return dict(
        protocol="checkpoint",
        timeout_seconds=600,
        latency_seconds=600 if final is None else 450,
        status=status or ("timeout" if final is None else "ok"),
        response=final or "",
        checkpoints=[dict(elapsed_seconds=t, answer=a) for t, a in events],
    )


def test_offline_latest_valid_only_for_timeouts():
    rows = {
        "revised": trace((15, "NO"), (55, "YES"), final="YES"),
        "recovered": trace((18, "NO"), (220, "YES"), (402, None), (590, "broken")),
        "wrong": trace((20, "YES"), (80, "NO")),
        "blank": trace((30, None)),
        "error": trace((10, "YES"), status="api_error"),
        "final": trace((11, "YES"), final="NO"),
    }
    report = score_items([question(k) for k in rows], "match", rows)
    cp = report["checkpoint"]
    assert cp["final_accuracy"] == 1 / 6 and cp["budget_accuracy"] == report["accuracy"] == 2 / 6
    assert cp["timeout_recovery"] == 2 / 3 and cp["checkpoint_coverage"] == 5 / 6
    assert cp["revision_gain"] == 0 and cp["revision_count"] == 2
    assert cp["first_answer_seconds"] == 15
    assert [p["correct"] for p in cp["budget_curve"]] == [3, 4, 3, 4, 2]
    assert report["details"][1]["response"] == "YES"
    assert report["details"][2]["status"] == "incorrect"
    assert report["status_counts"]["timeout"] == 1 and report["status_counts"]["api_error"] == 1


@pytest.mark.parametrize(
    "bad",
    [
        trace((300, "YES"), (10, "NO")),
        trace((600, "YES")),
        trace((580, "YES"), (590, "NO")),
        trace((400, True)),
        trace((float("nan"), "YES")),
        trace((10, "YES"), (500, "YES"), final="NO"),
        dict(trace(), timeout_seconds=-1),
        dict(trace(), checkpoints="x"),
        dict(trace(), status="ok", response="YES"),
    ],
)
def test_forbid_invalid_offline_records(bad):
    with pytest.raises(ValueError):
        score_items([question("1")], "match", {"1": bad})


def test_retry_wait_counts_only_sent_requests():
    def limited(req):
        return httpx.Response(429, headers={"retry-after": "0"})

    result, _ = send(limited, rpm=1, timeout_seconds=0.05, max_retries=1)
    assert result["status"] == "timeout" and result["attempts"] == 1


def test_relay_does_not_reset_deadline_waiting_for_decoder():
    async def run():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda _: pytest.fail("late call"))
        ) as client:
            model = Model(model="text", base_url="https://mock.test", concurrency=1)
            e = Endpoint(model, client, None)
            async with e.pool:
                return await e.answer(
                    "test", None, on_checkpoint=lambda *args: None, spent=59.99, timeout=60
                )

    result = asyncio.run(run())
    assert result["status"] == "timeout" and result["attempts"] == 0


def test_incomplete_function_call_never_becomes_a_candidate():
    delta = json.dumps({"choices": [{"delta": {"tool_calls": [call()]}}]})
    result, _ = send(lambda req: httpx.Response(200, content=("data: " + delta + "\n\n").encode()))
    assert result["status"] == "api_error" and result["attempts"] == 1 and not result["checkpoints"]


def test_ordinary_invalid_answer_cannot_fall_back():
    r = score_items([question("x")], "match", {"x": trace((10, "YES"), final="??")})
    assert r["accuracy"] == 0 and not r["details"][0]["recovered"]
    assert r["checkpoint"]["timeout_recovery"] is None


def test_voxlang_geometry_and_latest_valid_candidate():
    item = dict(question("x"), type="single", points=[[0, 0, 0], [1, 0, 0]])
    result = score_items(
        [item], "reconstruct", {"x": trace((80, "START\nR 1"), (100, "START\nR 1\nL 1"))}
    )
    assert result["checkpoint"]["final_accuracy"] == 0
    assert result["exact_match_rate"] == result["checkpoint"]["budget_accuracy"] == 1
    assert result["details"][0]["checkpoints"][1]["valid"] is False
