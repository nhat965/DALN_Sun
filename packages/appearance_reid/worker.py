"""Bounded real-frame OSNet appearance extraction worker."""
from __future__ import annotations

import hashlib
import json
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from packages.appearance_reid.core import AppearanceError, crop_bounds, l2_normalize, preprocess_rgb
from packages.multi_camera_iterator.core import FrameSelection, iterate_decoded_groups
from packages.video_decoding.core import probe_frames, validate_contract


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _write_png(path: Path, image_bgr: np.ndarray) -> None:
    ok, encoded = cv2.imencode(".png", image_bgr)
    if not ok:
        raise AppearanceError("VISUALIZATION_ENCODING_FAILED", "Could not encode inspection PNG.")
    path.parent.mkdir(parents=True, exist_ok=True)
    encoded.tofile(path)


def _validate_track(track: dict[str, Any], detection: dict[str, Any] | None) -> str | None:
    payload = track["payload"]
    if payload["observation_status"] != "OBSERVED":
        return "MOTION_PREDICTED_NO_IMAGE_EVIDENCE"
    if not detection or detection["record_id"] != payload.get("detection_ref"):
        raise AppearanceError("DETECTION_REFERENCE_MISSING", "Observed track must resolve its exact detection.")
    for key in ("camera_id", "sensor_id", "source_frame_index", "video_asset_id"):
        if track["frame"][key] != detection["frame"][key]:
            raise AppearanceError("DETECTION_SCOPE_MISMATCH", "Detection and track frames differ.")
    bbox = detection["payload"]["bounding_box"]
    if bbox["format"] != "XYXY" or bbox["edge_convention"] != "CONTINUOUS_HALF_OPEN":
        raise AppearanceError("BBOX_SEMANTICS_INVALID", "Canonical continuous half-open XYXY is required.")
    if bbox["coordinate_space"] != "SENSOR_REGION_DISTORTED_PIXELS":
        raise AppearanceError("COORDINATE_SPACE_INVALID", "Sensor-region distorted pixels are required.")
    return None


