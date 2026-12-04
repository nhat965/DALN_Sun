"""YOLOX-Tiny ONNX preprocessing, inference and canonical detection mapping."""

from __future__ import annotations

import hashlib
import math
import os
import stat
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

YOLOX_TINY_ONNX_SIZE = 20_219_662


class DetectionError(RuntimeError):
    """Fail-closed detector or output validation error."""

    def __init__(self, code: str, message: str, details: Any = None) -> None:
        super().__init__(message)
        self.code = code
        self.details = details


@dataclass(frozen=True)
class DetectorConfig:
    input_width: int = 416
    input_height: int = 416
    confidence_threshold: float = 0.3
    nms_threshold: float = 0.45
    maximum_detections: int = 300

    def validate(self) -> None:
        if self.input_width != 416 or self.input_height != 416:
            raise DetectionError(
                "MODEL_INPUT_UNSUPPORTED", "Approved YOLOX-Tiny artifact requires 416x416 input."
            )
        if not math.isfinite(self.confidence_threshold) or not 0 < self.confidence_threshold <= 1:
            raise DetectionError("CONFIDENCE_THRESHOLD_INVALID", "Confidence must be in (0, 1].")
        if not math.isfinite(self.nms_threshold) or not 0 < self.nms_threshold < 1:
            raise DetectionError("NMS_THRESHOLD_INVALID", "NMS threshold must be in (0, 1).")
        if not 1 <= self.maximum_detections <= 10_000:
            raise DetectionError(
                "DETECTION_LIMIT_INVALID", "Maximum detections must be between 1 and 10000."
            )


def preprocess_sensor_rgb(
    image_rgb: np.ndarray, config: DetectorConfig
) -> tuple[np.ndarray, dict[str, Any]]:
    """Match official YOLOX ONNX preprocessing, starting from iterator RGB pixels."""
    config.validate()
    if image_rgb.dtype != np.uint8 or image_rgb.ndim != 3 or image_rgb.shape[2] != 3:
        raise DetectionError("INPUT_IMAGE_INVALID", "Expected RGB uint8 HxWx3 sensor image.")
    height, width = image_rgb.shape[:2]
    if height < 1 or width < 1:
        raise DetectionError("INPUT_IMAGE_INVALID", "Image dimensions must be positive.")
    ratio = min(config.input_height / height, config.input_width / width)
    resized_width = int(width * ratio)
    resized_height = int(height * ratio)
    image_bgr = image_rgb[:, :, ::-1]
    resized = cv2.resize(
        image_bgr, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR
    ).astype(np.uint8)
    padded = np.full(
        (config.input_height, config.input_width, 3), 114, dtype=np.uint8
    )
    padded[:resized_height, :resized_width] = resized
    blob = np.ascontiguousarray(padded.transpose(2, 0, 1)[None], dtype=np.float32)
    return blob, {
        "scale": ratio,
        "resized_width": resized_width,
        "resized_height": resized_height,
        "pad_left": 0,
        "pad_top": 0,
        "pad_right": config.input_width - resized_width,
        "pad_bottom": config.input_height - resized_height,
        "padding_value": 114,
        "source_width": width,
        "source_height": height,
        "source_channel_order": "RGB",
        "model_channel_order": "BGR",
        "normalization": "NONE_0_TO_255",
    }


