"""Explicit, evidence-bearing spatial localization primitives."""

from .geometry import PlaneConstraint, Ray3D, SpatialResult, intersect_ray_plane

__all__ = ["PlaneConstraint", "Ray3D", "SpatialResult", "intersect_ray_plane"]
