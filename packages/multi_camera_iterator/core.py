"""Streaming, metadata-aligned iteration over already-authorized video assets.

Alignment by source frame index is deterministic metadata alignment only.  It is
never evidence that cameras observed the same physical instant.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from packages.video_decoding.core import RawVideoDecoder, extract_stereo_regions


class IteratorContractError(ValueError):
    """Invalid iterator request or inconsistent authorized metadata."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class FrameSelection:
    start: int = 0
    end_exclusive: int | None = None
    stride: int = 1

    def validate(self, maximum_groups: int = 10_000) -> None:
        if self.start < 0 or self.stride < 1:
            raise IteratorContractError("FRAME_SELECTION_INVALID", "start must be non-negative and stride positive")
        if self.end_exclusive is not None and self.end_exclusive <= self.start:
            raise IteratorContractError("FRAME_RANGE_INVALID", "end_exclusive must be greater than start")
        if self.end_exclusive is None:
            raise IteratorContractError("FRAME_RANGE_REQUIRED", "a bounded end_exclusive is required")
        count = (self.end_exclusive - self.start + self.stride - 1) // self.stride
        if count > maximum_groups:
            raise IteratorContractError("FRAME_GROUP_LIMIT", f"request exceeds {maximum_groups} groups")


def _timestamp(timing: dict[str, Any], duplicate_ticks: set[int]) -> tuple[dict[str, Any], str]:
    raw = timing.get("pts")
    source = "PRESENTATION_TIMESTAMP"
    if raw in (None, "", "N/A"):
        raw = timing.get("best_effort_timestamp")
        source = "CONTAINER_TIMESTAMP"
    if raw in (None, "", "N/A"):
        return {"status": "MISSING", "source": "UNKNOWN"}, "METADATA_INDEX_ONLY"
    ticks = int(raw)
    numerator, denominator = (int(item) for item in timing["time_base"].split("/"))
    value = {
        "status": "AVAILABLE", "source": source, "ticks": ticks,
        "timebase": {"numerator": numerator, "denominator": denominator, "unit": "second"},
    }
    return value, "AMBIGUOUS" if ticks in duplicate_ticks else "ALIGNED"


def duplicate_timestamps(timings: Sequence[dict[str, Any]]) -> set[int]:
    values: list[int] = []
    for item in timings:
        raw = item.get("pts")
        if raw in (None, "", "N/A"):
            raw = item.get("best_effort_timestamp")
        if raw not in (None, "", "N/A"):
            values.append(int(raw))
    return {value for value in values if values.count(value) > 1}


def frame_identity(
    camera: dict[str, Any], sensor_id: str, source_index: int, width: int, height: int,
    timing: dict[str, Any], duplicate_ticks: set[int], stride: int,
) -> tuple[dict[str, Any], str]:
    timestamp, alignment_status = _timestamp(timing, duplicate_ticks)
    return {
        "camera_id": camera["camera_id"], "sensor_id": sensor_id,
        "video_asset_id": camera["source_asset_id"], "source_frame_index": source_index,
        "derived_frame_index": source_index, "frame_index_scope": "VIDEO_ASSET_ZERO_BASED",
        "sampling": {"method": "ALL_FRAMES" if stride == 1 else "FIXED_STRIDE", **({} if stride == 1 else {"stride": stride})},
        "image": {"width": width, "height": height, "coordinate_space": "SENSOR_REGION_DISTORTED_PIXELS"},
        "timestamp": timestamp, "synchronization_status": "UNVERIFIED",
    }, alignment_status


def make_missing(camera: dict[str, Any], sensor_id: str, source_index: int, reason: str) -> dict[str, Any]:
    return {
        "camera_id": camera["camera_id"], "sensor_id": sensor_id,
        "observation_status": "MISSING", "alignment_status": "MISSING",
        "requested_source_frame_index": source_index, "reason": reason,
        "synchronization_status": "UNVERIFIED",
    }


def build_group(
    *, dataset: dict[str, Any], group_index: int, source_index: int,
    camera_observations: list[dict[str, Any]],
) -> dict[str, Any]:
    observations = sorted(camera_observations, key=lambda item: (item["camera_id"], item["sensor_id"]))
    return {
        "alignment_group_id": f"{dataset['dataset_id']}:{dataset['session_id']}:frame:{source_index}",
        "alignment_group_index": group_index,
        "dataset_scope": {key: dataset[key] for key in ("dataset_id", "dataset_revision", "site_id", "scene_id", "session_id") if key in dataset},
        "requested_alignment_reference": {"kind": "SOURCE_FRAME_INDEX", "value": source_index},
        "alignment_method": "SOURCE_FRAME_INDEX_METADATA_ALIGNMENT",
        "physical_synchronization": "UNVERIFIED", "observations": observations,
    }