def decode_yolox_output(output: np.ndarray, input_shape: tuple[int, int]) -> np.ndarray:
    """Port of the official YOLOX demo_postprocess grid/stride transform."""
    if output.ndim == 3 and output.shape[0] == 1:
        predictions = output[0].copy()
    elif output.ndim == 2:
        predictions = output.copy()
    else:
        raise DetectionError("MODEL_OUTPUT_SHAPE_INVALID", f"Unexpected output shape {output.shape}.")
    if predictions.shape[1] != 85:
        raise DetectionError("MODEL_OUTPUT_SHAPE_INVALID", "YOLOX COCO output requires 85 fields.")
    grids: list[np.ndarray] = []
    expanded_strides: list[np.ndarray] = []
    input_height, input_width = input_shape
    for stride in (8, 16, 32):
        height_size = input_height // stride
        width_size = input_width // stride
        grid_x, grid_y = np.meshgrid(np.arange(width_size), np.arange(height_size))
        grid = np.stack((grid_x, grid_y), axis=2).reshape(-1, 2)
        grids.append(grid)
        expanded_strides.append(np.full((grid.shape[0], 1), stride))
    grid = np.concatenate(grids, axis=0)
    strides = np.concatenate(expanded_strides, axis=0)
    if predictions.shape[0] != grid.shape[0]:
        raise DetectionError(
            "MODEL_OUTPUT_SHAPE_INVALID",
            f"Expected {grid.shape[0]} candidates, received {predictions.shape[0]}.",
        )
    if not np.isfinite(predictions).all():
        raise DetectionError("MODEL_OUTPUT_NON_FINITE", "Model output contains NaN or infinity.")
    predictions[:, :2] = (predictions[:, :2] + grid) * strides
    predictions[:, 2:4] = np.exp(predictions[:, 2:4]) * strides
    if not np.isfinite(predictions).all():
        raise DetectionError("MODEL_OUTPUT_NON_FINITE", "Decoded output is non-finite.")
    return predictions


def canonicalize_box(
    values: np.ndarray | list[float], image_width: int, image_height: int
) -> dict[str, Any] | None:
    if image_width < 1 or image_height < 1:
        raise DetectionError("IMAGE_DIMENSIONS_INVALID", "Image dimensions must be positive.")
    raw = [float(item) for item in values]
    if len(raw) != 4 or not all(math.isfinite(item) for item in raw):
        raise DetectionError("BOUNDING_BOX_INVALID", "Bounding box must contain four finite values.")
    clipped = [
        min(max(raw[0], 0.0), float(image_width)),
        min(max(raw[1], 0.0), float(image_height)),
        min(max(raw[2], 0.0), float(image_width)),
        min(max(raw[3], 0.0), float(image_height)),
    ]
    if clipped[0] >= clipped[2] or clipped[1] >= clipped[3]:
        return None
    changed = any(abs(left - right) > 1e-9 for left, right in zip(raw, clipped, strict=True))
    result: dict[str, Any] = {
        "format": "XYXY",
        "coordinate_space": "SENSOR_REGION_DISTORTED_PIXELS",
        "edge_convention": "CONTINUOUS_HALF_OPEN",
        "values": clipped,
        "image_width": image_width,
        "image_height": image_height,
        "clipping_policy": "CLIP_RECORDED" if changed else "REJECT",
    }
    if changed:
        result["unclipped_values"] = raw
    return result


def nms_continuous(boxes: np.ndarray, scores: np.ndarray, threshold: float) -> list[int]:
    if boxes.size == 0:
        return []
    x1, y1, x2, y2 = boxes.T
    areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)
    order = np.argsort(scores)[::-1]
    keep: list[int] = []
    while order.size:
        index = int(order[0])
        keep.append(index)
        intersection_width = np.maximum(
            0.0, np.minimum(x2[index], x2[order[1:]]) - np.maximum(x1[index], x1[order[1:]])
        )
        intersection_height = np.maximum(
            0.0, np.minimum(y2[index], y2[order[1:]]) - np.maximum(y1[index], y1[order[1:]])
        )
        intersection = intersection_width * intersection_height
        denominator = areas[index] + areas[order[1:]] - intersection
        overlap = np.divide(
            intersection, denominator, out=np.zeros_like(intersection), where=denominator > 0
        )
        order = order[np.where(overlap <= threshold)[0] + 1]
    return keep


