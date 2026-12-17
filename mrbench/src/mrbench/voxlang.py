"""Bounded, line-oriented VoxLang parser for generated and predicted shapes."""

from __future__ import annotations

import re
from dataclasses import dataclass

Vec3 = tuple[int, int, int]

DIRS: dict[str, Vec3] = {
    "R": (1, 0, 0),
    "L": (-1, 0, 0),
    "U": (0, 1, 0),
    "D": (0, -1, 0),
    "F": (0, 0, 1),
    "B": (0, 0, -1),
}
OPPOSITE_DIR = {"R": "L", "L": "R", "U": "D", "D": "U", "F": "B", "B": "F"}
MAX_CUBES = 256
MAX_SOURCE_LENGTH = 32_768


@dataclass(frozen=True)
class Voxel:
    pos: Vec3
    seg: int = 0


@dataclass
class ParseResult:
    voxels: list[Voxel]
    error: str | None = None
    error_kind: str | None = None

    @property
    def pts(self) -> list[Vec3]:
        return [v.pos for v in self.voxels]


def extract_voxlang_block(text: str) -> str:
    """Strip only a single complete Markdown fence, never select among alternatives."""
    text = text.strip()
    lines = text.splitlines()
    if (
        len(lines) >= 2
        and re.fullmatch(r"```(?:voxlang|dsl|text|plain)?", lines[0].strip(), re.IGNORECASE)
        and lines[-1] == "```"
    ):
        return "\n".join(lines[1:-1])
    return text


def parse_voxlang(source: str) -> ParseResult:
    """Require one START and one instruction per line, with optional # comments."""
    if len(source) > MAX_SOURCE_LENGTH:
        return ParseResult([], "VoxLang 输入过长", "syntax_error")
    if source.count("```") > 2:
        return ParseResult([], "只接受一个代码块", "ambiguous_answer")

    voxels: list[Voxel] = []
    occupied: set[Vec3] = set()
    marks: dict[str, Vec3] = {}
    cursor: Vec3 = (0, 0, 0)
    seg_idx = 0

    def fail(message: str, kind: str = "syntax_error") -> ParseResult:
        return ParseResult([], f"第 {idx} 行，{message}", kind)

    for idx, line in enumerate(extract_voxlang_block(source).splitlines(), 1):  # noqa: B007 - used by fail()
        parts = line.partition("#")[0].split()
        if not parts:
            continue
        cmd = parts[0].upper()
        if cmd == "START":
            if voxels or len(parts) != 1:
                return fail("START 只能出现一次且不接受参数")
            voxels.append(Voxel(cursor))
            occupied.add(cursor)
            continue
        if not voxels:
            return fail("首条指令必须为 START")
        if len(parts) != 2:
            return fail("需要一条指令和一个参数")
        arg = parts[1]
        if cmd in DIRS:
            # Check length before int() so adversarially long decimal input cannot raise.
            if not re.fullmatch(r"[1-9][0-9]{0,2}", arg) or int(arg) > MAX_CUBES:
                return fail(f"步数应在 1 到 {MAX_CUBES} 之间")
            steps = int(arg)
            if len(voxels) + steps > MAX_CUBES:
                return fail(f"总方块数不能超过 {MAX_CUBES}")
            dx, dy, dz = DIRS[cmd]
            for _ in range(steps):
                cursor = (cursor[0] + dx, cursor[1] + dy, cursor[2] + dz)
                if cursor in occupied:
                    return fail(f"方块 {cursor} 发生重叠", "geometry_error")
                occupied.add(cursor)
                voxels.append(Voxel(cursor, seg=seg_idx))
            seg_idx += 1
        elif cmd in {"MARK", "GOTO"}:
            if not arg.isidentifier():
                return fail("锚点名必须是有效标识符")
            if cmd == "MARK":
                if arg in marks:
                    return fail("重复定义了锚点")
                marks[arg] = cursor
            else:
                if arg not in marks:
                    return fail("锚点尚未定义")
                cursor = marks[arg]
        else:
            return fail("未知指令")
    if not voxels:
        return ParseResult([], "VoxLang 输入为空", "syntax_error")
    return ParseResult(voxels)


def mirror_voxlang_x(dsl: str) -> str:
    """Mirror a VoxLang script across X (swap R and L)."""
    return re.sub(
        r"^([ \t]*)([RL])(?=\s+[0-9])",
        lambda match: match[1] + OPPOSITE_DIR[match[2].upper()],
        dsl,
        flags=re.MULTILINE | re.IGNORECASE,
    )
