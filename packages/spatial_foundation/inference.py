"""Bounded, camera-local YOLOX/ByteTrack worker for the two pinned CITIC streams."""

from __future__ import annotations

import hashlib
import json
import os
import stat
import subprocess
import sys
import threading
from pathlib import Path

import numpy as np

from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection
from packages.person_detection.core import DetectorConfig, YoloXTinyDetector

MODEL_SHA256 = "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7"
MODEL_BYTES = 20_219_662
MAX_REQUEST_BYTES = 128 * 1024
MAX_WINDOW = 750
FRAME_COUNT = 4094
PTS_STEP = 512
MAX_OUTPUT_BYTES = 48 * 1024 * 1024
CAMERA_PINS = {
    "HallSeg": (720, 576, 16_033_382, "9bed29beb83c4a8288f14b836c34109f44c5212f5adfc2bcb1a4c8f10d9c9572"),
    "HallWide": (1280, 720, 42_338_847, "c9a70b0c72199f4c5d1816904e5522f58c43669d22633fa35bc861c80358717d"),
}


def _require(condition, code):
    if not condition:
        raise ValueError(code)


def _fields(item, *keys):
    return isinstance(item, dict) and set(item) == set(keys)


def _path(value):
    _require(isinstance(value, str) and 0 < len(value) <= 1024, "INVALID_ABSOLUTE_PATH")
    candidate = Path(value)
    _require(candidate.is_absolute() and candidate.resolve(strict=True) == candidate, "UNSAFE_PATH")
    _require(stat.S_ISREG(candidate.stat().st_mode), "EXPECTED_REGULAR_FILE")
    return candidate


def _verify_asset(path, size, digest):
    with path.open("rb", buffering=0) as stream:
        _require(os.fstat(stream.fileno()).st_size == size, "ASSET_SIZE_MISMATCH")
        actual = hashlib.sha256()
        remaining = size
        while remaining:
            chunk = stream.read(min(remaining, 1024 * 1024))
            _require(bool(chunk), "ASSET_TRUNCATED")
            remaining -= len(chunk)
            actual.update(chunk)
        _require(not stream.read(1) and actual.hexdigest() == digest, "ASSET_HASH_MISMATCH")


def validate_request(request):
    _require(_fields(request, "schemaVersion", "modelPath", "ffmpegPath", "cameras"), "REQUEST_FIELDS")
    _require(type(request["schemaVersion"]) is int and request["schemaVersion"] == 1, "REQUEST_VERSION")
    cameras = request["cameras"]
    _require(isinstance(cameras, list) and len(cameras) == 2, "CAMERA_COUNT")
    seen = set()
    common_window = None
    for camera in cameras:
        _require(_fields(camera, "id", "videoPath", "sha256", "bytes", "width", "height", "frames"), "CAMERA_FIELDS")
        identifier = camera["id"]
        _require(isinstance(identifier, str) and identifier in CAMERA_PINS and identifier not in seen, "CAMERA_SCOPE")
        seen.add(identifier)
        _require(
            all(type(camera[key]) is int for key in ("width", "height", "bytes"))
            and (camera["width"], camera["height"], camera["bytes"], camera["sha256"]) == CAMERA_PINS[identifier],
            "CAMERA_PIN_MISMATCH",
        )
        frames = camera["frames"]
        _require(isinstance(frames, list) and 1 <= len(frames) <= MAX_WINDOW, "FRAME_LIMIT")
        for offset, frame in enumerate(frames):
            _require(_fields(frame, "index", "pts"), "FRAME_FIELDS")
            index, pts = frame["index"], frame["pts"]
            _require(
                type(index) is int and type(pts) is int and 0 <= index < FRAME_COUNT
                and (offset == 0 or index == frames[offset - 1]["index"] + 1)
                and pts == index * PTS_STEP,
                "FRAME_TIMELINE",
            )
        window = (frames[0]["index"], len(frames))
        _require(common_window is None or common_window == window, "WINDOW_MISMATCH")
        common_window = window
    return cameras


def _load_detector(model):
    return YoloXTinyDetector.from_model_file(
        str(model), MODEL_SHA256, DetectorConfig(confidence_threshold=0.10, nms_threshold=0.45),
    )