def person_detections_from_output(
    output: np.ndarray,
    preprocessing: dict[str, Any],
    config: DetectorConfig,
) -> list[dict[str, Any]]:
    predictions = decode_yolox_output(output, (config.input_height, config.input_width))
    scores = predictions[:, 4] * predictions[:, 5]
    if not np.isfinite(scores).all():
        raise DetectionError("CONFIDENCE_NON_FINITE", "Person confidence contains NaN or infinity.")
    if np.any(scores < 0) or np.any(scores > 1):
        raise DetectionError("CONFIDENCE_OUT_OF_RANGE", "Person confidence must be in [0, 1].")
    selected = np.where(scores >= config.confidence_threshold)[0]
    if selected.size == 0:
        return []
    centres = predictions[selected, :4]
    boxes = np.empty_like(centres)
    boxes[:, 0] = centres[:, 0] - centres[:, 2] / 2
    boxes[:, 1] = centres[:, 1] - centres[:, 3] / 2
    boxes[:, 2] = centres[:, 0] + centres[:, 2] / 2
    boxes[:, 3] = centres[:, 1] + centres[:, 3] / 2
    boxes /= float(preprocessing["scale"])
    candidates: list[tuple[dict[str, Any], float]] = []
    for box, score in zip(boxes, scores[selected], strict=True):
        canonical = canonicalize_box(
            box, int(preprocessing["source_width"]), int(preprocessing["source_height"])
        )
        if canonical is not None:
            candidates.append((canonical, float(score)))
    if not candidates:
        return []
    canonical_boxes = np.asarray([item[0]["values"] for item in candidates], dtype=np.float32)
    canonical_scores = np.asarray([item[1] for item in candidates], dtype=np.float32)
    kept = nms_continuous(canonical_boxes, canonical_scores, config.nms_threshold)
    return [
        {"bounding_box": candidates[index][0], "score": candidates[index][1]}
        for index in kept[: config.maximum_detections]
    ]


def _check_model_deadline(deadline: float | None) -> None:
    if deadline is not None and time.monotonic() >= deadline:
        raise DetectionError("PRODUCER_WALL_LIMIT", "PRODUCER_WALL_LIMIT")


def _verified_model_bytes(
    model_path: str, expected_sha256: str, *, deadline: float | None = None,
) -> bytes:
    _check_model_deadline(deadline)
    # Unbuffered I/O prevents read-ahead past the one-byte oversize probe.
    with Path(model_path).open("rb", buffering=0) as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise DetectionError("MODEL_FILE_INVALID", "Expected a regular ONNX file.")
        limit = YOLOX_TINY_ONNX_SIZE + 1
        model_bytes = stream.read(limit)
        _check_model_deadline(deadline)
        if len(model_bytes) == limit or (
            len(model_bytes) == YOLOX_TINY_ONNX_SIZE and stream.read(1)
        ):
            raise DetectionError("MODEL_SIZE_MISMATCH", "Model size differs from the approved ONNX.")
    # Preserve the legacy checksum error for callers passing a truncated,
    # wrong-digest artifact. A matching digest still requires the exact size.
    digest = hashlib.sha256(model_bytes).hexdigest()
    _check_model_deadline(deadline)
    if digest != expected_sha256:
        raise DetectionError("MODEL_CHECKSUM_MISMATCH", "Model SHA-256 verification failed.")
    if len(model_bytes) != YOLOX_TINY_ONNX_SIZE:
        raise DetectionError("MODEL_SIZE_MISMATCH", "Model size differs from the approved ONNX.")
    return model_bytes


