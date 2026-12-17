"""Trusted host only. Print a Quick PNG roster, never pass private rows to a solver."""

import argparse
from pathlib import Path

from mrbench.diagnostic import select_diagnostic
from mrbench.storage import load_items
from mrbench.validation import check_integrity


def main():
    parser = argparse.ArgumentParser(description="列出 AGY 诊断实验的题号，每行一个。")
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--suite", default="quick")
    parser.add_argument("--modality", default="png")
    args = parser.parse_args()
    check_integrity(args.dataset)
    items = select_diagnostic(load_items(args.dataset), suite=args.suite, modality=args.modality)
    for item in items:
        print(item["id"])


if __name__ == "__main__":
    main()
