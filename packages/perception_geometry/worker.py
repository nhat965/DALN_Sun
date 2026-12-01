"""Bounded JSON worker for P1-06 geometry replay."""

from __future__ import annotations

import json
import sys
import time
from typing import Any

from .adapter import map_track_record


def run(request: dict[str, Any]) -> dict[str, Any]:
    tracks = request["tracks"]
    detections = request["detections"]
    if not isinstance(tracks, list) or not 1 <= len(tracks) <= 100_000:
        raise ValueError("Track input must contain 1..100000 records.")
    if not isinstance(detections, list) or len(detections) > 300_000:
        raise ValueError("Detection input exceeds the bounded record limit.")
    detection_map = {record["record_id"]: record for record in detections}
    if len(detection_map) != len(detections):
        raise ValueError("Detection identifiers must be unique.")
    outcomes = []
    started = time.perf_counter()
    for track in tracks:
        detection_ref = track.get("payload", {}).get("detection_ref")
        outcomes.append(
            map_track_record(track, detection_map.get(detection_ref), request["spatial_contract"])
        )
    elapsed = time.perf_counter() - started
    return {
        "outcomes": outcomes,
        "performance": {
            "adapter_seconds": elapsed,
            "observation_extraction_seconds": sum(
                item.get("timing", {}).get("observation_extraction_seconds", 0.0)
                for item in outcomes
            ),
            "geometry_seconds": sum(
                item.get("timing", {}).get("geometry_seconds", 0.0) for item in outcomes
            ),
            "records_per_second": len(tracks) / elapsed if elapsed else None,
        },
    }


def main() -> None:
    try:
        json.dump(run(json.load(sys.stdin)), sys.stdout, separators=(",", ":"), allow_nan=False)
    except Exception as error:
        json.dump(
            {
                "error_type": type(error).__name__,
                "code": getattr(error, "code", "PERCEPTION_GEOMETRY_WORKER_FAILED"),
                "message": str(error),
            },
            sys.stderr,
            separators=(",", ":"),
            allow_nan=False,
        )
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
