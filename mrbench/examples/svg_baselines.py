"""Reproduce a no-network report on SVG shortcuts without reading credentials."""

import re
from pathlib import Path
from tempfile import TemporaryDirectory

from mrbench.comparison import compare_runs
from mrbench.diagnostic import select_diagnostic
from mrbench.evaluator import score_items
from mrbench.storage import load_items, write_json
from mrbench.validation import check_integrity


def solve(prompt, rule):
    # The target and all private fields are invisible to these policies.
    options = re.split(r"\n[A-D] / MAIN\n", prompt)[1:]
    if len(options) != 4:
        raise ValueError("需要四个候选物体")
    return "ABCD"[max(range(4), key=lambda i: rule(options[i]))]


def main():
    dataset = Path("datasets/diagnostic-v1")
    meta = check_integrity(dataset)
    items = select_diagnostic(load_items(dataset), modality="svg", ability="discrimination")
    rules = {
        "始终选 A": lambda _: 0,
        "选源码最长项": len,
        "选图元最多项": lambda option: option.count("<polygon") + option.count("<path"),
    }
    with TemporaryDirectory() as folder:
        paths = []
        for index, (label, rule) in enumerate(rules.items()):
            predictions = {r["id"]: {"response": solve(r["prompt"], rule)} for r in items}
            summary = score_items(items, "diagnostic", predictions)
            summary.update(
                dataset_hash=meta["dataset_hash"],
                dataset_total=meta["item_count"],
                models={"diagnostic": label},
                model_ids={label: "离线规则 · 忽略目标 · 并列取首项"},
            )
            path = Path(folder) / f"rule-{index + 1}.json"
            write_json(path, summary)
            paths.append(path)
        out = Path("reports/svg-baselines.html")
        result = compare_runs(paths, out)
        print(f"{out}  ·  {result['common_total']} 道共同题目")


if __name__ == "__main__":
    main()
