"""Real datasets and client with an in-memory HTTP transport. No credentials or network."""

import asyncio
import base64
import json

import httpx
import pytest
import yaml

from mrbench.cli import main
from mrbench.config import Config
from mrbench.experiment import forecast, prepare, restore, stages
from mrbench.generator import generate
from mrbench.models import load_models
from mrbench.runner import execute
from mrbench.storage import read_lines

SECRET = "fake-test-value-only"
DESCRIPTION = "从第一块向右增加两块，再向前增加一块。"


@pytest.fixture(scope="module")
def bank(tmp_path_factory):
    root = tmp_path_factory.mktemp("datasets") / "mini"
    generate(
        Config(
            count=4,
            render={"resolution": 160, "supersampling": 1},
            tasks={"match": {}, "reconstruct": {"views": ["single", "dual"]}},
        ),
        root,
    )
    return root


@pytest.fixture
def config(tmp_path, monkeypatch):
    monkeypatch.setenv("MOCK_KEY", SECRET)
    data = {
        "defaults": {
            "base_url": "https://mock.test/v1",
            "api_key": "${MOCK_KEY}",
            "max_retries": 0,
            "concurrency": 2,
            "pricing": {"input": 2.0, "output": 5.0},
        },
        "models": {"encoder": {"model": "vision"}, "decoder": {"model": "text", "vision": False}},
    }
    path = tmp_path / "models.yaml"
    path.write_text(yaml.safe_dump(data))
    return path


def arrange(bank, config, task="match", limit=1, **opts):
    aliases = (
        stages(task, None, "encoder", "decoder")
        if task == "relay"
        else stages(task, "decoder" if task == "build" else "encoder", None, None)
    )
    return prepare(bank, config, task, aliases, limit=limit, **opts)


def run(path, prepared, handler, **opts):
    return asyncio.run(execute(path, *prepared, transport=httpx.MockTransport(handler), **opts))


def completion(content, finish="stop", **fields):
    return httpx.Response(
        200,
        headers={"Set-Cookie": "prior=must-not-pass"},
        json={
            "choices": [
                {
                    "finish_reason": finish,
                    "message": {"content": content, "reasoning_content": "DO_NOT_STORE", **fields},
                }
            ],
            "usage": {"prompt_tokens": 10, "completion_tokens": 20},
        },
    )


def message(request):
    assert str(request.url) == "https://mock.test/v1/chat/completions"
    assert "cookie" not in request.headers
    assert request.headers["authorization"] == "Bearer " + SECRET
    body = json.loads(request.content)
    assert set(body) == {"model", "stream", "messages", "stream_options"}
    assert body["stream"] is True
    assert body["stream_options"] == {"include_usage": True}
    [msg] = body["messages"]
    assert set(msg) == {"role", "content"} and msg["role"] == "user"
    return body["model"], msg["content"]


def test_match_scope_usage_and_secrets(tmp_path, bank, config):
    prepared = arrange(bank, config, limit=2, offset=1)
    folder = tmp_path / "experiment"
    prompts = {}
    for item in prepared[1]:
        png = (bank / "public" / item["images"][0]).read_bytes()
        prompts[png] = (item["prompt"], item["answer"][0])

    def fake(req):
        name, parts = message(req)
        assert name == "vision" and len(parts) == 2
        prompt, answer = prompts[base64.b64decode(parts[1]["image_url"]["url"].split(",")[1])]
        assert parts[0] == {"type": "text", "text": prompt}
        return completion("ANSWER: " + answer)

    res = run(folder, prepared, fake)
    assert res["accuracy"] == 1 and res["total"] == 2
    assert res["usage"]["input_tokens"] == 20 and res["usage"]["cost_usd"] == pytest.approx(0.00024)
    for path in folder.iterdir():
        if path.is_file():
            text = path.read_text()
            assert SECRET not in text and "DO_NOT_STORE" not in text and "base64," not in text
    assert (folder / "report.html").is_file()
    assert len(read_lines(folder / "predictions.jsonl")) == 2


