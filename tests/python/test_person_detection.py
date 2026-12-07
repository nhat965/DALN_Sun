from __future__ import annotations

import hashlib
from pathlib import Path

import numpy as np
import pytest

from packages.person_detection.core import (
    DetectionError,
    DetectorConfig,
    YoloXTinyDetector,
    build_detection_record,
    canonicalize_box,
    nms_continuous,
    person_detections_from_output,
    preprocess_sensor_rgb,
)

pytestmark = pytest.mark.detector_unit


def test_preprocess_matches_top_left_yolox_letterbox_and_bgr_order() -> None:
    image = np.full((2, 4, 3), [1, 2, 3], dtype=np.uint8)
    blob, metadata = preprocess_sensor_rgb(image, DetectorConfig())
    assert blob.shape == (1, 3, 416, 416)
    assert blob.dtype == np.float32
    assert blob[0, :, 0, 0].tolist() == [3.0, 2.0, 1.0]
    assert blob[0, :, 300, 0].tolist() == [114.0, 114.0, 114.0]
    assert metadata == {
        "scale": 104.0,
        "resized_width": 416,
        "resized_height": 208,
        "pad_left": 0,
        "pad_top": 0,
        "pad_right": 0,
        "pad_bottom": 208,
        "padding_value": 114,
        "source_width": 4,
        "source_height": 2,
        "source_channel_order": "RGB",
        "model_channel_order": "BGR",
        "normalization": "NONE_0_TO_255",
    }


def test_preprocess_rejects_wrong_type_shape_and_empty_images() -> None:
    with pytest.raises(DetectionError, match="RGB uint8"):
        preprocess_sensor_rgb(np.zeros((4, 4, 3), dtype=np.float32), DetectorConfig())
    with pytest.raises(DetectionError, match="RGB uint8"):
        preprocess_sensor_rgb(np.zeros((4, 4), dtype=np.uint8), DetectorConfig())
    with pytest.raises(DetectionError, match="positive"):
        preprocess_sensor_rgb(np.zeros((0, 4, 3), dtype=np.uint8), DetectorConfig())


@pytest.mark.parametrize(
    "values,expected_policy,expected_values",
    [
        ([1, 2, 8, 9], "REJECT", [1.0, 2.0, 8.0, 9.0]),
        ([-2, 2, 12, 11], "CLIP_RECORDED", [0.0, 2.0, 10.0, 10.0]),
    ],
)
def test_canonicalize_box_clips_and_records_provenance(
    values: list[float], expected_policy: str, expected_values: list[float]
) -> None:
    box = canonicalize_box(values, 10, 10)
    assert box is not None
    assert box["values"] == expected_values
    assert box["clipping_policy"] == expected_policy
    assert ("unclipped_values" in box) is (expected_policy == "CLIP_RECORDED")


def test_canonicalize_box_rejects_degenerate_and_nonfinite_values() -> None:
    assert canonicalize_box([10, 1, 12, 5], 10, 10) is None
    with pytest.raises(DetectionError, match="finite"):
        canonicalize_box([0, 0, np.nan, 2], 10, 10)
    with pytest.raises(DetectionError, match="positive"):
        canonicalize_box([0, 0, 1, 1], 0, 10)


def test_continuous_half_open_nms_keeps_highest_overlapping_box() -> None:
    boxes = np.asarray([[0, 0, 10, 10], [1, 1, 11, 11], [20, 20, 30, 30]], dtype=np.float32)
    scores = np.asarray([0.9, 0.8, 0.7], dtype=np.float32)
    assert nms_continuous(boxes, scores, 0.5) == [0, 2]


def raw_output() -> np.ndarray:
    return np.zeros((1, 3549, 85), dtype=np.float32)


def preprocessing() -> dict[str, object]:
    return {"scale": 1.0, "source_width": 416, "source_height": 416}


def test_person_output_filters_class_zero_and_maps_to_source_coordinates() -> None:
    output = raw_output()
    output[0, 0, :6] = [10, 10, np.log(10), np.log(20), 0.9, 0.8]
    detections = person_detections_from_output(output, preprocessing(), DetectorConfig())
    assert len(detections) == 1
    assert detections[0]["score"] == pytest.approx(0.72)
    assert detections[0]["bounding_box"]["values"] == pytest.approx([40, 0, 120, 160])


