"""Matched diagnostic reports must neither leak raw answers nor mix unrelated items."""

import json

import pytest

from mrbench.comparison import compare_runs
from mrbench.storage import write_json


def _row(q, *, ok=True, variant="base", modality="svg", shape=None):
    return {
        "id": q,
        "shape_id": shape or q,
        "group_id": (shape or q) + "-discrimination",
        "type": "choice",
        "difficulty": "hard",
        "ability": "discrimination",
        "modality": modality,
        "variant": variant,
        "chance": 0.25,
        "valid": ok is not None,
        "correct": bool(ok),
        "selected_key": "X" if ok else "Y" if ok is not None else None,
        "status": "correct" if ok else "incorrect" if ok is not None else "timeout",
        "response": "private-response",
    }


def _run(run, rows, **extra):
    payload = {
        "task": "diagnostic",
        "total": len(rows),
        "dataset_total": 64,
        "dataset_hash": "abc",
        "details": rows,
        "models": {"diagnostic": run.name},
        "model_ids": {run.name: "model-id"},
        "usage": {"requests": len(rows), "cost_usd": None, "secret": "private-usage"},
        "api_key": "private-key",
        **extra,
    }
    write_json(run / "summary.json", payload)
    return run


def test_matched_questions(tmp_path):
    a = _run(tmp_path / "a", [_row("1"), _row("2", ok=None), _row("3")])
    b = _run(tmp_path / "b", [_row("3", ok=False), _row("2"), _row("4"), _row("5")])
    output = tmp_path / "reports/overview.html"
    data = compare_runs([a, b / "summary.json"], output)
    assert data == json.loads(output.with_suffix(".json").read_text(encoding="utf-8"))
    assert data["common_ids"] == ["2", "3"]
    assert data["common_total"] == 2 and data["union_total"] == 5
    first, second = data["runs"]
    assert first["model"] == "a" and first["model_id"] == "model-id"
    assert first["profile"]["accuracy"] == 2 / 3
    assert first["coverage"] == 3 / 5
    assert second["dataset_coverage"] == 4 / 64
    assert second["profile"]["accuracy"] == 0.75
    assert second["common"]["accuracy"] == first["common"]["accuracy"] == 0.5
    assert first["common"]["valid"] == 1
    assert second["vs_first"] == {"gained": 1, "lost": 1}
    assert first["common"]["thresholds"][0]["total"] == 2


def test_one_report_and_matched_groups(tmp_path):
    rows = [
        dict(_row("1", shape="z"), latency_seconds=3),
        dict(_row("2", shape="z", modality="png", ok=False), latency_seconds=5),
        _row("3", shape="z", variant="path"),
        _row("4", shape="z", variant="permute1"),
        _row("5", shape="z", variant="permute2"),
        _row("6", shape="z", variant="permute3"),
    ]
    marker = "</script><script>unexpected()</script>"
    run = _run(tmp_path / "trial", rows, model_ids={"trial": marker})
    path = tmp_path / "results.html"
    data = compare_runs([run], path)
    result = data["runs"][0]
    assert result["median_latency_seconds"] == 4
    assert result["profile"] == result["common"]
    assert result["profile"]["pairs"]["path"]["consistency"] == 1
    assert result["profile"]["transfer"]["png→svg"]["delta"] == 1
    assert result["profile"]["all_permutations"]["all_correct_rate"] == 1
    html = path.read_text(encoding="utf-8")
    embedded = html.split('<script id="comparison" type="application/json">')[1].split("</script>")[
        0
    ]
    assert json.loads(embedded) == data
    assert "innerHTML" not in html and marker not in html and "private-" not in html
    assert "<script src=" not in html and "<link " not in html and str(tmp_path) not in html
    assert "/* STYLE */" not in html and "/* SCRIPT */" not in html


def test_disjoint_selection_including_offline_score(tmp_path):
    run = _run(tmp_path / "png", [_row("1", modality="png")])
    offline = tmp_path / "text.score.json"
    write_json(offline, dict(task="diagnostic", dataset_hash="abc", total=1, details=[_row("2")]))
    data = compare_runs([run, offline], tmp_path / "compare.htm")
    assert data["union_total"] == 2
    assert data["common_total"] == 0
    assert all(r["common"] is None for r in data["runs"])
    assert data["runs"][1]["profile"]["accuracy"] == 1
    assert data["runs"][1]["usage"] == {}


