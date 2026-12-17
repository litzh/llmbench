"""Read one Chat Completions SSE response without retaining reasoning deltas."""

import json

from .checkpoint import MAX_ARGUMENTS
from .monitor import estimate

TOOL_TYPES = ("tool_use", "tool_call", "function_call", "server_tool_use")


def has_tool(message, finish):
    content = message.get("content")
    return bool(
        finish in ("tool_calls", "function_call")
        or message.get("tool_calls")
        or message.get("function_call")
        or (
            isinstance(content, list)
            and any(isinstance(b, dict) and b.get("type") in TOOL_TYPES for b in content)
        )
    )


def text_content(content):
    if isinstance(content, list):
        return "".join(
            b["text"]
            for b in content
            if isinstance(b, dict) and b.get("type") == "text" and isinstance(b.get("text"), str)
        )
    return content if isinstance(content, str) else ""


async def events(response):
    """Decode complete SSE records across arbitrary UTF-8 and transport boundaries."""
    parts = []
    lines = response.aiter_lines()
    async for line in lines:
        if line.startswith("data:"):
            parts.append(line[5:].lstrip(" "))
        elif not line and parts:
            yield "\n".join(parts)
            parts = []
        elif not parts and line.lstrip().startswith("{"):
            # Some gateways ignore stream=true and return JSON without a MIME type.
            yield "\n".join([line, *[part async for part in lines]])
            return
    if parts:
        yield "\n".join(parts)


def _tool_delta(call, chunks):
    """Merge a single Chat Completions function call across arbitrary SSE chunks."""
    if not isinstance(chunks, list) or len(chunks) != 1 or not isinstance(chunks[0], dict):
        return False
    part = chunks[0]
    if part.get("index", 0) != 0 or part.get("type") not in (None, "function"):
        return False
    if part.get("type"):
        call["type"] = "function"
    if part.get("id"):
        if "id" in call and call["id"] != part["id"]:
            return False
        call["id"] = part["id"]
    function = part.get("function", {})
    if not isinstance(function, dict):
        return False
    for key in ("name", "arguments"):
        fragment = function.get(key, "")
        if fragment is None:
            continue
        if not isinstance(fragment, str):
            return False
        call["function"][key] += fragment
    return "checkpoint".startswith(call["function"]["name"]) and (
        len(call["function"]["arguments"]) <= MAX_ARGUMENTS
    )


async def read_completion(response, meter, req, *, checkpoint=False):
    """Translate deltas to the ordinary final-answer envelope used by the scorer."""
    if "application/json" in response.headers.get("content-type", "").lower():
        req.phase = "非流式"
        await response.aread()
        return response.json()
    completed = False
    finish = None
    usage = {}
    fragments = []
    call = {"function": {"name": "", "arguments": ""}}
    saw_call = False
    seen = False
    async for raw in events(response):
        if not raw.strip():
            continue
        if raw.strip() == "[DONE]":
            completed = True
            break
        data = json.loads(raw)
        if not isinstance(data, dict) or data.get("error"):
            raise ValueError("流式请求失败")
        if data.get("usage"):
            usage.update(data["usage"])
        choices = data.get("choices") or []
        if not choices:
            meter.measured(req, data.get("usage") or {})
            continue
        if len(choices) != 1 or choices[0].get("index", 0) != 0:
            raise ValueError("期望一个回答")
        choice = choices[0]
        if "message" in choice and not seen:
            return data
        seen = True
        delta = choice.get("delta") or {}
        finish = choice.get("finish_reason") or finish
        if has_tool(delta, finish):
            chunks = delta.get("tool_calls")
            if (
                not checkpoint
                or has_tool({**delta, "tool_calls": None}, None)
                or finish not in (None, "tool_calls")
                or (chunks and not _tool_delta(call, chunks))
            ):
                return {"choices": [{"finish_reason": "tool_calls", "message": {}}], "usage": usage}
            if chunks:
                saw_call = True
                function = chunks[0].get("function", {})
                meter.delta(
                    req, sum(estimate(function.get(k) or "") for k in ("name", "arguments"))
                )
        text = text_content(delta.get("content"))
        reasoning = text_content(delta.get("reasoning_content") or delta.get("reasoning"))
        meter.delta(req, estimate(text) + estimate(reasoning))
        meter.measured(req, data.get("usage") or {})
        if text:
            fragments.append(text)
    if not seen or not (completed or finish):
        raise ValueError("流式响应未完整结束")
    message = {"content": "".join(fragments)}
    if saw_call:
        message["tool_calls"] = [call]
    return {
        "usage": usage,
        "choices": [{"finish_reason": finish, "message": message}],
    }
