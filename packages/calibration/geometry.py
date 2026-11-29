"""Generic coordinate and rigid-transform mathematics.

The transform naming convention is ``target_from_source``. Points receive
rotation and translation; direction vectors receive rotation only.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import ArrayLike, NDArray


class GeometryError(ValueError):
    """Structured geometry failure with a stable machine-readable code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def _finite_vector(value: ArrayLike, size: int, name: str) -> NDArray[np.float64]:
    result = np.asarray(value, dtype=np.float64)
    if result.shape != (size,):
        raise GeometryError("INVALID_DIMENSIONS", f"{name} must have shape ({size},).")
    if not np.all(np.isfinite(result)):
        raise GeometryError("NON_FINITE_VALUE", f"{name} must contain only finite values.")
    return result


def validate_rotation_matrix(value: ArrayLike, tolerance: float = 1e-9) -> NDArray[np.float64]:
    matrix = np.asarray(value, dtype=np.float64)
    if matrix.shape != (3, 3):
        raise GeometryError("INVALID_ROTATION_DIMENSIONS", "Rotation matrix must be 3x3.")
    if not np.all(np.isfinite(matrix)):
        raise GeometryError("NON_FINITE_ROTATION", "Rotation matrix must be finite.")
    if not np.allclose(matrix.T @ matrix, np.eye(3), atol=tolerance, rtol=0.0):
        raise GeometryError("ROTATION_NOT_ORTHOGONAL", "Rotation matrix is not orthogonal.")
    determinant = float(np.linalg.det(matrix))
    if abs(determinant - 1.0) > tolerance:
        raise GeometryError("ROTATION_DETERMINANT_INVALID", "Rotation determinant must be +1.")
    return matrix


def quaternion_xyzw_to_matrix(
    value: ArrayLike,
    *,
    normalization_tolerance: float = 1e-9,
    rejection_tolerance: float = 1e-6,
) -> NDArray[np.float64]:
    """Convert an active xyzw quaternion to a rotation matrix.

    Tiny floating-point drift is normalized only within ``rejection_tolerance``;
    larger errors are rejected rather than silently repaired.
    """

    quaternion = _finite_vector(value, 4, "quaternion")
    norm = float(np.linalg.norm(quaternion))
    if norm == 0.0:
        raise GeometryError("ZERO_QUATERNION", "Quaternion norm must be non-zero.")
    drift = abs(norm - 1.0)
    if drift > rejection_tolerance:
        raise GeometryError("QUATERNION_NORM_INVALID", f"Quaternion norm {norm} is not unit.")
    if drift > normalization_tolerance:
        quaternion = quaternion / norm
    x, y, z, w = quaternion
    matrix = np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ],
        dtype=np.float64,
    )
    return validate_rotation_matrix(matrix, tolerance=1e-8)


def matrix_to_quaternion_xyzw(value: ArrayLike) -> NDArray[np.float64]:
    """Convert a validated active rotation matrix to canonical xyzw form."""

    matrix = validate_rotation_matrix(value, tolerance=1e-8)
    trace = float(np.trace(matrix))
    if trace > 0.0:
        scale = np.sqrt(trace + 1.0) * 2.0
        quaternion = np.array(
            [
                (matrix[2, 1] - matrix[1, 2]) / scale,
                (matrix[0, 2] - matrix[2, 0]) / scale,
                (matrix[1, 0] - matrix[0, 1]) / scale,
                0.25 * scale,
            ]
        )
    else:
        index = int(np.argmax(np.diag(matrix)))
        if index == 0:
            scale = np.sqrt(1.0 + matrix[0, 0] - matrix[1, 1] - matrix[2, 2]) * 2.0
            quaternion = np.array([0.25 * scale, (matrix[0, 1] + matrix[1, 0]) / scale, (matrix[0, 2] + matrix[2, 0]) / scale, (matrix[2, 1] - matrix[1, 2]) / scale])
        elif index == 1:
            scale = np.sqrt(1.0 + matrix[1, 1] - matrix[0, 0] - matrix[2, 2]) * 2.0
            quaternion = np.array([(matrix[0, 1] + matrix[1, 0]) / scale, 0.25 * scale, (matrix[1, 2] + matrix[2, 1]) / scale, (matrix[0, 2] - matrix[2, 0]) / scale])
        else:
            scale = np.sqrt(1.0 + matrix[2, 2] - matrix[0, 0] - matrix[1, 1]) * 2.0
            quaternion = np.array([(matrix[0, 2] + matrix[2, 0]) / scale, (matrix[1, 2] + matrix[2, 1]) / scale, 0.25 * scale, (matrix[1, 0] - matrix[0, 1]) / scale])
    quaternion /= np.linalg.norm(quaternion)
    if quaternion[3] < 0:
        quaternion *= -1
    return quaternion


