"""Compile checked source files into a public, static read model."""

import re
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from mrbench import __version__ as scorer_version
from mrbench.evaluator import score_items
from mrbench.storage import read_lines, write_json

from .datasets import CONTENT, ROOT, digest, require, select, unique
from .schema import Benchmark, Model, Prediction, Run, Topic

OUTPUT = ROOT / "site/public/data"
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


def text(file, default=""):
    return file.read_text(encoding="utf8").strip() if file.is_file() else default


def checked_id(name):
    require(SLUG.fullmatch(name), f"非法 ID {name}")
    return name


def public_case(q, base, out):
    obj = {
        k: q[k]
        for k in ["id", "type", "prompt", "ability", "difficulty", "variant", "title", "modality"]
        if k in q
    }
    obj["answer"] = q["dsl"] if q["type"] == "reconstruct" else q["answer"]
    if q["images"]:
        image = q["images"][0]
        require(image == "images/" + q["id"] + ".png", "无效题图")
        (out / "images").mkdir(exist_ok=True)
        shutil.copyfile(base / image, out / image)
        obj["image"] = image
    return obj


def evaluate(rows, run, items, scoring):
    rows = [Prediction.model_validate(p).model_dump(exclude_unset=True) for p in rows]
    pred = unique(rows)
    require(set(pred) == {q["id"] for q in items}, "预测记录与实际题号不匹配")
    for p in rows:
        require(p.get("protocol", "strict") == run.protocol, "协议与实验不一致")
        if run.protocol == "checkpoint":
            require(p.get("timeout_seconds") == run.timeout_seconds, "检查点时限不一致")
        else:
            require("checkpoints" not in p, "Strict 答卷含检查点")
    if scoring == "mrbench":
        report = score_items(items, "diagnostic", pred)
        results = {}
        for d in report["details"]:
            p = pred[d["id"]]
            results[d["id"]] = {
                "response": d.get("response", p["response"]),
                "seconds": p["latency_seconds"],
                **{
                    k: d[k]
                    for k in (
                        "correct",
                        "valid",
                        "status",
                        "predicted",
                        "iou",
                        "checkpoints",
                        "recovered",
                    )
                    if k in d
                },
            }
        return results, report.get("checkpoint")
    require(run.protocol == "strict", "精确匹配目前支持 Strict")
    results = {}
    for q in items:
        p = pred[q["id"]]
        valid = p["status"] == "ok" and bool((p["response"] or "").strip())
        correct = valid and p["response"].strip() == q["answer"].strip()
        results[q["id"]] = {
            "response": p["response"],
            "valid": valid,
            "seconds": p["latency_seconds"],
            "status": ("correct" if correct else "incorrect")
            if valid
            else ("empty_response" if p["status"] == "ok" else p["status"]),
            "correct": correct,
        }
    return results, None


def compile_run(path, bench, models, suites, version, out):
    key = checked_id(path.name)
    run = Run.read(path / "run.yaml")
    require(run.model in models, f"{path} 未定义模型 {run.model}")
    m = models[run.model]
    require(m.example == run.example, "样例标记与模型不符")
    require(run.suite in suites, f"{path} 题组不存在")
    items = suites[run.suite]
    ids = [q["id"] for q in items]
    meta = {"id": key, "name": m.name, **run.model_dump(mode="json", exclude_none=True)}
    for expected, actual in [(run.dataset_hash, version), (run.suite_hash, digest(ids))]:
        require(expected is None or expected == actual, f"{path} 题库或题组摘要与实验不符")
    if bench.scoring == "manual":
        require(run.protocol == "external", "作品评测应使用 external")
        results = {}
        for qid in ids:
            file = path / "artifact.html" if len(ids) == 1 else path / "artifacts" / (qid + ".html")
            html = text(file)
            require(html and len(html.encode()) <= 3 * 1024 * 1024, f"{file} 需要 3 MiB 内的 HTML")
            results[qid] = {"html": html}
        data = {"results": results, "review": text(path / "review.md")}
    else:
        require(
            run.dataset_hash and run.suite_hash and run.timeout_seconds, f"{path} 缺少摘要或时限"
        )
        require(run.protocol != "external", "答卷需要指定推理协议")
        rows = read_lines(path / "predictions.jsonl")
        results, checkpoint = evaluate(rows, run, items, bench.scoring)
        meta.update(
            correct=sum(x["correct"] for x in results.values()),
            valid=sum(x["valid"] for x in results.values()),
            total=len(items),
        )
        data = {"results": results, "checkpoint": checkpoint, "review": text(path / "review.md")}
    # Treat HTML exclusively as inert JSON data. Never copy an artifact as a page.
    write_json(out / "runs" / (key + ".json"), data)
    return meta


def compile_benchmark(folder, topics, models, target):
    bench = Benchmark.read(folder / "benchmark.yaml")
    require(folder.name == bench.id, "benchmark.id 必须匹配目录")
    require(bench.topic in topics, f"未知主题 {bench.topic}")
    out = target / bench.id
    (out / "runs").mkdir(parents=True)
    base, version, suites = select(folder, bench)
    cases = {q["id"]: q for rows in suites.values() for q in rows}
    write_json(out / "cases.json", [public_case(q, base, out) for q in cases.values()])
    groups = []
    for k, rows in suites.items():
        ids = [q["id"] for q in rows]
        groups.append(
            {
                "id": k,
                "title": bench.suites[k].title if k in bench.suites else "全部",
                "ids": ids,
                "hash": digest(ids),
            }
        )
    runs = []
    for path in sorted((folder / "runs").glob("*")):
        if path.is_dir():
            runs.append(compile_run(path, bench, models, suites, version, out))
    if (folder / "cover.svg").exists():
        shutil.copyfile(folder / "cover.svg", out / "cover.svg")
    print(f"{bench.id}: {len(cases)} 题, {len(runs)} 次实验, {version[:12]}")
    return {
        "id": bench.id,
        "title": bench.title,
        "description": bench.description,
        "topic": topics[bench.topic].name,
        "execution": bench.execution,
        "scoring": bench.scoring,
        "dataset": bench.dataset.id if bench.dataset else f"v{bench.version}",
        "hash": version,
        "suites": groups,
        "runs": runs,
        "count": len(cases),
        "method": text(folder / "README.md"),
        "cover": (out / "cover.svg").is_file(),
    }


def build(content=CONTENT, output=OUTPUT):
    require(not any(p.is_symlink() for p in content.rglob("*")), "content 不允许符号链接")
    topics = {checked_id(f.stem): Topic.read(f) for f in (content / "topics").glob("*.yaml")}
    models = {checked_id(f.stem): Model.read(f) for f in (content / "models").glob("*.yaml")}
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        target = Path(tmp) / "next"
        entries = []
        for folder in sorted((content / "benchmarks").iterdir()):
            if folder.is_dir():
                entries.append(compile_benchmark(folder, topics, models, target))
        require(entries, "没有评测项目")
        entries.sort(key=lambda b: b["execution"])
        catalog = {"version": 1, "scorer": scorer_version, "benchmarks": entries}
        write_json(target / "catalog.json", catalog)
        if output.exists():
            require((output / "catalog.json").is_file(), "拒绝替换非生成目录")
            output.rename(Path(tmp) / "old")
        target.rename(output)
        return catalog
