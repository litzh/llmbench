"""Cross-check answer geometry, grouping, request isolation and offline scoring."""

import asyncio
import json
import re
from collections import Counter

import httpx
import pytest
import yaml
from PIL import Image, ImageChops

from mrbench.cli import main
from mrbench.diagnostic import DiagnosticConfig, generate_diagnostic, select_diagnostic
from mrbench.diagnostic_metrics import profile
from mrbench.evaluator import score_items
from mrbench.experiment import forecast, prepare, restore
from mrbench.geometry import canonical_key, evaluate_alignment, mirror_pts_x
from mrbench.preview import write_preview
from mrbench.runner import execute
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
from mrbench.voxlang import parse_voxlang


@pytest.fixture(scope="module")
def bank(tmp_path_factory):
    root = tmp_path_factory.mktemp("diags") / "bank"
    cfg = DiagnosticConfig(count=4, candidates=1, resolution=160)
    _, result = generate_diagnostic(cfg, root)
    assert result["status"] == "PASS"
    assert result["positions"] == dict.fromkeys("ABCD", 1)
    assert set(result["shortcuts"]["contrast_accuracy"].values()) == {0.25}
    return root


@pytest.fixture
def config(tmp_path):
    path = tmp_path / "models.yaml"
    path.write_text(
        yaml.safe_dump(
            {
                "defaults": {"base_url": "https://unit.test/v1", "api_key": None, "max_retries": 0},
                "models": {"vl": {"model": "vl"}, "text": {"model": "text", "vision": False}},
            }
        )
    )
    return path


def truth(r):
    return r["dsl"] if r["type"] == "reconstruct" else "ANSWER: " + r["answer"][0]


def test_bank_structure_roundtrip_and_preview(bank, tmp_path):
    rows = load_items(bank)
    assert len(rows) == 340
    assert len(select_diagnostic(rows, suite="quick")) == 64
    assert len(select_diagnostic(rows, suite="core")) == 148
    assert len(select_diagnostic(rows, suite="contrast", modality="svg")) == 16
    assert set(Counter(r["difficulty"] for r in rows).values()) == {85}
    assert validate(bank, rerender=True)["status"] == "PASS"
    for r in rows:
        assert bool(r["images"]) == (r["modality"] == "png")
        if r["modality"] == "svg":
            assert "<svg " in r["prompt"]
            assert r["prompt"].count("<svg ") in (2, 4, 10)
            assert not any(
                k in r["prompt"] for k in ("<g ", "id=", "transform=", "<script", r["shape_id"])
            )
        if r["modality"] == "voxlang":
            assert r["ability"] != "reconstruct"
    page = tmp_path / "preview.html"
    write_preview(bank, page)
    html = page.read_text()
    assert "<polygon " not in html and r"\u003cpolygon " in html
    assert 'id="versions"' in html
    assert (
        main(["generate", "--suite", "diagnostic", "--views", "dual", "-o", str(tmp_path / "no")])
        == 2
    )


@pytest.mark.parametrize("modality", ["voxlang", "coordinates"])
def test_labels_by_decoding_the_actual_text(bank, modality):
    rows = select_diagnostic(load_items(bank), ability="discrimination", modality=modality)
    for r in rows:
        panels = re.split(r"\n(?:TARGET|[A-D])\n", r["prompt"])[1:]

        def decode(s):
            if modality == "voxlang":
                parsed = parse_voxlang(s)
                assert not parsed.error
                return parsed.pts
            return [tuple(map(int, m)) for m in re.findall(r"\((-?\d+), (-?\d+), (-?\d+)\)", s)]

        target, *choices = map(decode, panels)
        assert len({canonical_key(c) for c in choices}) == 4
        assert [
            k
            for k, c in zip("ABCD", choices, strict=True)
            if canonical_key(c) == canonical_key(target)
        ] == r["answer"]
        assert canonical_key(mirror_pts_x(target)) in [canonical_key(c) for c in choices]
        assert any(evaluate_alignment(target, c).iou == r["edit_iou"] for c in choices)


def test_fixed_options_and_changed_target(bank):
    rows = select_diagnostic(load_items(bank), suite="contrast", modality="png")
    for i in range(0, len(rows), 4):
        group = rows[i : i + 4]
        assert {r["answer"][0] for r in group} == set("ABCD")
        images = []
        for row in group:
            with Image.open(bank / "public" / row["images"][0]) as img:
                images.append(img.copy())
        for im in images[1:]:
            x, y, x2, y2 = ImageChops.difference(images[0], im).getbbox()
            assert x2 > x and 0 <= y < y2 <= 200