@dataclass(frozen=True)
class RigidTransform:
    """A scale-free ``target_from_source`` rigid transformation."""

    source_frame: str
    target_frame: str
    rotation: NDArray[np.float64]
    translation: NDArray[np.float64]
    length_unit: str = "metre"

    def __post_init__(self) -> None:
        if not self.source_frame or not self.target_frame:
            raise GeometryError("FRAME_ID_MISSING", "Source and target frames are required.")
        object.__setattr__(self, "rotation", validate_rotation_matrix(self.rotation, 1e-8))
        object.__setattr__(self, "translation", _finite_vector(self.translation, 3, "translation"))
        if not self.length_unit:
            raise GeometryError("LENGTH_UNIT_MISSING", "Length unit is required.")

    @classmethod
    def from_quaternion_xyzw(
        cls,
        source_frame: str,
        target_frame: str,
        quaternion: ArrayLike,
        translation: ArrayLike,
        length_unit: str = "metre",
    ) -> RigidTransform:
        return cls(source_frame, target_frame, quaternion_xyzw_to_matrix(quaternion), _finite_vector(translation, 3, "translation"), length_unit)

    def transform_point(self, point: ArrayLike) -> NDArray[np.float64]:
        return self.rotation @ _finite_vector(point, 3, "point") + self.translation

    def transform_direction(self, direction: ArrayLike) -> NDArray[np.float64]:
        return self.rotation @ _finite_vector(direction, 3, "direction")

    def inverse(self) -> RigidTransform:
        rotation = self.rotation.T
        return RigidTransform(self.target_frame, self.source_frame, rotation, -(rotation @ self.translation), self.length_unit)

    def then(self, following: RigidTransform) -> RigidTransform:
        """Apply this transform, then ``following``."""

        if self.target_frame != following.source_frame:
            raise GeometryError("TRANSFORM_FRAME_MISMATCH", f"Cannot compose {self.target_frame!r} with {following.source_frame!r}.")
        if self.length_unit != following.length_unit:
            raise GeometryError("TRANSFORM_UNIT_MISMATCH", "Transform length units differ.")
        return RigidTransform(self.source_frame, following.target_frame, following.rotation @ self.rotation, following.rotation @ self.translation + following.translation, self.length_unit)

    def homogeneous_matrix(self) -> NDArray[np.float64]:
        matrix = np.eye(4, dtype=np.float64)
        matrix[:3, :3] = self.rotation
        matrix[:3, 3] = self.translation
        return matrix


@dataclass(frozen=True)
class PixelTransform:
    """A 2D affine transform using publisher continuous pixel coordinates."""

    source_frame: str
    target_frame: str
    matrix: NDArray[np.float64]
    pixel_convention: str = "continuous-coordinate-origin-scaling"

    def __post_init__(self) -> None:
        matrix = np.asarray(self.matrix, dtype=np.float64)
        if matrix.shape != (3, 3) or not np.all(np.isfinite(matrix)):
            raise GeometryError("PIXEL_TRANSFORM_INVALID", "Pixel transform must be finite 3x3.")
        if not np.allclose(matrix[2], [0.0, 0.0, 1.0], atol=1e-12, rtol=0.0):
            raise GeometryError("PIXEL_TRANSFORM_NOT_AFFINE", "Pixel transform must be affine.")
        if abs(float(np.linalg.det(matrix[:2, :2]))) < 1e-15:
            raise GeometryError("PIXEL_TRANSFORM_SINGULAR", "Pixel transform must be invertible.")
        object.__setattr__(self, "matrix", matrix)

    @classmethod
    def crop(cls, source_frame: str, target_frame: str, left: float, top: float) -> PixelTransform:
        return cls(source_frame, target_frame, np.array([[1, 0, -left], [0, 1, -top], [0, 0, 1]], dtype=float))

    @classmethod
    def resize_origin_scale(cls, source_frame: str, target_frame: str, scale_x: float, scale_y: float) -> PixelTransform:
        if scale_x <= 0 or scale_y <= 0:
            raise GeometryError("PIXEL_SCALE_INVALID", "Pixel scales must be positive.")
        return cls(source_frame, target_frame, np.diag([scale_x, scale_y, 1.0]))

    def apply(self, pixel: ArrayLike) -> NDArray[np.float64]:
        value = _finite_vector(pixel, 2, "pixel")
        return (self.matrix @ np.array([value[0], value[1], 1.0]))[:2]

    def inverse(self) -> PixelTransform:
        return PixelTransform(self.target_frame, self.source_frame, np.linalg.inv(self.matrix), self.pixel_convention)

    def then(self, following: PixelTransform) -> PixelTransform:
        if self.target_frame != following.source_frame:
            raise GeometryError("PIXEL_FRAME_MISMATCH", "Pixel transform frames do not compose.")
        if self.pixel_convention != following.pixel_convention:
            raise GeometryError("PIXEL_CONVENTION_MISMATCH", "Pixel conventions differ.")
        return PixelTransform(self.source_frame, following.target_frame, following.matrix @ self.matrix, self.pixel_convention)
