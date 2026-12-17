"""Report assets and data contract. No live provider or local model registry is needed."""

import json
from urllib.parse import unquote

import pytest

from mrbench.report import write_report
from mrbench.storage import write_json


def _read(path):
    html = path.read_text(encoding="utf-8")
    payload = html.split('<script id="summary" type="application/json">')[1].split("</script>")[0]
    return html, json.loads(payload)


@pytest.mark.parametrize("task", ["match", "describe", "build", "reconstruct", "relay"])
def test_local_report(tmp_path, task):
    run = tmp_path / "experiment"
    fragment = "</script><script>unsafe()</script>"
    row = {
        "id": "q1",
        "status": "timeout",
        "response": fragment,
        "difficulty": "medium",
        "error": "请求超时",
        "model": "a",
        "request": {"authorization": "not-for-display"},
    }
    data = {
        "task": task,
        "models": {"build": "b", "describe": "a"} if task == "relay" else {task: "a"},
        "config": {"api_key": "not-for-display"},
        "usage": {
            "requests": 1,
            "input_tokens": 42,
            "output_tokens": 0,
            "unpriced_requests": 1,
            "cost_usd": None,
            "api_key": "not-for-display",
        },
        "by_difficulty": {"medium": {"total": 1, "valid": 0, "api_key": "not-for-display"}},
        "total": 1,
        "valid": 0,
        "details": [row],
    }
    if task == "match":
        data.update(accuracy=0.0, accuracy_ci95=[0.0, 0.5])
        row["answer"] = ["A"]
    elif task != "describe":
        data.update(exact_match_rate=0.0, mean_3d_iou=0.0)
        row["reference_dsl"] = "START\nR 1"
    if task in {"relay", "build"}:
        row["description"] = "向右加一块。"
    write_json(run / "summary.json", data)
    output = write_report(run)
    assert output == run / "report.html"
    html, report = _read(output)
    assert "/* STYLE */" not in html and "/* SCRIPT */" not in html
    assert "<script src=" not in html and "<link " not in html
    assert "innerHTML" not in html and fragment not in html
    assert "not-for-display" not in html and str(tmp_path) not in html
    assert report["task"] == task and report["models"] == data["models"]
    assert report["usage"]["unpriced_requests"] == 1
    assert report["details"][0] == {k: v for k, v in row.items() if k != "request"}
    if task == "relay":
        assert list(report["models"].values()) == ["a", "b"]
    elif task == "describe":
        assert "accuracy" not in report and "exact_match_rate" not in report
    elif task == "match":
        assert report["accuracy_ci95"] == [0.0, 0.5]


def test_relative_links_move_with_report(tmp_path):
    run = tmp_path / "runs/relay"
    row = {
        "id": "a",
        "status": "mirror_error",
        "image": "../../datasets/题图 1#%.png",
        "diff_image": "diffs/a.png",
    }
    write_json(run / "summary.json", {"task": "relay", "total": 1, "valid": 1, "details": [row]})
    path = write_report(run, tmp_path / "review/index.html")
    _, report = _read(path)
    for field in ("image", "diff_image"):
        link = report["details"][0][field]
        assert " " not in link and "#" not in link
        assert (path.parent / unquote(link)).resolve() == (run / row[field]).resolve()


@pytest.mark.parametrize(
    "image",
    ["https://example.invalid/a.png", "//example.invalid/a.png", "/a.png", "a.html", r"\\a.png"],
)
def test_disallow_nonlocal_images(tmp_path, image):
    row = {"id": "a", "status": "correct", "image": image}
    write_json(
        tmp_path / "summary.json", {"task": "match", "total": 1, "valid": 1, "details": [row]}
    )
    with pytest.raises(ValueError, match="PNG"):
        write_report(tmp_path)
    assert not (tmp_path / "report.html").exists()


def test_prevent_leaks_and_bad_output(tmp_path):
    write_json(tmp_path / "summary.json", {"task": "match", "total": 1, "details": []})
    for path in ["public/review.html", "nested/../public/index.html", "summary.json"]:
        with pytest.raises(ValueError, match="public"):
            write_report(tmp_path, tmp_path / path)
    with pytest.raises(ValueError, match="明细"):
        write_report(tmp_path)
    assert not (tmp_path / "report.html").exists()


def test_checkpoint_report_contains_only_public_trace(tmp_path):
    marker = "</script><script>candidate()</script>"
    detail = {
        "id": "demo",
        "status": "correct",
        "timed_out": True,
        "recovered": True,
        "first_answer_seconds": 30,
        "response": "B",
        "checkpoints": [
            {"elapsed_seconds": 5, "answer": None, "status": "normal"},
            {
                "elapsed_seconds": 25,
                "answer": marker,
                "valid": False,
                "correct": False,
                "status": "normal",
                "request": "not-for-display",
            },
            {"elapsed_seconds": 30, "answer": "B", "valid": True, "correct": True},
        ],
    }
    stats = {
        "timeout_seconds": 60,
        "final_accuracy": 0,
        "budget_accuracy": 1,
        "checkpoint_coverage": 1,
        "timeouts": 1,
        "recovered": 1,
        "timeout_recovery": 1,
        "first_answer_seconds": 30,
        "revision_count": 0,
        "revision_gain": None,
        "budget_curve": [
            {"seconds": 60, "answered": 1, "correct": 1, "accuracy": 1, "note": "not-for-display"}
        ],
        "credentials": "not-for-display",
    }
    write_json(
        tmp_path / "summary.json",
        dict(
            task="match",
            protocol="checkpoint",
            checkpoint=stats,
            total=1,
            valid=1,
            details=[detail],
        ),
    )
    html, report = _read(write_report(tmp_path))
    assert "not-for-display" not in html and marker not in html and "innerHTML" not in html
    assert report["protocol"] == "checkpoint" and report["timeout_seconds"] == 60
    assert report["checkpoint"]["budget_curve"][0]["correct"] == 1
    row = report["details"][0]
    assert row["recovered"] and row["timed_out"]
    assert row["checkpoints"][1]["answer"] == marker and not row["checkpoints"][1]["valid"]
    assert row["checkpoints"][-1]["correct"]
    assert 'id="submission"' in html and "未重新请求模型" in html
