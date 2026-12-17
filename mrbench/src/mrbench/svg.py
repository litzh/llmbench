"""Flat, visible-only vector scenes shared by the source and raster conditions."""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Sequence
from itertools import pairwise

import numpy as np
from PIL import Image, ImageDraw

from .camera import FACES, NORMALS, Projection
from .renderer import _HS, _normalize, _shade_color
from .voxlang import Vec3

VARIANTS = ("polygon", "path", "relative")
_GRID = 10  # Integer coordinates in tenths of a screen pixel, even in relative paths.
_EDGE = "#1e293b"
_EPS = 1e-8
Point = tuple[float, float]
Polygon = list[Point]


def _edges(poly):
    return pairwise(poly + poly[:1])


def _side(a, b, p):
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])


def _area2(poly):
    return sum(x * v - y * u for (x, y), (u, v) in _edges(poly))


def _subtract(subject: Polygon, cover: Polygon) -> list[Polygon]:
    """Subtract a convex foreground polygon, leaving disjoint convex pieces.

    At each edge only the interior part can still be covered. If the intersection
    is empty, discard intermediate cuts so a mere tangent adds no vertices.
    """
    inside = subject
    remainder = []
    for a, b in _edges(cover):
        keep, discard = [], []
        for p, q in _edges(inside):
            u, v = _side(a, b, p), _side(a, b, q)
            if u >= -_EPS:
                keep.append(p)
            if u <= _EPS:
                discard.append(p)
            if (u > _EPS and v < -_EPS) or (v > _EPS and u < -_EPS):
                t = u / (u - v)
                mid = (p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]))
                keep.append(mid)
                discard.append(mid)
        if _area2(keep) <= _EPS:
            return [subject]
        if _area2(discard) > _EPS:
            remainder.append(discard)
        inside = keep
    return remainder


def _boundary(pieces: list[Polygon]):
    """Split at all shared endpoints, then cancel opposite directed segments."""
    # Opposite traversals of one cut can differ at machine precision.
    vertices = []
    canonical = {}
    for p in sorted({p for part in pieces for p in part}):
        canonical[p] = next((q for q in vertices if math.dist(p, q) <= _EPS), p)
        if canonical[p] == p:
            vertices.append(p)
    boundary = Counter()
    for part in pieces:
        for a, b in _edges([canonical[p] for p in part]):
            lo, hi = sorted((a, b))
            nodes = sorted(
                (p for p in vertices if lo <= p <= hi and abs(_side(a, b, p)) < 1e-6),
                reverse=a > b,
            )
            for p, q in pairwise(nodes):
                if boundary[q, p]:
                    boundary[q, p] -= 1
                else:
                    boundary[p, q] += 1
    return list(boundary.elements())


def _outlines(pieces: list[Polygon]):
    """Remove artificial cuts inside a single face, keeping disconnected islands."""
    if len(pieces) <= 1:
        return pieces
    edges = _boundary(pieces)
    rings = []
    while edges:
        start, end = edges.pop()
        ring = [start]
        # Two separate visible islands may meet at just one corner.
        while end not in ring:
            ring.append(end)
            edge = next(edge for edge in edges if edge[0] == end)
            edges.remove(edge)
            end = edge[1]
        cut = ring.index(end)
        edges.extend(pairwise(ring[: cut + 1]))
        ring = ring[cut:]
        if _area2(ring) < 0:
            # A single SVG polygon cannot express holes without a bridge.
            return pieces
        rings.append(ring)
    return rings


def _quantize(poly):
    # Remove collinear intersection vertices before snapping to the common grid.
    points = []
    for i, current in enumerate(poly):
        if abs(_side(poly[i - 2], poly[i - 1], current)) > 1e-6:
            p = tuple(round(v * _GRID) for v in poly[i - 1])
            if not points or p != points[-1]:
                points.append(p)
    if points and points[-1] == points[0]:
        points.pop()
    # A screen-space start point and order erase any 3D face or voxel ordering.
    if _area2(points) > 0:
        k = points.index(min(points))
        return tuple(points[k:] + points[:k])
    return ()


def _bounds(poly):
    xs, ys = zip(*poly, strict=True)
    return min(xs), min(ys), max(xs), max(ys)


def _prepare(cubes, frame, size):
    pts = [tuple(p) for p in cubes]
    if not pts or len(set(pts)) != len(pts) or any(len(p) != 3 for p in pts):
        raise ValueError("需要非空且不重复的三维方块坐标")
    if not isinstance(size, int) or size < 1:
        raise ValueError("面板边长必须是正整数")
    matrix = np.asarray(frame.get("matrix") if isinstance(frame, dict) else frame, dtype=float)
    if (
        matrix.shape != (3, 3)
        or not np.allclose(matrix @ matrix.T, np.eye(3), atol=1e-6)
        or np.linalg.det(matrix) <= 0
    ):
        raise ValueError("无效的相机坐标系")
    return pts, matrix


