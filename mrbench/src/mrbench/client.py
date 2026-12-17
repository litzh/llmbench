"""Isolated completions. Only the explicit checkpoint protocol can extend a turn."""

from __future__ import annotations

import asyncio
import base64
import json
import time
from contextlib import nullcontext

import httpx

from .checkpoint import MAX_CHECKPOINTS, TOOL, feedback, parse_call, validate_answer
from .models import Model
from .monitor import Meter, estimate
from .streaming import has_tool, read_completion, text_content


def payload(spec: Model, text: str, png: bytes | None):
    if png is not None:
        if not spec.vision:
            raise ValueError("该阶段需要支持图片的模型")
        encoded = base64.b64encode(png).decode("ascii")
        content = [
            {"type": "text", "text": text},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + encoded}},
        ]
    else:
        content = text
    return {
        **spec.parameters(),
        "messages": [{"role": "user", "content": content}],
        "stream": spec.stream,
        **(
            {"stream_options": {"include_usage": True}} if spec.stream and spec.stream_usage else {}
        ),
    }


def parse_reply(data: dict, spec: Model, *, checkpoint=False):
    """Allow only the final text of one completion, never store hidden reasoning."""
    usage = data.get("usage") or {}
    raw_in = usage.get("prompt_tokens")
    raw_out = usage.get("completion_tokens")
    has_input = type(raw_in) is int and raw_in >= 0
    has_output = type(raw_out) is int and raw_out >= 0
    cost = None
    if has_input and has_output and spec.pricing is not None:
        cost = (raw_in * spec.pricing.input + raw_out * spec.pricing.output) / 1e6
    result = {
        "input_tokens": raw_in if has_input else None,
        "output_tokens": raw_out if has_output else None,
        "cost_usd": cost,
        "response": "",
    }
    choices = data.get("choices")
    if not isinstance(choices, list) or len(choices) != 1:
        return {**result, "status": "api_error", "error": "期望一个完整的模型回答"}
    choice = choices[0]
    msg = choice["message"]
    reason = choice.get("finish_reason")
    if has_tool(msg, reason):
        if (
            checkpoint
            and reason == "tool_calls"
            and not has_tool({**msg, "tool_calls": None}, None)
        ):
            try:
                ident, candidate = parse_call(msg.get("tool_calls"))
            except (ValueError, RecursionError):
                pass
            else:
                return {**result, "status": "checkpoint", "call_id": ident, "answer": candidate}
        return {**result, "status": "tool_call", "error": "返回了工具调用，未执行或继续对话"}
    content = text_content(msg.get("content"))
    if not content.strip():
        return {**result, "status": "empty_response", "error": "服务未返回可评分文本"}
    if reason == "length":
        return {
            **result,
            "status": "truncated",
            "response": content,
            "error": "模型输出达到长度限制",
        }
    if reason not in (None, "stop"):
        return {**result, "status": "invalid_response", "error": "非正常结束的模型回答"}
    return {**result, "status": "ok", "response": content}


