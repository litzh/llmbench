"""Regression cases for the prediction contract independent of the renderer's sampler."""

import json

import pytest
from PIL import Image

from mrbench import evaluator
from mrbench.voxlang import mirror_voxlang_x, parse_voxlang

REFERENCE = "START\nR 2\nU 2\nB 1"
OPTIONS = [
    {"label": "A", "kind": "mirror"},
    {"label": "B", "kind": "correct"},
    {"label": "C", "kind": "bend"},
    {"label": "D", "kind": "length"},
]


def _item(index, kind="choice"):
    common = {
        "id": str(index),
        "shape_id": f"shape-{index}",
        "difficulty": "medium",
        "type": kind,
        "cube_count": 6,
        "segment_count": 3,
        "branch_count": 0,
    }
    if kind == "dual":
        return dict(common, task="reconstruct", points=parse_voxlang(REFERENCE).pts)
    if kind == "binary":
        options = [{"label": "B", "kind": "mirror"}]
        answer = ["NO"]
    elif kind == "multiple":
        options = [*OPTIONS[:2], {"label": "C", "kind": "correct"}, OPTIONS[3]]
        answer = ["B", "C"]
    else:
        options = OPTIONS
        answer = ["B"]
    return dict(common, task="match", angle=45, answer=answer, options=options)


@pytest.mark.parametrize(
    ("answer", "kind", "status"),
    [
        ("ANSWER: A\n改一下\nANSWER: B", "choice", "correct"),
        ("推理\n **答案：b**。", "choice", "correct"),
        ("ANSWER: Cannot decide", "choice", "syntax_error"),
        ("ANSWER: B or D", "choice", "ambiguous_answer"),
        ("答案：A或B", "choice", "ambiguous_answer"),
        ("B,C", "choice", "ambiguous_answer"),
        ("ANSWER: C，B", "multiple", "correct"),
        ("ANSWER: B,C,B", "multiple", "ambiguous_answer"),
        ("B", "multiple", "incorrect"),
        ("ANSWER: no", "binary", "correct"),
        ("YES/NO", "binary", "ambiguous_answer"),
        ("ANSWER: A", "binary", "syntax_error"),
    ],
)
def test_final_line(answer, kind, status):
    assert evaluator._match(_item(0, kind), answer)["status"] == status


@pytest.mark.parametrize(
    "code",
    [
        "R 2",
        "START R 2",
        "START\nSTART",
        "START\nR 2 U 1",
        "START\nR 0",
        "START\nCOLOR gold",
        "START\nR " + "1" * 9000,
        "START\nR 255\nU 1",
        "START\nMARK x\nMARK x",
        "START\nGOTO missing",
        "```voxlang\nSTART",
        "START\nGOTO a b",
        "START\nMARK a b",
    ],
)
def test_invalid_voxlang(code):
    result = parse_voxlang(code)
    assert result.error_kind == "syntax_error"
    assert not result.voxels


def test_parse_fence_and_branch():
    code = "```voxlang\nSTART\nR 2 # 角\nMARK p1\nU 1\nGOTO p1\nF 1\n```"
    assert parse_voxlang(code).pts[-1] == (2, 0, 1)
    assert parse_voxlang(code + "\n" + code).error_kind == "ambiguous_answer"


