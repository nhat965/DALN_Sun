"""Reuse P0-08/P0-09 geometry for detection-supported local tracks."""

from __future__ import annotations

import math
import time
from typing import Any

from packages.calibration.verification import world_ray_from_encoded_pixel
from packages.spatial_localization.geometry import (
    OUTSIDE_CALIBRATED_DOMAIN,
    PlaneConstraint,
    Ray3D,
    intersect_ray_plane,
)


class AdapterError(ValueError):
    """Rejected perception-to-geometry input with a stable code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def bottom_center(values: list[float]) -> tuple[float, float]:
    """Return canonical continuous-half-open bbox bottom-center."""

    if len(values) != 4 or not all(math.isfinite(value) for value in values):
        raise AdapterError("INVALID_BOUNDING_BOX", "Bounding box must contain four finite values.")
    x1, y1, x2, y2 = values
    if x2 <= x1 or y2 <= y1:
        raise AdapterError("INVALID_BOUNDING_BOX", "Bounding box must have positive area.")
    return ((x1 + x2) / 2.0, y2)


def _same_frame(track: dict[str, Any], detection: dict[str, Any]) -> bool:
    left = track["frame"]
    right = detection["frame"]
    return all(
        left[field] == right[field]
        for field in ("camera_id", "sensor_id", "video_asset_id", "source_frame_index")
    )


def _plane(spatial_contract: dict[str, Any]) -> PlaneConstraint:
    value = spatial_contract["constraint"]
    return PlaneConstraint(
        normal=value["normal"],
        offset=value["offset"],
        frame=value["frame"],
        unit=value["unit"],
        constraint_id=value["constraint_id"],
        revision=value["revision"],
        provenance=value["provenance"],
        verified=value["verified"],
        valid_region_xy=tuple(value["valid_region_xy"]),
    )


def map_track_record(
    track: dict[str, Any],
    detection: dict[str, Any] | None,
    spatial_contract: dict[str, Any],
) -> dict[str, Any]:
    """Map one track record and retain an explicit outcome for every input."""

    extraction_started = time.perf_counter()
    if track.get("record_type") != "LOCAL_TRACK_OBSERVATION":
        raise AdapterError("TRACK_RECORD_TYPE_INVALID", "Expected a local-track observation.")
    payload = track["payload"]
    frame = track["frame"]
    if payload["observation_status"] != "OBSERVED":
        return {
            "track_ref": track["record_id"],
            "outcome": "INELIGIBLE",
            "localization_status": "MISSING_SPATIAL_EVIDENCE",
            "reason": "Motion-predicted local track has no actual image observation.",
            "frame": frame,
            "local_track_identity": {
                "local_track_id": payload["local_track_id"],
                "track_scope": payload["track_scope"],
            },
            "timing": {"observation_extraction_seconds": time.perf_counter() - extraction_started},
        }
    detection_ref = payload.get("detection_ref")
    if not detection_ref or detection is None or detection.get("record_id") != detection_ref:
        raise AdapterError(
            "DETECTION_REFERENCE_MISSING",
            "Observed track must resolve its exact canonical detection reference.",
        )
    if detection.get("record_type") != "DETECTION" or not _same_frame(track, detection):
        raise AdapterError("DETECTION_SCOPE_MISMATCH", "Detection and track frame scopes differ.")
    if detection.get("dataset_scope") != track.get("dataset_scope"):
        raise AdapterError("DETECTION_DATASET_MISMATCH", "Detection and track datasets differ.")
    bbox = detection["payload"]["bounding_box"]
    if bbox.get("format") != "XYXY" or bbox.get("edge_convention") != "CONTINUOUS_HALF_OPEN":
        raise AdapterError("BOUNDING_BOX_SEMANTICS_INVALID", "Canonical XYXY half-open bbox is required.")
    image = frame["image"]
    if bbox.get("coordinate_space") != "SENSOR_REGION_DISTORTED_PIXELS":
        raise AdapterError("COORDINATE_SPACE_MISMATCH", "Sensor-region distorted pixels are required.")
    if image.get("coordinate_space") != bbox["coordinate_space"]:
        raise AdapterError("COORDINATE_SPACE_MISMATCH", "Frame and bbox coordinate spaces differ.")
    if bbox.get("image_width") != image.get("width") or bbox.get("image_height") != image.get("height"):
        raise AdapterError("IMAGE_DIMENSIONS_MISMATCH", "Frame and bbox image dimensions differ.")
    if image.get("width") != 896 or image.get("height") != 672:
        raise AdapterError("IMAGE_DIMENSIONS_UNSUPPORTED", "P1-06 requires verified 896x672 sensor regions.")
    source_pixel = bottom_center(bbox["values"])
    quality_flags = [
        "DETECTION_SUPPORTED",
        "ORIGINAL_DETECTION_BBOX",
        "BOTTOM_CENTER_GROUND_CONTACT_PROXY",
        "UNVERIFIED_PHYSICAL_FLOOR",
    ]
    if bbox.get("clipping_policy") == "CLIP_RECORDED":
        quality_flags.append("CLIPPED_BOUNDING_BOX")
    extraction_seconds = time.perf_counter() - extraction_started
    if not (0.0 <= source_pixel[0] < 896.0 and 0.0 <= source_pixel[1] < 672.0):
        quality_flags.append("OBSERVATION_POINT_OUTSIDE_PIXEL_DOMAIN")
        return {
            "track_ref": track["record_id"],
            "detection_ref": detection_ref,
            "outcome": "INVALID",
            "localization_status": OUTSIDE_CALIBRATED_DOMAIN,
            "reason": "Bottom-center is outside the half-open sensor pixel domain.",
            "frame": frame,
            "source_pixel": list(source_pixel),
            "local_track_identity": {
                "local_track_id": payload["local_track_id"],
                "track_scope": payload["track_scope"],
            },
            "quality_flags": quality_flags,
            "timing": {"observation_extraction_seconds": extraction_seconds},
        }

    mapping_started = time.perf_counter()
    sensor_id = frame["sensor_id"]
    if sensor_id not in {"sensor0", "sensor1"}:
        raise AdapterError("UNKNOWN_SENSOR", "Only verified sensor0/sensor1 identities are supported.")
    encoded_pixel = [source_pixel[0] + (896.0 if sensor_id == "sensor1" else 0.0), source_pixel[1]]
    ray_value = world_ray_from_encoded_pixel(
        spatial_contract["calibration"], frame["camera_id"], encoded_pixel
    )
    expected_sensor_index = 0 if sensor_id == "sensor0" else 1
    if ray_value.get("sensor_index") != expected_sensor_index:
        raise AdapterError("CALIBRATION_SENSOR_MISMATCH", "Resolved calibration sensor differs from track sensor.")
    if ray_value["status"] != "VALID_RAY":
        quality_flags.append("OUTSIDE_CALIBRATED_DOMAIN")
        return {
            "track_ref": track["record_id"],
            "detection_ref": detection_ref,
            "outcome": "INVALID",
            "localization_status": ray_value["status"],
            "reason": "Observation point is outside the verified calibration domain.",
            "frame": frame,
            "source_pixel": list(source_pixel),
            "native_pixel": ray_value.get("native_pixel"),
            "local_track_identity": {
                "local_track_id": payload["local_track_id"],
                "track_scope": payload["track_scope"],
            },
            "quality_flags": quality_flags,
            "timing": {
                "observation_extraction_seconds": extraction_seconds,
                "geometry_seconds": time.perf_counter() - mapping_started,
            },
        }
    ray = Ray3D(
        origin=ray_value["origin_world"],
        direction=ray_value["direction_world"],
        frame=ray_value["world_frame"],
        unit=ray_value["world_unit"],
        provenance={
            "calibration_asset_sha256": ray_value["calibration_asset_sha256"],
            "transform_chain": ray_value["transform_chain"],
        },
    )
    result = intersect_ray_plane(ray, _plane(spatial_contract))
    if result.status == "OUTSIDE_VALID_REGION":
        quality_flags.append("OUTSIDE_LOCALIZATION_REGION")
    geometry_seconds = time.perf_counter() - mapping_started
    return {
        "track_ref": track["record_id"],
        "detection_ref": detection_ref,
        "outcome": "VALID" if result.valid else "INVALID",
        "localization_status": result.status,
        "reason": result.reason,
        "frame": frame,
        "source_pixel": list(source_pixel),
        "native_pixel": ray_value["native_pixel"],
        "world_ray": {
            "origin": ray_value["origin_world"],
            "direction": ray_value["direction_world"],
            "coordinate_frame": ray_value["world_frame"],
            "unit": ray_value["world_unit"],
        },
        "position": None if result.point is None else result.point.tolist(),
        "intersection_distance": result.distance,
        "local_track_identity": {
            "local_track_id": payload["local_track_id"],
            "track_scope": payload["track_scope"],
        },
        "quality_flags": quality_flags,
        "calibration_asset_sha256": ray_value["calibration_asset_sha256"],
        "timing": {
            "observation_extraction_seconds": extraction_seconds,
            "geometry_seconds": geometry_seconds,
        },
    }
