"""Generic camera models and the source-verified Perceive polynomial<8> adapter."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

import numpy as np
from numpy.typing import ArrayLike, NDArray


class CameraModelError(ValueError):
    """Camera operation failure with a stable machine-readable code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class CameraModel(Protocol):
    model_id: str

    def validate_parameters(self) -> None: ...
    def project(self, point_camera: ArrayLike) -> NDArray[np.float64]: ...
    def unproject(self, pixel_native: ArrayLike) -> NDArray[np.float64]: ...
    def is_pixel_in_domain(self, pixel_native: ArrayLike) -> bool: ...


def _vector(value: ArrayLike, size: int, label: str) -> NDArray[np.float64]:
    result = np.asarray(value, dtype=np.float64)
    if result.shape != (size,):
        raise CameraModelError("INVALID_DIMENSIONS", f"{label} must have shape ({size},).")
    if not np.all(np.isfinite(result)):
        raise CameraModelError("NON_FINITE_VALUE", f"{label} must be finite.")
    return result


def _point_in_polygon(point: NDArray[np.float64], polygon: NDArray[np.float64]) -> bool:
    x, y = point
    inside = False
    previous = polygon[-1]
    for current in polygon:
        x1, y1 = previous
        x2, y2 = current
        if ((y1 > y) != (y2 > y)) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
        previous = current
    return inside


@dataclass(frozen=True)
class PinholeModel:
    """Synthetic/reference pinhole model; never a fallback for real fisheye assets."""

    fx: float
    fy: float
    cx: float
    cy: float
    width: int
    height: int
    model_id: str = "synthetic-pinhole"

    def validate_parameters(self) -> None:
        values = np.asarray([self.fx, self.fy, self.cx, self.cy], dtype=float)
        if not np.all(np.isfinite(values)) or self.fx <= 0 or self.fy <= 0:
            raise CameraModelError("PINHOLE_PARAMETERS_INVALID", "Pinhole parameters are invalid.")
        if self.width <= 0 or self.height <= 0:
            raise CameraModelError("NATIVE_RESOLUTION_INVALID", "Image dimensions must be positive.")

    def is_pixel_in_domain(self, pixel_native: ArrayLike) -> bool:
        pixel = _vector(pixel_native, 2, "pixel")
        return 0 <= pixel[0] < self.width and 0 <= pixel[1] < self.height

    def unproject(self, pixel_native: ArrayLike) -> NDArray[np.float64]:
        self.validate_parameters()
        pixel = _vector(pixel_native, 2, "pixel")
        if not self.is_pixel_in_domain(pixel):
            raise CameraModelError("PIXEL_OUTSIDE_DOMAIN", "Pixel is outside the image domain.")
        ray = np.array([(pixel[0] - self.cx) / self.fx, (pixel[1] - self.cy) / self.fy, 1.0])
        return ray / np.linalg.norm(ray)

    def project(self, point_camera: ArrayLike) -> NDArray[np.float64]:
        self.validate_parameters()
        point = _vector(point_camera, 3, "camera point")
        if point[2] <= 0:
            raise CameraModelError("POINT_BEHIND_CAMERA", "Pinhole projection requires z > 0.")
        pixel = np.array([self.fx * point[0] / point[2] + self.cx, self.fy * point[1] / point[2] + self.cy])
        if not self.is_pixel_in_domain(pixel):
            raise CameraModelError("PROJECTED_PIXEL_OUTSIDE_DOMAIN", "Projected pixel is outside the image.")
        return pixel


def polynomial_lift_degree8(x: float, y: float) -> NDArray[np.float64]:
    """Publisher coefficient order: descending degree, x^n through y^n."""

    return np.asarray(
        [
            x ** (degree - y_power) * y**y_power
            for degree in range(8, -1, -1)
            for y_power in range(degree + 1)
        ],
        dtype=np.float64,
    )