def test_isolated_relay_and_reuse(tmp_path, bank, config):
    prepared = arrange(bank, config, "relay", view="dual")
    expected = prepared[1][0]["dsl"]
    calls = []

    def fake(req):
        name, content = message(req)
        calls.append(name)
        if name == "vision":
            assert (
                isinstance(content, list)
                and "VoxLang" not in content[0]["text"]
                and expected not in content[0]["text"]
            )
            return completion(DESCRIPTION)
        assert isinstance(content, str) and DESCRIPTION in content
        assert "data:image" not in content and expected not in content
        return completion(expected)

    describe = run(tmp_path / "describe", arrange(bank, config, "describe", view="dual"), fake)
    assert describe["valid_rate"] == 1 and "accuracy" not in describe
    relay = run(tmp_path / "relay", prepared, fake)
    assert calls == ["vision", "text"] and relay["exact_match_rate"] == 1
    assert relay["usage"]["cache_hits"] == 1 and relay["usage"]["requests"] == 1
    assert relay["details"][0]["description"] == DESCRIPTION
    run(tmp_path / "independent", arrange(bank, config, "relay", view="dual", cache=False), fake)
    assert calls == ["vision", "text", "vision", "text"]


def test_build_dedup_and_text(tmp_path, bank, config):
    def fake(req):
        name, content = message(req)
        assert isinstance(content, str) and name == "text" and "先放第 1 块" in content
        return completion("START")

    result = run(tmp_path / "build", arrange(bank, config, "build", limit=None), fake)
    assert result["total"] == 4 and result["usage"]["requests"] == 4
    assert all("image" not in row for row in result["details"])
    assert result["details"][0]["diff_image"].startswith("diffs/")


@pytest.mark.parametrize(
    ("response", "status"),
    [
        (lambda: completion("ANSWER: A", tool_calls=[{"type": "function"}]), "tool_call"),
        (lambda: completion(None, "function_call"), "tool_call"),
        (lambda: completion([{"type": "tool_use", "id": "123"}]), "tool_call"),
        (lambda: completion("START\nR 2"), "invalid_description"),
        (lambda: completion(None), "empty_response"),
        (lambda: completion("abc", "length"), "truncated"),
        (lambda: httpx.Response(302, headers={"location": "https://other.test/"}), "api_error"),
        (lambda: httpx.Response(200, text="not JSON"), "api_error"),
    ],
)
def test_no_followup_on_invalid_encoder(tmp_path, bank, config, response, status):
    calls = []

    def fake(req):
        calls.append(req)
        return response()

    result = run(tmp_path / "failed", arrange(bank, config, "relay"), fake)
    assert len(calls) == 1 and result["valid"] == 0 and result["status_counts"] == {status: 1}


def test_resume_retry_only_bad_stage(tmp_path, bank, config):
    run_dir = tmp_path / "resume"

    def first(req):
        name, _ = message(req)
        return completion(DESCRIPTION) if name == "vision" else httpx.Response(503)

    prep = arrange(bank, config, "relay", cache=False)
    res = run(run_dir, prep, first)
    assert res["status_counts"] == {"api_error": 1}
    with (run_dir / "responses.jsonl").open("ab") as f:
        f.write(b'{"corrupt_tail')

    def second(req):
        assert message(req)[0] == "text"
        return completion(prep[1][0]["dsl"])

    restored = restore(run_dir, None)
    assert forecast(restored[0], restored[2], resume=run_dir)["planned_requests"] == 1
    res = run(run_dir, restored, second, resume=True)
    assert res["exact_match_rate"] == 1 and res["usage"]["requests"] == 3
    assert res["usage"]["unpriced_requests"] == 1
    assert forecast(restored[0], restored[2], resume=run_dir)["planned_requests"] == 0
    run(run_dir, restored, lambda req: pytest.fail("duplicate call"), resume=True)
    assert len(read_lines(run_dir / "responses.jsonl")) == 3
    config.write_text(config.read_text().replace("vision\n", "different-model\n"))
    with pytest.raises(ValueError, match="不一致"):
        restore(run_dir, None)


