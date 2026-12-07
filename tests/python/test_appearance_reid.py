from __future__ import annotations

import numpy as np
import pytest

from packages.appearance_reid.core import (
    AppearanceError,
    cosine_similarity,
    crop_bounds,
    l2_normalize,
    preprocess_rgb,
)
from packages.appearance_reid.worker import _validate_track

pytestmark = pytest.mark.appearance_reid_unit


def test_crop_rounding_and_clipping_are_explicit() -> None:
    result = crop_bounds([-0.2, 2.2, 10.1, 20.8], 100, 50)
    assert result == {
        "rounding_policy": "FLOOR_MIN_CEIL_MAX",
        "unclipped_xyxy": [-1, 2, 11, 21],
        "clipped_xyxy": [0, 2, 11, 21],
        "clipped": True,
        "width": 11,
        "height": 19,
    }


@pytest.mark.parametrize("bbox", [[1, 1, 1, 2], [2, 2, 1, 3], [0, 0, float("nan"), 4]])
def test_invalid_boxes_fail_closed(bbox: list[float]) -> None:
    with pytest.raises(AppearanceError):
        crop_bounds(bbox, 100, 100)


def test_preprocessing_preserves_rgb_order_and_verified_shape() -> None:
    crop = np.zeros((2, 2, 3), dtype=np.uint8)
    crop[..., 0] = 255
    tensor = preprocess_rgb(crop)
    assert tensor.shape == (1, 3, 256, 128)
    assert tensor.dtype == np.float32
    assert tensor[0, 0, 0, 0] == pytest.approx((1.0 - 0.485) / 0.229, abs=1e-6)
    assert tensor[0, 2, 0, 0] == pytest.approx((0.0 - 0.406) / 0.225, abs=1e-6)


def test_l2_normalization_and_cosine_are_correct() -> None:
    vector = np.zeros(512, dtype=np.float32)
    vector[:2] = [3, 4]
    normalized = l2_normalize(vector)
    assert normalized[:2].tolist() == pytest.approx([0.6, 0.8])
    assert np.linalg.norm(normalized) == pytest.approx(1.0)
    assert cosine_similarity(normalized, normalized) == pytest.approx(1.0)


@pytest.mark.parametrize(
    ("vector", "code"),
    [
        (np.zeros(512), "EMBEDDING_ZERO_NORM"),
        (np.full(512, np.nan), "EMBEDDING_NON_FINITE"),
        (np.ones(511), "EMBEDDING_DIMENSION_INVALID"),
    ],
)
def test_invalid_feature_vectors_are_rejected(vector: np.ndarray, code: str) -> None:
    with pytest.raises(AppearanceError) as captured:
        l2_normalize(vector)
    assert captured.value.code == code


def _records(status: str = "OBSERVED") -> tuple[dict, dict]:
    frame = {"camera_id": "C", "sensor_id": "sensor0", "source_frame_index": 1, "video_asset_id": "V"}
    track = {"record_id": "T", "frame": frame, "payload": {"observation_status": status}}
    detection = {"record_id": "D", "frame": frame, "payload": {"bounding_box": {"format": "XYXY", "edge_convention": "CONTINUOUS_HALF_OPEN", "coordinate_space": "SENSOR_REGION_DISTORTED_PIXELS"}}}
    if status == "OBSERVED":
        track["payload"]["detection_ref"] = "D"
    return track, detection


def test_motion_prediction_is_ineligible_without_embedding() -> None:
    track, detection = _records("PREDICTED")
    assert _validate_track(track, detection) == "MOTION_PREDICTED_NO_IMAGE_EVIDENCE"


def test_detection_frame_mismatch_is_rejected() -> None:
    track, detection = _records()
    detection["frame"] = {**detection["frame"], "camera_id": "OTHER"}
    with pytest.raises(AppearanceError, match="frames differ"):
        _validate_track(track, detection)
