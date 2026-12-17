"""Build a private review page that works directly from file://, without a server."""

import hashlib
import json
import os
from importlib.resources import files
from pathlib import Path
from urllib.parse import quote

from PIL import Image

from mrbench.renderer import panel_boxes
from mrbench.storage import load_items


def _asset(name: str) -> str:
    return files("mrbench").joinpath("assets", name).read_text(encoding="utf-8")


def _preview_item(item: dict, public: Path, output: Path) -> dict:
    # Exclude the full set of distractor vertices and matrix data from large banks.
    fields = (
        "id",
        "shape_id",
        "task",
        "type",
        "prompt",
        "difficulty",
        "cube_count",
        "segment_count",
        "branch_count",
        "points",
        "dsl",
        "coverage",
        "angle",
        "answer",
    )
    row = {k: item[k] for k in fields if k in item}
    diagnostic = item["task"] == "diagnostic"
    image = item["preview_image"] if diagnostic else item["images"][0]
    path = (public / image).resolve()
    if not path.is_relative_to(public) or not path.is_file():
        raise ValueError(f"题图缺失或路径越界：{image}")
    relative = Path(os.path.relpath(path, output.parent)).as_posix()
    row["images"] = [quote(relative, safe="/")]
    if diagnostic:
        from .diagnostic_geometry import encode_tree, family_of

        row.update(
            {
                k: item[k]
                for k in (
                    "modality",
                    "ability",
                    "group_id",
                    "variant",
                    "symmetry",
                    "mirror_similarity",
                    "edit_iou",
                    "options",
                )
            }
        )
        if item["target_index"]:
            base, edit = ([tuple(p) for p in item[k]] for k in ("points", "edit"))
            row["points"] = family_of(base, edit)[item["target_index"]]
            row["dsl"] = encode_tree(row["points"])[0]
        row["frame"] = item["frames"][int(row["variant"] == "view")][0]
        return row
    if item["type"] in {"choice", "multiple"}:
        # CSS crops the original file. No resized copies, network requests or canvas reads.
        with Image.open(path) as picture:
            size = (picture.width - 36) // 2
            bounds, boxes = panel_boxes(item["type"], size)
            if size > 0 and picture.size == bounds:
                row["panels"] = [
                    (label, picture.width / size, x / size, y / size)
                    for label, (x, y, _, _) in boxes
                ]
    row["frame"] = item["cameras"][0]["matrix"]
    row["visibility"] = [min(camera["visibility"]) for camera in item["cameras"]]
    row["options"] = [
        {k: option[k] for k in ("label", "kind", "iou", "actual_angle")}
        for option in item.get("options", [])
    ]
    return row


def write_preview(root: Path, output: Path) -> None:
    """Embed review metadata and assets, linking only the original public PNGs."""
    root, output = root.resolve(), output.resolve()
    public = (root / "public").resolve()
    if output.is_relative_to(public):
        raise ValueError("审题预览包含答案，请输出到 public 目录外。")
    if output.suffix.lower() not in {".html", ".htm"}:
        raise ValueError("请为预览文件指定 .html 或 .htm 扩展名。")
    items = load_items(root)
    if not items:
        raise ValueError("题库为空，无法预览。")
    # Keep annotations across re-exports but isolate banks with different shapes.
    identity = [(item["id"], item["shape_id"]) for item in items]
    key = hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:24]
    data = {
        "name": root.name,
        "key": key,
        "items": [_preview_item(item, public, output) for item in items],
    }
    # Raw text inside a script element must never contain an HTML end tag.
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    html = (
        _asset("preview.html")
        .replace("/* STYLE */", _asset("preview.css"))
        .replace("/* SCRIPT */", _asset("diagnostic.js") + "\n" + _asset("preview.js"))
        .replace("<!-- BANK -->", payload.replace("<", "\\u003c"))
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(html, encoding="utf-8")
