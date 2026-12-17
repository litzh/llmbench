"""Build matched stimuli. Only a prompt and, for PNG, a single raster go on the wire."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, replace

from PIL import Image, ImageDraw

from .diagnostic_geometry import (
    distances,
    encode_tree,
    family_of,
    pair_choices,
    shape_key,
    turns,
)
from .diagnostic_metrics import MODALITIES
from .geometry import SO3_ROTATIONS, apply_rot, seed_rng
from .prompts import RECONSTRUCT
from .renderer import _load_font
from .storage import item_id

COLORS = {"红": "#e63535", "蓝": "#225dee", "绿": "#15b866", "黄": "#ffc30a"}
LABELS = "ABCD"
ASK = {
    "color": "唯一着色的方块是什么颜色？",
    "count": "共有多少个单位方块？",
    "adjacency": "红块和蓝块是否共用一个完整的面？",
    "distance": "从红块到蓝块，仅沿共面的相邻方块移动，每次走一步，最少要走几步？",
    "topology": "有几个直角拐点？只计恰有两个共面邻居、且两个邻居处于垂直方向的方块。端点和分叉点不计。",
    "direction": "红块中心到蓝块中心的连线，与绿块中心到黄块中心的连线是否平行？反向也算平行。",
    "rotation": "A 和 B 是同一个物体的不同姿态，或有一块被移到了其他位置。仅通过三维旋转和平移能完全重合吗？",
    "chirality": "A 和 B 是同一个物体的不同姿态，或互为镜像。仅通过三维旋转和平移能完全重合吗？",
    "discrimination": "在 A、B、C、D 中选择与 TARGET 仅通过三维旋转和平移就能完全重合的唯一物体。镜像不等价。",
    "reconstruct": RECONSTRUCT,
}
VOX = """每件物体各有一个独立的 VoxLang 程序，使用右手坐标系。START 在原点放一块，R/L、U/D、F/B 对应 ±X、±Y、±Z，数字为依次新放的块数。MARK 记录当前位置，GOTO 回到该位置，不增加方块。标色按实际放置顺序从 1 开始编号。"""
COORDS = "每组三元组是一个单位立方体中心的整数坐标，采用右手坐标系。每件物体的坐标系独立。"
DUAL = "每件物体有两个透视视图，右视图的相机在主相机右侧 90°，画面上方一致。两视图表示同一件物体，不要重复计数。"
SVG = "以下是各视图的 SVG 源码，只能直接阅读文本，不可调用工具或渲染。"
BINARY = "最后一行只写 ANSWER: YES 或 ANSWER: NO。"
CHOICE = "最后一行只写 ANSWER: X，X 为一个选项字母。"


@dataclass(frozen=True)
class Question:
    ability: str
    kind: str
    panels: tuple[int, ...] = (0,)
    marks: tuple[tuple[int, str], ...] = ()
    options: tuple[str, ...] = ()
    answer: str = ""
    variant: str = "base"


def _number_choices(value, index, rng):
    # Sample a window independently of the answer letter, then randomize distractors.
    start = max(0, value - rng.randrange(4))
    opts = [str(x) for x in range(start, start + 4) if x != value]
    rng.shuffle(opts)
    opts.insert(index, str(value))
    return tuple(opts)


def questions(shape, labels, seed):
    pts = shape["points"]
    rng = seed_rng(seed + "/questions")
    pairs = []
    for i, p in enumerate(pts):
        distance = distances(pts, p)
        pairs.extend((i, j, distance[pts[j]]) for j in range(i + 1, len(pts)))
    names = list(COLORS)
    color = rng.choice(names)
    names.remove(color)
    rng.shuffle(names)
    names.insert(labels["color"], color)
    yield Question(
        "color",
        "choice",
        marks=((rng.randrange(len(pts)), color),),
        options=tuple(names),
        answer=LABELS[labels["color"]],
    )
    for ability, value in (("count", len(pts)), ("topology", turns(pts)), ("distance", None)):
        marks = ()
        if ability == "distance":
            i, j, value = rng.choice([pair for pair in pairs if pair[2] >= 2])
            marks = ((i, "红"), (j, "蓝"))
        yield Question(
            ability,
            "choice",
            marks=marks,
            options=_number_choices(value, labels[ability], rng),
            answer=LABELS[labels[ability]],
        )
    for ability in ("adjacency", "direction", "rotation", "chirality"):
        yes = labels[ability] == 1
        marks, panels = (), (0,)
        if ability == "adjacency":
            i, j, _ = rng.choice([pair for pair in pairs if (pair[2] == 1) == yes and pair[2] <= 3])
            marks = ((i, "红"), (j, "蓝"))
        elif ability == "direction":
            a, b = rng.choice(pair_choices(pts, yes))
            marks = tuple(zip((pts.index(p) for p in a + b), COLORS, strict=True))
        else:
            panels = (0, 0 if yes else (1 if ability == "chirality" else 2))
        yield Question(ability, "binary", panels=panels, marks=marks, answer="YES" if yes else "NO")
    yield Question("reconstruct", "reconstruct")
    order = [1, 2, 3]
    rng.shuffle(order)
    order.insert(labels["discrimination"], 0)
    for offset in range(4):
        options = order[offset:] + order[:offset]
        yield Question(
            "discrimination",
            "choice",
            panels=(0, *options),
            answer=LABELS[options.index(0)],
            variant=f"permute{offset}" if offset else "base",
        )
    for idx, name in ((1, "mirror"), (2, "edit"), (3, "mirror_edit")):
        yield Question(
            "discrimination",
            "choice",
            panels=(idx, *order),
            answer=LABELS[order.index(idx)],
            variant=name,
        )


def _format_prompt(q, modality):
    intro = ASK[q.ability]
    if q.options:
        intro += "\n" + "    ".join(f"{c}. {v}" for c, v in zip(LABELS, q.options, strict=True))
    if q.kind != "reconstruct":
        intro += "\n" + (CHOICE if q.kind == "choice" else BINARY)
    return (
        intro
        + "\n"
        + {"png": DUAL, "svg": DUAL + SVG, "voxlang": VOX, "coordinates": COORDS}[modality]
    )


def _spatial_text(pts, marks, seed, modality):
    # Traversal, orientation and order have no relationship to a panel being correct.
    rng = seed_rng(seed)
    order = list(range(len(pts)))
    rng.shuffle(order)
    transformed = apply_rot(rng.choice(SO3_ROTATIONS), pts)
    if modality == "coordinates":
        offset = [rng.randint(-6, 6) for _ in range(3)]
        colors = dict(marks)
        return " ".join(
            colors.get(i, "")
            + str(tuple(x + y for x, y in zip(transformed[i], offset, strict=True)))
            for i in order
        )
    program, visited = encode_tree(transformed, order)
    if marks:
        program += "\n标色 " + " ".join(
            f"{name}块={visited.index(transformed[i]) + 1}" for i, name in marks
        )
    return program


class Stimuli:
    """Cache only one family's panels. Source variants share the exact same geometry."""

    def __init__(self, shape, size, seed):
        self.family = family_of(shape["points"], shape["edit"])
        self.frames = shape["frames"]
        self.ids = [shape_key(p) for p in self.family]
        self.size, self.seed = size, seed
        self.cache = {}

    def panels(self, q):
        labels = {1: ["TARGET"], 2: ["A", "B"], 5: ["TARGET", *LABELS]}[len(q.panels)]
        for pos, (label, idx) in enumerate(zip(labels, q.panels, strict=True)):
            frame = (1 if q.variant == "view" else 0) if pos == 0 else 2 + idx
            yield label, idx, frame

    def _panel(self, idx, frame, view, marks, style):
        from .svg import render_panel, render_svg

        key = idx, frame, view, marks, style
        if key not in self.cache:
            pts = self.family[idx]
            colors = {pts[i]: COLORS[c] for i, c in marks}
            args = (pts, self.frames[frame][view])
            if style == "png":
                self.cache[key] = render_panel(*args, size=self.size, marks=colors)
            else:
                self.cache[key] = render_svg(*args, variant=style, size=self.size, marks=colors)
        return self.cache[key]

    def raster(self, q):
        size = self.size
        n = len(q.panels)
        canvas = Image.new("RGB", ((size + 10) * 2 + 10, (size + 40) * n + 10), (232, 238, 245))
        draw = ImageDraw.Draw(canvas)
        font = _load_font(15)
        for row, (label, idx, frame) in enumerate(self.panels(q)):
            for view in (0, 1):
                x, y = 10 + view * (size + 10), 10 + row * (size + 40)
                draw.text(
                    (x + 5, y + 5),
                    f"{label}  /  {['MAIN', 'RIGHT'][view]}",
                    font=font,
                    fill="#243e57",
                )
                canvas.paste(self._panel(idx, frame, view, q.marks, "png"), (x, y + 30))
        return canvas

    def prompt(self, q, modality):
        lines = [_format_prompt(q, modality)]
        for label, idx, frame in self.panels(q):
            if modality == "svg":
                variant = q.variant if q.variant in ("path", "relative") else "polygon"
                for view in (0, 1):
                    lines.append(label + " / " + ["MAIN", "RIGHT"][view])
                    lines.append(self._panel(idx, frame, view, q.marks, variant))
            elif modality != "png":
                lines.append(label)
                lines.append(
                    _spatial_text(self.family[idx], q.marks, f"{self.seed}/text/{frame}", modality)
                )
        return "\n".join(lines)

    def options(self, q):
        if q.kind != "choice":
            return []
        if q.options:
            return [
                dict(label=c, key=v, kind="correct" if c == q.answer else "other")
                for c, v in zip(LABELS, q.options, strict=True)
            ]
        target, *choices = q.panels
        return [
            dict(
                label=c,
                key=self.ids[idx],
                kind=("correct", "mirror", "edit", "mirror_edit")[target ^ idx],
            )
            for c, idx in zip(LABELS, choices, strict=True)
        ]


