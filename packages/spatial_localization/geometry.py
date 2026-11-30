"""Generic ray/plane geometry with fail-closed status results.

Both the ray direction and plane normal are normalized before evaluating the
intersection. The denominator is therefore the cosine of the incidence angle
and ``distance`` is expressed in the ray/plane length unit.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import ArrayLike, NDArray

VALID_INTERSECTION = "VALID_INTERSECTION"
INVALID_INPUT = "INVALID_INPUT"
INVALID_RAY = "INVALID_RAY"
INVALID_PLANE = "INVALID_PLANE"
FRAME_MISMATCH = "FRAME_MISMATCH"
UNIT_MISMATCH = "UNIT_MISMATCH"
PARALLEL = "PARALLEL"
COPLANAR = "COPLANAR"
BEHIND_CAMERA = "BEHIND_CAMERA"
OUTSIDE_CALIBRATED_DOMAIN = "OUTSIDE_CALIBRATED_DOMAIN"
CONSTRAINT_UNVERIFIED = "CONSTRAINT_UNVERIFIED"
OUTSIDE_VALID_REGION = "OUTSIDE_VALID_REGION"
NUMERICALLY_UNSTABLE = "NUMERICALLY_UNSTABLE"


@dataclass(frozen=True)
class Ray3D:
    origin: ArrayLike
    direction: ArrayLike
    frame: str
    unit: str
    provenance: dict[str, Any]


@dataclass(frozen=True)
class PlaneConstraint:
    normal: ArrayLike
    offset: float
    frame: str
    unit: str
    constraint_id: str
    revision: str
    provenance: dict[str, Any]
    verified: bool
    valid_region_xy: tuple[float, float, float, float] | None = None


@dataclass(frozen=True)
class SpatialResult:
    status: str
    point: NDArray[np.float64] | None = None
    distance: float | None = None
    normalized_denominator: float | None = None
    plane_residual: float | None = None
    reason: str | None = None

    @property
    def valid(self) -> bool:
        return self.status == VALID_INTERSECTION

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "valid": self.valid,
            "point": None if self.point is None else self.point.tolist(),
            "distance": self.distance,
            "normalized_denominator": self.normalized_denominator,
            "plane_residual": self.plane_residual,
            "reason": self.reason,
        }


def _vector3(value: ArrayLike) -> NDArray[np.float64] | None:
    try:
        result = np.asarray(value, dtype=np.float64)
    except (TypeError, ValueError):
        return None
    if result.shape != (3,) or not np.all(np.isfinite(result)):
        return None
    return result


def intersect_ray_plane(
    ray: Ray3D | None,
    plane: PlaneConstraint | None,
    *,
    angular_tolerance: float = 1e-12,
    distance_tolerance: float = 1e-9,
    maximum_distance: float = 1e6,
) -> SpatialResult:
    """Intersect a forward ray with an explicit plane ``n·p + b = 0``."""

    if ray is None:
        return SpatialResult(INVALID_RAY, reason="Ray is required.")
    if plane is None:
        return SpatialResult(INVALID_PLANE, reason="An explicit plane constraint is required.")
    if not all(np.isfinite(value) and value > 0 for value in (angular_tolerance, distance_tolerance, maximum_distance)):
        return SpatialResult(INVALID_INPUT, reason="Numerical tolerances must be finite and positive.")
    if not ray.frame or not ray.unit or not isinstance(ray.provenance, dict) or not ray.provenance:
        return SpatialResult(INVALID_RAY, reason="Ray frame, unit, and provenance are required.")
    if not plane.frame or not plane.unit or not plane.constraint_id or not plane.revision:
        return SpatialResult(INVALID_PLANE, reason="Plane identity, revision, frame, and unit are required.")
    if not isinstance(plane.provenance, dict) or not plane.provenance:
        return SpatialResult(INVALID_PLANE, reason="Plane provenance is required.")
    if ray.frame != plane.frame:
        return SpatialResult(FRAME_MISMATCH, reason=f"Ray frame {ray.frame!r} differs from plane frame {plane.frame!r}.")
    if ray.unit != plane.unit:
        return SpatialResult(UNIT_MISMATCH, reason=f"Ray unit {ray.unit!r} differs from plane unit {plane.unit!r}.")
    if not plane.verified:
        return SpatialResult(CONSTRAINT_UNVERIFIED, reason="Plane constraint is not evidence-verified.")

    origin = _vector3(ray.origin)
    direction = _vector3(ray.direction)
    normal = _vector3(plane.normal)
    if origin is None or direction is None:
        return SpatialResult(INVALID_RAY, reason="Ray origin and direction must be finite 3-vectors.")
    if normal is None or not np.isfinite(plane.offset):
        return SpatialResult(INVALID_PLANE, reason="Plane normal and offset must be finite.")
    direction_norm = float(np.linalg.norm(direction))
    normal_norm = float(np.linalg.norm(normal))
    if not np.isfinite(direction_norm) or not np.isfinite(normal_norm):
        return SpatialResult(NUMERICALLY_UNSTABLE, reason="Vector magnitude overflowed during normalization.")
    if direction_norm <= np.finfo(np.float64).tiny:
        return SpatialResult(INVALID_RAY, reason="Ray direction has zero or subnormal magnitude.")
    if normal_norm <= np.finfo(np.float64).tiny:
        return SpatialResult(INVALID_PLANE, reason="Plane normal has zero or subnormal magnitude.")

    unit_direction = direction / direction_norm
    unit_normal = normal / normal_norm
    unit_offset = float(plane.offset) / normal_norm
    denominator = float(np.dot(unit_normal, unit_direction))
    signed_origin_distance = float(np.dot(unit_normal, origin) + unit_offset)
    if abs(denominator) <= angular_tolerance:
        status = COPLANAR if abs(signed_origin_distance) <= distance_tolerance else PARALLEL
        return SpatialResult(status, normalized_denominator=denominator, plane_residual=abs(signed_origin_distance))

    distance = -signed_origin_distance / denominator
    if not np.isfinite(distance) or abs(distance) > maximum_distance:
        return SpatialResult(NUMERICALLY_UNSTABLE, distance=distance if np.isfinite(distance) else None, normalized_denominator=denominator, reason="Intersection exceeds the configured stable distance bound.")
    if distance < -distance_tolerance:
        return SpatialResult(BEHIND_CAMERA, distance=distance, normalized_denominator=denominator)
    if abs(distance) <= distance_tolerance:
        distance = 0.0
    point = origin + distance * unit_direction
    if not np.all(np.isfinite(point)):
        return SpatialResult(NUMERICALLY_UNSTABLE, distance=distance, normalized_denominator=denominator)
    residual = abs(float(np.dot(unit_normal, point) + unit_offset))
    residual_limit = distance_tolerance * max(1.0, float(np.linalg.norm(point)))
    if residual > residual_limit:
        return SpatialResult(NUMERICALLY_UNSTABLE, distance=distance, normalized_denominator=denominator, plane_residual=residual, reason="Computed point does not satisfy the normalized plane equation.")
    if plane.valid_region_xy is not None:
        if len(plane.valid_region_xy) != 4 or not np.all(np.isfinite(plane.valid_region_xy)):
            return SpatialResult(INVALID_PLANE, reason="Plane valid region must be four finite XY bounds.")
        xmin, ymin, xmax, ymax = plane.valid_region_xy
        if xmin > xmax or ymin > ymax:
            return SpatialResult(INVALID_PLANE, reason="Plane valid region bounds are inverted.")
        if not (xmin <= point[0] <= xmax and ymin <= point[1] <= ymax):
            return SpatialResult(OUTSIDE_VALID_REGION, point=point, distance=distance, normalized_denominator=denominator, plane_residual=residual)
    return SpatialResult(VALID_INTERSECTION, point=point, distance=distance, normalized_denominator=denominator, plane_residual=residual)
