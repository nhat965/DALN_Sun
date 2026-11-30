"""Bounded JSON worker for the authorized multi-camera iterator."""

from __future__ import annotations

import json
import sys
import time
from typing import Any

from packages.multi_camera_iterator.core import (
    FrameSelection,
    iterate_decoded_groups,
    summarize_group,
)
from packages.video_decoding.core import probe_frames, validate_contract


def run(request: dict[str, Any]) -> dict[str, Any]:
    contract = validate_contract(request["decoding_contract"])
    selection = FrameSelection(**request["selection"])
    timings: dict[str, list[dict[str, Any]]] = {}
    dimensions: dict[str, tuple[int, int]] = {}
    counts: dict[str, int] = {}
    started = time.perf_counter()
    for camera in contract["cameras"]:
        stream, frame_timing = probe_frames(
            contract["toolchain"]["ffprobe_path"], camera["canonical_asset_path"], camera["stream_ordinal"],
            contract["configuration"]["timeout_seconds_per_asset"],
        )
        timings[camera["camera_id"]] = frame_timing
        dimensions[camera["camera_id"]] = (int(stream["width"]), int(stream["height"]))
        counts[camera["camera_id"]] = len(frame_timing)
    groups = [summarize_group(group) for group in iterate_decoded_groups(
        contract=contract, timings_by_camera=timings, dimensions_by_camera=dimensions, selection=selection,
        camera_ids=set(request["camera_ids"]) if request.get("camera_ids") else None,
        sensor_ids=set(request["sensor_ids"]) if request.get("sensor_ids") else None,
    )]
    available = sum(item["observation_status"] == "AVAILABLE" for group in groups for item in group["observations"])
    missing = sum(item["observation_status"] == "MISSING" for group in groups for item in group["observations"])
    ambiguous = sum(item["alignment_status"] == "AMBIGUOUS" for group in groups for item in group["observations"])
    return {
        "report_version": "1.0.0", "alignment_method": "SOURCE_FRAME_INDEX_METADATA_ALIGNMENT",
        "physical_synchronization": "UNVERIFIED", "selection": request["selection"],
        "decoded_frame_metadata_counts": counts, "groups": groups,
        "summary": {"frame_groups": len(groups), "available_observations": available, "missing_observations": missing, "ambiguous_observations": ambiguous},
        "measurement": {"wall_seconds": time.perf_counter() - started, "method": "wall clock; FFprobe metadata plus bounded FFmpeg streaming", "hardware": contract.get("hardware"), "toolchain": contract.get("toolchain")},
    }


def main() -> None:
    try:
        result = run(json.load(sys.stdin))
        json.dump(result, sys.stdout, separators=(",", ":"))
    except Exception as error:  # worker boundary converts failure to structured stderr
        json.dump({"error_type": type(error).__name__, "code": getattr(error, "code", "ITERATOR_FAILED"), "message": str(error)}, sys.stderr)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