def _decode(ffmpeg, video, width, height, start, count):
    # Trim by decoded frame number to avoid keyframe-seek and nonzero edit offsets.
    # Input timeline/size are pinned and checked by the caller's FFprobe manifest.
    args = [
        str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-threads", "2",
        "-noautorotate", "-i", str(video), "-map", "0:v:0", "-an", "-sn", "-dn",
        "-filter_threads", "1", "-vf", f"trim=start_frame={start}:end_frame={start + count}",
        "-frames:v", str(count), "-fps_mode", "passthrough", "-threads:v", "1",
        "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ]
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False) as process:
        deadline = threading.Timer(240, process.kill)
        deadline.daemon = True
        deadline.start()
        try:
            assert process.stdout is not None
            expected = width * height * 3
            for _ in range(count):
                raw = process.stdout.read(expected)
                _require(len(raw) == expected, "FRAME_DECODE_TRUNCATED")
                yield np.frombuffer(raw, np.uint8).reshape(height, width, 3)
            _require(not process.stdout.read(1) and process.wait() == 0, "FFMPEG_DECODE_FAILED")
        finally:
            deadline.cancel()
            if process.poll() is None:
                process.kill()


def _frame_predictions(camera, decoder, detector):
    identifier = camera["id"]
    tracker = ByteTrack(ByteTrackConfig(nominal_frame_rate=25))
    active = {}
    last_seen = {}
    segments = {}
    outputs = []
    for frame, image in zip(camera["frames"], decoder, strict=True):
        index = frame["index"]
        prediction, _ = detector.infer(image)
        detections = []
        serialized = {}
        for i, value in enumerate(prediction, 1):
            ref = f"{identifier}:{index}:{i}"
            box = tuple(float(coord) for coord in value["bounding_box"]["values"])
            score = float(value["score"])
            detections.append(Detection(ref, box, score))
            serialized[ref] = {"detectionRef": ref, "xyxy": box, "score": score}
        changes = []
        track_events = tracker.update(index, detections)
        touched = set()
        for item in track_events:
            track = item.local_track_id
            touched.add(track)
            if item.observation_status == "OBSERVED":
                if track not in last_seen or last_seen[track] != index - 1:
                    segments[track] = segments.get(track, 0) + 1
                last_seen[track] = index
                active[track] = item.state
                evidence = serialized[item.detection_id]
                state = "OBSERVED"
            else:
                evidence = {"xyxy": None, "score": None, "detectionRef": None}
                state = "TERMINATED" if item.state == "TERMINATED" else "MISSING"
                if state == "TERMINATED":
                    active.pop(track, None)
                else:
                    active[track] = item.state
            changes.append({
                "id": f"{identifier}:local-{track}", "segment": segments[track],
                "state": state, "trackerState": item.state, **evidence,
            })
        for track in sorted(active.keys() - touched):
            changes.append({
                "id": f"{identifier}:local-{track}", "segment": segments[track],
                "state": "MISSING", "trackerState": active[track],
                "xyxy": None, "score": None, "detectionRef": None,
            })
        outputs.append({
            **frame, "status": "PROCESSED_WITH_DETECTIONS" if detections else "PROCESSED_EMPTY",
            "detections": list(serialized.values()), "observations": changes,
        })
    return outputs


def run(request):
    """Validate the complete bounded request before reading inputs or creating a detector."""
    cameras = validate_request(request)
    model, ffmpeg = _path(request["modelPath"]), _path(request["ffmpegPath"])
    videos = [_path(camera["videoPath"]) for camera in cameras]
    _require(len(set(videos)) == 2, "DUPLICATE_VIDEO")
    _verify_asset(model, MODEL_BYTES, MODEL_SHA256)
    for camera, video in zip(cameras, videos, strict=True):
        _verify_asset(video, camera["bytes"], camera["sha256"])
    detector = _load_detector(model)
    results = []
    for camera, video in zip(cameras, videos, strict=True):
        frames = camera["frames"]
        decoder = _decode(ffmpeg, video, camera["width"], camera["height"], frames[0]["index"], len(frames))
        try:
            results.append({"id": camera["id"], "frames": _frame_predictions(camera, decoder, detector)})
        finally:
            decoder.close()
    return {
        "schemaVersion": 1, "source": "citic-mtmc-capture3", "dataMode": "PREDICTED",
        "coordinateFrame": "MONO_RECTIFIED_ENCODED_PIXELS",
        "timebase": {"numerator": 1, "denominator": 12800},
        "modelSha256": MODEL_SHA256, "cameras": results,
    }


def main():
    try:
        data = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
        _require(len(data) <= MAX_REQUEST_BYTES, "REQUEST_BYTE_LIMIT")
        result = json.dumps(run(json.loads(data)), allow_nan=False, separators=(",", ":")).encode("utf-8")
        _require(len(result) <= MAX_OUTPUT_BYTES, "OUTPUT_BYTE_LIMIT")
        sys.stdout.buffer.write(result + b"\n")
    except (ValueError, OSError, RuntimeError) as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
