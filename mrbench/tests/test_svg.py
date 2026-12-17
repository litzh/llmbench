"""Source geometry and raster conditions must expose the same visible surfaces."""

from xml.etree import ElementTree

import numpy as np
import pytest
from PIL import Image, ImageDraw

from mrbench import camera
from mrbench.geometry import SO3_ROTATIONS, apply_rot, generate_chiral_polycube, seed_rng
from mrbench.svg import render_panel, render_svg, visible_ratios

NS = "{http://www.w3.org/2000/svg}"
CUBES = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 1, 2)]
FRAME = camera.frame(seed_rng("source"))


def decode(source, variant):
    root = ElementTree.fromstring(source)
    assert root.tag == NS + "svg"
    assert set(root.attrib) == {
        "width",
        "height",
        "viewBox",
        "stroke",
        "stroke-width",
        "stroke-linejoin",
    }
    extent = int(root.get("width")) * 10
    assert root.get("viewBox") == f"0 0 {extent} {extent}"
    result = []
    for node in root:
        assert len(node) == 0 and node.text is None
        if variant == "polygon":
            assert node.tag == NS + "polygon" and set(node.attrib) == {"points", "fill"}
            coords = node.get("points")
        else:
            assert node.tag == NS + "path" and set(node.attrib) == {"d", "fill"}
            d = node.get("d")
            assert d[0] == ("m" if variant == "relative" else "M") and d[-1] == "z"
            coords = d[1:-1]
        xy = np.array([pair.split(",") for pair in coords.split()], dtype=int)
        if variant == "relative":
            xy = xy.cumsum(axis=0)
        assert xy.shape[0] >= 3 and xy.shape[1] == 2 and 0 <= xy.min() <= xy.max() <= extent
        result.append((xy.tolist(), node.get("fill")))
    return result


def test_equivalent_syntax_and_coordinate_frames():
    polygon = render_svg(CUBES, {"matrix": FRAME.tolist()})
    expected = decode(polygon, "polygon")
    assert expected
    for variant in ("relative", "path"):
        assert decode(render_svg(CUBES, FRAME, variant=variant), variant) == expected
    # No path construction order, coordinate origin, or world axes leak through.
    for rot in SO3_ROTATIONS:
        pts = np.array(apply_rot(rot, CUBES[::-1])) + [8, -3, 7]
        assert render_svg(pts.tolist(), FRAME @ rot.T) == polygon


def test_hidden_voxel_and_internal_faces_absent_even_if_marked():
    pts = [(0, 0, 0), (0, 0, 1)]
    cam = np.eye(3)
    source = render_svg(pts, cam)
    assert visible_ratios(pts, cam).tolist() == [0, 1]
    assert visible_ratios(pts[::-1], cam).tolist() == [1, 0]
    assert visible_ratios([pts[0]], FRAME).tolist() == [1]
    assert len(decode(source, "polygon")) == 1
    assert render_svg(pts, cam, marks={pts[0]: "#ff0000"}) == source
    assert render_svg(pts, cam, marks={pts[1]: "#ff0000"}) != source
    panel = render_panel(pts, cam, marks={pts[1]: "#ff0000"})
    assert panel.mode == "RGB" and panel.size == (256, 256)
    assert panel.getpixel((128, 128))[1:] == (0, 0)


def test_partial_occlusion_against_independent_ray_box_intersections():
    size = 180
    pts = generate_chiral_polycube("56", 15, 8, True).pts
    mat = camera.frame(seed_rng("56"))
    marks = {p: "#ff0000" if i % 2 else "#0000ff" for i, p in enumerate(pts)}
    source = render_svg(pts, mat, size=size, marks=marks)
    panel = np.asarray(render_panel(pts, mat, size=size, marks=marks))

    # Render each visible polygon separately to detect even same-color overlaps.
    coverage = np.zeros((size, size))
    actual = np.zeros_like(coverage)
    edges = Image.new("L", (size, size))
    for points, color in decode(source, "polygon"):
        mask = Image.new("L", (size, size))
        xy = [(round(x / 10), round(y / 10)) for x, y in points]
        ImageDraw.Draw(mask).polygon(xy, fill=1)
        ImageDraw.Draw(edges).line([*xy, xy[0]], width=5, fill=1)
        coverage += np.asarray(mask)
        actual += np.asarray(mask) * (1 if color.endswith("0000") else 2)
    clear = np.asarray(edges) == 0  # exclude strokes, antialiasing and rounding
    assert coverage[clear].max() == 1

    proj = camera.Projection(pts, size)
    eye = proj.dist * mat[2]
    y, x = np.indices((size, size)) - size / 2
    direction = (x[..., None] * mat[0] - y[..., None] * mat[1]) / proj.f - mat[2]
    depth = np.full_like(actual, np.inf)
    expected = np.zeros_like(actual)
    nearest = np.full(actual.shape, -1)
    isolated = []
    for i, p in enumerate(proj.xyz):
        a, b = (p - 0.5 - eye) / direction, (p + 0.5 - eye) / direction
        entry = np.minimum(a, b).max(axis=2)
        intersects = entry <= np.maximum(a, b).min(axis=2)
        isolated.append(intersects.sum())
        hit = intersects & (entry < depth)
        depth[hit] = entry[hit]
        nearest[hit] = i
        expected[hit] = 1 if i % 2 else 2
    assert np.array_equal(expected[clear], actual[clear])
    visible_pixels = np.bincount(nearest[nearest >= 0], minlength=len(pts))
    assert visible_ratios(pts, mat, size=size) == pytest.approx(visible_pixels / isolated, abs=0.04)
    raster = np.where(panel[..., 0] > panel[..., 2], 1, 2)
    visible = clear & (expected > 0)
    assert np.array_equal(raster[visible], expected[visible])


def test_reject_invalid_source_options():
    with pytest.raises(ValueError):
        render_svg(CUBES, FRAME, variant="unsupported")
    with pytest.raises(ValueError):
        render_svg(CUBES, FRAME, marks={CUBES[0]: '#ff0000" onload="alert(1)'})
    with pytest.raises(ValueError):
        render_svg(CUBES, np.zeros((3, 3)))
