"""Source adapters for Markdown, frozen diagnostic subsets, and new MRBench datasets."""

import hashlib
import json
import shutil
import sys
from pathlib import Path

import yaml
from mrbench.diagnostic import DiagnosticConfig, generate_diagnostic, select_diagnostic
from mrbench.storage import item_id, load_items, read_lines, write_json, write_lines
from mrbench.validation import check_integrity
from PIL import Image

from .schema import Benchmark, CaseMeta

ROOT = Path(__file__).resolve().parents[3]
CONTENT = ROOT / "content"
CACHE = ROOT / ".generated"
MR = ROOT / "mrbench"
FIELDS = [
    "id",
    "shape_id",
    "task",
    "type",
    "prompt",
    "images",
    "options",
    "points",
    "dsl",
    "difficulty",
    "ability",
    "modality",
    "variant",
    "group_id",
    "cube_count",
    "segment_count",
    "branch_count",
    "answer",
    "symmetry",
    "mirror_similarity",
    "edit_iou",
]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique(rows, key="id"):
    index = {row[key]: row for row in rows}
    require(len(index) == len(rows), f"存在重复 {key}")
    return index


def digest(value):
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()


def freeze(source: Path, dest: Path):
    """Select the 48 original PNGs. Preserve their pixels even on runners with other fonts."""
    meta = check_integrity(source)
    rows = select_diagnostic(load_items(source), suite="quick", modality="png")
    images = dest / "images"
    require(not dest.exists(), f"{dest} 已存在，不能覆盖历史题库")
    images.mkdir(parents=True)
    for q in rows:
        shutil.copyfile(source / "public" / q["images"][0], images / (q["id"] + ".png"))
    reduced = [{k: q[k] for k in FIELDS} for q in rows]
    write_lines(dest / "items.jsonl", reduced)
    write_json(
        dest / "manifest.json",
        {
            "dataset_hash": meta["dataset_hash"],
            "generator_version": meta["generator_version"],
            "selection_hash": digest(reduced),
            "count": len(reduced),
        },
    )


def frozen(folder, spec):
    manifest = json.loads((folder / "manifest.json").read_text())
    rows = read_lines(folder / "items.jsonl")
    require(manifest["dataset_hash"] == spec.hash, "原题库摘要不一致")
    require(
        manifest["selection_hash"] == digest(rows) and len(rows) == manifest["count"],
        "快照内容已变化",
    )
    for q in rows:
        require(q["images"] == [f"images/{q['id']}.png"], "题图路径不匹配")
        require(len(q["id"]) == 16 and all(c in "0123456789abcdef" for c in q["id"]), "无效题号")
        with Image.open(folder / q["images"][0]) as im:
            require(
                im.mode == "RGB" and item_id(q["prompt"], im) == q["id"],
                f"{q['id']} 题图像素或提示词变化",
            )
    return rows, folder, spec.hash


def generated(folder, spec):
    cfg = DiagnosticConfig.model_validate(yaml.safe_load((folder / "config.yaml").read_text()))
    dependencies = [ROOT / "tools/uv.lock", *sorted((MR / "src/mrbench").glob("*.py"))]
    key = digest(
        [cfg.model_dump(), sys.platform, sys.version, [p.read_text() for p in dependencies]]
    )
    out = CACHE / "datasets" / spec.id / key
    if not out.exists():
        generate_diagnostic(cfg, out)
    meta = check_integrity(out)
    require(not spec.hash or meta["dataset_hash"] == spec.hash, "生成结果与锁定题库不一致")
    return load_items(out), out / "public", meta["dataset_hash"]


def markdown(folder, bench):
    single = folder / "prompt.md"
    files = sorted((folder / "cases").glob("*.md"))
    require(bool(files) != single.exists(), "请提供 prompt.md 或 cases/*.md，二选一")
    rows = []
    for file in files or [single]:
        prompt = file.read_text().strip()
        if prompt.startswith("---\n"):
            header, split, prompt = prompt[4:].partition("\n---\n")
            require(split, f"{file} 缺少 Frontmatter 结束符")
            meta = CaseMeta.model_validate(yaml.safe_load(header))
        else:
            meta = CaseMeta(
                id="default" if file == single else file.stem,
                title=bench.title if file == single else file.stem,
            )
        require(prompt.strip(), f"{file} 题面为空")
        if bench.scoring == "exact":
            require(meta.answer and meta.answer.strip(), f"{file} 必须提供 answer")
        rows.append(
            {**meta.model_dump(), "prompt": prompt.strip(), "images": [], "type": bench.output}
        )
    return rows, None, digest([bench.version, rows])


def select(folder: Path, bench: Benchmark):
    if bench.dataset:
        spec = bench.dataset
        load = frozen if spec.source == "frozen" else generated
        rows, base, version = load(folder / "datasets" / spec.id, spec)
        suites = {
            k: select_diagnostic(rows, **s.model_dump(exclude={"title"}))
            for k, s in bench.suites.items()
        }
    else:
        rows, base, version = markdown(folder, bench)
        suites = {"all": rows}
    unique(rows)
    require(all(suites.values()), "题组选择结果为空")
    return base, version, suites
