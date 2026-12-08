"""Studio mono file inference with native presentation timestamps."""

import base64
from fractions import Fraction
import json
import math
from pathlib import Path
import subprocess
import sys
from time import perf_counter

import cv2
import numpy as np

from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection
from packages.person_detection.core import DetectorConfig, YoloXTinyDetector
from packages.spatial_foundation.inference import MODEL_BYTES, MODEL_SHA256, _decode, _verify_asset


def probe(params):
    maximum = params["maxFrames"]
    command = [params["ffprobe"], "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0", "-read_intervals",
               f"%+#{maximum * 2 + 16}", "-show_frames", "-show_streams", "-show_entries",
               "stream=width,height,time_base,avg_frame_rate:stream_tags=rotate:stream_side_data=rotation:frame=pts,width,height",
               "-of", "json", params["video"]]
    result = subprocess.run(command, capture_output=True, check=True, timeout=25)
    if len(result.stdout) > 1024 * 1024:
        raise ValueError("Probe output too large")
    if result.stderr:
        raise ValueError("Video reported decode errors during PTS inspection")
    data = json.loads(result.stdout)
    stream, = data["streams"]
    size = (params["width"], params["height"])
    if (stream["width"], stream["height"]) != size or int(stream.get("tags", {}).get("rotate", 0)) % 360 or any(
            int(side.get("rotation", 0)) % 360 for side in stream.get("side_data_list", [])):
        raise ValueError("Unexpected video geometry")
    rate = float(Fraction(stream["avg_frame_rate"]))
    if abs(rate - params["fps"]) > 0.01:
        raise ValueError("Unexpected video cadence")
    timebase = Fraction(stream["time_base"])
    frames = data["frames"][:maximum]
    if not frames or any((f.get("width"), f.get("height")) != size or type(f.get("pts")) is not int for f in frames):
        raise ValueError("Invalid decoded timeline")
    pts = [f["pts"] for f in frames]
    if timebase <= 0 or any(abs(tick) >= 2**53 for tick in pts) or any(a >= b for a, b in zip(pts, pts[1:])):
        raise ValueError("Invalid PTS values")
    return timebase, pts


def inside(point, polygon):
    return cv2.pointPolygonTest(np.asarray(polygon, np.float32), point, False) >= 0


def project(pixel, width, height, calibration, tracked):
    if not tracked:
        return None, "NO_TRACK_OBSERVATION"
    if calibration is None:
        return None, "UNCALIBRATED"
    u, v = pixel
    if not (0 <= u < width and 0 <= v < height):
        return None, "OUTSIDE_ENCODED_IMAGE"
    q = np.asarray(calibration["imageToWorld"]).reshape(3, 3) @ [u, v, 1]
    if not np.all(np.isfinite(q)) or abs(q[2]) < 1e-10:
        return None, "DEGENERATE_PROJECTION"
    point = (float(q[0] / q[2]), float(q[1] / q[2]))
    if not all(map(math.isfinite, point)):
        return None, "DEGENERATE_PROJECTION"
    if not inside(point, calibration["coveragePolygon"]):
        return None, "OUTSIDE_CALIBRATION_COVERAGE"
    min_x, min_y, max_x, max_y = calibration["bounds"]
    x, y = point
    if not (min_x <= x <= max_x and min_y <= y <= max_y):
        return None, "OUTSIDE_DESIGN_BOUNDS"
    floors = calibration["floors"]
    if floors and not any(inside(point, floor) for floor in floors):
        return None, "OUTSIDE_DESIGN_FLOOR"
    return [x, y, 0], "PROJECTED"


class Heatmap:
    cell_size = 0.5

    def __init__(self, fps):
        self.max_gap = 1.5 / fps
        self.previous = {}
        self.previous_index = None
        self.previous_time = None
        self.cells = {}

    def observe(self, index, timestamp, points):
        if self.previous_index == index - 1:
            delta = timestamp - self.previous_time
            if 0 < delta <= self.max_gap:
                for track, (x, y, _) in self.previous.items():
                    if track in points:
                        cell = (math.floor(x / self.cell_size) * self.cell_size,
                                math.floor(y / self.cell_size) * self.cell_size)
                        self.cells[cell] = self.cells.get(cell, 0.0) + delta
        self.previous_index, self.previous_time, self.previous = index, timestamp, points

    def result(self):
        return {"cellSize": self.cell_size, "seconds": sum(self.cells.values()),
                "cells": [{"x": x, "y": y, "seconds": seconds} for (x, y), seconds in self.cells.items()]}