class YoloXTinyDetector:
    """Local-only OpenCV DNN loader for one authorized ONNX model."""

    def __init__(
        self, model_path: str, expected_sha256: str, config: DetectorConfig
    ) -> None:
        config.validate()
        started = time.perf_counter()
        self._initialize(_verified_model_bytes(model_path, expected_sha256), config, started)

    @classmethod
    def from_model_file(
        cls, model_path: str, expected_sha256: str, config: DetectorConfig, *, deadline: float | None = None,
    ) -> YoloXTinyDetector:
        config.validate()
        started = time.perf_counter()
        model_bytes = _verified_model_bytes(model_path, expected_sha256, deadline=deadline)
        _check_model_deadline(deadline)
        detector = cls.__new__(cls)
        detector._initialize(model_bytes, config, started, deadline=deadline)
        return detector

    def _initialize(
        self, model_bytes: bytes, config: DetectorConfig, started: float, *, deadline: float | None = None,
    ) -> None:
        _check_model_deadline(deadline)
        try:
            self.net = cv2.dnn.readNetFromONNX(np.frombuffer(model_bytes, dtype=np.uint8))
        except cv2.error as error:
            raise DetectionError("MODEL_LOAD_FAILED", "OpenCV could not parse approved ONNX.") from error
        self.net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
        self.net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
        self.config = config
        self.load_seconds = time.perf_counter() - started
        _check_model_deadline(deadline)
        warmup_started = time.perf_counter()
        self.net.setInput(
            np.full(
                (1, 3, config.input_height, config.input_width), 114, dtype=np.float32
            )
        )
        _check_model_deadline(deadline)
        warmup_output = self.net.forward()
        decode_yolox_output(warmup_output, (config.input_height, config.input_width))
        self.warmup_seconds = time.perf_counter() - warmup_started

    def infer(self, image_rgb: np.ndarray) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        preprocess_started = time.perf_counter()
        blob, metadata = preprocess_sensor_rgb(image_rgb, self.config)
        preprocess_seconds = time.perf_counter() - preprocess_started
        inference_started = time.perf_counter()
        try:
            self.net.setInput(blob)
            output = self.net.forward()
        except cv2.error as error:
            raise DetectionError("INFERENCE_FAILED", "OpenCV DNN inference failed.") from error
        inference_seconds = time.perf_counter() - inference_started
        postprocess_started = time.perf_counter()
        detections = person_detections_from_output(output, metadata, self.config)
        postprocess_seconds = time.perf_counter() - postprocess_started
        return detections, {
            "preprocessing": metadata,
            "preprocess_seconds": preprocess_seconds,
            "inference_seconds": inference_seconds,
            "postprocess_seconds": postprocess_seconds,
        }


def build_detection_record(
    *, detection: dict[str, Any], detection_index: int, frame: dict[str, Any],
    dataset_scope: dict[str, Any], preprocessing: dict[str, Any], model: dict[str, Any],
    experiment_id: str,
) -> dict[str, Any]:
    camera_id = frame["camera_id"]
    sensor_id = frame["sensor_id"]
    frame_index = frame["source_frame_index"]
    box = detection["bounding_box"]
    return {
        "schema_version": "1.0.0",
        "record_type": "DETECTION",
        "record_id": (
            f"detection:yolox-tiny:{camera_id}:{sensor_id}:frame:{frame_index}:{detection_index}"
        ),
        "data_mode": "PREDICTED",
        "dataset_scope": dataset_scope,
        "frame": frame,
        "producer": {
            "producer_id": "model:yolox-tiny-0.1.1rc0-opencv-dnn",
            "kind": "MODEL",
            "revision_status": "KNOWN",
            "revision": model["adapter_source_revision"],
            "artifact_status": "VERIFIED",
            "artifact_sha256": model["artifact_sha256"],
            "license_status": "VERIFIED",
            "license_id": "Apache-2.0",
        },
        "provenance": {
            "classification": "REAL",
            "source_artifact_refs": [frame["video_asset_id"], "model:yolox-tiny-0.1.1rc0"],
            "experiment_ref": experiment_id,
        },
        "payload": {
            "class": {"class_id": 0, "name_status": "KNOWN", "class_name": "person"},
            "bounding_box": box,
            "detection_score": {"status": "AVAILABLE", "value": detection["score"]},
            "validity_status": "VALID",
            "preprocessing": {
                "model_input_width": model["input"]["width"],
                "model_input_height": model["input"]["height"],
                "input_coordinate_space": "SENSOR_REGION_DISTORTED_PIXELS",
                "output_coordinate_space": "SENSOR_REGION_DISTORTED_PIXELS",
                "steps": [
                    {
                        "operation": "OTHER",
                        "parameters": {
                            "operation_name": "RGB_TO_BGR",
                            "normalization": preprocessing["normalization"],
                        },
                    },
                    {
                        "operation": "LETTERBOX",
                        "parameters": {
                            key: preprocessing[key]
                            for key in (
                                "scale", "resized_width", "resized_height", "pad_left",
                                "pad_top", "pad_right", "pad_bottom", "padding_value",
                            )
                        },
                    },
                ],
                "inverse_mapping_status": "VERIFIED",
                "inverse_transform_ref": "transform:yolox-tiny-top-left-letterbox-inverse",
            },
            "appearance_evidence": {"status": "NOT_APPLICABLE"},
        },
    }