@dataclass(frozen=True)
class Polynomial8Model:
    """Perceive ``polynomial<8>`` distorted-pixel to ideal-ray model.

    This is a clean-room translation of the publisher's Apache-2.0
    ``PolynomialModel<8>::undistort`` and ``calibration::lift<8>`` functions.
    Projection numerically inverts that verified mapping inside ``calib-hull``.
    """

    sensor_id: str
    native_format: tuple[int, int]
    center: NDArray[np.float64]
    scale: float
    coefficients: NDArray[np.float64]
    calibration_hull: NDArray[np.float64]
    model_id: str = "polynomial<8>"

    def __post_init__(self) -> None:
        object.__setattr__(self, "center", np.asarray(self.center, dtype=np.float64))
        object.__setattr__(self, "coefficients", np.asarray(self.coefficients, dtype=np.float64))
        object.__setattr__(self, "calibration_hull", np.asarray(self.calibration_hull, dtype=np.float64))
        self.validate_parameters()

    @classmethod
    def from_publisher_json(cls, value: dict[str, object]) -> Polynomial8Model:
        if value.get("model") != "polynomial<8>":
            raise CameraModelError("MODEL_UNSUPPORTED", f"Unsupported camera model {value.get('model')!r}.")
        return cls(
            sensor_id=str(value.get("sensor-id", "")),
            native_format=tuple(value.get("format", ())),  # type: ignore[arg-type]
            center=np.asarray(value.get("center"), dtype=np.float64),
            scale=float(value.get("scale", np.nan)),
            coefficients=np.asarray(value.get("A"), dtype=np.float64),
            calibration_hull=np.asarray(value.get("calib-hull"), dtype=np.float64),
        )

    def validate_parameters(self) -> None:
        if not self.sensor_id:
            raise CameraModelError("SENSOR_ID_MISSING", "Sensor ID is required.")
        if len(self.native_format) != 2 or any(not isinstance(v, int) or v <= 0 for v in self.native_format):
            raise CameraModelError("NATIVE_RESOLUTION_INVALID", "Native format must contain two positive integers.")
        if self.center.shape != (2,) or not np.all(np.isfinite(self.center)):
            raise CameraModelError("MODEL_CENTER_INVALID", "Polynomial center must be finite shape (2,).")
        if not np.isfinite(self.scale) or self.scale <= 0:
            raise CameraModelError("MODEL_SCALE_INVALID", "Polynomial scale must be positive and finite.")
        if self.coefficients.shape != (2, 45) or not np.all(np.isfinite(self.coefficients)):
            raise CameraModelError("COEFFICIENT_DIMENSIONS_INVALID", "Polynomial A must be finite shape (2, 45).")
        if self.calibration_hull.ndim != 2 or self.calibration_hull.shape[1:] != (2,) or len(self.calibration_hull) < 3:
            raise CameraModelError("CALIBRATION_HULL_INVALID", "Calibration hull must contain at least three 2D points.")
        if not np.all(np.isfinite(self.calibration_hull)) or len(self.calibration_hull) > 10_000:
            raise CameraModelError("CALIBRATION_HULL_INVALID", "Calibration hull is non-finite or excessive.")

    def is_pixel_in_domain(self, pixel_native: ArrayLike) -> bool:
        try:
            pixel = _vector(pixel_native, 2, "pixel")
        except CameraModelError:
            return False
        width, height = self.native_format
        return 0 <= pixel[0] < width and 0 <= pixel[1] < height and _point_in_polygon(pixel, self.calibration_hull)

    def _ideal_xy(self, pixel: NDArray[np.float64]) -> NDArray[np.float64]:
        conditioned = (pixel - self.center) * self.scale
        return self.coefficients @ polynomial_lift_degree8(float(conditioned[0]), float(conditioned[1]))

    def unproject(self, pixel_native: ArrayLike) -> NDArray[np.float64]:
        pixel = _vector(pixel_native, 2, "pixel")
        if not self.is_pixel_in_domain(pixel):
            raise CameraModelError("PIXEL_OUTSIDE_CALIBRATED_DOMAIN", "Pixel is outside calib-hull.")
        ideal = self._ideal_xy(pixel)
        ray = np.array([ideal[0], ideal[1], 1.0], dtype=np.float64)
        if not np.all(np.isfinite(ray)):
            raise CameraModelError("UNPROJECTION_NON_FINITE", "Unprojection produced non-finite values.")
        return ray / np.linalg.norm(ray)

    def project(
        self,
        point_camera: ArrayLike,
        *,
        tolerance_pixels: float = 1e-7,
        max_iterations: int = 50,
    ) -> NDArray[np.float64]:
        point = _vector(point_camera, 3, "camera point")
        if point[2] <= 0:
            raise CameraModelError("RAY_OUTSIDE_MODEL_DOMAIN", "Polynomial model requires z > 0.")
        target = point[:2] / point[2]
        linear = self.coefficients[:, -3:-1] * self.scale
        try:
            pixel = self.center + np.linalg.solve(linear, target - self.coefficients[:, -1])
        except np.linalg.LinAlgError as error:
            raise CameraModelError("PROJECTION_INITIALIZATION_FAILED", "Linear model is singular.") from error

        for _ in range(max_iterations):
            residual = self._ideal_xy(pixel) - target
            if float(np.linalg.norm(residual)) < 1e-12:
                if not self.is_pixel_in_domain(pixel):
                    raise CameraModelError("RAY_OUTSIDE_CALIBRATED_DOMAIN", "Solution lies outside calib-hull.")
                return pixel
            step = 1e-3
            jacobian = np.column_stack(
                [
                    (self._ideal_xy(pixel + [step, 0]) - self._ideal_xy(pixel - [step, 0])) / (2 * step),
                    (self._ideal_xy(pixel + [0, step]) - self._ideal_xy(pixel - [0, step])) / (2 * step),
                ]
            )
            try:
                delta = np.linalg.solve(jacobian, residual)
            except np.linalg.LinAlgError as error:
                raise CameraModelError("PROJECTION_SOLVER_SINGULAR", "Projection Jacobian is singular.") from error
            pixel = pixel - delta
            if not np.all(np.isfinite(pixel)):
                raise CameraModelError("PROJECTION_NON_FINITE", "Projection solver became non-finite.")
            if float(np.linalg.norm(delta)) < tolerance_pixels:
                break
        if self.is_pixel_in_domain(pixel) and float(np.linalg.norm(self._ideal_xy(pixel) - target)) < 1e-10:
            return pixel
        raise CameraModelError("PROJECTION_DID_NOT_CONVERGE", "Polynomial inverse did not converge in-domain.")


CAMERA_MODEL_REGISTRY = {"polynomial<8>": Polynomial8Model.from_publisher_json}


def camera_model_from_publisher_json(value: dict[str, object]) -> CameraModel:
    factory = CAMERA_MODEL_REGISTRY.get(str(value.get("model")))
    if factory is None:
        raise CameraModelError("MODEL_UNSUPPORTED", f"Unsupported model {value.get('model')!r}.")
    return factory(value)
