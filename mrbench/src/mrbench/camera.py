"""Camera frames are world-space right, up and back vectors stored as rows."""

import math

import numpy as np
from PIL import Image, ImageDraw

from .renderer import _CUBE_FACES, _HS, _compute_bounds, rotation_matrix_axis_angle

FOV = 28.0
NORMALS = np.array([n for n, _ in _CUBE_FACES])
FACES = np.array([q for _, q in _CUBE_FACES])


def direction(rng):
    z = rng.uniform(-1, 1)
    t = rng.uniform(0, 2 * math.pi)
    r = math.sqrt(1 - z * z)
    return np.array([r * math.cos(t), r * math.sin(t), z])


def frame(rng):
    back = direction(rng)
    right = np.cross([0.0, 1.0, 0.0], back)
    right /= np.linalg.norm(right)
    up = np.cross(back, right)
    # Continuous roll prevents a fixed screen axis from encoding a world axis.
    return np.array([right, up, back]) @ rotation_matrix_axis_angle(back, rng.uniform(0, 360))


def relative_angle(a, b):
    cos = (np.trace(np.asarray(a) @ np.asarray(b).T) - 1) * 0.5
    return float(np.degrees(np.arccos(np.clip(cos, -1.0, 1.0))))


class Projection:
    """Use identical pinhole, culling and painter order as the RGB renderer.

    An ID pass counts surviving pixels. Each isolated silhouette uses the exact same
    projected polygons on a cropped pixel grid (no recentering or rescaling).
    """

    def __init__(self, pts, size=160):
        center, radius = _compute_bounds(pts)
        self.xyz = np.array(pts) - center
        self.dist = radius / math.sin(math.radians(FOV / 2)) * 1.18
        self.size = size
        self.f = size * 0.5 / math.tan(math.radians(FOV / 2))

    def visibility(self, mat):
        size = self.size
        ray = self.dist * mat[2] - self.xyz
        idx, face = np.nonzero(ray @ NORMALS.T > _HS)
        vertices = (FACES[face] - ray[idx, None, :]) @ mat.T
        uv = vertices[:, :, :2] / vertices[:, :, 2:] * [-self.f, self.f] + size / 2
        polygons = uv.astype(np.int32).reshape(-1, 8).tolist()
        groups = [[] for _ in ray]
        for i, poly in zip(idx, polygons, strict=True):
            groups[i].append(poly)
        canvas = Image.new("L", (size, size))
        ids = ImageDraw.Draw(canvas)
        for i in np.argsort(-np.abs(ray).sum(axis=1), kind="stable"):
            for poly in groups[i]:
                ids.polygon(poly, fill=int(i) + 1)
        visible = np.bincount(np.asarray(canvas).ravel(), minlength=len(groups) + 1)[1:]
        ratios = np.zeros(len(groups))
        for i, group in enumerate(groups):
            if not visible[i]:
                continue
            xs = [x for poly in group for x in poly[::2]]
            ys = [y for poly in group for y in poly[1::2]]
            left, top = min(xs), min(ys)
            mask = Image.new("L", (max(xs) - left + 1, max(ys) - top + 1))
            draw = ImageDraw.Draw(mask)
            for poly in group:
                draw.polygon(
                    [(x - left, y - top) for x, y in zip(poly[::2], poly[1::2], strict=True)],
                    fill=1,
                )
            ratios[i] = visible[i] / mask.histogram()[1]
        return ratios


def coverage(cameras):
    return float(np.max([c["visibility"] for c in cameras], axis=0).min())


def sample(pts, rng, threshold, *, base=None, angle=None, views=1, required=None, attempts=36):
    """Sample full frames. No special camera distribution for correct options."""
    projection = Projection(pts)
    for _ in range(attempts):
        if base is None:
            mat = frame(rng)
        else:
            mat = np.asarray(base) @ rotation_matrix_axis_angle(direction(rng), angle).T
        if np.abs(mat[2]).min() < 0.12:
            continue
        cameras = []
        for view in range(views):
            # Orthogonal views in one local frame, with an unambiguous shared up.
            axes = ((0, 1, 2), (2, 1, 0), (0, 2, 1))[view]
            signs = ((1, 1, 1), (-1, 1, 1), (1, -1, 1))[view]
            rotated = mat[list(axes)] * np.array(signs)[:, None]
            vis = projection.visibility(rotated)
            cameras.append({"matrix": rotated.tolist(), "visibility": vis.tolist()})
        score = coverage(cameras[:required])
        if score >= threshold:
            return cameras
    return None