def test_transfer_filter_keeps_common_ids(tmp_path):
    first = [
        _row("1", modality="png", shape="a"),
        _row("2", shape="a"),
        dict(_row("3", modality="png", shape="b"), ability="count"),
        dict(_row("4", shape="b", ok=False), ability="count"),
    ]
    a = _run(tmp_path / "a", first)
    b = _run(tmp_path / "b", first[1:])
    result = compare_runs([a, b], tmp_path / "small.html")
    raw = result["runs"][0]["profile"]
    assert raw["transfer"]["png→svg"]["delta"] == -0.5
    assert raw["paired_by_ability"]["discrimination"]["transfer"]["png→svg"]["delta"] == 0
    for run in result["runs"]:
        scoped = run["common"]["paired_by_ability"]
        assert not scoped["discrimination"]["transfer"]
        assert scoped["count"]["transfer"]["png→svg"]["delta"] == -1


@pytest.mark.parametrize(
    "changes, message",
    [
        ({"task": "match"}, "diagnostic"),
        ({"dataset_hash": "other"}, "同一题库"),
        ({"dataset_total": 5}, "总题数"),
        ({"total": 0}, "明细"),
        ({"details": [_row("1", modality="png")]}, "条件不一致"),
        ({"details": [dict(_row("1"), correct=None)]}, "诊断字段"),
        ({"details": [_row("1")] * 2, "total": 2}, "重复"),
    ],
)
def test_incompatible_reports(tmp_path, changes, message):
    a = _run(tmp_path / "a", [_row("1")])
    b = _run(tmp_path / "b", [_row("1")], **changes)
    with pytest.raises(ValueError, match=message):
        compare_runs([a, b], tmp_path / "bad.html")
    assert not (tmp_path / "bad.html").exists()
    assert not (tmp_path / "bad.json").exists()


def test_protect_inputs(tmp_path):
    run = _run(tmp_path / "a", [_row("1")])
    for name in ("public/review.html", "a/summary.html", "a/report.html", "a/config.html"):
        with pytest.raises(ValueError):
            compare_runs([run], tmp_path / name)
    with pytest.raises(ValueError, match="重复"):
        compare_runs([run, run / "summary.json"], tmp_path / "dup.html")
    with pytest.raises(ValueError, match="至少"):
        compare_runs([], tmp_path / "empty.html")


def _timed(q, *, correct=True, recovered=False):
    return dict(
        _row(q, ok=correct),
        latency_seconds=600 if recovered else 72,
        timed_out=recovered,
        recovered=recovered,
        checkpoints=[
            {"elapsed_seconds": 1, "answer": None},
            {
                "elapsed_seconds": 20,
                "answer": "private-candidate",
                "valid": True,
                "correct": recovered,
            },
        ],
    )


def test_checkpoint_scope_replays_only_selected_rows(tmp_path):
    # A common question revised from wrong to right, one extra question recovered.
    params = dict(protocol="checkpoint", checkpoint={"timeout_seconds": 600, "secret": "private"})
    first = _run(tmp_path / "a", [_timed("1"), _timed("2", recovered=True)], **params)
    second = _run(tmp_path / "b", [_timed("1", correct=False)], **params)
    out = tmp_path / "timed.html"
    result = compare_runs([first, second], out)
    assert result["protocol"] == "checkpoint" and result["timeout_seconds"] == 600
    a, b = result["runs"]
    full, common = a["profile"]["checkpoint"], a["common"]["checkpoint"]
    assert full["budget_accuracy"] == 1 and full["final_accuracy"] == 0.5
    assert full["timeout_recovery"] == 1 and common["timeout_recovery"] is None
    assert full["budget_curve"][0]["accuracy"] == 0.5
    assert common["budget_curve"][0]["accuracy"] == 0
    assert common["budget_curve"][-1]["accuracy"] == 1
    assert common["first_answer_seconds"] == 20 and common["revision_gain"] == 1
    assert b["common"]["checkpoint"]["revision_gain"] == 0
    assert (
        "private" not in out.read_text() and "private" not in out.with_suffix(".json").read_text()
    )
    assert "未重新请求模型" in out.read_text()


def test_checkpoint_isolated_from_legacy_or_different_limit(tmp_path):
    legacy = _run(tmp_path / "legacy", [_row("1")])
    strict = _run(tmp_path / "strict", [_row("1")], protocol="strict")
    assert compare_runs([legacy, strict], tmp_path / "strict.html")["protocol"] == "strict"
    timed = [
        _run(
            tmp_path / f"timed{t}",
            [_timed("1")],
            protocol="checkpoint",
            checkpoint={"timeout_seconds": t},
        )
        for t in (600, 120)
    ]
    out = tmp_path / "mixed.html"
    with pytest.raises(ValueError, match="协议"):
        compare_runs([legacy, timed[0]], out)
    with pytest.raises(ValueError, match="时限"):
        compare_runs(timed, out)
    malformed = _run(
        tmp_path / "broken",
        [_timed("1", recovered=True)],
        protocol="checkpoint",
        checkpoint={"timeout_seconds": 120},
    )
    with pytest.raises(ValueError, match="检查点"):
        compare_runs([malformed], out)
    assert not out.exists() and not out.with_suffix(".json").exists()
