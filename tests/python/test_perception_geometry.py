from __future__ import annotations

import pytest

from packages.perception_geometry.adapter import AdapterError, bottom_center, map_track_record

pytestmark = pytest.mark.geometry_adapter_unit


def test_bottom_center_uses_exact_half_open_bbox_formula() -> None:
    assert bottom_center([2.0, 3.0, 8.0, 11.0]) == (5.0, 11.0)


@pytest.mark.parametrize("bbox", [[1, 1, 1, 2], [1, 1, 2, 1], [1, 2, float("nan"), 4]])
def test_bottom_center_rejects_invalid_boxes(bbox: list[float]) -> None:
    with pytest.raises(AdapterError, match="positive area|finite"):
        bottom_center(bbox)


def record(status: str = "OBSERVED", y2: float = 672.0) -> tuple[dict, dict]:
    frame = {"camera_id":"C","sensor_id":"sensor0","video_asset_id":"V","source_frame_index":1,"image":{"width":896,"height":672,"coordinate_space":"SENSOR_REGION_DISTORTED_PIXELS"}}
    scope = {"tracker_run_id":"R","dataset_id":"D","session_id":"S","camera_id":"C","sensor_id":"sensor0"}
    track = {"record_type":"LOCAL_TRACK_OBSERVATION","record_id":"T","dataset_scope":{"dataset_id":"D"},"frame":frame,"payload":{"observation_status":status,"local_track_id":"1","track_scope":scope}}
    if status == "OBSERVED": track["payload"]["detection_ref"] = "X"
    detection = {"record_type":"DETECTION","record_id":"X","dataset_scope":{"dataset_id":"D"},"frame":frame,"payload":{"bounding_box":{"format":"XYXY","edge_convention":"CONTINUOUS_HALF_OPEN","coordinate_space":"SENSOR_REGION_DISTORTED_PIXELS","image_width":896,"image_height":672,"clipping_policy":"CLIP_RECORDED","values":[10,20,30,y2]}}}
    return track, detection


def test_exact_bottom_boundary_is_invalid_and_not_clamped() -> None:
    track, detection = record()
    result = map_track_record(track, detection, {})
    assert result["outcome"] == "INVALID"
    assert result["source_pixel"] == [20.0, 672.0]
    assert "CLIPPED_BOUNDING_BOX" in result["quality_flags"]


def test_motion_prediction_is_ineligible_without_fake_position() -> None:
    track, _ = record("PREDICTED")
    result = map_track_record(track, None, {})
    assert result["localization_status"] == "MISSING_SPATIAL_EVIDENCE"
    assert "position" not in result


def test_observed_track_requires_exact_detection_reference() -> None:
    track, _ = record()
    with pytest.raises(AdapterError, match="exact canonical detection"):
        map_track_record(track, None, {})
