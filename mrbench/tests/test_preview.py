"""Offline review export through the same public/private files as a real bank."""

import json
from pathlib import Path
from urllib.parse import unquote

import pytest
from PIL import Image

from mrbench.preview import write_preview
from mrbench.renderer import panel_boxes
from mrbench.storage import read_lines, write_lines, write_manifest

PROMPT = '回答 "</script><script>unsafe()</script>"\n不应执行任何标签。'
IMAGE = "images/题图 #1%.png"


@pytest.fixture
def bank(tmp_path: Path) -> Path:
    root = tmp_path / "题库 A"
    shape = {
        "shape_id": "s1",
        "points": [[0, 0, 0], [0, 0, 1]],
        "dsl": "START\nF 1",
        "cube_count": 2,
        "difficulty": "easy",
        "segment_count": 1,
        "branch_count": 0,
    }
    write_lines(root / "shapes.jsonl", [shape])
    camera = {"matrix": [[1, 0, 0], [0, 1, 0], [0, 0, 1]], "visibility": [0.5, 0.8]}
    answers = []
    for task, kind in [("match", "binary"), ("reconstruct", "dual")]:
        common = {"id": f"{task}-1", "task": task, "type": kind}
        write_lines(
            root / "public" / f"{task}.jsonl",
            [dict(common, images=[IMAGE], prompt=PROMPT)],
        )
        answer = dict(common, shape_id="s1", cameras=[camera, camera], coverage=0.5)
        if task == "match":
            answer.update(
                angle=90,
                answer=["YES"],
                options=[
                    {
                        "label": "B",
                        "kind": "correct",
                        "actual_angle": 90,
                        "iou": 1,
                        "points": shape["points"],
                    }
                ],
            )
        answers.append(answer)
    write_lines(root / "private" / "answers.jsonl", answers)
    picture = root / "public" / IMAGE
    picture.parent.mkdir()
    Image.new("RGB", (2, 2)).save(picture)
    write_manifest(root, {"match": 1, "reconstruct": 1}, 1)
    return root


def test_private_preview_is_portable_and_escapes_script_data(bank, tmp_path):
    output = tmp_path / "review" / "bank.html"
    write_preview(bank, output)
    html = output.read_text(encoding="utf-8")
    assert "/* STYLE */" not in html and "/* SCRIPT */" not in html
    assert "<script src=" not in html and "<link " not in html
    assert '<section id="solution" class="panel" hidden>' in html
    assert str(tmp_path) not in html and "<script>unsafe()" not in html
    payload = html.split('<script id="bank" type="application/json">')[1].split("</script>")[0]
    match, reconstruction = json.loads(payload)["items"]
    assert match["prompt"] == PROMPT
    assert match["answer"] == ["YES"]
    assert match["visibility"] == [0.5, 0.5]
    assert match["options"][0]["actual_angle"] == 90
    assert reconstruction["dsl"] == "START\nF 1"
    assert reconstruction["frame"][1] == [0, 1, 0]
    assert (output.parent / unquote(match["images"][0])).resolve() == bank / "public" / IMAGE


def test_never_write_answers_into_public_or_overwrite_bank_files(bank):
    for path in ["public/review.html", "temp/../public/review.html", "manifest.json"]:
        with pytest.raises(ValueError):
            write_preview(bank, bank / path)
    assert not (bank / "public" / "review.html").exists()


def test_missing_images_fail_before_publishing(bank):
    (bank / "public" / IMAGE).rename(bank / "moved.png")
    with pytest.raises(ValueError, match="题图缺失"):
        write_preview(bank, bank / "preview.html")
    assert not (bank / "preview.html").exists()


@pytest.mark.parametrize(("kind", "size"), [("choice", 160), ("multiple", 321), ("choice", 1024)])
def test_comparison_uses_rendered_panel_coordinates(bank, kind, size):
    for path in [bank / "public/match.jsonl", bank / "private/answers.jsonl"]:
        rows = read_lines(path)
        rows[0]["type"] = kind
        write_lines(path, rows)
    bounds, boxes = panel_boxes(kind, size)
    Image.new("RGB", bounds).save(bank / "public" / IMAGE)
    output = bank / "preview.html"
    write_preview(bank, output)
    html = output.read_text(encoding="utf-8")
    payload = html.split('<script id="bank" type="application/json">')[1].split("</script>")[0]
    match, reconstruction = json.loads(payload)["items"]
    assert "panels" not in reconstruction
    assert [panel[0] for panel in match["panels"]] == ["TARGET", "A", "B", "C", "D"]
    for (_, scale, x, y), (_, (left, top, _, _)) in zip(match["panels"], boxes, strict=True):
        assert (scale * size, x * size, y * size) == pytest.approx((bounds[0], left, top))
