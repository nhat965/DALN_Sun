from __future__ import annotations

import math

import numpy as np
import pytest

from packages.calibration.camera_models import (
    CameraModelError,
    PinholeModel,
    Polynomial8Model,
    camera_model_from_publisher_json,
    polynomial_lift_degree8,
)
from packages.calibration.geometry import (
    GeometryError,
    PixelTransform,
    RigidTransform,
    matrix_to_quaternion_xyzw,
    quaternion_xyzw_to_matrix,
    validate_rotation_matrix,
)


def assert_close(actual: np.ndarray, expected: np.ndarray, tolerance: float = 1e-12) -> None:
    assert np.allclose(actual, expected, atol=tolerance, rtol=0.0)


@pytest.mark.calibration_unit
def test_xyzw_quaternion_identity_axes_inverse_and_sign() -> None:
    identity = quaternion_xyzw_to_matrix([0, 0, 0, 1])
    assert_close(identity, np.eye(3))
    for axis, expected in (
        ([math.sqrt(0.5), 0, 0, math.sqrt(0.5)], [1, 0, 0]),
        ([0, math.sqrt(0.5), 0, math.sqrt(0.5)], [0, 1, 0]),
        ([0, 0, math.sqrt(0.5), math.sqrt(0.5)], [0, 0, 1]),
    ):
        matrix = quaternion_xyzw_to_matrix(axis)
        assert_close(matrix @ matrix.T, np.eye(3))
        assert_close(quaternion_xyzw_to_matrix(-np.asarray(axis)), matrix)
        recovered = matrix_to_quaternion_xyzw(matrix)
        assert_close(quaternion_xyzw_to_matrix(recovered), matrix)
        assert_close(matrix @ np.asarray(expected), np.asarray(expected))


@pytest.mark.calibration_unit
def test_invalid_quaternion_and_rotation_are_rejected() -> None:
    for value in ([0, 0, 0, 0], [0, 0, 0, 2], [0, 0, math.nan, 1], [1, 0, 0]):
        with pytest.raises(GeometryError):
            quaternion_xyzw_to_matrix(value)
    with pytest.raises(GeometryError, match="orthogonal"):
        validate_rotation_matrix([[1, 0, 0], [0, 2, 0], [0, 0, 1]])
    with pytest.raises(GeometryError, match="determinant"):
        validate_rotation_matrix(np.diag([1, 1, -1]))


@pytest.mark.calibration_unit
def test_rigid_transform_point_direction_inverse_and_composition() -> None:
    qz = [0, 0, math.sqrt(0.5), math.sqrt(0.5)]
    first = RigidTransform.from_quaternion_xyzw("a", "b", qz, [10, 20, 30])
    second = RigidTransform.from_quaternion_xyzw("b", "c", [0, 0, 0, 1], [1, 2, 3])
    assert_close(first.transform_point([1, 0, 0]), [10, 21, 30])
    assert_close(first.transform_direction([1, 0, 0]), [0, 1, 0])
    assert_close(first.inverse().transform_point(first.transform_point([2, 3, 4])), [2, 3, 4])
    composed = first.then(second)
    assert_close(composed.transform_point([2, 3, 4]), second.transform_point(first.transform_point([2, 3, 4])))
    with pytest.raises(GeometryError, match="compose"):
        second.then(first)


@pytest.mark.calibration_unit
def test_pixel_crop_resize_inverse_and_convention() -> None:
    crop = PixelTransform.crop("encoded", "right", 896, 0)
    resize = PixelTransform.resize_origin_scale("right", "native", 81 / 28, 81 / 28)
    chain = crop.then(resize)
    assert_close(chain.apply([896, 0]), [0, 0])
    assert_close(chain.apply([1344, 336]), [1296, 972])
    assert_close(chain.inverse().apply(chain.apply([1000, 200])), [1000, 200])


@pytest.mark.calibration_unit
def test_publisher_polynomial_lift_order_is_independent_literal_vector() -> None:
    lifted = polynomial_lift_degree8(2.0, 3.0)
    assert len(lifted) == 45
    assert_close(lifted[:9], np.asarray([256, 384, 576, 864, 1296, 1944, 2916, 4374, 6561]))
    assert_close(lifted[-6:], np.asarray([4, 6, 9, 2, 3, 1]))


def synthetic_polynomial() -> Polynomial8Model:
    coefficients = np.zeros((2, 45))
    coefficients[0, -3] = 1.0
    coefficients[1, -2] = 1.0
    return Polynomial8Model(
        sensor_id="synthetic-sensor",
        native_format=(100, 80),
        center=np.asarray([50.0, 40.0]),
        scale=0.01,
        coefficients=coefficients,
        calibration_hull=np.asarray([[1, 1], [99, 1], [99, 79], [1, 79]], dtype=float),
    )


@pytest.mark.calibration_synthetic
def test_synthetic_pinhole_and_polynomial_roundtrips() -> None:
    pinhole = PinholeModel(100, 120, 50, 40, 100, 80)
    pixel = np.asarray([60.0, 30.0])
    assert_close(pinhole.project(pinhole.unproject(pixel)), pixel)
    polynomial = synthetic_polynomial()
    for pixel in (np.asarray([50.0, 40.0]), np.asarray([20.0, 20.0]), np.asarray([80.0, 60.0])):
        recovered = polynomial.project(polynomial.unproject(pixel))
        assert_close(recovered, pixel, 1e-7)


@pytest.mark.calibration_synthetic
def test_model_domain_invalid_parameters_and_unsupported_model() -> None:
    model = synthetic_polynomial()
    with pytest.raises(CameraModelError) as outside:
        model.unproject([0, 0])
    assert outside.value.code == "PIXEL_OUTSIDE_CALIBRATED_DOMAIN"
    with pytest.raises(CameraModelError) as unsupported:
        camera_model_from_publisher_json({"model": "opencv-fisheye"})
    assert unsupported.value.code == "MODEL_UNSUPPORTED"
    payload = {
        "model": "polynomial<8>", "sensor-id": "bad", "format": [100, 80],
        "center": [50, 40], "scale": 1, "A": [[0], [0]],
        "calib-hull": [[0, 0], [1, 0], [0, 1]],
    }
    with pytest.raises(CameraModelError) as malformed:
        Polynomial8Model.from_publisher_json(payload)
    assert malformed.value.code == "COEFFICIENT_DIMENSIONS_INVALID"


# End of deterministic calibration fixtures.
