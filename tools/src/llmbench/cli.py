"""Local import never copies credentials, endpoints, raw events, or exception logs."""

import argparse
import json
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import yaml
from mrbench.storage import read_lines, write_lines

from .build import build, checked_id, evaluate
from .datasets import CONTENT, digest, freeze, require, select, unique
from .schema import Benchmark, Model, Run, Usage


def import_run(source, folder, model, run_id, day):
    checked_id(run_id)
    Model.read(CONTENT / "models" / (checked_id(model) + ".yaml"))
    dest = folder / "runs" / run_id
    require(not dest.exists(), f"{dest} 已存在")
    config = json.loads((source / "config.json").read_text())
    summary = json.loads((source / "summary.json").read_text())
    bench = Benchmark.read(folder / "benchmark.yaml")
    require(
        bench.scoring == "mrbench" and config["task"] == "diagnostic",
        "当前导入器支持 MRBench diagnostic",
    )
    _, version, suites = select(folder, bench)
    require(summary["dataset_hash"] == version == config["dataset_hash"], "题库版本不一致")
    suite = next(
        (k for k, items in suites.items() if [i["id"] for i in items] == config["ids"]), None
    )
    require(suite, "无匹配题组，请先声明对应的 selector")
    model_spec = config["settings"][config["models"]["diagnostic"]]
    usage = summary["usage"]
    run = Run(
        model=model,
        date=day,
        suite=suite,
        protocol=config.get("protocol", "strict"),
        timeout_seconds=model_spec["timeout_seconds"],
        dataset_hash=version,
        suite_hash=digest(config["ids"]),
        runner_version=config["version"],
        reasoning_effort=model_spec.get("reasoning_effort"),
        usage=Usage(**{k: usage[k] for k in Usage.model_fields if k in usage}),
    )
    original = unique(summary["details"])
    rows = []
    for raw in read_lines(source / "predictions.jsonl"):
        row = {k: raw[k] for k in ("id", "status", "response")}
        row["latency_seconds"] = original[row["id"]]["latency_seconds"]
        if run.protocol == "checkpoint":
            row.update(
                protocol=raw["protocol"],
                timeout_seconds=raw["timeout_seconds"],
                latency_seconds=raw["latency_seconds"],
                checkpoints=[
                    {k: e[k] for k in ("elapsed_seconds", "answer")} for e in raw["checkpoints"]
                ],
            )
        rows.append(row)
    results, cp = evaluate(rows, run, suites[suite], bench.scoring)
    require(set(original) == set(results), "原报告不完整")
    for key, r in results.items():
        require(
            all(
                original[key].get(k) == r.get(k)
                for k in ("valid", "correct", "status", "iou", "checkpoints", "recovered")
            ),
            f"{key} 复算结果与原报告不同",
        )
    require(not cp or cp["budget_curve"] == summary["checkpoint"]["budget_curve"], "回放统计不一致")
    dest.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=dest.parent) as tmp:
        staging = Path(tmp) / "import"
        staging.mkdir()
        write_lines(staging / "predictions.jsonl", rows)
        (staging / "run.yaml").write_text(
            yaml.safe_dump(
                run.model_dump(mode="json", exclude_none=True), sort_keys=False, allow_unicode=True
            )
        )
        staging.rename(dest)
    print(f"{dest.name}: {len(rows)} 题复核完成，请检查模型原文是否适合公开")


def main():
    cli = argparse.ArgumentParser(prog="llmbench")
    sub = cli.add_subparsers(dest="command", required=True)
    sub.add_parser("build")
    p = sub.add_parser("inspect", help="查看评测的题库摘要、题组摘要和题号")
    p.add_argument("benchmark")
    p.add_argument("--suite", help="仅显示指定题组")
    p = sub.add_parser("freeze")
    p.add_argument("source", type=Path)
    p.add_argument("dest", type=Path)
    p = sub.add_parser("import-mrbench")
    p.add_argument("source", type=Path)
    p.add_argument("--model", required=True)
    p.add_argument("--benchmark", default="mrbench")
    p.add_argument("--id", required=True)
    p.add_argument("--date", help="YYYY-MM-DD，默认取实验目录日期")
    args = cli.parse_args()
    if args.command == "build":
        build()
    elif args.command == "inspect":
        folder = CONTENT / "benchmarks" / checked_id(args.benchmark)
        _, version, groups = select(folder, Benchmark.read(folder / "benchmark.yaml"))
        if args.suite:
            require(args.suite in groups, "题组不存在")
            groups = {args.suite: groups[args.suite]}
        print("dataset_hash:", version)
        for name, rows in groups.items():
            ids = [q["id"] for q in rows]
            print(f"\nsuite: {name}\nsuite_hash: {digest(ids)}")
            print(f"题号（共 {len(ids)} 道）", *ids)
    elif args.command == "freeze":
        freeze(args.source, args.dest)
    else:
        folder = CONTENT / "benchmarks" / checked_id(args.benchmark)
        day = args.date or datetime.strptime(args.source.name[:8], "%Y%m%d").date()
        import_run(args.source, folder, args.model, args.id, day)