class Endpoint:
    """Per-alias limits, shared by all stages, including retries."""

    def __init__(self, spec: Model, client: httpx.AsyncClient, key: str | None, *, meter=None):
        self.meter = meter or Meter()
        self.spec = spec
        self.client = client
        self._key = key
        self.pool = asyncio.Semaphore(spec.concurrency)
        self.gate = asyncio.Lock()
        self.next_start = 0.0

    async def throttle(self):
        if not self.spec.rpm:
            return
        async with self.gate:
            await asyncio.sleep(max(0.0, self.next_start - time.monotonic()))
            self.next_start = time.monotonic() + 60 / self.spec.rpm

    async def _request(self, body, track):
        spec = self.spec
        headers = {"Accept": "text/event-stream" if spec.stream else "application/json"}
        if self._key:
            headers["Authorization"] = "Bearer " + self._key
        # Explicit construction avoids inheriting another item's cookies.
        request = httpx.Request("POST", spec.endpoint, json=body, headers=headers)
        response = await self.client.send(request, stream=True, follow_redirects=False)
        try:
            code = response.status_code
            if not 200 <= code < 300:
                error = f"HTTP {code}"
                if "tools" in body and code in (400, 422):
                    error += "，请检查网关是否支持 checkpoint 的 tools、tool_choice 和多轮消息"
                elif spec.stream and code in (400, 422):
                    error += "，请检查网关是否支持 stream_options 或使用 --no-stream"
                return (
                    {"status": "api_error", "error": error},
                    code,
                    response.headers.get("retry-after", ""),
                )
            allowed = "tools" in body and body.get("tool_choice") != "none"
            data = await read_completion(response, self.meter, track, checkpoint=allowed)
            return parse_reply(data, spec, checkpoint=allowed), code, ""
        finally:
            await response.aclose()

    async def answer(
        self,
        text: str,
        png: bytes | None,
        *,
        tag="request",
        on_checkpoint=None,
        spent=0.0,
        timeout=None,
        prior=(),
    ):
        track = self.meter.add(tag)
        try:
            body = payload(self.spec, text, png)
            if on_checkpoint is not None:
                budget = timeout if timeout is not None else self.spec.timeout_seconds
                # Relay's decoder inherits a running clock, including its queue wait.
                waiting = time.monotonic()
                try:
                    await asyncio.wait_for(self.pool.acquire(), budget - spent if spent else None)
                except asyncio.TimeoutError:
                    return {
                        "protocol": "checkpoint",
                        "timeout_seconds": budget,
                        "response": "",
                        "status": "timeout",
                        "error": "等待解码时已到整题时限",
                        "latency_seconds": budget - spent,
                        "attempts": 0,
                        "turns": [],
                        "checkpoints": [],
                    }
                try:
                    if not spent and not prior:
                        await self.throttle()
                    return await self._session(
                        text,
                        png,
                        body,
                        track,
                        on_checkpoint,
                        spent,
                        budget,
                        prior,
                        waiting if spent and not prior else time.monotonic(),
                    )
                finally:
                    self.pool.release()
            result = await self._turn(text, png, body, track)
            self.meter.finish(track, result)
            return result
        finally:
            self.meter.active.discard(track)

    async def _turn(self, text, png, body, track, *, deadline=None, throttled=False):
        spec = self.spec
        elapsed = 0.0
        for attempt in range(1, spec.max_retries + 2):
            delay = min(2 ** (attempt - 1), 30)
            retry = False
            async with self.pool if deadline is None else nullcontext():
                if not throttled or attempt > 1:
                    if deadline is None:
                        await self.throttle()
                    else:
                        try:
                            await asyncio.wait_for(self.throttle(), deadline - time.monotonic())
                        except asyncio.TimeoutError:
                            if attempt == 1:
                                raise
                            # No new request was sent. Preserve the earlier attempt count.
                            attempt -= 1
                            result = {"status": "timeout", "error": "重试等待超时"}
                            break
                started = time.monotonic()
                remaining = spec.timeout_seconds if deadline is None else deadline - started
                if remaining <= 0:
                    raise asyncio.TimeoutError
                self.meter.start(track, text, png is not None, spec.stream, remaining)
                try:
                    result, code, hint = await asyncio.wait_for(
                        self._request(body, track), timeout=remaining
                    )
                    retry = code in (408, 429) or 500 <= code < 600
                    if hint.isdigit() and len(hint) < 6:
                        delay = min(int(hint), 60)
                except (asyncio.TimeoutError, httpx.TimeoutException):
                    retry = True
                    result = {"status": "timeout", "error": "请求超时"}
                except httpx.TransportError as exc:
                    retry = True
                    result = {"status": "api_error", "error": type(exc).__name__}
                except (
                    ValueError,
                    RecursionError,
                    TypeError,
                    AttributeError,
                    KeyError,
                    IndexError,
                    httpx.HTTPError,
                ):
                    result = {"status": "api_error", "error": "响应与 Chat Completions 格式不符"}
                elapsed += time.monotonic() - started
            if (
                not retry
                or attempt > spec.max_retries
                or track.received
                or (deadline is not None and time.monotonic() + delay >= deadline)
            ):
                break
            track.phase = "重试等待"
            await asyncio.sleep(delay)
            track.phase = "排队/限流"
        if track.received or result["status"] not in ("api_error", "timeout"):
            if result.get("input_tokens") is None:
                result["estimated_input_tokens"] = round(track.prompt)
            if result.get("output_tokens") is None:
                output = result.get("response", "")
                if result["status"] == "checkpoint":
                    output = json.dumps({"answer": result["answer"]}, ensure_ascii=False)
                result["estimated_output_tokens"] = round(track.generated or estimate(output))
        if self._key and result.get("response"):
            result["response"] = result["response"].replace(self._key, "[REDACTED]")
        if self._key and result.get("answer"):
            result["answer"] = result["answer"].replace(self._key, "[REDACTED]")
        return {
            "response": "",
            "input_tokens": None,
            "output_tokens": None,
            "cost_usd": None,
            **result,
            "attempts": attempt,
            "latency_seconds": round(elapsed, 4),
        }

    async def _session(self, text, png, body, track, persist, spent, timeout, prior, started):
        """Hold one concurrency slot. Later calls and backoff consume the original budget."""
        body.update(tools=[TOOL], tool_choice="auto")
        events, turns, seen = [], [], set()
        saved = None
        offset = spent
        # Rebuild only acknowledged calls after a crash. Downtime consumes the budget.
        if len(prior) > MAX_CHECKPOINTS:
            raise ValueError("检查点记录超过上限")
        for i, record in enumerate(prior, 1):
            event = {k: record[k] for k in ("elapsed_seconds", "answer", "status")}
            if not offset <= event["elapsed_seconds"] < timeout:
                raise ValueError("中断前检查点时间无效")
            offset = event["elapsed_seconds"]
            validate_answer(event["answer"])
            saved = event["answer"] or saved
            events.append(event)
            turns.append(record["turn"])
            self.meter.record(turns[-1])
            if i == len(prior):
                offset += max(0, time.time() - record["saved_at"])
            info = feedback(offset, timeout, saved, i)
            ident = f"restored_{i}"
            seen.add(ident)
            _extend(body, ident, event["answer"], info)
        deadline = started + (timeout - offset)
        time_up = {"status": "timeout", "response": "", "error": "检查点协议总时限已到"}
        result = time_up
        elapsed = timeout
        while time.monotonic() < deadline:
            # Estimate textual history only. Never count a base64 image as prompt tokens.
            context = text + json.dumps([body["tools"], *body["messages"][1:]], ensure_ascii=False)
            try:
                reply = await self._turn(
                    context, png, body, track, deadline=deadline, throttled=not turns and not spent
                )
            except asyncio.TimeoutError:
                result = time_up
                break
            now = time.monotonic()
            elapsed = offset + (now - started)
            if now >= deadline or elapsed >= timeout:
                reply.update(time_up)
            if reply["status"] == "checkpoint" and reply["call_id"] in seen:
                reply.update(status="tool_call", error="检查点调用编号重复")
            turns.append(
                {
                    k: v
                    for k, v in reply.items()
                    if k not in {"answer", "call_id", "response", "error"}
                }
            )
            self.meter.finish(track, reply)
            track.phase = "排队/限流"
            result = {k: reply[k] for k in ("response", "status", "error") if k in reply}
            if reply["status"] != "checkpoint":
                break
            ident, answer = reply["call_id"], reply["answer"]
            seen.add(ident)
            if answer is not None:
                saved = answer
            info = feedback(elapsed, timeout, saved, len(events) + 1)
            event = {"elapsed_seconds": elapsed, "answer": answer, "status": info["status"]}
            events.append(event)
            persist(event, turns[-1])
            _extend(body, ident, answer, info)
        if result["status"] == "checkpoint":
            result = time_up
        totals = {}
        for field in (
            "input_tokens",
            "output_tokens",
            "estimated_input_tokens",
            "estimated_output_tokens",
            "cost_usd",
        ):
            values = [r[field] for r in turns if r.get(field) is not None]
            if values:
                totals[field] = sum(values)
        return {
            **result,
            **totals,
            "protocol": "checkpoint",
            "timeout_seconds": timeout,
            "latency_seconds": (timeout if result is time_up else min(timeout, elapsed)) - spent,
            "attempts": sum(r["attempts"] for r in turns),
            "checkpoints": events,
            "turns": turns,
        }


def _extend(body, ident, answer, info):
    if info["status"] == "urgent":
        body["tool_choice"] = "none"
    function = {
        "name": "checkpoint",
        "arguments": json.dumps(
            {"answer": answer} if answer is not None else {}, ensure_ascii=False
        ),
    }
    body["messages"].extend(
        [
            {
                "role": "assistant",
                "content": None,
                "tool_calls": [{"id": ident, "type": "function", "function": function}],
            },
            {
                "role": "tool",
                "tool_call_id": ident,
                "content": json.dumps(info, ensure_ascii=False),
            },
        ]
    )
