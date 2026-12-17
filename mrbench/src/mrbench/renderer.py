"""CPU renderer for perspective views, comparison panels and aligned errors."""

from __future__ import annotations

import math
from collections.abc import Sequence

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from mrbench.voxlang import Vec3, Voxel

SEGMENT_RGB: list[tuple[int, int, int]] = [
    (59, 130, 246),  # blue
    (16, 185, 129),  # emerald
    (245, 158, 11),  # amber
    (239, 68, 68),  # red
    (139, 92, 246),  # violet
    (6, 182, 212),  # cyan
    (236, 72, 153),  # pink
]

# Six faces of a unit cube centered at origin, each with outward normal & 4 CCW vertices
_HS = 0.495
_CUBE_FACES: list[tuple[np.ndarray, np.ndarray]] = [
    (
        np.array([1.0, 0.0, 0.0]),
        np.array([[_HS, -_HS, -_HS], [_HS, _HS, -_HS], [_HS, _HS, _HS], [_HS, -_HS, _HS]]),
    ),
    (
        np.array([-1.0, 0.0, 0.0]),
        np.array([[-_HS, -_HS, _HS], [-_HS, _HS, _HS], [-_HS, _HS, -_HS], [-_HS, -_HS, -_HS]]),
    ),
    (
        np.array([0.0, 1.0, 0.0]),
        np.array([[-_HS, _HS, -_HS], [-_HS, _HS, _HS], [_HS, _HS, _HS], [_HS, _HS, -_HS]]),
    ),
    (
        np.array([0.0, -1.0, 0.0]),
        np.array([[-_HS, -_HS, _HS], [-_HS, -_HS, -_HS], [_HS, -_HS, -_HS], [_HS, -_HS, _HS]]),
    ),
    (
        np.array([0.0, 0.0, 1.0]),
        np.array([[-_HS, -_HS, _HS], [_HS, -_HS, _HS], [_HS, _HS, _HS], [-_HS, _HS, _HS]]),
    ),
    (
        np.array([0.0, 0.0, -1.0]),
        np.array([[_HS, -_HS, -_HS], [-_HS, -_HS, -_HS], [-_HS, _HS, -_HS], [_HS, _HS, -_HS]]),
    ),
]


def _load_font(size: int) -> ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size)
        except OSError:
            continue
    return ImageFont.load_default()


