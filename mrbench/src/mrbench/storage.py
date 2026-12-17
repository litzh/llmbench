"""Dataset layout and integrity checks. Only public/ is safe to share with a model."""

import hashlib
import json
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

from . import __version__


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def item_id(prompt, image):
    """Identity follows model-visible content, including altered poses or prompts."""
    value = hashlib.sha256(prompt.encode("utf-8"))
    value.update(str(image.size).encode())
    value.update(image.tobytes())
    return value.hexdigest()[:16]


def hash_map(files):
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def content_files(directory):
    """Finder can add its own metadata just from opening a directory on macOS."""
    return (p for p in directory.rglob("*") if p.is_file() and p.name != ".DS_Store")


def read_lines(path):
    with path.open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def write_lines(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n")


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n", encoding="utf-8"
    )


def manifest(root):
    meta = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if (
        not isinstance(meta, dict)
        or meta.get("schema_version") not in (2, 3)
        or not isinstance(meta.get("tasks"), dict)
        or not isinstance(meta.get("hashes"), dict)
        or not meta.get("tasks")
        or (meta["schema_version"] == 2 and not set(meta["tasks"]) <= {"match", "reconstruct"})
        or (meta["schema_version"] == 3 and set(meta["tasks"]) != {"diagnostic"})
    ):
        raise ValueError("需要标准题库或 V0.4 诊断题库目录")
    return meta


def within(root, path):
    if not path.resolve().is_relative_to(root.resolve()):
        raise ValueError(f"题库路径越界 {path}")
    return path


def image_path(root, relative):
    if Path(relative).is_absolute() or ".." in Path(relative).parts:
        raise ValueError(f"非法图像路径 {relative}")
    return within(root, root / "public" / "images" / Path(relative).relative_to("images"))


def by_id(rows, key):
    index = {row[key]: row for row in rows}
    if len(index) != len(rows):
        raise ValueError(f"存在重复 {key}")
    return index


def load_items(root: Path):
    meta = manifest(root)
    shapes = by_id(read_lines(root / "shapes.jsonl"), "shape_id")
    answers = by_id(read_lines(root / "private/answers.jsonl"), "id")
    seen = set()
    items = []
    for task, expected in meta["tasks"].items():
        rows = read_lines(root / "public" / f"{task}.jsonl")
        if len(rows) != expected:
            raise ValueError(f"{task} 记录数与清单不一致")
        for row in rows:
            key = row["id"]
            if set(row) != {"id", "task", "type", "images", "prompt"} or row["task"] != task:
                raise ValueError(f"{key} 公开字段错误")
            if key in seen or key not in answers:
                raise ValueError(f"题目 {key} 重复或缺少答案")
            seen.add(key)
            ans = answers[key]
            if ans["task"] != task or ans["type"] != row["type"] or ans["shape_id"] not in shapes:
                raise ValueError(f"{key} 题型或形状不一致")
            expect_png = task != "diagnostic" or ans["modality"] == "png"
            if not isinstance(row["images"], list) or len(row["images"]) != int(expect_png):
                raise ValueError(f"{key} 拼图数量错误")
            if expect_png:
                image_path(root, row["images"][0])
            if task == "diagnostic":
                image_path(root, ans["preview_image"])
            items.append({**shapes[ans["shape_id"]], **ans, **row})
    if (
        seen != set(answers)
        or len(items) != meta["item_count"]
        or len(shapes) != meta["shape_count"]
        or {r["shape_id"] for r in items} != set(shapes)
    ):
        raise ValueError("物体、题目和答案之间的引用不完整")
    return items


def write_manifest(root, counts, shape_count):
    hashes = {p.relative_to(root).as_posix(): digest(p) for p in sorted(content_files(root))}
    write_json(
        root / "manifest.json",
        dict(
            schema_version=3 if "diagnostic" in counts else 2,
            generator_version=__version__,
            tasks=counts,
            shape_count=shape_count,
            item_count=sum(counts.values()),
            dataset_hash=hash_map(hashes),
            hashes=hashes,
        ),
    )


@contextmanager
def staged_dataset(out: Path, overwrite=False):
    """Publish only complete datasets. Restore the original on failed replacement."""
    if out.is_symlink() or not out.name or out.name in (".", ".."):
        raise ValueError("需指定独立的题库目录")
    out.parent.mkdir(parents=True, exist_ok=True)
    existed = out.exists()
    if existed:
        if not overwrite:
            raise ValueError(f"{out} 已存在，换用新目录或显式传入 --overwrite")
        if not out.is_dir():
            raise ValueError("输出路径不是目录")
        if any(out.iterdir()):
            if not (out / "manifest.json").is_file():
                raise ValueError("仅允许覆盖已有的 mrbench 题库")
            managed = set(manifest(out)["hashes"]) | {
                "manifest.json",
                "validation.json",
                "preview.html",
            }
            if any(
                p.is_symlink()
                or (
                    p.is_file()
                    and p.name != ".DS_Store"
                    and p.relative_to(out).as_posix() not in managed
                )
                for p in out.rglob("*")
            ):
                raise ValueError("题库内存在评测结果或其他附加文件，请改用新目录或先移走附加文件")
    with TemporaryDirectory(prefix=".mrbench-", dir=out.parent) as tmp:
        staging = Path(tmp) / "dataset"
        staging.mkdir()
        yield staging
        backup = Path(tmp) / "backup"
        if existed:
            out.rename(backup)
        try:
            staging.rename(out)
        except BaseException:
            if existed:
                backup.rename(out)
            raise
