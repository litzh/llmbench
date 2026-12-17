"""In-process CLI telemetry. Never retain prompts, response fragments or credentials."""

from __future__ import annotations

import asyncio
import time
from collections import Counter, deque
from contextlib import asynccontextmanager
from dataclasses import dataclass

from rich.console import Group
from rich.live import Live
from rich.text import Text

WINDOW = 10


def estimate(text):
    """A chunk-independent text heuristic, not a tokenizer or a billing quantity."""
    return len(text.encode("utf-8")) / 3


@dataclass(eq=False)
class Request:
    tag: str
    phase: str = "排队/限流"
    last: float = 0
    deadline: float = 0
    prompt: float = 0
    generated: float = 0
    measured_in: int | None = None
    measured_out: int | None = None
    has_image: bool = False
    received: bool = False

    @property
    def running(self):
        return self.phase in ("等首段", "生成", "非流式")


class Meter:
    """One writer on the event loop. A retry replaces its own provisional counts."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.started = clock()
        self.completed = 0
        self.active = set()
        self.confirmed = [0, 0]
        self.approximate = [0, 0]
        self.unmetered = 0
        self.failures = 0
        self.checkpoints = 0
        self.buckets = deque()

    def record(self, reply):
        if reply.get("cached"):
            return
        if "turns" in reply:
            for turn in reply["turns"]:
                self.record(turn)
            return
        self.confirmed[0] += reply.get("input_tokens") or 0
        self.confirmed[1] += reply.get("output_tokens") or 0
        self.approximate[0] += reply.get("estimated_input_tokens") or 0
        self.approximate[1] += reply.get("estimated_output_tokens") or 0
        self.unmetered += reply.get("attempts", 1) - int(
            reply.get("input_tokens") is not None and reply.get("output_tokens") is not None
        )
        self.checkpoints += reply.get("status") == "checkpoint"
        self.failures += reply.get("status") not in ("ok", "checkpoint", None)

    def add(self, tag):
        req = Request(tag)
        self.active.add(req)
        return req

    def _rate(self, now, prompt, generated):
        # At most four buckets per second, even with many parallel token streams.
        if not self.buckets or now - self.buckets[-1][0] >= 0.25:
            self.buckets.append([now, 0.0, 0.0])
        self.buckets[-1][1] += prompt
        self.buckets[-1][2] += generated
        self._expire(now)

    def _expire(self, now):
        while self.buckets and self.buckets[0][0] <= now - WINDOW:
            self.buckets.popleft()

    def start(self, req, text, has_image, stream, timeout):
        req.phase = "等首段" if stream else "非流式"
        req.last = self.clock()
        req.deadline = req.last + timeout
        req.received = False
        req.has_image = has_image
        req.measured_in = req.measured_out = None
        req.prompt = estimate(text)
        req.generated = 0.0
        self._rate(req.last, req.prompt, 0)

    def delta(self, req, count):
        if count <= 0:
            return
        req.phase = "生成"
        req.received = True
        req.last = self.clock()
        req.measured_out = None
        req.generated += count
        self._rate(req.last, 0, count)

    def measured(self, req, usage):
        for name, key in (("measured_in", "prompt_tokens"), ("measured_out", "completion_tokens")):
            n = usage.get(key)
            if type(n) is int and n >= 0:
                if name == "measured_out":
                    if n > req.generated:
                        self.delta(req, n - req.generated)
                    req.generated = n
                setattr(req, name, n)

    def finish(self, req, reply):
        if not req.received:
            # Whole-response gateways expose throughput only at completion.
            self._rate(
                self.clock(),
                0,
                reply.get("output_tokens") or reply.get("estimated_output_tokens") or 0,
            )
        self.record(reply)

    def snapshot(self):
        now = self.clock()
        self._expire(now)
        active = [r for r in self.active if r.running]
        phases = Counter(r.phase for r in self.active)
        oldest = min(active, key=lambda r: r.last, default=None)
        duration = now - self.started
        window = max(1, min(duration, WINDOW))
        totals = [self.confirmed[i] + self.approximate[i] for i in range(2)]
        pending = list(map(bool, self.approximate))
        for r in active:
            for i, (value, estimated) in enumerate(
                ((r.measured_in, r.prompt), (r.measured_out, r.generated))
            ):
                totals[i] += value if value is not None else round(estimated)
                pending[i] |= value is None
        return dict(
            elapsed=duration,
            phases=phases,
            completed=self.completed,
            inputs=totals[0],
            outputs=totals[1],
            in_tps=sum(b[1] for b in self.buckets) / window,
            out_tps=sum(b[2] for b in self.buckets) / window,
            pending=pending,
            images=sum(r.has_image and r.measured_in is None for r in active),
            idle=now - oldest.last if oldest else None,
            tag=oldest.tag if oldest else "",
            remaining=max(0, oldest.deadline - now) if oldest else None,
        )

    def lines(self):
        s = self.snapshot()

        def tokens(idx, key):
            return ("≈" if s["pending"][idx] else "") + f"{s[key]:,}"

        fields = [
            f"输入 {tokens(0, 'inputs')}  ≈{s['in_tps']:,.1f} TPS",
            f"输出 {tokens(1, 'outputs')}  ≈{s['out_tps']:,.1f} TPS",
            f"合计 {'≈' if any(s['pending']) else ''}{s['inputs'] + s['outputs']:,}",
        ]
        if s["images"]:
            fields.append(f"{s['images']} 图待计")
        if self.unmetered:
            fields.append(f"{self.unmetered} 次缺用量")
        status = [f"{k} {n}" for k, n in sorted(s["phases"].items())]
        if self.checkpoints:
            status.append(f"检查点 {self.checkpoints}")
        if self.failures:
            status.append(f"异常 {self.failures}")
        if s["idle"] is not None:
            status.append(f"最长静默 {s['idle']:.0f}s · {s['tag']} · 距超时 {s['remaining']:.0f}s")
        elif not status:
            status.append("准备中" if not self.completed else "汇总中")
        return "  │  ".join(fields), "  ·  ".join(status), s

    def display(self, task, total, width):
        tokens, status, s = self.lines()
        elapsed = int(s["elapsed"])
        title = Text(
            f"{task}  {self.completed}/{total}  {elapsed // 60:02}:{elapsed % 60:02}  ·  近 {WINDOW}s 吞吐",
            style="bold",
        )
        # Keep the empty track visible even in terminals with NO_COLOR.
        length = min(45, width - title.cell_len - 2)
        if length >= 8:
            completed = length * self.completed // max(1, total)
            title.append("  " + "━" * completed, "cyan")
            title.append("─" * (length - completed), "dim")
        alert = (s["idle"] or 0) >= 30
        return Group(
            title,
            Text(tokens, style="cyan"),
            Text(status, style="yellow" if alert else "green"),
        )


@asynccontextmanager
async def monitor(console, task, total):
    """Refresh independently of completions, including while waiting on the first byte."""
    meter = Meter()
    terminal = console.is_terminal and not console.is_dumb_terminal
    with Live(
        console=console,
        auto_refresh=False,
        transient=True,
        redirect_stderr=False,
        redirect_stdout=False,
    ) as live:

        async def refresh():
            await asyncio.sleep(0)
            while True:
                if terminal:
                    live.update(meter.display(task, total, console.width), refresh=True)
                else:
                    tokens, status, s = meter.lines()
                    console.print(
                        f"{task} {meter.completed}/{total} · {s['elapsed']:.0f}s · {tokens} · {status}",
                        markup=False,
                        soft_wrap=True,
                    )
                await asyncio.sleep(0.25 if terminal else 15)

        worker = asyncio.create_task(refresh())
        try:
            yield meter
        finally:
            worker.cancel()
            try:
                await worker
            except asyncio.CancelledError:
                pass
