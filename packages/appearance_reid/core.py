"""OSNet crop, preprocessing, and feature validation primitives."""
from __future__ import annotations

import math
from typing import Any

import cv2
import numpy as np


class AppearanceError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def crop_bounds(values: list[float], width: int, height: int) -> dict[str, Any]:
    if len(values) != 4 or not all(math.isfinite(value) for value in values):
        raise AppearanceError("BBOX_INVALID", "Bounding box must contain four finite values.")
    x1, y1, x2, y2 = values
    if x2 <= x1 or y2 <= y1:
        raise AppearanceError("BBOX_INVALID", "Bounding box must have positive area.")
    raw = [math.floor(x1), math.floor(y1), math.ceil(x2), math.ceil(y2)]
    clipped = [max(0, raw[0]), max(0, raw[1]), min(width, raw[2]), min(height, raw[3])]
    if clipped[2] <= clipped[0] or clipped[3] <= clipped[1]:
        raise AppearanceError("CROP_EMPTY", "Rounded and clipped crop has no pixels.")
    return {
        "rounding_policy": "FLOOR_MIN_CEIL_MAX",
        "unclipped_xyxy": raw,
        "clipped_xyxy": clipped,
        "clipped": raw != clipped,
        "width": clipped[2] - clipped[0],
        "height": clipped[3] - clipped[1],
    }


def preprocess_rgb(crop: np.ndarray) -> np.ndarray:
    if crop.dtype != np.uint8 or crop.ndim != 3 or crop.shape[2] != 3 or crop.size == 0:
        raise AppearanceError("CROP_INVALID", "Crop must be non-empty RGB uint8 HxWx3.")
    resized = cv2.resize(crop, (128, 256), interpolation=cv2.INTER_LINEAR)
    tensor = resized.astype(np.float32) / np.float32(255.0)
    mean = np.asarray([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.asarray([0.229, 0.224, 0.225], dtype=np.float32)
    tensor = (tensor - mean) / std
    return np.ascontiguousarray(tensor.transpose(2, 0, 1)[None, ...])


def l2_normalize(values: np.ndarray, expected_dimension: int = 512) -> np.ndarray:
    vector = np.asarray(values, dtype=np.float32).reshape(-1)
    if vector.size != expected_dimension:
        raise AppearanceError("EMBEDDING_DIMENSION_INVALID", "Feature dimension differs from the approved model.")
    if not np.isfinite(vector).all():
        raise AppearanceError("EMBEDDING_NON_FINITE", "Feature contains NaN or Infinity.")
    norm = float(np.linalg.norm(vector))
    if not math.isfinite(norm) or norm <= 1e-12:
        raise AppearanceError("EMBEDDING_ZERO_NORM", "Feature has zero or invalid norm.")
    normalized = vector / np.float32(norm)
    if abs(float(np.linalg.norm(normalized)) - 1.0) > 1e-5:
        raise AppearanceError("EMBEDDING_NORMALIZATION_FAILED", "L2 normalization failed.")
    return normalized


def cosine_similarity(left: np.ndarray, right: np.ndarray) -> float:
    return float(np.dot(l2_normalize(left), l2_normalize(right)))