def test_concurrency_and_timeout(tmp_path, bank, config):
    active = 0
    peak = 0

    async def fake(req):
        nonlocal active, peak
        active += 1
        peak = max(active, peak)
        await asyncio.sleep(0.01)
        active -= 1
        raise httpx.ReadTimeout("test")

    res = run(tmp_path / "parallel", arrange(bank, config, limit=4), fake)
    assert peak == 2 and res["status_counts"] == {"timeout": 4}


@pytest.mark.parametrize(
    "extra",
    [
        "tools: []",
        "tool_choice: auto",
        "extra_body: {}",
        "messages: []",
        "functions: []",
        "stream_options: {}",
        "api_key: one\n    api_key: two",
    ],
)
def test_forbid_extra_fields_and_duplicates(tmp_path, extra):
    cfg = tmp_path / "models.yaml"
    cfg.write_text(
        "models:\n  test:\n    model: mock\n    base_url: https://mock.test/v1\n    " + extra
    )
    with pytest.raises(ValueError):
        load_models(cfg)


def test_offline_dryrun(bank, config, tmp_path, monkeypatch, capsys):
    out = tmp_path / "no-files"
    plan, _, specs = arrange(bank, config, "relay")
    assert forecast(plan, specs, 10, 20)["estimated_cost_usd"] == pytest.approx(0.00024)
    monkeypatch.delenv("MOCK_KEY")
    args = [
        "run",
        str(bank),
        "-c",
        str(config),
        "--task",
        "match",
        "-m",
        "encoder",
        "--limit",
        "1",
        "-o",
        str(out),
    ]
    assert main([*args, "--dry-run"]) == 0
    assert json.loads(capsys.readouterr().out)["planned_requests"] == 1
    assert not out.exists()
    assert main(args) == 2 and not out.exists()
    assert (
        main(["run", str(bank), "-c", str(config), "--task", "match", "-m", "decoder", "--dry-run"])
        == 2
    )


def test_transient_retry(tmp_path, bank, config, monkeypatch):
    delays = []

    async def pause(delay):
        delays.append(delay)

    monkeypatch.setattr(asyncio, "sleep", pause)
    calls = iter([httpx.Response(429, headers={"Retry-After": "3"}), completion("A")])
    prepared = arrange(bank, config)
    prepared[2]["encoder"].max_retries = 1
    res = run(tmp_path / "retry", prepared, lambda _: next(calls))
    assert delays == [3] and res["usage"]["requests"] == 2
    assert res["valid"] == 1 and res["usage"]["unmetered_requests"] == 1


def test_cli_reconstruct_run_and_resume(bank, config, tmp_path, monkeypatch, capsys):
    run_dir = tmp_path / "reconstruction"
    prepared = arrange(bank, config, "reconstruct", view="dual", limit=1)
    item = prepared[1][0]
    calls = []

    async def fake(self, request, **kwargs):
        calls.append(request)
        name, parts = message(request)
        assert name == "vision" and parts[0]["text"] == item["prompt"]
        assert parts[1]["image_url"]["url"].startswith("data:image/png;base64,")
        return completion(item["dsl"])

    monkeypatch.setattr(httpx.AsyncClient, "send", fake)
    args = [
        "run",
        str(bank),
        "-c",
        str(config),
        "--task",
        "reconstruct",
        "-m",
        "encoder",
        "--view",
        "dual",
        "--limit",
        "1",
        "--timeout",
        "30",
        "--max-retries",
        "0",
        "-o",
        str(run_dir),
    ]
    assert main(args) == 0
    res = json.loads((run_dir / "summary.json").read_text())
    assert res["total"] == 1 and res["exact_matches"] == 1 and res["mean_3d_iou"] == 1
    capsys.readouterr()
    assert main(["run", "--resume", str(run_dir), "--dry-run"]) == 0
    assert json.loads(capsys.readouterr().out)["planned_requests"] == 0
    assert main(["run", "--resume", str(run_dir)]) == 0 and len(calls) == 1
    assert main(["report", str(run_dir), "--out", str(tmp_path / "review.html")]) == 0
    assert (tmp_path / "review.html").is_file()
    assert main(args) == 2 and len(calls) == 1


