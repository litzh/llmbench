"""Geometry, camera and generation invariants including previous failure cases."""

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from mrbench import camera
from mrbench.config import Config
from mrbench.distractors import alternatives
from mrbench.geometry import (
    SO3_ROTATIONS,
    apply_rot,
    canonical_key,
    evaluate_alignment,
    generate_chiral_polycube,
    is_strictly_chiral,
    is_tree,
    mirror_pts_x,
    seed_rng,
)
from mrbench.voxlang import parse_voxlang


def test_rotations_and_mirror():
    assert len({m.tobytes() for m in SO3_ROTATIONS}) == 24
    p = generate_chiral_polycube("rotation", 11, 5)
    for mat in SO3_ROTATIONS:
        assert np.linalg.det(mat) == pytest.approx(1)
        pts = [(x + 4, y - 5, z + 1) for x, y, z in apply_rot(mat, p.pts)]
        fit = evaluate_alignment(p.pts, pts)
        assert fit.exact_match and fit.iou == 1 and not fit.mirror_match
    mirror = evaluate_alignment(p.pts, mirror_pts_x(p.pts))
    assert not mirror.exact_match and mirror.mirror_match and mirror.iou < 1


@settings(max_examples=32, deadline=None)
@given(st.integers(0, 10000), st.integers(8, 20), st.integers(3, 7), st.booleans())
def test_generation_roundtrip(seed, n, k, branch):
    p = generate_chiral_polycube(str(seed), n, k, branch)
    assert parse_voxlang(p.dsl).pts == p.pts
    assert len(p.pts) == n and len(p.segments) == k
    assert is_tree(p.pts) and is_strictly_chiral(p.pts)


def test_infeasible_not_silently_replaced():
    with pytest.raises(ValueError):
        generate_chiral_polycube("bad", 7, 2)
    for cfg in [
        {"geometry": {"segments": [1, 2]}},
        {"difficulty": "bad"},
        {"count": 0},
        {"render": {"min_visibility": 1.01}},
        {"tasks": {"match": {"angles": []}}},
        {"tasks": {"match": {"angles": [float("nan")]}}},
        {"unknown": True},
    ]:
        with pytest.raises(ValueError):
            Config.model_validate(cfg)


def test_per_cube_visibility_and_joint_coverage():
    identity = np.eye(3)
    assert camera.Projection([(0, 0, 0)]).visibility(identity).tolist() == [1.0]
    projection = camera.Projection([(0, 0, 0), (0, 0, 1)])
    first = projection.visibility(identity)
    second = projection.visibility(np.diag([-1, 1, -1]))
    assert first.tolist() == [0, 1] and second.tolist() == [1, 0]
    assert camera.coverage([{"visibility": first}, {"visibility": second}]) == 1
    assert camera.sample([(0, 0, 0)], seed_rng("a"), 1.1, attempts=2) is None


@pytest.mark.parametrize("angle", [1.0, 45.0, 90.0, 135.0, 180.0])
def test_camera_rotation_includes_roll(angle):
    rng = seed_rng("camera")
    base = camera.frame(rng)
    frame = camera.sample([(0, 0, 0)], rng, 0.5, base=base, angle=angle)[0]["matrix"]
    relative = np.array(frame) @ base.T
    assert np.linalg.det(relative) == pytest.approx(1.0)
    assert np.degrees(np.arccos(np.clip((relative.trace() - 1) / 2, -1, 1))) == pytest.approx(
        angle, abs=1e-5
    )


def test_all_edit_types_have_real_distinct_examples():
    wanted = {"mirror", "endpoint", "bend", "length", "branch", "similar"}
    rng = seed_rng("edits")
    for i in range(50):
        base = generate_chiral_polycube(str(i), 12, 5, bool(i % 2))
        for kind in sorted(wanted):
            result = alternatives(base, [kind], 1, rng)
            if result is None:
                continue
            [(label, pts)] = result
            assert kind == label and len(pts) == 12 and is_tree(pts) and is_strictly_chiral(pts)
            assert canonical_key(pts) != canonical_key(base.pts)
            assert (label == "mirror") == evaluate_alignment(base.pts, pts).mirror_match
            wanted.remove(kind)
        if not wanted:
            break
    assert not wanted
