"""Source format. IDs are also URL components, never paths."""

from datetime import date
from pathlib import Path
from typing import Annotated, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

Id = Annotated[str, Field(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=100)]
Text = Annotated[str, Field(min_length=1)]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Time = Annotated[float, Field(ge=0)]


class Spec(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, hide_input_in_errors=True)

    @classmethod
    def read(cls, file: Path):
        try:
            return cls.model_validate(yaml.safe_load(file.read_text(encoding="utf-8")))
        except (ValueError, yaml.YAMLError) as e:
            raise ValueError(f"{file}: {e}") from e


class Topic(Spec):
    name: Text


class Model(Topic):
    example: bool = False


class Dataset(Spec):
    id: Id
    source: Literal["frozen", "generate"]
    hash: Digest | None = None


class Suite(Spec):
    title: Text
    suite: str | None = None
    modality: str | None = None
    ability: str | None = None
    variant: str | None = None


class Benchmark(Spec):
    id: Id
    title: Text
    topic: Id
    description: str = ""
    version: int = Field(default=1, ge=1)
    execution: Literal["external", "browser"]
    scoring: Literal["manual", "exact", "mrbench"]
    output: Literal["html", "text"] = "text"
    dataset: Dataset | None = None
    suites: dict[Id, Suite] = {}

    @model_validator(mode="after")
    def compatible(self):
        if self.scoring == "mrbench":
            if not self.dataset or not self.suites:
                raise ValueError("MRBench 必须提供 dataset 和 suites")
            if self.dataset.source == "frozen" and not self.dataset.hash:
                raise ValueError("冻结数据集必须提供 hash")
        elif self.dataset or self.suites:
            raise ValueError("手写题目自动生成 all 题组")
        if (self.execution, self.output) != (
            ("external", "html") if self.scoring == "manual" else ("browser", "text")
        ):
            raise ValueError("manual 使用 external/html，自动评分使用 browser/text")
        return self


class CaseMeta(Spec):
    id: Id
    title: Text
    difficulty: str = ""
    answer: str | None = None


class Usage(Spec):
    requests: int = Field(ge=0)
    unmetered_requests: int = Field(ge=0)
    total_tokens: int | None = Field(default=None, ge=0)
    elapsed_seconds: Time


class Run(Spec):
    model: Id
    date: date
    example: bool = False
    suite: Id = "all"
    protocol: Literal["external", "strict", "checkpoint"] = "external"
    timeout_seconds: float | None = Field(default=None, gt=0, le=3600)
    dataset_hash: Digest | None = None
    suite_hash: Digest | None = None
    runner_version: str | None = None
    reasoning_effort: str | None = None
    usage: Usage | None = None


class Checkpoint(Spec):
    elapsed_seconds: Time
    answer: str | None
    status: str | None = None


class Prediction(Spec):
    id: Id
    status: Literal[
        "ok", "api_error", "timeout", "tool_call", "empty_response", "truncated", "invalid_response"
    ]
    response: str | None
    latency_seconds: Time
    protocol: Literal["strict", "checkpoint"] = "strict"
    timeout_seconds: float | None = None
    checkpoints: list[Checkpoint] | None = Field(default=None, max_length=8)