def iterate_decoded_groups(
    *, contract: dict[str, Any], timings_by_camera: dict[str, list[dict[str, Any]]],
    dimensions_by_camera: dict[str, tuple[int, int]], selection: FrameSelection,
    camera_ids: set[str] | None = None, sensor_ids: set[str] | None = None,
    decoder_factory: Callable[..., Iterator[bytes]] = RawVideoDecoder,
) -> Iterator[dict[str, Any]]:
    """Yield bounded frame groups and close every decoder after cancellation/failure."""
    selection.validate()
    known_cameras = {item["camera_id"] for item in contract["cameras"]}
    selected = camera_ids or known_cameras
    if not selected or not selected <= known_cameras:
        raise IteratorContractError("CAMERA_ID_INVALID", "camera selection contains an unknown or empty identity")
    chosen_sensors = sensor_ids or {"sensor0", "sensor1"}
    if not chosen_sensors or not chosen_sensors <= {"sensor0", "sensor1"}:
        raise IteratorContractError("SENSOR_ID_INVALID", "sensor selection contains an unknown or empty identity")
    cameras = sorted((item for item in contract["cameras"] if item["camera_id"] in selected), key=lambda item: item["camera_id"])
    decoders: dict[str, Iterator[bytes]] = {}
    consumed = {item["camera_id"]: -1 for item in cameras}
    exhausted: set[str] = set()
    try:
        for camera in cameras:
            width, height = dimensions_by_camera[camera["camera_id"]]
            decoders[camera["camera_id"]] = decoder_factory(
                ffmpeg_path=contract["toolchain"]["ffmpeg_path"], asset_path=camera["canonical_asset_path"],
                stream_ordinal=camera["stream_ordinal"], width=width, height=height,
                timeout_seconds=contract["configuration"]["timeout_seconds_per_asset"],
            )
        for group_index, source_index in enumerate(range(selection.start, selection.end_exclusive or 0, selection.stride)):
            observations: list[dict[str, Any]] = []
            for camera in cameras:
                camera_id = camera["camera_id"]
                raw: bytes | None = None
                while consumed[camera_id] < source_index and camera_id not in exhausted:
                    try:
                        raw = next(decoders[camera_id])
                        consumed[camera_id] += 1
                    except StopIteration:
                        exhausted.add(camera_id)
                if camera_id in exhausted or raw is None:
                    observations.extend(make_missing(camera, sensor_id, source_index, "EARLY_EOF") for sensor_id in sorted(chosen_sensors))
                    continue
                width, height = dimensions_by_camera[camera_id]
                frame = np.frombuffer(raw, dtype=np.uint8).reshape((height, width, 3))
                left, right, _, _ = extract_stereo_regions(frame, contract["stereo"]["layout"])
                timing_items = timings_by_camera[camera_id]
                if source_index >= len(timing_items):
                    observations.extend(make_missing(camera, sensor_id, source_index, "TIMING_METADATA_MISSING") for sensor_id in sorted(chosen_sensors))
                    continue
                duplicate = duplicate_timestamps(timing_items)
                for sensor_id, pixels in (("sensor0", left), ("sensor1", right)):
                    if sensor_id not in chosen_sensors:
                        continue
                    identity, alignment = frame_identity(camera, sensor_id, source_index, pixels.shape[1], pixels.shape[0], timing_items[source_index], duplicate, selection.stride)
                    observations.append({
                        "camera_id": camera_id, "sensor_id": sensor_id,
                        "observation_status": "AVAILABLE", "alignment_status": alignment,
                        "frame": identity, "pixels": pixels,
                    })
            yield build_group(dataset=contract["dataset"], group_index=group_index, source_index=source_index, camera_observations=observations)
    finally:
        for decoder in decoders.values():
            close = getattr(decoder, "close", None)
            if close:
                close()


def summarize_group(group: dict[str, Any]) -> dict[str, Any]:
    """Remove transient pixels while retaining deterministic content evidence."""
    observations = []
    for item in group["observations"]:
        copy = {key: value for key, value in item.items() if key != "pixels"}
        if "pixels" in item:
            copy["pixel_sha256"] = hashlib.sha256(item["pixels"].tobytes()).hexdigest()
        observations.append(copy)
    return {**group, "observations": observations}