def _normalize(v: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-9 else v


def rotation_matrix_axis_angle(axis: np.ndarray, angle_deg: float) -> np.ndarray:
    """Rodrigues rotation matrix for a 3D unit axis and angle in degrees."""
    k = _normalize(axis.astype(float))
    rad = math.radians(angle_deg)
    c = math.cos(rad)
    s = math.sin(rad)
    kx, ky, kz = k
    K = np.array([[0.0, -kz, ky], [kz, 0.0, -kx], [-ky, kx, 0.0]])
    return np.eye(3) + s * K + (1.0 - c) * (K @ K)


def _camera_basis(
    cam_pos: np.ndarray, up_hint: np.ndarray | None = None
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    forward = _normalize(-cam_pos)
    up = np.array([0.0, 1.0, 0.0]) if up_hint is None else _normalize(up_hint)
    if abs(float(np.dot(forward, up))) > 0.98:
        up = np.array([0.0, 0.0, -1.0])
    right = _normalize(np.cross(forward, up))
    true_up = _normalize(np.cross(right, forward))
    return right, true_up, forward


def _project_points(
    pts_obj: np.ndarray,
    cam_pos: np.ndarray,
    right: np.ndarray,
    true_up: np.ndarray,
    forward: np.ndarray,
    width: int,
    height: int,
    fov_deg: float,
) -> np.ndarray:
    rel = pts_obj - cam_pos[None, :]
    x_cam = rel @ right
    y_cam = rel @ true_up
    z_cam = np.maximum(rel @ forward, 0.1)
    f = (min(width, height) * 0.5) / math.tan(math.radians(fov_deg * 0.5))
    u = width * 0.5 + (x_cam / z_cam) * f
    v = height * 0.5 - (y_cam / z_cam) * f
    return np.stack([u, v], axis=-1)


def _compute_bounds(pts: Sequence[Vec3]) -> tuple[np.ndarray, float]:
    arr = np.asarray(pts, dtype=float)
    center = arr.mean(axis=0)
    dists = np.linalg.norm(arr - center[None, :], axis=1) + 0.9
    radius = float(dists.max()) if len(dists) else 1.5
    return center, max(radius, 1.5)


def _shade_color(
    base_rgb: tuple[int, int, int], normal: np.ndarray, key_dir: np.ndarray, fill_dir: np.ndarray
) -> tuple[int, int, int]:
    ndotl_key = max(0.0, float(np.dot(normal, key_dir)))
    ndotl_fill = max(0.0, float(np.dot(normal, fill_dir)))
    intensity = min(1.05, 0.50 + 0.44 * ndotl_key + 0.16 * ndotl_fill)
    return (
        max(0, min(255, int(base_rgb[0] * intensity))),
        max(0, min(255, int(base_rgb[1] * intensity))),
        max(0, min(255, int(base_rgb[2] * intensity))),
    )


def render_polycube_view(
    voxels: Sequence[Voxel],
    cam_dir: np.ndarray,
    width: int = 380,
    height: int = 300,
    color_mode: str = "mono",
    fov_deg: float = 28.0,
    supersample: int = 2,
    bg_rgb: tuple[int, int, int] = (248, 250, 252),
    up_hint: np.ndarray | None = None,
    custom_rgb: list[tuple[int, int, int]] | None = None,
    ghost_pts: Sequence[Vec3] | None = None,
) -> Image.Image:
    """Render a 3D polycube using exact L1-sorted painter's algorithm with 2x supersampling."""
    all_pts = [v.pos for v in voxels] + (list(ghost_pts) if ghost_pts else [])
    if not all_pts:
        return Image.new("RGB", (width, height), bg_rgb)

    center, radius = _compute_bounds(all_pts)
    W, H = width * supersample, height * supersample

    cam_unit = _normalize(cam_dir.astype(float))
    # Distance so bounding sphere cleanly fills ~72% of frame
    dist = (radius / math.sin(math.radians(fov_deg * 0.5))) * 1.18
    cam_pos = cam_unit * dist
    right, true_up, forward = _camera_basis(cam_pos, up_hint=up_hint)

    # Light directions attached to camera frame so shading is always crisp & legible
    key_dir = _normalize(cam_unit * 0.60 + true_up * 0.65 + right * 0.45)
    fill_dir = _normalize(-right * 0.70 + true_up * 0.30 + cam_unit * 0.40)

    img = Image.new("RGB", (W, H), bg_rgb)
    draw = ImageDraw.Draw(img, "RGBA")

    # Build unified draw list (solid voxels + optional ghost missing voxels)
    items = []
    for idx, v in enumerate(voxels):
        if custom_rgb is not None and idx < len(custom_rgb):
            rgb = custom_rgb[idx]
        elif color_mode == "segment":
            rgb = SEGMENT_RGB[v.seg % len(SEGMENT_RGB)]
        else:
            rgb = (246, 248, 252)
        items.append((np.asarray(v.pos, dtype=float) - center, rgb, False))

    if ghost_pts:
        for gp in ghost_pts:
            items.append((np.asarray(gp, dtype=float) - center, (99, 102, 241), True))

    # Exact back-to-front order for axis-aligned unit cubes on integer grid: decreasing L1 distance
    items.sort(key=lambda it: float(np.sum(np.abs(it[0] - cam_pos))), reverse=True)

    # Subtle projected ground shadow along camera-down vector for depth grounding
    min_proj_y = min(float(np.dot(it[0], true_up)) for it in items) - 0.85
    for pos, _, is_ghost in items:
        if is_ghost:
            continue
        # Project cube center onto subtle floor plane perpendicular to true_up
        height_above = float(np.dot(pos, true_up)) - min_proj_y
        p_floor = pos - true_up * height_above + right * (0.12 * height_above)
        # Small soft shadow quad
        s_verts = np.array(
            [
                p_floor + right * 0.42 + forward * 0.42,
                p_floor - right * 0.42 + forward * 0.42,
                p_floor - right * 0.42 - forward * 0.42,
                p_floor + right * 0.42 - forward * 0.42,
            ]
        )
        uv = _project_points(s_verts, cam_pos, right, true_up, forward, W, H, fov_deg)
        poly = [(float(p[0]), float(p[1])) for p in uv]
        draw.polygon(poly, fill=(203, 213, 225, 42))

    edge_w = max(1, supersample)
    for pos, base_rgb, is_ghost in items:
        for normal, verts in _CUBE_FACES:
            face_center = pos + normal * _HS
            to_cam = cam_pos - face_center
            if float(np.dot(normal, to_cam)) <= 0.0:
                continue
            world_verts = verts + pos[None, :]
            uv = _project_points(world_verts, cam_pos, right, true_up, forward, W, H, fov_deg)
            poly = [(float(p[0]), float(p[1])) for p in uv]
            if is_ghost:
                draw.polygon(poly, fill=(99, 102, 241, 45), outline=(79, 70, 229, 235))
                draw.line(poly + [poly[0]], fill=(79, 70, 229, 235), width=edge_w)
            else:
                shaded = _shade_color(base_rgb, normal, key_dir, fill_dir)
                draw.polygon(poly, fill=(shaded[0], shaded[1], shaded[2], 255))
                draw.line(poly + [poly[0]], fill=(30, 41, 59, 235), width=edge_w)

    if supersample > 1:
        img = img.resize((width, height), Image.Resampling.LANCZOS)
    return img


def render_alignment_diff(
    item_id: str,
    target_pts: Sequence[Vec3],
    aligned_recon_pts: Sequence[Vec3],
    iou: float,
    verdict: str,
) -> Image.Image:
    """Render an aligned 3D overlay diff image (Green=match, Red=extra/wrong, Indigo ghost=missing)."""
    target_set = set(target_pts)
    recon_set = set(aligned_recon_pts)

    recon_voxels = [Voxel(p, 0) for p in aligned_recon_pts]
    recon_colors = [(16, 185, 129) if p in target_set else (244, 63, 94) for p in aligned_recon_pts]
    missing_pts = [p for p in target_pts if p not in recon_set]

    cam = np.array([0.62, 0.50, 0.60])
    panel = render_polycube_view(
        recon_voxels,
        cam,
        width=520,
        height=400,
        custom_rgb=recon_colors,
        ghost_pts=missing_pts,
    )

    canvas = Image.new("RGB", (568, 480), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)
    f_title = _load_font(18)
    f_sub = _load_font(14)
    draw.text(
        (24, 16),
        f"ID {item_id}  |  {verdict}  |  3D IoU: {iou * 100:.1f}%",
        fill=(15, 23, 42),
        font=f_title,
    )
    draw.text(
        (24, 42),
        "Green = Overlap   |   Red = Reconstructed Error   |   Indigo Wire = Missing Target",
        fill=(100, 116, 139),
        font=f_sub,
    )
    canvas.paste(panel, (24, 68))
    draw.rectangle([24, 68, 544, 468], outline=(203, 213, 225), width=2)
    return canvas


def panel_boxes(kind, size):
    """Fixed square panels. Labels sit outside the model geometry and audit crops."""
    if kind == "single":
        rows = [["VIEW 1"]]
    elif kind in ("dual", "triple"):
        rows = [["VIEW 1", "RIGHT"] + (["TOP"] if kind == "triple" else [])]
    elif kind == "binary":
        rows = [["A", "B"]]
    else:
        rows = [["TARGET"], ["A", "B"], ["C", "D"]]
    pad = 12
    bar = 32
    cols = max(map(len, rows))
    width = (size + pad) * cols + pad
    height = (size + pad + bar) * len(rows) + pad
    boxes = []
    for y, labels in enumerate(rows):
        offset = (width - len(labels) * (size + pad) + pad) // 2
        for x, label in enumerate(labels):
            left = offset + x * (size + pad)
            top = pad + bar + y * (size + pad + bar)
            boxes.append((label, (left, top, left + size, top + size)))
    return (width, height), boxes


def compose(kind, panels, cameras, spec):
    size = spec.resolution
    bounds, boxes = panel_boxes(kind, size)
    if len(panels) != len(cameras) or len(boxes) != len(panels):
        raise ValueError("视图和面板数量不一致")
    canvas = Image.new("RGB", bounds, (232, 237, 243))
    draw = ImageDraw.Draw(canvas)
    font = _load_font(16)
    for (label, box), voxels, cam in zip(boxes, panels, cameras, strict=True):
        mat = np.array(cam["matrix"])
        img = render_polycube_view(
            voxels,
            mat[2],
            size,
            size,
            color_mode=spec.color,
            supersample=spec.supersampling,
            up_hint=mat[1],
        )
        x, y, x1, _ = box
        draw.rectangle((x, y - 32, x1 - 1, y - 1), fill=(248, 250, 252))
        draw.text((x + 14, y - 26), label, font=font, fill=(31, 55, 82))
        canvas.paste(img, (x, y))
    return canvas


def render_item(shape, item, spec):
    sets = [shape["points"]]
    if item["task"] == "match":
        sets.extend(o["points"] for o in item["options"])
    else:
        sets *= len(item["cameras"])
    panels = [
        [Voxel(tuple(p), s) for p, s in zip(pts, shape["segments"], strict=True)] for pts in sets
    ]
    return compose(item["type"], panels, item["cameras"], spec)
