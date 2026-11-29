"""Verified camera calibration primitives for SmartStore AI."""

from .camera_models import CameraModelError, PinholeModel, Polynomial8Model
from .geometry import (
    GeometryError,
    PixelTransform,
    RigidTransform,
    matrix_to_quaternion_xyzw,
    quaternion_xyzw_to_matrix,
    validate_rotation_matrix,
)
from .verification import build_calibration_report

__all__ = [
    "CameraModelError",
    "GeometryError",
    "PinholeModel",
    "PixelTransform",
    "Polynomial8Model",
    "RigidTransform",
    "build_calibration_report",
    "matrix_to_quaternion_xyzw",
    "quaternion_xyzw_to_matrix",
    "validate_rotation_matrix",
]