def cases(shape, labels, cfg):
    seed = f"{cfg.seed}/{shape['shape_id']}"
    stimuli = Stimuli(shape, cfg.resolution, seed)
    for question in questions(shape, labels, seed):
        group = shape["shape_id"] + "-" + question.ability
        variants = [question]
        if question.variant == "base" and question.ability in ("discrimination", "reconstruct"):
            variants.append(replace(question, variant="view"))
        for q in variants:
            formats = list(MODALITIES)
            if q.ability == "color" or q.variant == "view":
                formats = ["png", "svg"]
            elif q.ability == "reconstruct":
                formats.remove("voxlang")  # Never ask a model to copy the gold program.
            entries = [(q, m) for m in formats]
            if q.variant == "base":
                entries.extend((replace(q, variant=v), "svg") for v in ("path", "relative"))
            yield stimuli, group, entries


def records(stimuli, group, entries, image):
    preview = None
    for q, modality in entries:
        prompt = stimuli.prompt(q, modality)
        if modality == "png":
            key = item_id(prompt, image)
            preview = f"images/{key}.png"
        else:
            key = hashlib.sha256(prompt.encode()).hexdigest()[:16]
        public = dict(
            id=key,
            task="diagnostic",
            type=q.kind,
            images=[preview] if modality == "png" else [],
            prompt=prompt,
        )
        private = dict(
            id=key,
            shape_id=stimuli.ids[0],
            task="diagnostic",
            type=q.kind,
            group_id=group,
            ability=q.ability,
            modality=modality,
            variant=q.variant,
            target_index=q.panels[0],
            options=stimuli.options(q),
            answer=[q.answer] if q.answer else [],
            preview_image=preview,
        )
        yield public, private
