"""JSON-only replay worker for canonical detections and explicit frame accounting."""

from __future__ import annotations

import json
import sys
import time
from typing import Any

from .bytetrack import ByteTrack, ByteTrackConfig, Detection, TrackingError

TRACKER_REVISION = "d1bf0191adff59bc8fcfeaa0b33d3d1642552a99"


def _bbox(values: tuple[float, float, float, float], frame: dict[str, Any]) -> dict[str, Any]:
    width = int(frame["image"]["width"])
    height = int(frame["image"]["height"])
    clipped = (
        max(0.0, min(float(width), values[0])),
        max(0.0, min(float(height), values[1])),
        max(0.0, min(float(width), values[2])),
        max(0.0, min(float(height), values[3])),
    )
    if clipped[2] <= clipped[0] or clipped[3] <= clipped[1]:
        raise TrackingError("Predicted track box falls outside the observation image.")
    result = {
        "format": "XYXY",
        "coordinate_space": frame["image"]["coordinate_space"],
        "edge_convention": "CONTINUOUS_HALF_OPEN",
        "values": list(clipped),
        "image_width": width,
        "image_height": height,
        "clipping_policy": "REJECT",
    }
    if clipped != values:
        result["clipping_policy"] = "CLIP_RECORDED"
        result["unclipped_values"] = list(values)
    return result


def _record(
    observation: Any,
    frame: dict[str, Any],
    dataset_scope: dict[str, Any],
    tracker_run_id: str,
    experiment_id: str,
) -> dict[str, Any]:
    status = observation.observation_status
    payload = {
        "local_track_id": str(observation.local_track_id),
        "track_scope": {
            "tracker_run_id": tracker_run_id,
            "dataset_id": dataset_scope["dataset_id"],
            "session_id": dataset_scope["session_id"],
            "camera_id": frame["camera_id"],
            "sensor_id": frame["sensor_id"],
        },
        "track_state": observation.state,
        "observation_status": status,
        "bounding_box": _bbox(observation.xyxy, frame),
        "track_confidence": (
            {"status": "AVAILABLE", "value": observation.score}
            if observation.score is not None else {"status": "NOT_APPLICABLE"}
        ),
        "appearance_evidence": {"status": "NOT_APPLICABLE"},
    }
    if observation.detection_id is not None:
        payload["detection_ref"] = observation.detection_id
    return {
        "schema_version": "1.0.0",
        "record_type": "LOCAL_TRACK_OBSERVATION",
        "record_id": (
            f"local-track:bytetrack:{tracker_run_id}:{frame['camera_id']}:"
            f"{frame['sensor_id']}:frame:{frame['source_frame_index']}:"
            f"{observation.local_track_id}:{status.lower()}"
        ),
        "data_mode": "PREDICTED",
        "dataset_scope": dataset_scope,
        "frame": frame,
        "producer": {
            "producer_id": "tracker:bytetrack-tracking-only-port",
            "kind": "TRACKER",
            "revision_status": "KNOWN",
            "revision": TRACKER_REVISION,
            "artifact_status": "NOT_APPLICABLE",
            "license_status": "VERIFIED",
            "license_id": "MIT",
        },
        "provenance": {
            "classification": "REAL",
            "source_artifact_refs": (
                [observation.detection_id] if observation.detection_id else [frame["video_asset_id"]]
            ),
            "experiment_ref": experiment_id,
        },
        "payload": payload,
    }


def run(request: dict[str, Any]) -> dict[str, Any]:
    frames = request["frames"]
    if not isinstance(frames, list) or not 1 <= len(frames) <= 10_000:
        raise TrackingError("Replay requires between 1 and 10,000 explicit frames.")
    config = ByteTrackConfig(**request["configuration"])
    dataset_scope = request["dataset_scope"]
    tracker_run_id = request["tracker_run_id"]
    experiment_id = request["experiment_id"]
    trackers: dict[tuple[str, str], ByteTrack] = {}
    records: list[dict[str, Any]] = []
    accounting: list[dict[str, Any]] = []
    events = {"initialized": 0, "lost": 0, "reactivated": 0, "terminated": 0}
    seen_track_ids: set[tuple[str, str, int]] = set()
    started = time.perf_counter()
    for item in frames:
        frame = item["frame"]
        if item["status"] not in {"PROCESSED_EMPTY", "PROCESSED_WITH_DETECTIONS"}:
            accounting.append({**item, "tracking_status": "NOT_PROCESSED"})
            continue
        key = (frame["camera_id"], frame["sensor_id"])
        tracker = trackers.setdefault(key, ByteTrack(config))
        detections = [
            Detection(
                record["record_id"],
                tuple(record["payload"]["bounding_box"]["values"]),
                float(record["payload"]["detection_score"]["value"]),
            )
            for record in item["detections"]
        ]
        observations = tracker.update(frame["source_frame_index"], detections)
        for observation in observations:
            records.append(_record(
                observation, frame, dataset_scope, tracker_run_id, experiment_id
            ))
            scoped_track = (frame["camera_id"], frame["sensor_id"], observation.local_track_id)
            if scoped_track not in seen_track_ids:
                seen_track_ids.add(scoped_track)
                events["initialized"] += 1
            if observation.state == "LOST":
                events["lost"] += 1
            elif observation.state == "TERMINATED":
                events["terminated"] += 1
            elif observation.reactivated:
                events["reactivated"] += 1
        accounting.append({
            "camera_id": frame["camera_id"],
            "sensor_id": frame["sensor_id"],
            "source_frame_index": frame["source_frame_index"],
            "input_status": item["status"],
            "tracking_status": "PROCESSED",
            "detection_count": len(detections),
            "track_record_count": len(observations),
        })
    elapsed = time.perf_counter() - started
    return {
        "records": records,
        "frame_accounting": accounting,
        "summary": {
            "frames": len(frames),
            "processed_frames": sum(item.get("tracking_status") == "PROCESSED" for item in accounting),
            "empty_frames": sum(item.get("input_status") == "PROCESSED_EMPTY" for item in accounting),
            "missing_or_failed_frames": sum(item.get("tracking_status") != "PROCESSED" for item in accounting),
            "track_records": len(records),
            "local_tracks": len({
                (record["frame"]["camera_id"], record["frame"]["sensor_id"], record["payload"]["local_track_id"])
                for record in records
            }),
            "events": events,
        },
        "performance": {
            "tracker_update_seconds": elapsed,
            "tracker_frames_per_second": len(frames) / elapsed if elapsed else None,
        },
    }


def main() -> None:
    try:
        request = json.load(sys.stdin)
        json.dump(run(request), sys.stdout, separators=(",", ":"), allow_nan=False)
    except Exception as error:  # narrow process boundary returns structured failure
        json.dump({
            "error_type": type(error).__name__,
            "message": str(error),
        }, sys.stderr, separators=(",", ":"), allow_nan=False)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