def encode(row):
    print(json.dumps(row, allow_nan=False, separators=(",", ":")), flush=True)


def run(params):
    tick_seconds, pts = probe(params)
    source = Path(params["video"])
    _verify_asset(source, params["videoBytes"], params["videoSha256"])
    model = Path(params["model"])
    _verify_asset(model, MODEL_BYTES, MODEL_SHA256)
    cv2.setNumThreads(2)
    detector = YoloXTinyDetector.from_model_file(
        str(model), MODEL_SHA256, DetectorConfig(confidence_threshold=0.30, nms_threshold=0.45))
    tracker_config = ByteTrackConfig(nominal_frame_rate=params["fps"])
    tracker = ByteTrack(tracker_config)
    heat = Heatmap(params["fps"])
    calibration = params["projection"]
    width, height = params["width"], params["height"]
    scope = {key: params[key] for key in ("storeId", "cameraId", "revision", "runId")}
    scope["calibrationRevision"] = calibration["revision"] if calibration else None
    begin = perf_counter()
    detection_count = projected = 0
    work = []
    epoch = 1
    encode({"type": "start", **scope, "mode": "FILE_STREAM_INFERENCE", "width": width, "height": height,
            "timebase": {"numerator": tick_seconds.numerator, "denominator": tick_seconds.denominator},
            "firstPts": pts[0], "sourceWindow": [0, len(pts)],
            "projectionStatus": "CALIBRATED" if calibration else "UNCALIBRATED"})
    for index, rgb in enumerate(_decode(Path(params["ffmpeg"]), source, width, height, 0, len(pts))):
        frame_start = perf_counter()
        if index and float((pts[index] - pts[index - 1]) * tick_seconds) > heat.max_gap:
            tracker = ByteTrack(tracker_config)
            epoch += 1
        raw, _ = detector.infer(rgb)
        detections = [Detection(str(j), tuple(row["bounding_box"]["values"]), row["score"]) for j, row in enumerate(raw)]
        tracked = {o.detection_id: o.local_track_id for o in tracker.update(index, detections)
                   if o.observation_status == "OBSERVED"}
        boxes, points = [], {}
        for detection in detections:
            local = tracked.get(detection.detection_id)
            local_id = f'{scope["storeId"]}:{scope["cameraId"]}:{scope["runId"]}:{epoch}:{local}' if local is not None else None
            x1, _, x2, y2 = detection.xyxy
            footpoint = [(x1 + x2) / 2, y2]
            point, state = project(footpoint, width, height, calibration, local_id is not None)
            if point is not None:
                points[local_id] = point
            boxes.append({"xyxy": detection.xyxy, "score": detection.score, "localId": local_id,
                          "footpoint": footpoint, "floorPoint": point, "projectionStatus": state})
        seconds = float((pts[index] - pts[0]) * tick_seconds)
        heat.observe(index, seconds, points)
        ok, jpg = cv2.imencode(".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 78])
        if not ok:
            raise ValueError("JPEG serialization failed")
        duration = (perf_counter() - frame_start) * 1000
        work.append(duration)
        encode({"type": "frame", **scope, "index": index, "pts": pts[index], "timestampSeconds": seconds,
                "processed": True, "boxes": boxes, "jpegBase64": base64.b64encode(jpg).decode("ascii"),
                "processingMs": duration})
        detection_count += len(boxes)
        projected += len(points)
    encode({"type": "end", **scope, "frames": len(work), "droppedFrames": len(pts)-len(work),
            "detections": detection_count, "projected": projected, "elapsedMs": (perf_counter()-begin)*1000,
            "meanProcessingMs": float(np.mean(work)), "p95ProcessingMs": float(np.percentile(work, 95)),
            "heatmap": heat.result()})


if __name__ == "__main__":
    try:
        run(json.load(sys.stdin.buffer))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)
