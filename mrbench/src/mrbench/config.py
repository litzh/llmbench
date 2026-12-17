"""Validated, serializable dataset specifications. All CLI overrides go through this schema."""

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

VIEWS = {"single": 1, "dual": 2, "triple": 3}
LEVELS = {
    # cubes, straight runs, allow forks, minimum visible fraction
    "easy": ((5, 8), (3, 4), False, 0.35),
    "medium": ((8, 11), (4, 5), False, 0.28),
    "hard": ((12, 16), (6, 8), True, 0.16),
    "expert": ((17, 24), (8, 12), True, 0.08),
}
DISTRACTORS = ("mirror", "endpoint", "bend", "length", "branch", "similar")


class Spec(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Geometry(Spec):
    cubes: tuple[int, int] | None = None
    segments: tuple[int, int] | None = None
    branching: bool | None = None


class Render(Spec):
    resolution: int = Field(320, ge=160, le=1024)
    supersampling: int = Field(2, ge=1, le=4)
    min_visibility: float | None = Field(None, gt=0, le=1)
    color: Literal["mono", "segment"] = "mono"


class Match(Spec):
    type: Literal["choice", "binary", "multiple"] = "choice"
    angles: list[float] = [45, 90, 135, 180]
    distractors: list[str] = ["mirror", "endpoint", "bend", "length", "branch"]

    @model_validator(mode="after")
    def valid(self):
        if (
            not self.angles
            or any(not 0 < a <= 180 for a in self.angles)
            or len(set(self.angles)) != len(self.angles)
        ):
            raise ValueError("angles 必须包含不重复的角度，取值 (0, 180]")
        if (
            not self.distractors
            or not set(self.distractors) <= set(DISTRACTORS)
            or len(set(self.distractors)) != len(self.distractors)
        ):
            raise ValueError(f"distractors 必须来自 {DISTRACTORS} 且不重复")
        if self.type == "choice" and len(self.distractors) < 3:
            raise ValueError("choice 需要至少三种干扰项")
        if self.type == "multiple" and len(self.distractors) < 3:
            raise ValueError("multiple 需要至少三种干扰项")
        return self


class Reconstruct(Spec):
    views: list[Literal["single", "dual", "triple"]] = ["dual"]

    @model_validator(mode="after")
    def valid(self):
        if not self.views or len(set(self.views)) != len(self.views):
            raise ValueError("views 不能为空或重复")
        return self


class Tasks(Spec):
    match: Match | None = None
    reconstruct: Reconstruct | None = None


class Config(Spec):
    name: str = "standard"
    seed: str | int = 2026
    count: int = Field(20, ge=1, le=100000)
    difficulty: Literal["easy", "medium", "hard", "expert", "mixed"] = "medium"
    geometry: Geometry = Geometry()
    render: Render = Render()
    tasks: Tasks = Tasks(match=Match(), reconstruct=Reconstruct())

    @property
    def levels(self):
        return list(LEVELS) if self.difficulty == "mixed" else [self.difficulty]

    def limits(self, level: str):
        cubes, runs, forks, visibility = LEVELS[level]
        return (
            self.geometry.cubes or cubes,
            self.geometry.segments or runs,
            forks if self.geometry.branching is None else self.geometry.branching,
            self.render.min_visibility or visibility,
        )

    @model_validator(mode="after")
    def valid(self):
        if not self.tasks.match and not self.tasks.reconstruct:
            raise ValueError("至少指定一个任务")
        for level in self.levels:
            (lo, hi), (s, t), forks, _ = self.limits(level)
            if not (5 <= lo <= hi <= 48 and 3 <= s <= t < hi and s < lo):
                raise ValueError(f"{level} 要求 5 ≤ 方块数 ≤ 48、3 ≤ 段数 < 方块数，请检查区间")
            match = self.tasks.match
            if (
                match
                and not forks
                and "branch" in match.distractors
                and len(match.distractors) <= {"choice": 3, "multiple": 3, "binary": 1}[match.type]
            ):
                raise ValueError(f"{level} 禁用了分叉，请增加其他干扰类型")
        return self


def read_config(
    path: Path | None,
    *,
    task=None,
    kind=None,
    angles=None,
    views=None,
    visibility=None,
    **overrides,
) -> Config:
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) if path else {}
    if not isinstance(raw, dict):
        raise ValueError("配置文件顶层应为对象")
    raw.update({k: v for k, v in overrides.items() if v is not None})
    tasks = raw.setdefault("tasks", {"match": {}, "reconstruct": {}})
    if not isinstance(tasks, dict) or not set(tasks) <= {"match", "reconstruct"}:
        raise ValueError("tasks 仅支持 match 和 reconstruct")
    if task:
        if task not in ("match", "reconstruct", "all"):
            raise ValueError("--task 仅接受 match、reconstruct、all")
        names = ("match", "reconstruct") if task == "all" else [task]
        tasks = raw["tasks"] = {name: tasks.get(name, {}) for name in names}

    def section(name):
        if not isinstance(tasks.get(name), dict):
            raise ValueError(f"请先在 tasks 中启用 {name}")
        return tasks[name]

    if kind is not None:
        section("match")["type"] = kind
    if angles is not None:
        section("match")["angles"] = [float(x) for x in angles.split(",")]
    if views is not None:
        section("reconstruct")["views"] = [x.strip() for x in views.split(",")]
    if visibility is not None:
        if not isinstance(raw.setdefault("render", {}), dict):
            raise ValueError("render 应为对象")
        raw["render"]["min_visibility"] = visibility
    return Config.model_validate(raw)