def test_empty_and_malformed_outputs_fail_closed() -> None:
    assert person_detections_from_output(raw_output(), preprocessing(), DetectorConfig()) == []
    with pytest.raises(DetectionError, match="85 fields"):
        person_detections_from_output(
            np.zeros((1, 3549, 84), dtype=np.float32), preprocessing(), DetectorConfig()
        )
    output = raw_output()
    output[0, 0, 4] = np.nan
    with pytest.raises(DetectionError, match="NaN"):
        person_detections_from_output(output, preprocessing(), DetectorConfig())
    output = raw_output()
    output[0, 0, 4:6] = [2, 1]
    with pytest.raises(DetectionError, match=r"\[0, 1\]"):
        person_detections_from_output(output, preprocessing(), DetectorConfig())


def test_detector_configuration_rejects_unsupported_values() -> None:
    with pytest.raises(DetectionError, match="416x416"):
        DetectorConfig(input_width=640).validate()
    with pytest.raises(DetectionError, match="Confidence"):
        DetectorConfig(confidence_threshold=0).validate()
    with pytest.raises(DetectionError, match="NMS"):
        DetectorConfig(nms_threshold=1).validate()
    with pytest.raises(DetectionError, match="Maximum"):
        DetectorConfig(maximum_detections=0).validate()


def test_detector_rechecks_model_digest_before_parsing(tmp_path: Path) -> None:
    model = tmp_path / "model.onnx"
    model.write_bytes(b"not an onnx model")
    wrong = hashlib.sha256(b"different").hexdigest()
    with pytest.raises(DetectionError) as caught:
        YoloXTinyDetector(str(model), wrong, DetectorConfig())
    assert caught.value.code == "MODEL_CHECKSUM_MISMATCH"


def test_detection_record_preserves_frame_identity_and_prediction_provenance() -> None:
    frame = {
        "camera_id": "C0001020_v1",
        "sensor_id": "sensor0",
        "video_asset_id": "video:C0001020_v1",
        "source_frame_index": 7,
        "frame_index_scope": "VIDEO_ASSET_ZERO_BASED",
        "sampling": {"method": "FIXED_STRIDE", "stride": 10},
        "image": {
            "width": 896,
            "height": 672,
            "coordinate_space": "SENSOR_REGION_DISTORTED_PIXELS",
        },
        "timestamp": {
            "status": "AVAILABLE",
            "source": "PRESENTATION_TIMESTAMP",
            "ticks": 7168,
            "timebase": {"numerator": 1, "denominator": 15360, "unit": "second"},
        },
        "synchronization_status": "UNVERIFIED",
    }
    model = {
        "adapter_source_revision": "6ddff4824372906469a7fae2dc3206c7aa4bbaee",
        "artifact_sha256": "a" * 64,
        "input": {"width": 416, "height": 416},
    }
    detection = {
        "score": 0.75,
        "bounding_box": canonicalize_box([10, 20, 30, 40], 896, 672),
    }
    record = build_detection_record(
        detection=detection,
        detection_index=0,
        frame=frame,
        dataset_scope={
            "dataset_id": "dataset",
            "dataset_revision": "1",
            "site_id": "site03",
            "scene_id": "scene",
            "session_id": "session",
        },
        preprocessing={
            "normalization": "NONE_0_TO_255",
            "scale": 1.0,
            "resized_width": 416,
            "resized_height": 312,
            "pad_left": 0,
            "pad_top": 0,
            "pad_right": 0,
            "pad_bottom": 104,
            "padding_value": 114,
        },
        model=model,
        experiment_id="experiment:p1-04:test",
    )
    assert record["data_mode"] == "PREDICTED"
    assert record["provenance"]["classification"] == "REAL"
    assert record["frame"] is frame
    assert record["payload"]["appearance_evidence"] == {"status": "NOT_APPLICABLE"}
    assert "track_id" not in str(record)
