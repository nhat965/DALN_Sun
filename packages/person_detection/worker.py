"""Authorized iterator-to-YOLOX worker with local visualization artifacts."""

from __future__ import annotations

import json
import platform
import statistics
import sys
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from packages.multi_camera_iterator.core import FrameSelection, iterate_decoded_groups
from packages.person_detection.core import (
    DetectionError,
    DetectorConfig,
    YoloXTinyDetector,
    build_detection_record,
)
from packages.video_decoding.core import _working_set_bytes, probe_frames, validate_contract


def _write_png(path: Path, image_bgr: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    success, encoded = cv2.imencode(".png", image_bgr)
    if not success:
        raise DetectionError("VISUALIZATION_ENCODE_FAILED", "Could not encode PNG output.")
    path.write_bytes(encoded.tobytes())


def _render(
    image_rgb: np.ndarray,
    detections: list[dict[str, Any]],
    frame: dict[str, Any],
    model_name: str,
) -> np.ndarray:
    image = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2BGR)
    for detection in detections:
        x1, y1, x2, y2 = detection["bounding_box"]["values"]
        score = detection["score"]
        cv2.rectangle(
            image, (round(x1), round(y1)), (round(x2), round(y2)), (0, 255, 0), 2
        )
        cv2.putText(
            image,
            f"person {score:.3f}",
            (round(x1), max(18, round(y1) - 6)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (0, 255, 0),
            1,
            cv2.LINE_AA,
        )
    header = (
        f"{frame['camera_id']} {frame['sensor_id']} frame={frame['source_frame_index']} "
        f"{model_name} SENSOR_REGION_DISTORTED_PIXELS"
    )
    cv2.rectangle(image, (0, 0), (image.shape[1], 28), (0, 0, 0), -1)
    cv2.putText(
        image, header, (8, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.45,
        (255, 255, 255), 1, cv2.LINE_AA,
    )
    return image


def _write_contact_sheet(path: Path, images: list[tuple[str, np.ndarray]]) -> None:
    if not images:
        return
    target_width = 448
    panels = []
    for label, image in images:
        scale = target_width / image.shape[1]
        panel = cv2.resize(
            image, (target_width, round(image.shape[0] * scale)),
            interpolation=cv2.INTER_AREA,
        )
        cv2.putText(
            panel, label, (8, panel.shape[0] - 8), cv2.FONT_HERSHEY_SIMPLEX,
            0.45, (255, 255, 255), 1, cv2.LINE_AA,
        )
        panels.append(panel)
    maximum_height = max(item.shape[0] for item in panels)
    normalized = []
    for item in panels:
        if item.shape[0] < maximum_height:
            item = cv2.copyMakeBorder(
                item, 0, maximum_height - item.shape[0], 0, 0,
                cv2.BORDER_CONSTANT, value=(32, 32, 32),
            )
        normalized.append(item)
    rows = []
    for index in range(0, len(normalized), 3):
        row = normalized[index:index + 3]
        while len(row) < 3:
            row.append(np.full_like(normalized[0], 32))
        rows.append(np.hstack(row))
    _write_png(path, np.vstack(rows))


def run(request: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    contract = validate_contract(request["decoding_contract"])
    model = request["model"]
    selection = FrameSelection(**request["selection"])
    camera_ids = set(request["camera_ids"])
    sensor_ids = set(request["sensor_ids"])
    artifact_root = Path(request["artifact_root"])
    if not artifact_root.is_absolute():
        raise DetectionError("ARTIFACT_ROOT_INVALID", "Artifact root must be absolute.")
    config = DetectorConfig(
        input_width=model["input"]["width"],
        input_height=model["input"]["height"],
        confidence_threshold=request["detector_configuration"]["confidence_threshold"],
        nms_threshold=request["detector_configuration"]["nms_threshold"],
        maximum_detections=request["detector_configuration"]["maximum_detections_per_image"],
    )
    detector = YoloXTinyDetector.from_model_file(
        request["canonical_model_path"], model["artifact_sha256"], config
    )
    timings: dict[str, list[dict[str, Any]]] = {}
    dimensions: dict[str, tuple[int, int]] = {}
    metadata_probe_started = time.perf_counter()
    for camera in contract["cameras"]:
        if camera["camera_id"] not in camera_ids:
            continue
        stream, frame_timing = probe_frames(
            contract["toolchain"]["ffprobe_path"],
            camera["canonical_asset_path"], camera["stream_ordinal"],
            contract["configuration"]["timeout_seconds_per_asset"],
        )
        timings[camera["camera_id"]] = frame_timing
        dimensions[camera["camera_id"]] = (int(stream["width"]), int(stream["height"]))
    metadata_probe_seconds = time.perf_counter() - metadata_probe_started
    iterator = iter(iterate_decoded_groups(
        contract=contract,
        timings_by_camera=timings,
        dimensions_by_camera=dimensions,
        selection=selection,
        camera_ids=camera_ids,
        sensor_ids=sensor_ids,
    ))
    experiment_id = request["experiment_id"]
    records: list[dict[str, Any]] = []
    frame_accounting: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    counts: dict[str, dict[str, Any]] = {}
    visualized_cameras: set[str] = set()
    fallback_visuals: dict[str, tuple[np.ndarray, dict[str, Any]]] = {}
    visual_paths: list[str] = []
    contact_images: list[tuple[str, np.ndarray]] = []
    decode_seconds = 0.0
    preprocess_times: list[float] = []
    inference_times: list[float] = []
    postprocess_times: list[float] = []
    visualization_seconds = 0.0
    processed_observations = 0
    empty_observations = 0
    capture_limit = int(request.get("capture_visualization_frames", 0))
    captured_by_scope: dict[str, int] = {}

    def save_visual(image_rgb: np.ndarray, detections: list[dict[str, Any]], frame: dict[str, Any]) -> None:
        nonlocal visualization_seconds
        visual_started = time.perf_counter()
        rendered = _render(image_rgb, detections, frame, model["architecture"])
        filename = (
            f"{frame['camera_id']}-{frame['sensor_id']}-"
            f"frame-{frame['source_frame_index']:06d}.png"
        )
        visual_path = artifact_root / "visualizations" / filename
        _write_png(visual_path, rendered)
        visual_paths.append(str(visual_path))
        contact_images.append((frame["camera_id"], rendered))
        visualized_cameras.add(frame["camera_id"])
        visualization_seconds += time.perf_counter() - visual_started

    try:
        while True:
            decode_started = time.perf_counter()
            try:
                group = next(iterator)
            except StopIteration:
                break
            decode_seconds += time.perf_counter() - decode_started
            for observation in group["observations"]:
                key = f"{observation['camera_id']}:{observation['sensor_id']}"
                entry = counts.setdefault(
                    key,
                    {
                        "camera_id": observation["camera_id"],
                        "sensor_id": observation["sensor_id"],
                        "frames_processed": 0,
                        "person_detections": 0,
                        "empty_frames": 0,
                        "failures": 0,
                    },
                )
                if observation["observation_status"] != "AVAILABLE":
                    entry["failures"] += 1
                    failures.append({
                        "camera_id": observation["camera_id"],
                        "sensor_id": observation["sensor_id"],
                        "frame_index": observation["requested_source_frame_index"],
                        "code": observation["reason"],
                    })
                    frame_accounting.append({
                        "camera_id": observation["camera_id"],
                        "sensor_id": observation["sensor_id"],
                        "source_frame_index": observation["requested_source_frame_index"],
                        "status": "MISSING",
                        "reason": observation["reason"],
                        "frame": None,
                        "detection_refs": [],
                    })
                    continue
                frame = observation["frame"]
                detections, performance = detector.infer(observation["pixels"])
                capture_path: str | None = None
                capture_key = f"{observation['camera_id']}:{observation['sensor_id']}"
                if captured_by_scope.get(capture_key, 0) < capture_limit:
                    source_path = (
                        artifact_root / "tracking-frames" /
                        f"{observation['camera_id']}-{observation['sensor_id']}-"
                        f"frame-{frame['source_frame_index']:06d}.png"
                    )
                    _write_png(source_path, observation["pixels"])
                    capture_path = str(source_path)
                    captured_by_scope[capture_key] = captured_by_scope.get(capture_key, 0) + 1
                processed_observations += 1
                entry["frames_processed"] += 1
                entry["person_detections"] += len(detections)
                if not detections:
                    empty_observations += 1
                    entry["empty_frames"] += 1
                preprocess_times.append(performance["preprocess_seconds"])
                inference_times.append(performance["inference_seconds"])
                postprocess_times.append(performance["postprocess_seconds"])
                for detection_index, detection in enumerate(detections):
                    records.append(build_detection_record(
                        detection=detection,
                        detection_index=detection_index,
                        frame=frame,
                        dataset_scope=group["dataset_scope"],
                        preprocessing=performance["preprocessing"],
                        model=model,
                        experiment_id=experiment_id,
                    ))
                frame_accounting.append({
                    "camera_id": observation["camera_id"],
                    "sensor_id": observation["sensor_id"],
                    "source_frame_index": frame["source_frame_index"],
                    "status": (
                        "PROCESSED_WITH_DETECTIONS" if detections else "PROCESSED_EMPTY"
                    ),
                    "reason": None,
                    "frame": frame,
                    "visualization_source_path": capture_path,
                    "detection_refs": [
                        f"detection:yolox-tiny:{observation['camera_id']}:"
                        f"{observation['sensor_id']}:frame:{frame['source_frame_index']}:{index}"
                        for index in range(len(detections))
                    ],
                })
                if observation["camera_id"] not in visualized_cameras:
                    fallback_visuals.setdefault(
                        observation["camera_id"], (observation["pixels"].copy(), frame)
                    )
                    if detections:
                        save_visual(observation["pixels"], detections, frame)
    finally:
        close = getattr(iterator, "close", None)
        if close:
            close()
    for camera_id in sorted(fallback_visuals):
        if camera_id not in visualized_cameras:
            pixels, frame = fallback_visuals[camera_id]
            save_visual(pixels, [], frame)
    contact_sheet = artifact_root / "visualizations" / "contact-sheet.png"
    contact_started = time.perf_counter()
    _write_contact_sheet(contact_sheet, contact_images)
    if contact_images:
        visual_paths.append(str(contact_sheet))
    visualization_seconds += time.perf_counter() - contact_started
    scores = [record["payload"]["detection_score"]["value"] for record in records]
    total_seconds = time.perf_counter() - started
    return {
        "records": records,
        "frame_accounting": frame_accounting,
        "summary": {
            "requested_observations": len(camera_ids) * len(sensor_ids)
            * len(range(selection.start, selection.end_exclusive or 0, selection.stride)),
            "processed_observations": processed_observations,
            "failed_observations": len(failures),
            "empty_observations": empty_observations,
            "person_detections": len(records),
            "confidence": {
                "minimum": min(scores) if scores else None,
                "maximum": max(scores) if scores else None,
                "mean": statistics.fmean(scores) if scores else None,
                "median": statistics.median(scores) if scores else None,
            },
            "by_camera_sensor": sorted(
                counts.values(), key=lambda item: (item["camera_id"], item["sensor_id"])
            ),
            "failures": failures,
        },
        "performance": {
            "model_load_seconds": detector.load_seconds,
            "warmup_seconds": detector.warmup_seconds,
            "warmup_images": 1,
            "metadata_probe_seconds": metadata_probe_seconds,
            "decode_and_stereo_seconds": decode_seconds,
            "preprocess_seconds": sum(preprocess_times),
            "inference_seconds": sum(inference_times),
            "postprocess_seconds": sum(postprocess_times),
            "visualization_seconds": visualization_seconds,
            "mean_inference_seconds": (
                statistics.fmean(inference_times) if inference_times else None
            ),
            "median_inference_seconds": (
                statistics.median(inference_times) if inference_times else None
            ),
            "inference_images_per_second": (
                len(inference_times) / sum(inference_times)
                if inference_times and sum(inference_times) > 0 else None
            ),
            "end_to_end_seconds": total_seconds,
            "end_to_end_images_per_second": (
                processed_observations / total_seconds if total_seconds > 0 else None
            ),
            "python_peak_working_set_bytes": _working_set_bytes(),
            "child_ffmpeg_memory_included": False,
        },
        "environment": {
            "python": platform.python_version(),
            "opencv": cv2.__version__,
            "device": "CPU",
            "precision": "FP32",
            "batch_size": 1,
            "platform": platform.platform(),
        },
        "visualization_paths": visual_paths,
    }


def main() -> None:
    try:
        json.dump(run(json.load(sys.stdin)), sys.stdout, separators=(",", ":"))
    except Exception as error:
        json.dump(
            {
                "error_type": type(error).__name__,
                "code": getattr(error, "code", "PERSON_DETECTION_FAILED"),
                "message": str(error),
                "details": getattr(error, "details", None),
            },
            sys.stderr,
        )
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
