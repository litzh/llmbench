"""Exercise the same pipeline as a Pages build. No credentials or local runs needed."""

import json
import shutil

import pytest
from mrbench.storage import read_lines, write_json, write_lines

from llmbench import datasets
from llmbench.build import build
from llmbench.cli import import_run
from llmbench.schema import Dataset


def test_public_archive(tmp_path):
    catalog = build(output=tmp_path / "data")
    entries = {b["id"]: b for b in catalog["benchmarks"]}
    mr = entries["mrbench"]
    assert mr["count"] == 48
    scores = {r["id"]: (r["correct"], r["valid"]) for r in mr["runs"]}
    assert {
        "20261216-deepseek-strict": (22, 47),
        "20261216-qwen-strict": (28, 46),
        "20261217-deepseek-checkpoint": (23, 46),
        "20261217-k31-checkpoint": (16, 29),
    }.items() <= scores.items()
    base = tmp_path / "data" / "mrbench"
    questions = json.loads((base / "cases.json").read_text())
    assert len({q["id"] for q in questions}) == 48
    assert all((base / q["image"]).is_file() for q in questions)
    runs = base / "runs"
    data = json.loads((runs / "20261217-deepseek-checkpoint.json").read_text())
    assert data["checkpoint"]["budget_curve"]
    assert len(data["results"]) == 48
    assert not list(tmp_path.rglob("*.html"))
    for file in (tmp_path / "data" / "double-pendulum" / "runs").glob("*.json"):
        assert json.loads(file.read_text())["results"]["default"]["html"]


def put(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(body)
    return path


def test_markdown_and_reproducible_results(tmp_path):
    src, out = tmp_path / "content", tmp_path / "data"
    put(src / "topics" / "math.yaml", "name: 数学")
    put(src / "models" / "example.yaml", "name: 示例")
    root = src / "benchmarks" / "sum"
    put(
        root / "benchmark.yaml",
        "id: sum\ntitle: 加法\ntopic: math\nexecution: browser\nscoring: exact",
    )
    one = put(root / "prompt.md", '---\nid: one\ntitle: 第一题\nanswer: "2"\n---\n1 + 1')
    assert build(src, out)["benchmarks"][0]["count"] == 1
    two = put(root / "cases" / "02.md", '---\nid: two\ntitle: 第二题\nanswer: "3"\n---\n1 + 2')
    with pytest.raises(ValueError, match="二选一"):
        build(src, out)
    one.rename(root / "cases" / "01.md")
    bench = build(src, out)["benchmarks"][0]
    assert bench["suites"][0]["ids"] == ["one", "two"]
    run = root / "runs" / "first"
    put(
        run / "run.yaml",
        "model: example\ndate: 2026-12-17\nprotocol: strict\ntimeout_seconds: 60\n"
        f"dataset_hash: {bench['hash']}\nsuite_hash: {bench['suites'][0]['hash']}\n",
    )
    results = [
        {"id": q, "status": "ok", "response": "2 ", "latency_seconds": 1.2} for q in ["one", "two"]
    ]
    predictions = run / "predictions.jsonl"
    write_lines(predictions, results)
    assert build(src, out)["benchmarks"][0]["runs"][0]["correct"] == 1
    original = (out / "catalog.json").read_bytes()
    write_lines(predictions, [results[0]] * 2)
    with pytest.raises(ValueError, match="重复"):
        build(src, out)
    write_lines(predictions, [dict(results[0], api_key="do-not-copy"), results[1]])
    with pytest.raises(ValueError, match="api_key"):
        build(src, out)
    write_lines(predictions, results)
    two.write_text(two.read_text() + "?")
    with pytest.raises(ValueError, match="摘要"):
        build(src, out)
    assert (out / "catalog.json").read_bytes() == original


def test_generate_and_restore(tmp_path, monkeypatch):
    # Use the same cache path as the CLI so that Actions tests cache hits too.
    put(tmp_path / "config.yaml", "name: ci-smoke-v1\nseed: 2026\ncount: 1\ncandidates: 1\n")
    spec = Dataset(id="ci-smoke-v1", source="generate")
    rows, folder, digest = datasets.generated(tmp_path, spec)
    assert rows and (folder / "images").is_dir()

    def unexpected(*args):
        pytest.fail("未命中已生成的题库缓存")

    monkeypatch.setattr(datasets, "generate_diagnostic", unexpected)
    assert datasets.generated(tmp_path, spec) == (rows, folder, digest)
    with pytest.raises(ValueError, match="锁定题库"):
        datasets.generated(tmp_path, Dataset(id=spec.id, source="generate", hash="0" * 64))


def test_import_checks_report_and_discards_private_fields(tmp_path):
    folder = tmp_path / "mrbench"
    original = datasets.CONTENT / "benchmarks" / "mrbench"
    shutil.copytree(original, folder, ignore=shutil.ignore_patterns("runs"))
    run_id = "20261216-deepseek-strict"
    output = tmp_path / "data"
    catalog = build(output=output)
    bench = next(b for b in catalog["benchmarks"] if b["id"] == "mrbench")
    run = next(r for r in bench["runs"] if r["id"] == run_id)
    ids = next(s["ids"] for s in bench["suites"] if s["id"] == run["suite"])
    data = json.loads((output / "mrbench" / "runs" / (run_id + ".json")).read_text())
    raw = tmp_path / "raw"
    raw.mkdir()
    write_json(
        raw / "config.json",
        {
            "task": "diagnostic",
            "ids": ids,
            "version": run["runner_version"],
            "dataset_hash": bench["hash"],
            "models": {"diagnostic": "private"},
            "settings": {"private": {"timeout_seconds": 600, "api_key": "secret-marker"}},
        },
    )
    write_lines(
        raw / "predictions.jsonl",
        [
            dict(row, error="secret-marker")
            for row in read_lines(original / "runs" / run_id / "predictions.jsonl")
        ],
    )
    details = [
        dict(row, id=key, latency_seconds=row["seconds"]) for key, row in data["results"].items()
    ]
    report = {"details": details, "dataset_hash": bench["hash"], "usage": run["usage"]}
    write_json(raw / "summary.json", report)
    import_run(raw, folder, run["model"], "test", run["date"])
    dest = folder / "runs" / "test"
    assert {f.name for f in dest.iterdir()} == {"run.yaml", "predictions.jsonl"}
    assert all("secret-marker" not in f.read_text() for f in dest.iterdir())
    details[0]["correct"] = not details[0]["correct"]
    write_json(raw / "summary.json", report)
    with pytest.raises(ValueError, match="复算"):
        import_run(raw, folder, run["model"], "bad", run["date"])
    assert not (folder / "runs" / "bad").exists()
