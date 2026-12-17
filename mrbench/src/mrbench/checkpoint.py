"""Local clock and candidate storage. No access to a question, answer key or scorer."""

from __future__ import annotations

import json

MAX_CHECKPOINTS = 8
MAX_ANSWER = 32_768
MAX_ARGUMENTS = MAX_ANSWER * 6 + 128
TOOL = {
    "type": "function",
    "function": {
        "name": "checkpoint",
        "description": "查询本题剩余秒数，可同时暂存一个完整候选答案。不会判断答案。",
        "parameters": {
            "type": "object",
            "properties": {
                "answer": {
                    "type": ["string", "null"],
                    "description": "只写当前候选答案，省略或 null 时保留上次暂存。",
                    "maxLength": MAX_ANSWER,
                }
            },
            "additionalProperties": False,
        },
    },
}


def prompt(text: str, timeout: float) -> str:
    # Only change existing tool restrictions, never the embedded puzzle/description.
    if text.startswith("请独立根据搭建说明"):
        text = text.replace("不调用工具。", "不调用解题工具。", 1)
    else:
        text = text.replace("不可调用工具或渲染", "不可调用解题工具或渲染", 1)
        text = text.replace("不要调用工具。", "不要调用解题工具。", 1)
    return (
        f"本题总限时 {timeout:g} 秒，所有轮次共用，不重置。仅允许调用 checkpoint，"
        f"每轮最多一次，合计最多 {MAX_CHECKPOINTS} 次。禁止使用其他工具。\n"
        "请尽早用 checkpoint(answer=当前完整候选答案) 暂存初步判断，再验证。"
        "长时间推理时请主动检查时间，改答案时再次暂存。checkpoint() 只查时间。"
        "工具不判断对错。紧急时立即按题目原格式提交最终答案，正常提交始终优先。"
        "超时仅使用最后一个格式有效的候选答案。\n\n" + text
    )


def _unique(pairs):
    if len(pairs) != len(dict(pairs)):
        raise ValueError("检查点参数重复")
    return dict(pairs)


def validate_answer(answer):
    if answer is not None and (
        not isinstance(answer, str) or not answer.strip() or len(answer) > MAX_ANSWER
    ):
        raise ValueError("候选答案应为非空字符串或 null")
    if answer is not None:
        answer.encode("utf-8")


def parse_call(calls):
    """Strictly admit one named function and a bounded, inert string argument."""
    if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
        raise ValueError("每轮限一个检查点")
    call = calls[0]
    ident = call.get("id")
    function = call.get("function")
    if (
        call.get("type") != "function"
        or not isinstance(ident, str)
        or not ident.strip()
        or len(ident) > 256
        or not isinstance(function, dict)
        or function.get("name") != "checkpoint"
    ):
        raise ValueError("只允许 checkpoint")
    ident.encode("utf-8")
    raw = function.get("arguments")
    if not isinstance(raw, str) or len(raw) > MAX_ARGUMENTS:
        raise ValueError("无效检查点参数")
    args = json.loads(raw, object_pairs_hook=_unique)
    if not isinstance(args, dict) or set(args) - {"answer"}:
        raise ValueError("只接受 answer")
    answer = args.get("answer")
    validate_answer(answer)
    return ident, answer


def feedback(elapsed: float, timeout: float, saved: str | None, count: int) -> dict:
    """The host and external adapters use the same boundaries and tool result."""
    fraction = elapsed / timeout
    if fraction >= 0.95 or count >= MAX_CHECKPOINTS:
        status, message = "urgent", "请立即提交最佳答案，不能再调用工具。"
    elif fraction >= 0.8:
        status, message = "warning", "请优先完成验证，尽快提交最终答案。"
    elif fraction >= 0.5:
        status = "reminder"
        message = "时间已过半，请验证候选答案。" if saved else "时间已过半，请尽快暂存候选答案。"
    else:
        status, message = "normal", "已暂存，请继续验证。" if saved else "请尽早暂存初步判断。"
    return {
        "elapsed_seconds": elapsed,
        "remaining_seconds": max(0, round(timeout - elapsed, 6)),
        "saved_answer": saved,
        "status": status,
        "message": message,
    }