def test_scoring_distinguishes_sensitivity_from_position_bias(bank):
    rows = load_items(bank)
    report = score_items(rows, "diagnostic", {r["id"]: {"response": truth(r)} for r in rows})
    assert report["accuracy"] == report["mean_3d_iou"] == 1
    assert (
        report["all_permutations"]
        == report["all_targets"]
        == dict(total=16, consistency=1, all_correct_rate=1)
    )
    assert report["pairs"]["relative"]["both_correct_rate"] == 1
    assert report["transfer"]["png→svg"]["total"] == 40
    assert all(t["verdict"] == "uncertain" for t in report["thresholds"])
    rows = select_diagnostic(rows, ability="discrimination", modality="svg")
    fixed = score_items(rows, "diagnostic", {r["id"]: {"response": "A"} for r in rows})
    assert fixed["all_permutations"]["consistency"] == 0
    assert fixed["all_targets"]["consistency"] == 0
    assert fixed["pairs"]["path"]["consistency"] == 1
    assert fixed["pairs"]["mirror"]["consistency"] == 0
    assert fixed["pairs"]["edit"]["both_correct_rate"] == 0
    assert fixed["pairs"]["mirror_edit"]["consistency"] == 0


def test_thresholds_use_one_base_per_structure_and_count_failures():
    rows = [
        dict(
            shape_id=str(i),
            group_id=str(i),
            ability="rotation",
            difficulty="hard",
            type="binary",
            modality="png",
            variant="base",
            chance=0.5,
            valid=True,
            correct=True,
            status="correct",
            selected_key="YES",
        )
        for i in range(24)
    ]
    t = profile(rows)["thresholds"][0]
    assert t["verdict"] == "pass" and t["ci95"][0] > 0.7 and t["adjusted"] == 1
    assert profile(rows[:4])["thresholds"][0]["verdict"] == "uncertain"
    bad = [dict(r, correct=False, status="incorrect") for r in rows]
    assert profile(bad)["thresholds"][0]["verdict"] == "fail"
    outages = [dict(r, status="timeout", valid=False, selected_key=None) for r in bad]
    assert profile(outages)["thresholds"][0]["verdict"] == "uncertain"
    assert profile(outages)["accuracy"] == 0
    extra = [dict(r, variant="view") for r in outages]
    paired = profile(rows + extra)
    assert paired["thresholds"] == [t] and paired["pairs"]["view"]["delta"] == -1
    assert "view" not in profile(extra)["pairs"]


def test_text_requests_resume_and_compare(bank, config, tmp_path):
    plan, items, specs = prepare(
        bank,
        config,
        "diagnostic",
        {"diagnostic": "text"},
        modality="svg,voxlang,coordinates",
        ability="discrimination",
        variant="base,mirror,edit,mirror_edit",
    )
    assert forecast(plan, specs)["planned_requests"] == 48
    answers = {r["prompt"]: truth(r) for r in items}
    calls = []

    def reply(request):
        body = json.loads(request.content)
        assert set(body) == {"model", "messages", "stream", "stream_options"}
        assert body["stream"] is True and body["stream_options"] == {"include_usage": True}
        [message] = body["messages"]
        text = message["content"]
        assert message["role"] == "user" and isinstance(text, str)
        assert "image_url" not in text and "data:image/" not in text
        calls.append(text)
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": answers[text]}, "finish_reason": "stop"}]},
        )

    folder = tmp_path / "test"
    result = asyncio.run(execute(folder, plan, items, specs, transport=httpx.MockTransport(reply)))
    assert result["accuracy"] == 1 and len(calls) == 48
    assert all(r["image"] is None for r in read_lines(folder / "requests.jsonl"))
    assert (folder / "profile.html").exists() and (folder / "report.html").exists()
    assert forecast(restore(folder, None)[0], specs, resume=folder)["planned_requests"] == 0
    offline = tmp_path / "offline.json"
    assert (
        main(
            [
                "score",
                str(bank),
                "-p",
                str(folder / "predictions.jsonl"),
                "--modality",
                "svg,voxlang,coordinates",
                "--suite",
                "contrast",
                "-o",
                str(offline),
            ]
        )
        == 0
    )
    assert json.loads(offline.read_text())["accuracy"] == 1
    assert main(["compare", str(folder), str(offline), "-o", str(tmp_path / "compare.html")]) == 0
    assert json.loads((tmp_path / "compare.json").read_text())["common_total"] == 48


