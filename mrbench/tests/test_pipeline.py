"""End-to-end tests with generated images, real CLI commands and synthetic replies."""

import json
from collections import Counter

import pytest
import yaml

from mrbench.audit import audit
from mrbench.cli import main
from mrbench.config import Config, read_config
from mrbench.evaluator import score_dataset
from mrbench.generator import generate
from mrbench.preview import write_preview
from mrbench.storage import (
    digest,
    hash_map,
    load_items,
    manifest,
    read_lines,
    write_json,
    write_lines,
)
from mrbench.validation import validate


def quick(**kw):
    return Config(count=4, render={"resolution": 160, "supersampling": 1}, **kw)


@pytest.mark.parametrize("kind", ["choice", "binary", "multiple"])
def test_real_match_cli(tmp_path, kind):
    root = tmp_path / "bank"
    preds = tmp_path / "match.jsonl"
    out = tmp_path / "report.json"
    assert (
        main(
            [
                "generate",
                "--count",
                "4",
                "--task",
                "match",
                "--type",
                kind,
                "--difficulty",
                "mixed",
                "--out",
                str(root),
            ]
        )
        == 0
    )
    assert main(["validate", str(root), "--rerender"]) == 0
    assert main(["preview", str(root)]) == 0
    assert main(["inspect", str(root)]) == 0
    public = read_lines(root / "public/match.jsonl")
    assert all(set(p) == {"id", "type", "task", "images", "prompt"} for p in public)
    items = load_items(root)
    assert len({i["difficulty"] for i in items}) == 4
    assert len({i["angle"] for i in items}) == 4
    if kind != "multiple":
        assert len(set(Counter(i["answer"][0] for i in items).values())) == 1
    for item in items:
        assert item["type"] == kind
        assert all(
            o["actual_angle"] == pytest.approx(item["angle"], abs=1e-5) for o in item["options"]
        )
        assert all(
            min(c["visibility"]) >= Config().limits(item["difficulty"])[-1] for c in item["cameras"]
        )
    answers = [{"id": i["id"], "response": "ANSWER: " + ",".join(i["answer"])} for i in items]
    write_lines(preds, answers)
    assert main(["score", str(root), "--predictions", str(preds), "--out", str(out)]) == 0
    assert json.loads(out.read_text())["accuracy"] == 1
    assert main(["score", str(root), "-p", str(preds), "-o", str(root / "public/report.json")]) == 2
    assert main(["inspect", str(root), items[0]["id"]]) == 0


def test_multiview_reconstruction_and_diff(tmp_path):
    root = tmp_path / "views"
    cfg = quick(tasks={"reconstruct": {"views": ["single", "dual", "triple"]}})
    generate(cfg, root)
    items = load_items(root)
    assert len(items) == 12
    assert len({i["shape_id"] for i in items}) == 4
    for first, second, third in zip(items[::3], items[1::3], items[2::3], strict=True):
        assert first["cameras"] == second["cameras"][:1] == third["cameras"][:1]
        assert second["cameras"] == third["cameras"][:2]
        assert first["coverage"] <= second["coverage"] <= third["coverage"]
    preds = tmp_path / "answers.jsonl"
    write_lines(
        preds,
        [
            {"id": item["id"], "response": item["dsl"] if j else "START"}
            for j, item in enumerate(items)
        ],
    )
    report = score_dataset(root, "reconstruct", preds, diff_dir=tmp_path / "diff")
    assert report["exact_matches"] == 11
    assert (tmp_path / "diff" / (items[0]["id"] + "_diff.png")).is_file()


def test_reproducible_publication_and_failure_rollback(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    cfg = quick()
    meta, _ = generate(cfg, a)
    assert meta == generate(cfg, b)[0]
    (a / "public/images/.DS_Store").write_bytes(b"finder")
    assert not validate(a)["errors"]
    with pytest.raises(ValueError, match="已存在"):
        generate(cfg, a)
    write_preview(a, a / "preview.html")
    assert generate(cfg, a, overwrite=True)[0] == meta
    broken = quick(geometry={"cubes": [5, 5], "segments": [3, 3]}, tasks={"reconstruct": {}})
    # At most two distinct asymmetric 5-cube three-run chains exist up to rotation.
    with pytest.raises(ValueError, match="尝试"):
        generate(broken, a, overwrite=True)
    assert manifest(a) == meta and not validate(a)["errors"]
    (a / "experiment.txt").write_text("keep")
    with pytest.raises(ValueError, match="附加文件"):
        generate(cfg, a, overwrite=True)
    assert (a / "experiment.txt").read_text() == "keep"
    assert not list(tmp_path.glob(".mrbench-*"))


def test_yaml_with_overrides_and_conflicts(tmp_path):
    p = tmp_path / "config.yaml"
    p.write_text(yaml.safe_dump({"count": 10, "tasks": {"match": {"type": "binary"}}}))
    cfg = read_config(p, count=3, angles="30,120")
    assert (
        cfg.count == 3 and cfg.tasks.match.angles == [30, 120] and cfg.tasks.match.type == "binary"
    )
    assert not cfg.tasks.reconstruct
    assert (
        main(["generate", "--config", str(p), "--views", "dual", "-o", str(tmp_path / "bad")]) == 2
    )
    assert main(["generate", "--task", "all", "--count", "0", "-o", str(tmp_path / "bad")]) == 2
    assert not (tmp_path / "bad").exists()


def test_corrupt_answer_even_after_rehash(tmp_path):
    root = tmp_path / "bank"
    meta, _ = generate(quick(tasks={"match": {}}), root)
    target = "private/answers.jsonl"
    rows = read_lines(root / target)
    rows[0]["answer"] = ["Z"]
    write_lines(root / target, rows)
    assert main(["validate", str(root)]) == 1
    assert "内容已变化" in validate(root)["errors"][0]
    meta["hashes"][target] = digest(root / target)
    meta["dataset_hash"] = hash_map(meta["hashes"])
    write_json(root / "manifest.json", meta)
    assert any("正确答案错误" in x for x in validate(root)["errors"])


def test_detect_color_shortcut_without_target():
    examples = []
    for i in range(80):
        options = [
            {
                "area": 100,
                "brightness": 50.0,
                "box": 500,
                "colors": [(30, (i, 0, 0) if i % 4 == j else (120, 120, 120))],
            }
            for j in range(4)
        ]
        examples.append((options, "ABCD"[i % 4]))
    scores = audit(examples)
    assert scores["alerts"] == ["color"]
    assert scores["accuracy"]["color"] == 1
    assert scores["accuracy"]["area_max"] == 0.25