def run(request: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    contract = validate_contract(request["decoding_contract"])
    tracks = request["tracks"]
    detections = request["detections"]
    if not isinstance(tracks, list) or not 1 <= len(tracks) <= 100_000:
        raise AppearanceError("TRACK_LIMIT_INVALID", "Track count must be in 1..100000.")
    if not isinstance(detections, list) or len(detections) > 300_000:
        raise AppearanceError("DETECTION_LIMIT_INVALID", "Detection count exceeds the bounded limit.")
    model_path = Path(request["model_path"]).resolve(strict=True)
    if _sha256(model_path) != request["model_sha256"]:
        raise AppearanceError("MODEL_HASH_MISMATCH", "Authorized ONNX hash differs.")
    if model_path.stat().st_size != request["model_size_bytes"]:
        raise AppearanceError("MODEL_SIZE_MISMATCH", "Authorized ONNX size differs.")
    model_started = time.perf_counter()
    network = cv2.dnn.readNetFromONNX(np.frombuffer(model_path.read_bytes(), dtype=np.uint8))
    model_seconds = time.perf_counter() - model_started
    detection_map = {item["record_id"]: item for item in detections}
    if len(detection_map) != len(detections):
        raise AppearanceError("DETECTION_ID_DUPLICATE", "Detection identifiers must be unique.")
    outcomes: dict[str, dict[str, Any]] = {}
    targets: dict[tuple[str, str, int], list[tuple[dict[str, Any], dict[str, Any]]]] = defaultdict(list)
    for track in tracks:
        detection = detection_map.get(track.get("payload", {}).get("detection_ref"))
        reason = _validate_track(track, detection)
        if reason:
            outcomes[track["record_id"]] = {"track_ref": track["record_id"], "frame": track["frame"], "outcome": "INELIGIBLE", "reason": reason}
        else:
            frame = track["frame"]
            targets[(frame["camera_id"], frame["sensor_id"], frame["source_frame_index"])].append((track, detection))
    timings: dict[str, list[dict[str, Any]]] = {}
    dimensions: dict[str, tuple[int, int]] = {}
    probe_started = time.perf_counter()
    selected_cameras = sorted({key[0] for key in targets})
    for camera in contract["cameras"]:
        if camera["camera_id"] not in selected_cameras:
            continue
        stream, frame_timing = probe_frames(contract["toolchain"]["ffprobe_path"], camera["canonical_asset_path"], camera["stream_ordinal"], contract["configuration"]["timeout_seconds_per_asset"])
        timings[camera["camera_id"]] = frame_timing
        dimensions[camera["camera_id"]] = (int(stream["width"]), int(stream["height"]))
    metadata_probe_seconds = time.perf_counter() - probe_started
    decode_started = time.perf_counter()
    crop_seconds = preprocessing_seconds = inference_seconds = normalization_seconds = 0.0
    embeddings: list[dict[str, Any]] = []
    visualizations: list[str] = []
    output_root = Path(request["visualization_root"])
    selection = FrameSelection(start=request["start"], end_exclusive=request["end_exclusive"], stride=1)
    decoded_frames = 0
    for group in iterate_decoded_groups(contract=contract, timings_by_camera=timings, dimensions_by_camera=dimensions, selection=selection, camera_ids=set(selected_cameras), sensor_ids={"sensor0"}):
        for observation in group["observations"]:
            if observation["observation_status"] != "AVAILABLE":
                continue
            decoded_frames += 1
            frame = observation["frame"]
            key = (frame["camera_id"], frame["sensor_id"], frame["source_frame_index"])
            for track, detection in targets.get(key, []):
                try:
                    crop_started = time.perf_counter()
                    bbox = detection["payload"]["bounding_box"]
                    bounds = crop_bounds(bbox["values"], observation["pixels"].shape[1], observation["pixels"].shape[0])
                    x1, y1, x2, y2 = bounds["clipped_xyxy"]
                    crop = observation["pixels"][y1:y2, x1:x2]
                    crop_seconds += time.perf_counter() - crop_started
                    preprocess_started = time.perf_counter()
                    tensor = preprocess_rgb(crop)
                    preprocessing_seconds += time.perf_counter() - preprocess_started
                    inference_started = time.perf_counter()
                    network.setInput(tensor)
                    raw = network.forward()
                    inference_seconds += time.perf_counter() - inference_started
                    normalization_started = time.perf_counter()
                    feature = l2_normalize(raw)
                    normalization_seconds += time.perf_counter() - normalization_started
                    embedding_index = len(embeddings)
                    embeddings.append({"embedding_index": embedding_index, "observation_ref": track["record_id"], "values": [float(value) for value in feature]})
                    flags = ["DETECTION_SUPPORTED", "ORIGINAL_DETECTION_BBOX", "VALID_CROP", "L2_NORMALIZED"]
                    if bounds["clipped"]:
                        flags.append("CROP_CLIPPED_TO_IMAGE")
                    outcomes[track["record_id"]] = {"track_ref": track["record_id"], "detection_ref": detection["record_id"], "frame": frame, "outcome": "VALID", "embedding_index": embedding_index, "crop": bounds, "local_track_identity": {"local_track_id": track["payload"]["local_track_id"], "track_scope": track["payload"]["track_scope"]}, "detection_score": detection["payload"]["detection_score"], "quality_flags": flags}
                    if len(visualizations) < request.get("maximum_visualizations", 4):
                        image = cv2.cvtColor(observation["pixels"].copy(), cv2.COLOR_RGB2BGR)
                        cv2.rectangle(image, (x1, y1), (x2 - 1, y2 - 1), (0, 220, 0), 2)
                        label = f'{frame["camera_id"]}/{frame["sensor_id"]} f={frame["source_frame_index"]} local={track["payload"]["local_track_id"]} dim=512 L2 VALID'
                        cv2.putText(image, label, (10, 25), cv2.FONT_HERSHEY_SIMPLEX, .45, (0, 0, 255), 1, cv2.LINE_AA)
                        target = output_root / f"inspection-{len(visualizations)+1}.png"
                        _write_png(target, image)
                        visualizations.append(str(target))
                except Exception as error:  # noqa: BLE001 - retain explicit per-observation failure
                    outcomes[track["record_id"]] = {"track_ref": track["record_id"], "detection_ref": detection["record_id"], "frame": frame, "outcome": "FAILED", "code": getattr(error, "code", "APPEARANCE_INFERENCE_FAILED"), "reason": str(error)}
    ordered = [outcomes[item["record_id"]] for item in tracks]
    decode_and_iteration_seconds = time.perf_counter() - decode_started
    return {"outcomes": ordered, "embeddings": embeddings, "visualizations": visualizations, "performance": {"model_initialization_seconds": model_seconds, "metadata_probe_seconds": metadata_probe_seconds, "video_decode_and_iteration_seconds": decode_and_iteration_seconds, "crop_extraction_seconds": crop_seconds, "preprocessing_seconds": preprocessing_seconds, "inference_seconds": inference_seconds, "normalization_seconds": normalization_seconds, "end_to_end_worker_seconds": time.perf_counter() - started, "decoded_sensor_frames": decoded_frames}}


def main() -> None:
    try:
        json.dump(run(json.load(sys.stdin)), sys.stdout, separators=(",", ":"), allow_nan=False)
    except Exception as error:
        json.dump({"error_type": type(error).__name__, "code": getattr(error, "code", "APPEARANCE_WORKER_FAILED"), "message": str(error)}, sys.stderr, separators=(",", ":"))
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