def test_dry_run_and_filters(bank, config, capsys):
    args = ["run", str(bank), "-c", str(config), "--dry-run"]
    assert main([*args, "-m", "vl"]) == 0
    assert json.loads(capsys.readouterr().out)["items"] == 64
    assert main([*args, "-m", "text", "--suite", "core", "--modality", "svg"]) == 0
    plan = json.loads(capsys.readouterr().out)
    assert plan["input_summary"]["by_modality"] == {"svg": 40}
    assert main([*args, "-m", "text", "--suite", "core"]) == 2
    assert main([*args, "-m", "vl", "--variant", "typo"]) == 2
    assert main([*args, "-m", "vl", "--task", "build"]) == 2
    assert main([*args, "-m", "vl", "--view", "dual"]) == 2


@pytest.mark.parametrize("filename", ["private/answers.jsonl", "public/diagnostic.jsonl"])
def test_corruption_after_rehash(tmp_path, filename):
    root = tmp_path / "bank"
    cfg = DiagnosticConfig(count=1, difficulty="easy", resolution=160, candidates=1)
    meta, _ = generate_diagnostic(cfg, root)
    assert generate_diagnostic(cfg, tmp_path / "repeat")[0] == meta
    path = root / filename
    rows = read_lines(path)
    if "private" in filename:
        rows[0]["answer"] = ["E"]
    else:
        rows[1]["prompt"] += "<g>hidden</g>"
    write_lines(path, rows)
    meta = manifest(root)
    meta["hashes"][filename] = digest(path)
    meta["dataset_hash"] = hash_map(meta["hashes"])
    write_json(root / "manifest.json", meta)
    assert validate(root)["status"] == "FAIL"


def test_checkpoint_cli_timeout_resume_and_offline_replay(
    bank, config, tmp_path, monkeypatch, capsys
):
    folder = tmp_path / "trial"
    selection = ["--suite", "quick", "--modality", "png", "--limit", "1"]
    args = ["run", str(bank), "-c", str(config), "-m", "vl", "-o", str(folder), *selection]
    assert main([*args, "--protocol", "bad", "--dry-run"]) == 2
    args += ["--protocol", "checkpoint", "--timeout", "600"]
    capsys.readouterr()
    assert main([*args, "--dry-run"]) == 0
    plan = json.loads(capsys.readouterr().out)
    assert plan["timeout_seconds"] == 600 and plan["protocol"] == "checkpoint"
    assert not folder.exists()
    expected = truth(select_diagnostic(load_items(bank), suite="quick", modality="png")[0])
    calls = []

    async def respond(self, request, **kwargs):
        body = json.loads(request.content)
        calls.append(body)
        if len(calls) == 1:
            assert body["messages"][0]["content"][1]["type"] == "image_url"
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "tool_calls": [
                                    {
                                        "id": "abc",
                                        "type": "function",
                                        "function": {
                                            "name": "checkpoint",
                                            "arguments": json.dumps({"answer": expected}),
                                        },
                                    }
                                ]
                            },
                            "finish_reason": "tool_calls",
                        }
                    ],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 2},
                },
            )
        assert len(calls) == 2
        assert read_lines(folder / "checkpoints.jsonl")[0]["answer"] == expected
        raise httpx.ReadTimeout("network timeout")

    monkeypatch.setattr(httpx.AsyncClient, "send", respond)
    assert main(args) == 0
    summary = json.loads((folder / "summary.json").read_text())
    assert summary["accuracy"] == summary["checkpoint"]["budget_accuracy"] == 1
    assert summary["checkpoint"]["final_accuracy"] == 0
    assert summary["usage"]["requests"] == 2 and summary["usage"]["unmetered_requests"] == 1
    assert summary["details"][0]["recovered"] and summary["details"][0]["response"] == expected
    assert summary["details"][0]["prompt"] == calls[0]["messages"][0]["content"][0]["text"]
    assert read_lines(folder / "predictions.jsonl")[0]["status"] == "timeout"
    assert main(["run", "--resume", str(folder), "--protocol", "strict"]) == 2
    assert main(["run", "--resume", str(folder)]) == 0 and len(calls) == 2
    offline = tmp_path / "score.json"
    assert (
        main(
            [
                "score",
                str(bank),
                "-p",
                str(folder / "predictions.jsonl"),
                *selection,
                "-o",
                str(offline),
            ]
        )
        == 0
    )
    reviewed = json.loads(offline.read_text())
    assert reviewed["checkpoint"] == summary["checkpoint"]
    assert (offline.parent / reviewed["details"][0]["image"]).exists()
    assert reviewed["details"][0]["response"] == expected
    assert main(["compare", str(folder), str(offline), "-o", str(tmp_path / "two.html")]) == 0
