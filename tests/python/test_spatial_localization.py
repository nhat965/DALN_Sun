from __future__ import annotations

import numpy as np
import pytest

from packages.spatial_localization.geometry import (
    BEHIND_CAMERA,
    CONSTRAINT_UNVERIFIED,
    COPLANAR,
    FRAME_MISMATCH,
    INVALID_PLANE,
    INVALID_RAY,
    NUMERICALLY_UNSTABLE,
    OUTSIDE_VALID_REGION,
    PARALLEL,
    UNIT_MISMATCH,
    VALID_INTERSECTION,
    PlaneConstraint,
    Ray3D,
    intersect_ray_plane,
)


def plane(**changes: object) -> PlaneConstraint:
    values = {
        "normal": [0.0, 0.0, 1.0], "offset": 0.0, "frame": "world", "unit": "metre",
        "constraint_id": "fixture:z0", "revision": "1", "provenance": {"classification": "synthetic"},
        "verified": True, "valid_region_xy": None,
    }
    values.update(changes)
    return PlaneConstraint(**values)  # type: ignore[arg-type]


def ray(origin=(1.0, 2.0, 3.0), direction=(0.0, 0.0, -1.0), **changes: object) -> Ray3D:
    values = {"origin": origin, "direction": direction, "frame": "world", "unit": "metre", "provenance": {"classification": "synthetic"}}
    values.update(changes)
    return Ray3D(**values)  # type: ignore[arg-type]


@pytest.mark.spatial_unit
def test_analytical_intersection_and_residual() -> None:
    result = intersect_ray_plane(ray(), plane())
    assert result.status == VALID_INTERSECTION
    np.testing.assert_allclose(result.point, [1.0, 2.0, 0.0], atol=1e-12)
    assert result.distance == pytest.approx(3.0)
    assert result.plane_residual == pytest.approx(0.0)


@pytest.mark.spatial_unit
def test_normal_and_direction_scaling_do_not_change_point() -> None:
    reference = intersect_ray_plane(ray(direction=[0, 0, -1]), plane())
    normal_scaled = intersect_ray_plane(ray(direction=[0, 0, -9]), plane(normal=[0, 0, 7]))
    np.testing.assert_allclose(reference.point, normal_scaled.point, atol=1e-12)
    assert reference.distance == pytest.approx(normal_scaled.distance)


@pytest.mark.spatial_unit
@pytest.mark.parametrize(("candidate", "expected"), [
    (ray(direction=[1, 0, 0]), PARALLEL),
    (ray(origin=[0, 0, 0], direction=[1, 0, 0]), COPLANAR),
    (ray(origin=[0, 0, -1], direction=[0, 0, -1]), BEHIND_CAMERA),
    (ray(direction=[0, 0, 0]), INVALID_RAY),
    (ray(direction=[np.nan, 0, 1]), INVALID_RAY),
])
def test_degenerate_ray_statuses(candidate: Ray3D, expected: str) -> None:
    assert intersect_ray_plane(candidate, plane()).status == expected


@pytest.mark.spatial_unit
def test_explicit_plane_and_constraint_evidence_are_required() -> None:
    assert intersect_ray_plane(ray(), None).status == INVALID_PLANE
    assert intersect_ray_plane(ray(provenance={}), plane()).status == INVALID_RAY
    assert intersect_ray_plane(ray(), plane(verified=False)).status == CONSTRAINT_UNVERIFIED
    assert intersect_ray_plane(ray(), plane(provenance={})).status == INVALID_PLANE


@pytest.mark.spatial_unit
def test_frame_unit_region_and_origin_on_plane() -> None:
    assert intersect_ray_plane(ray(frame="camera"), plane()).status == FRAME_MISMATCH
    assert intersect_ray_plane(ray(unit="millimetre"), plane()).status == UNIT_MISMATCH
    assert intersect_ray_plane(ray(origin=[0, 0, 0]), plane()).distance == 0.0
    bounded = plane(valid_region_xy=(-1, -1, 1, 1))
    assert intersect_ray_plane(ray(origin=[2, 0, 1]), bounded).status == OUTSIDE_VALID_REGION


@pytest.mark.spatial_synthetic
def test_independent_oracle_oblique_plane() -> None:
    # Oracle derived by substitution: z=2-x and p=(0,0,4)+t(1,0,-2)/sqrt(5).
    result = intersect_ray_plane(ray(origin=[0, 0, 4], direction=[1, 0, -2]), plane(normal=[1, 0, 1], offset=-2))
    assert result.status == VALID_INTERSECTION
    np.testing.assert_allclose(result.point, [2, 0, 0], atol=1e-12)


@pytest.mark.spatial_synthetic
def test_excessively_distant_intersection_is_unstable() -> None:
    result = intersect_ray_plane(ray(origin=[0, 0, 1], direction=[1, 0, -1e-9]), plane(), maximum_distance=1e6)
    assert result.status == NUMERICALLY_UNSTABLE
