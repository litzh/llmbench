"""Strict, local model registry. Secrets are resolved only for selected live requests."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import yaml
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError, model_validator

DEFAULT_MODELS = Path("configs/models.yaml")
ENV = re.compile(r"\$\{([A-Za-z_][A-Za-z_0-9]*)\}")


class Pricing(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    input: float = Field(ge=0)
    output: float = Field(ge=0)


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, hide_input_in_errors=True)
    provider: Literal["openai-compatible"] = "openai-compatible"
    base_url: str
    model: str = Field(min_length=1)
    api_key: SecretStr | None = Field(default=None, exclude=True, repr=False)
    vision: bool = True
    stream: bool = True
    stream_usage: bool = True
    timeout_seconds: float = Field(default=120, gt=0, le=3600)
    concurrency: int = Field(default=2, ge=1, le=64)
    max_retries: int = Field(default=2, ge=0, le=8)
    rpm: int | None = Field(default=None, ge=1)
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_tokens: int | None = Field(default=None, gt=0)
    max_completion_tokens: int | None = Field(default=None, gt=0)
    reasoning_effort: str | None = Field(default=None, min_length=1)
    pricing: Pricing | None = None

    @model_validator(mode="after")
    def validate_model(self):
        parts = urlsplit(self.base_url)
        if (
            parts.scheme not in ("https", "http")
            or parts.port == 0
            or not parts.hostname
            or parts.username is not None
            or parts.fragment
            or parts.query
            or any(c.isspace() for c in self.base_url)
        ):
            raise ValueError("base_url 应为不含凭据、查询参数或片段的 HTTP(S) 地址")
        if self.max_tokens and self.max_completion_tokens:
            raise ValueError("max_tokens 与 max_completion_tokens 只能配置一个")
        if not self.model.strip():
            raise ValueError("请设置模型 ID")
        if self.api_key is not None:
            raw = self.api_key.get_secret_value()
            if not raw.strip() or ("$" in raw and not ENV.fullmatch(raw)):
                raise ValueError("请设置密钥、环境变量引用或使用 null")
        return self

    @property
    def endpoint(self):
        base = self.base_url.rstrip("/")
        return base if base.endswith("/chat/completions") else base + "/chat/completions"

    def parameters(self):
        return self.model_dump(
            include={
                "model",
                "max_tokens",
                "max_completion_tokens",
                "temperature",
                "reasoning_effort",
            },
            exclude_none=True,
        )

    def credential(self):
        if self.model == "REPLACE_ME" or urlsplit(self.base_url).hostname.endswith(".example"):
            raise ValueError("请先替换示例中的模型 ID 和服务地址")
        if self.api_key is None:
            return None
        key = self.api_key.get_secret_value()
        match = ENV.fullmatch(key)
        if match:
            key = os.environ.get(match[1], "")
            if not key:
                raise ValueError(f"缺少环境变量 {match[1]}")
        if not key.isascii() or any(c.isspace() or not c.isprintable() for c in key):
            raise ValueError("密钥格式无效，请检查空格或换行")
        return key


class RegistryLoader(yaml.SafeLoader):
    """Fail on duplicate aliases, YAML's default is to overwrite them."""

    def construct_mapping(self, node, deep=False):
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value):
            raise ValueError(f"模型配置第 {node.start_mark.line + 1} 行附近存在重复键")
        return result


def load_models(path: Path = DEFAULT_MODELS) -> dict[str, Model]:
    if not path.is_file():
        raise ValueError(f"找不到模型配置 {path}，请复制 configs/models.example.yaml 后填写")
    try:
        data = yaml.load(path.read_text(encoding="utf-8"), Loader=RegistryLoader)
    except (yaml.YAMLError, UnicodeError) as exc:
        mark = getattr(exc, "problem_mark", None)
        location = f"第 {mark.line + 1} 行" if mark else ""
        raise ValueError(f"模型配置{location} YAML 格式错误") from None
    if (
        not isinstance(data, dict)
        or set(data) - {"models", "defaults"}
        or not isinstance(data.get("defaults", {}), dict)
        or not isinstance(data.get("models"), dict)
        or not data["models"]
    ):
        raise ValueError("模型配置需要非空 models 映射，另可指定 defaults")
    models = {}
    for name, settings in data["models"].items():
        if (
            not isinstance(name, str)
            or not re.fullmatch(r"[\w][\w.:-]{0,99}", name)
            or not isinstance(settings, dict)
        ):
            raise ValueError("模型别名需以字母或数字开头，后接模型设置")
        try:
            models[name] = Model.model_validate({**data.get("defaults", {}), **settings})
        except ValidationError as exc:
            # Never include the model dictionary, credentials or YAML source lines.
            problem = exc.errors(include_input=False, include_url=False)[0]
            where = ".".join(map(str, problem["loc"]))
            raise ValueError(f"模型 {name} {where} · {problem['msg']}") from None
    return models