def test_textual_answer_is_not_executed(tmp_path, bank, config):
    marker = tmp_path / "should-not-exist"
    text = 'open("' + str(marker) + '","w").close()'
    out = run(
        tmp_path / "inert", arrange(bank, config, "reconstruct"), lambda req: completion(text)
    )
    assert not marker.exists() and out["status_counts"] == {"syntax_error": 1}


def test_no_credential_leaks_on_config_errors(config, capsys):
    config.write_text('models:\n  broken:\n    api_key: "' + SECRET + "\n")
    assert main(["models", "-c", str(config)]) == 2
    result = capsys.readouterr()
    assert SECRET not in result.out + result.err


def test_unknown_price_is_not_zero(tmp_path, bank, config):
    data = yaml.safe_load(config.read_text())
    data["defaults"].pop("pricing")
    config.write_text(yaml.safe_dump(data))
    result = run(tmp_path / "usage", arrange(bank, config), lambda req: completion("C"))
    assert result["usage"]["cost_usd"] is None
    assert result["usage"]["unpriced_requests"] == 1


def test_checkpoint_relay_shares_time_and_isolates_stages(tmp_path, bank, config):
    prep = arrange(bank, config, "relay", protocol="checkpoint", timeout=30)
    calls = []

    def fake(req):
        body = json.loads(req.content)
        content = body["messages"][0]["content"]
        calls.append(content)
        if len(calls) == 1:
            assert isinstance(content, list)
            assert "不要调用工具" not in content[0]["text"]
            return completion(DESCRIPTION)
        assert "不调用工具" not in content and DESCRIPTION in content
        assert "image_url" not in str(body) and len(body["messages"]) == 1
        return completion(prep[1][0]["dsl"])

    result = run(tmp_path / "relay", prep, fake)
    assert result["checkpoint"]["final_accuracy"] == 1 and len(calls) == 2
    assert result["usage"]["cache_hits"] == 0


def test_interrupted_checkpoint_survives_resume(tmp_path, bank, config):
    prep = arrange(bank, config, protocol="checkpoint", timeout=60)
    directory = tmp_path / "stopped"
    expected = prep[1][0]["answer"][0]

    def interrupted(req):
        if len(json.loads(req.content)["messages"]) > 1:
            raise asyncio.CancelledError
        return completion(
            None,
            "tool_calls",
            tool_calls=[
                {
                    "id": "one",
                    "type": "function",
                    "function": {
                        "name": "checkpoint",
                        "arguments": json.dumps({"answer": expected}),
                    },
                }
            ],
        )

    with pytest.raises(asyncio.CancelledError):
        run(directory, prep, interrupted)
    assert not (directory / "responses.jsonl").is_file()
    saved = directory / "checkpoints.jsonl"
    event = read_lines(saved)[0]
    assert event["answer"] == expected
    event["saved_at"] -= 90
    saved.write_text(json.dumps(event) + "\n" + '{"partial":')
    result = run(
        directory, restore(directory, None), lambda _: pytest.fail("fresh budget"), resume=True
    )
    assert result["checkpoint"]["recovered"] == 1 and result["accuracy"] == 1
    assert result["usage"]["requests"] == 1 and result["usage"]["input_tokens"] == 10
    prep = restore(directory, None)
    assert forecast(prep[0], prep[2], resume=directory)["planned_requests"] == 0