def _surfaces(pts, matrix, size):
    """Yield each projected front face and its clipped visible polygon(s)."""
    projection = Projection(pts, size)
    ray = projection.dist * matrix[2] - projection.xyz
    # Close the tiny decorative gaps used by the legacy renderer. No internal
    # face or sliver of an occluded cube should appear in the source.
    xyz = (FACES * (0.5 / _HS) - ray[:, None, None, :]) @ matrix.T
    uv = xyz[..., :2] / xyz[..., 2:] * [-projection.f, projection.f] + size / 2
    occupied = set(pts)
    front = []
    # A nearer grid cell on a common ray always has smaller L1 distance.
    # Subtract near faces from far ones before sorting by screen coordinates.
    distance = np.abs(ray).sum(axis=1)
    for i in sorted(range(len(pts)), key=lambda i: (distance[i], pts[i])):
        for j in np.flatnonzero(NORMALS @ ray[i] > 0.5):
            normal = NORMALS[j]
            face = list(map(tuple, uv[i, j, ::-1].tolist()))
            if tuple(pts[i] + normal) in occupied or _area2(face) <= _EPS:
                yield i, normal, face, []
                continue
            x, y, r, b = _bounds(face)
            pieces = [face]
            for (u, v, s, t), cover in front:
                if s > x and t > y and u < r and v < b:
                    pieces = [p for part in pieces for p in _subtract(part, cover)]
                    if not pieces:
                        break
            if pieces:
                front.append(((x, y, r, b), face))
            polygons = [points for ring in _outlines(pieces) if (points := _quantize(ring))]
            yield i, normal, face, polygons


def visible_ratios(cubes: Sequence[Vec3], frame, *, size: int = 256) -> np.ndarray:
    """Per-cube area fraction in input order, on the exported grid before strokes.

    The denominator includes faces hidden by adjacent cubes and uses the same
    projection, scale and quantization as the numerator. No recentering.
    """
    pts, matrix = _prepare(cubes, frame, size)
    visible = np.zeros(len(pts))
    isolated = np.zeros(len(pts))
    for i, _, face, polygons in _surfaces(pts, matrix, size):
        isolated[i] += _area2(_quantize(face))
        visible[i] += sum(_area2(poly) for poly in polygons)
    return np.minimum(visible / np.maximum(isolated, 1), 1.0)


def _scene(cubes, frame, size, marks):
    pts, matrix = _prepare(cubes, frame, size)
    palette = {}
    for p, color in (marks or {}).items():
        if (
            p not in pts
            or not isinstance(color, str)
            or not re.fullmatch(r"#[0-9a-fA-F]{6}", color)
        ):
            raise ValueError("标记必须指定已有方块与 #rrggbb 颜色")
        palette[p] = tuple(bytes.fromhex(color[1:]))
    right, up, back = matrix
    key = _normalize(back * 0.60 + up * 0.65 + right * 0.45)
    fill = _normalize(-right * 0.70 + up * 0.30 + back * 0.40)
    result = []
    for i, normal, _, polygons in _surfaces(pts, matrix, size):
        if polygons:
            base = palette.get(pts[i], (246, 248, 252))
            color = "#" + bytes(_shade_color(base, normal, key, fill)).hex()
            result.extend((points, color) for points in polygons)
    return sorted(result)


def render_svg(
    cubes: Sequence[Vec3],
    frame,
    *,
    variant: str = "polygon",
    size: int = 256,
    marks: dict[Vec3, str] | None = None,
) -> str:
    """Return a standalone SVG containing only opaque, clipped 2D geometry."""
    if variant not in VARIANTS:
        raise ValueError(f"未知 SVG 表达方式 {variant}")
    extent = size * _GRID
    elements = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" '
        f'viewBox="0 0 {extent} {extent}" stroke="{_EDGE}" stroke-width="{_GRID}" '
        'stroke-linejoin="round">'
    ]
    for points, color in _scene(cubes, frame, size, marks):
        if variant == "relative":
            points = [points[0], *((x - a, y - b) for (a, b), (x, y) in pairwise(points))]
        coords = " ".join(f"{x},{y}" for x, y in points)
        if variant == "polygon":
            elements.append(f'<polygon points="{coords}" fill="{color}"/>')
        else:
            # Pairs following moveto are implicit lineto commands in SVG.
            move = "m" if variant == "relative" else "M"
            elements.append(f'<path d="{move}{coords}z" fill="{color}"/>')
    return "\n".join([*elements, "</svg>"])


def render_panel(
    cubes: Sequence[Vec3],
    frame,
    *,
    size: int = 256,
    marks: dict[Vec3, str] | None = None,
) -> Image.Image:
    """Rasterize exactly the exported integer vertices without executing SVG."""
    scale = 3
    scene = _scene(cubes, frame, size, marks)
    image = Image.new("RGB", (size * scale, size * scale), "white")
    draw = ImageDraw.Draw(image)
    for points, color in scene:
        xy = [(round(x * scale / _GRID), round(y * scale / _GRID)) for x, y in points]
        draw.polygon(xy, fill=color)
        draw.line([*xy, xy[0]], fill=_EDGE, width=scale, joint="curve")
    return image.resize((size, size), Image.Resampling.LANCZOS)