def test_match_scores(monkeypatch, tmp_path):
    items = [_item(i) for i in range(6)] + [_item(6, "binary"), _item(7, "multiple")]
    monkeypatch.setattr(evaluator, "load_items", lambda _: items)
    predictions = tmp_path / "predictions.jsonl"
    rows = [
        {"id": "0", "response": "ANSWER: B"},
        {"id": "1", "response": "A"},
        {"id": "2", "response": "B 或 C"},
        {"id": "3", "status": "timeout"},
        {"id": "4", "status": "api_error"},
        {"id": "6", "response": "YES"},
        {"id": "7", "response": "B,C"},
    ]
    predictions.write_text("\n".join(map(json.dumps, rows)))
    output = tmp_path / "out" / "scores.json"
    report = evaluator.score_dataset(tmp_path, "match", predictions, output)
    assert report == json.loads(output.read_text())
    assert report["status_counts"] == {
        "correct": 2,
        "incorrect": 2,
        "ambiguous_answer": 1,
        "timeout": 1,
        "api_error": 1,
        "missing_response": 1,
    }
    assert report["valid"] == 4
    assert report["accuracy"] == report["by_angle"]["45"]["accuracy"] == 0.25
    assert report["valid_accuracy"] == 0.5
    assert report["by_difficulty"]["medium"]["distractor_counts"] == {"mirror": 2}
    assert report["binary_confusion"]["NO"]["YES"] == 1
    assert report["precision"] == report["f1"] == 0
    assert report["recall"] is None
    lower, upper = report["accuracy_ci95"]
    assert 0 < lower < 0.25 < upper < 1


def test_reconstruct_scores(monkeypatch, tmp_path):
    monkeypatch.setattr(evaluator, "load_items", lambda _: [_item(i, "dual") for i in range(6)])
    answers = [
        "START\nU 2\nF 2\nL 1",  # cyclic permutation of x,y,z
        mirror_voxlang_x(REFERENCE),
        REFERENCE + "\nB 1",
        "START\nR 2\nL 1",
        "START\nX 1",
    ]
    predictions = tmp_path / "predictions.jsonl"
    predictions.write_text(
        "\n".join(json.dumps({"id": str(i), "response": s}) for i, s in enumerate(answers))
    )
    diff_dir = tmp_path / "diff"
    result = evaluator.score_dataset(tmp_path, "reconstruct", predictions, diff_dir=diff_dir)
    assert result["valid"] == 3
    assert result["syntax_valid_rate"] == 4 / 6
    assert result["valid_exact_match_rate"] == 1 / 3
    assert result["exact_match_rate"] == result["mirror_error_rate"] == 1 / 6
    assert result["mean_3d_iou"] == result["valid_mean_3d_iou"] / 2
    exact, mirror, extra, collision, syntax, missing = result["details"]
    assert exact["iou"] == 1 and exact["mirror_iou"] < 1
    assert mirror["mirror_iou"] == 1 and mirror["iou"] < 1
    assert mirror["topology_match"]
    assert extra["extra_cubes"] == extra["cube_count_error"] == 1
    assert extra["missing_cubes"] == 0
    assert collision["status"] == "geometry_error"
    assert syntax["status"] == "syntax_error"
    assert missing["status"] == "missing_response"
    assert sorted(p.name for p in diff_dir.iterdir()) == ["1_diff.png", "2_diff.png"]
    with Image.open(mirror["diff_image"]) as im:
        im.verify()


def test_topology():
    # A straight line and a bent line are isomorphic. A fork and a cycle are different.
    def code(dsl):
        return evaluator._tree_code(parse_voxlang("START\n" + dsl).pts)

    assert code("R 3") == code("R 2\nU 1")
    assert code("R 3") != code("R 1\nMARK a\nR 1\nGOTO a\nU 1")
    assert code("R 1\nU 1\nL 1") is None


@pytest.mark.parametrize(
    "bad",
    [
        '{"id":"0"}\n{"id":"0"}',
        '{"id":"unknown"}',
        "{}",
        "broken",
        '{"id":"0","response":1}',
        '{"id":"0","status":"other"}',
    ],
)
def test_invalid_predictions(monkeypatch, tmp_path, bad):
    monkeypatch.setattr(evaluator, "load_items", lambda _: [_item(0)])
    path = tmp_path / "predictions.jsonl"
    path.write_text(bad)
    with pytest.raises(ValueError, match="第 .* 行"):
        evaluator.score_dataset(tmp_path, "match", path)


def test_no_valid_answers(monkeypatch, tmp_path):
    monkeypatch.setattr(evaluator, "load_items", lambda _: [_item(0)])
    path = tmp_path / "predictions.jsonl"
    path.write_text("")
    result = evaluator.score_dataset(tmp_path, "match", path)
    assert result["valid_accuracy"] is None
    assert result["accuracy"] == 0
