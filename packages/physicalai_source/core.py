"""Raw-preserving source integration. No detector, Re-ID or metric execution."""
from __future__ import annotations

import hashlib
import itertools
import json
import math
import os
import sqlite3
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from packages.video_decoding.core import (
    FFMPEG_TIMEOUT_SECONDS,
    FFPROBE_TIMEOUT_SECONDS,
    DecodingError,
    RawVideoDecoder,
    subprocess_timeout,
)

ROOT = Path(__file__).resolve().parents[2]
PRODUCER_TIMEOUT_SECONDS = 3600
POLICY_SHA256 = "67075e9e93699b65a4e02bae36d066537e4c3092def38d4cc294481c5216a3d6"
POLICY_FILE = ROOT / "configs/sources/physicalai-scene041-1.0.0.json"
POLICY_BYTES = POLICY_FILE.read_bytes()
if hashlib.sha256(POLICY_BYTES).hexdigest() != POLICY_SHA256:
    raise ValueError("SOURCE_POLICY_INTEGRITY")
POLICY = json.loads(POLICY_BYTES)


class SourceError(ValueError):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def file_hash(file: Path) -> str:
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def strict_keys(value: dict, allowed: set[str]) -> None:
    if not isinstance(value, dict) or set(value) != allowed:
        raise SourceError("SOURCE_REQUEST_FIELDS_INVALID")


def authorize_request(request: dict, mode: str) -> Path:
    keys = {"mode", "dataset_scope", "policy_sha256", "authorized_root", "toolchain"}
    if mode == "GT":
        keys.add("output_directory")
    strict_keys(request, keys)
    if request["mode"] != mode or request["dataset_scope"] != POLICY["scope"] or request["policy_sha256"] != POLICY_SHA256:
        raise SourceError("SOURCE_SESSION_MISMATCH")
    expected = ROOT / POLICY["raw_root"]
    if os.path.normcase(str(Path(request["authorized_root"]).absolute())) != os.path.normcase(str(expected)):
        raise SourceError("SOURCE_ROOT_INVALID")
    if expected.resolve(strict=True) != expected or not expected.is_dir():
        raise SourceError("SOURCE_ROOT_REDIRECTION")
    strict_keys(request["toolchain"], {"ffmpeg_path", "ffprobe_path"})
    for name in ("ffmpeg", "ffprobe"):
        expected_tool = ROOT / ".tools/ffmpeg/bin" / (name + (".exe" if os.name == "nt" else ""))
        if Path(request["toolchain"][name + "_path"]).resolve(strict=True) != expected_tool.resolve(strict=True):
            raise SourceError("SOURCE_TOOLCHAIN_INVALID")
    return expected


def authorize_asset(root: Path, relative: str) -> Path:
    entry = POLICY["assets"].get(relative)
    if entry is None:
        raise SourceError("UNAPPROVED_RAW_ASSET")
    expected_root = ROOT / POLICY["raw_root"]
    if root != expected_root or root.resolve(strict=True) != expected_root:
        raise SourceError("SOURCE_ROOT_INVALID")
    asset = root / relative
    if asset.resolve(strict=True) != asset or not asset.is_file():
        raise SourceError("SOURCE_ASSET_REDIRECTION")
    if asset.stat().st_size != entry["size_bytes"] or file_hash(asset) != entry["sha256"]:
        raise SourceError("SOURCE_ASSET_INTEGRITY")
    return asset


def inspect_box(xywh, width=1920, height=1080) -> dict:
    if len(xywh) != 4 or not all(math.isfinite(x) for x in [*xywh, width, height]):
        raise SourceError("BBOX_NONFINITE_OR_SHAPE")
    x, y, w, h = xywh
    if min(w, h, width, height) <= 0:
        raise SourceError("BBOX_DEGENERATE")
    right, bottom = x + w, y + h
    if not all(math.isfinite(v) for v in [right, bottom]):
        raise SourceError("BBOX_EXTENT_NONFINITE")
    if right <= 0 or bottom <= 0 or x >= width or y >= height:
        status = "FULLY_OUTSIDE"
    elif x < 0 or y < 0 or right > width or bottom > height:
        status = "PARTIALLY_OUTSIDE"
    elif x == 0 or y == 0 or right == width or bottom == height:
        status = "TOUCHING_BOUNDARY"
    else:
        status = "INSIDE"
    return {"xywh": list(xywh), "arithmetic_xyxy": [x, y, right, bottom],
            "coordinate_space": "SOURCE_MONO_ENCODED_PIXELS", "endpoint_convention": "UNRESOLVED",
            "boundary_status": status, "transform": "RAW_XYWH_PRESERVED_ARITHMETIC_EXTENTS_ONLY"}


def probe_mono(video: Path, ffprobe: str, end: int = 300,
               *, deadline: float | None = None) -> tuple[dict, list[int]]:
    if type(end) is not int or not 0 < end <= 300:
        raise SourceError("SOURCE_FRAME_RANGE_INVALID")
    args = [ffprobe, "-v", "error", "-select_streams", "v:0", "-read_intervals", f"%+#{end + 30}",
            "-show_streams", "-show_frames", "-show_entries",
            "stream=width,height,time_base,r_frame_rate,avg_frame_rate,start_pts,nb_frames:frame=pts",
            "-of", "json", str(video)]
    timeout_code = "SOURCE_TIMESTAMP_PROBE_TIMEOUT"
    try:
        timeout = subprocess_timeout(FFPROBE_TIMEOUT_SECONDS, deadline, error_code=timeout_code)
        process = subprocess.run(args, check=False, capture_output=True, timeout=timeout)
    except (DecodingError, subprocess.TimeoutExpired) as error:
        raise SourceError(timeout_code, f"{timeout_code}: {error}") from error
    except OSError as error:
        raise SourceError("SOURCE_TIMESTAMP_PROBE_FAILED", str(error)) from error
    if process.returncode != 0:
        raise SourceError("SOURCE_TIMESTAMP_PROBE_FAILED", process.stderr.decode(errors="replace")[-2000:])
    try:
        data = json.loads(process.stdout)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise SourceError("SOURCE_TIMESTAMP_PROBE_INVALID") from error
    if not isinstance(data, dict):
        raise SourceError("SOURCE_TIMESTAMP_PROBE_INVALID")
    streams = data.get("streams")
    if not isinstance(streams, list) or len(streams) != 1 or not isinstance(streams[0], dict):
        raise SourceError("SOURCE_STREAM_INVALID")
    stream = streams[0]
    frames = data.get("frames")
    if not isinstance(frames, list) or len(frames) < end:
        raise SourceError("SOURCE_TIMESTAMP_MISSING")
    frames = frames[:end]
    if any(not isinstance(f, dict) or type(f.get("pts")) is not int for f in frames):
        raise SourceError("SOURCE_TIMESTAMP_MISSING")
    pts = [f["pts"] for f in frames]
    if any(b <= a for a, b in itertools.pairwise(pts)):
        raise SourceError("SOURCE_TIMESTAMP_NONMONOTONIC")
    return stream, pts


def require_source_timeline(stream: dict, pts: list[int]) -> None:
    if stream.get("width") != 1920 or stream.get("height") != 1080 or stream.get("time_base") != "1/15360" or stream.get("r_frame_rate") != "30/1" or stream.get("avg_frame_rate") != "30/1":
        raise SourceError("SOURCE_TIMELINE_INCOMPATIBLE")
    if pts != list(range(0, len(pts) * 512, 512)):
        raise SourceError("SOURCE_ACTUAL_PTS_BINDING_MISMATCH")


def frame_context(camera: str, index: int, pts: int | None, *, width: int = 1920, height: int = 1080, status="AVAILABLE") -> dict:
    if camera not in POLICY["camera_ids"] or type(index) is not int or not 0 <= index < 300:
        raise SourceError("SOURCE_CAMERA_FRAME_INVALID")
    if type(pts) is not int and (pts is not None or status == "AVAILABLE"):
        raise SourceError("SOURCE_CAMERA_FRAME_INVALID")
    timestamp = {"status": "MISSING", "source": "UNKNOWN"}
    if pts is not None:
        timestamp = {"status": "AVAILABLE", "source": "PRESENTATION_TIMESTAMP", "ticks": pts,
                     "timebase": POLICY["timeline"]["timebase"]}
    return {"dataset_scope": POLICY["scope"], "camera_id": camera, "sensor_id": camera + ":rgb", "publisher_camera_id": int(camera.split("_")[1]),
            "source_frame_index": index, "timeline_id": POLICY["timeline"]["timeline_id"], "video_asset_id": "video:" + camera,
            "timestamp": timestamp,
            "image": {"width": width, "height": height, "coordinate_space": "MONO_ENCODED_PIXELS"}, "status": status,
            "physical_synchronization": "UNVERIFIED", "layout": "FULL_MONO_VIEW_NO_CROP"}


def iter_mono_frames(video: Path, camera: str, ffmpeg: str, ffprobe: str, end: int = 300,
                     *, deadline: float | None = None):
    """Yield camera-local observations with verified PTS or MISSING/UNKNOWN.

    Pass the same absolute monotonic deadline for every camera in a producer run.
    Failed observations carry their reason in context.error_code and have rgb=None.
    """
    if camera not in POLICY["camera_ids"]:
        raise SourceError("SOURCE_CAMERA_FRAME_INVALID")
    if type(end) is not int or not 0 < end <= 300:
        raise SourceError("SOURCE_FRAME_RANGE_INVALID")
    try:
        stream, pts = probe_mono(video, ffprobe, end, deadline=deadline)
        require_source_timeline(stream, pts)
    except SourceError as error:
        for index in range(end):
            context = frame_context(camera, index, None, status="TIMESTAMP_PROBE_FAILED")
            yield {"context": {**context, "error_code": error.code}, "rgb": None}
        return

    failure = None
    decoder = None
    try:
        try:
            decoder = RawVideoDecoder(ffmpeg_path=ffmpeg, asset_path=str(video), stream_ordinal=0,
                                      width=stream["width"], height=stream["height"],
                                      timeout_seconds=FFMPEG_TIMEOUT_SECONDS, deadline=deadline)
        except DecodingError as error:
            failure = {"status": "DECODE_FAILED", "error_code": error.code}
        for index in range(end):
            context = frame_context(camera, index, pts[index])
            rgb = None
            if failure is None:
                assert decoder is not None
                try:
                    pixels = next(decoder)
                    rgb = np.frombuffer(pixels, dtype=np.uint8).reshape(stream["height"], stream["width"], 3)
                except StopIteration:
                    failure = {"status": "MISSING_DECODED_FRAME", "error_code": "MISSING_DECODED_FRAME"}
                except DecodingError as error:
                    failure = {"status": "DECODE_FAILED", "error_code": error.code}
            yield {"context": {**context, **failure} if failure else context, "rgb": rgb}
    finally:
        if decoder is not None:
            decoder.close()


def run_frame_adapter(request: dict) -> dict:
    root = authorize_request(request, "FRAMES")
    contexts = []
    for camera in POLICY["camera_ids"]:
        video = authorize_asset(root, camera + "/video.mp4")
        for observation in iter_mono_frames(video, camera, **{k: request["toolchain"][k + "_path"] for k in ("ffmpeg", "ffprobe")}):
            context = observation["context"]
            if observation["rgb"] is not None:
                context = {**context, "pixel_sha256": hashlib.sha256(observation["rgb"]).hexdigest()}
            contexts.append(context)
    return {"contexts": contexts, "available": sum(x["status"] == "AVAILABLE" for x in contexts),
            "requested": len(POLICY["camera_ids"]) * 300, "ordering": "CAMERA_THEN_SOURCE_FRAME", "rgb_frames_persisted": 0}


def gt_frame(camera: str, index: int, pts: int) -> dict:
    c = frame_context(camera, index, pts)
    return {k: c[k] for k in ("camera_id", "sensor_id", "publisher_camera_id", "source_frame_index", "timeline_id", "timestamp")}


def availability_record(camera: str, index: int, pts: int, count: int, *, invalid=False) -> dict:
    if type(count) is not int or count < 0:
        raise SourceError("ANNOTATION_COUNT_INVALID")
    status = "INVALID_OR_UNAVAILABLE" if invalid else "ANNOTATION_PRESENT_COMPLETENESS_UNRESOLVED" if count else "ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED"
    return {"schema_version": "1.0.0", "record_type": "PHYSICALAI_ANNOTATION_AVAILABILITY", "record_id": f"gtavail:scene041:{camera}:{index}",
            "data_mode": "GROUND_TRUTH", "dataset_scope": POLICY["scope"], "frame": gt_frame(camera, index, pts), "provenance": "synthetic",
            "source_annotation": source_annotation(), "annotation_status": status, "observed_annotation_count": count,
            "completeness": "UNRESOLVED", "verified_negative": False, "automatic_false_positive_scoring": False}


def source_annotation() -> dict:
    return {"relative_path": "ground_truth.txt", "sha256": POLICY["assets"]["ground_truth.txt"]["sha256"], "revision": POLICY["scope"]["dataset_revision"], "normalization": "physicalai-raw-preserving-1.0.0"}


def parse_gt_row(raw: bytes) -> tuple[list[str], int, int, int, list[float]]:
    if len(raw) > POLICY["gt"]["maximum_line_bytes"]:
        raise SourceError("GT_LINE_LIMIT")
    fields = raw.decode("ascii").split()
    if len(fields) != 9 or any(len(x) > 64 for x in fields):
        raise SourceError("GT_FIELD_COUNT")
    try:
        if any(not x.lstrip("+-").isdigit() for x in fields[:3]):
            raise ValueError("noninteger identifier")
        camera, obj, index = map(int, fields[:3])
        values = list(map(float, fields[3:]))
    except ValueError as error:
        raise SourceError("GT_NUMERIC_PARSE") from error
    if camera not in range(361, 371) or obj < 0 or type(index) is not int or not 0 <= index < POLICY["timeline"]["container_frame_count"]:
        raise SourceError("GT_CAMERA_FRAME_INVALID")
    if not all(math.isfinite(x) for x in values):
        raise SourceError("GT_NONFINITE")
    inspect_box(values[:4])
    return fields, camera, obj, index, values


class JsonlSink:
    def __init__(self, path: Path):
        self.stream = path.open("xb")
        self.hash = hashlib.sha256()
        self.bytes = 0
        self.count = 0

    def write(self, record: dict) -> None:
        data = (json.dumps(record, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()
        self.bytes += len(data)
        self.count += 1
        if len(data) > 16384 or self.bytes > 64 * 1024 * 1024 or self.count > 100000:
            raise SourceError("NORMALIZED_GT_OUTPUT_LIMIT")
        self.stream.write(data)
        self.hash.update(data)

    def close(self) -> dict:
        self.stream.close()
        return {"sha256": self.hash.hexdigest(), "size_bytes": self.bytes, "record_count": self.count}


def normalize_ground_truth(request: dict) -> dict:
    root = authorize_request(request, "GT")
    source = authorize_asset(root, "ground_truth.txt")
    # This exception authorizes this exact69,702,246-byte hash, not a caller limit.
    if source.stat().st_size != POLICY["gt"]["maximum_bytes"]:
        raise SourceError("EXACT_SOURCE_GT_SIZE_REQUIRED")
    allowed_output = ROOT / "reports/generated/physicalai-integration"
    output = Path(request["output_directory"])
    if not output.is_dir() or not output.resolve().is_relative_to(allowed_output.resolve()) or output.resolve() != output:
        raise SourceError("GT_OUTPUT_ROOT_INVALID")
    os.environ["TEMP"] = os.environ["TMP"] = str(output)
    timings = {}
    for camera in POLICY["camera_ids"]:
        video = authorize_asset(root, camera + "/video.mp4")
        stream, pts = probe_mono(video, request["toolchain"]["ffprobe_path"])
        require_source_timeline(stream, pts)
        timings[camera] = pts
    gt_sink, availability_sink = JsonlSink(output / "gt.jsonl"), JsonlSink(output / "annotation-availability.jsonl")
    index_path = output / "gt-duplicate-index.sqlite"
    if index_path.exists():
        raise SourceError("NEW_GT_RUN_REQUIRED")
    db = sqlite3.connect(index_path)
    db.execute("PRAGMA cache_size=-8192")
    db.execute("PRAGMA temp_store=FILE")
    db.execute("CREATE TABLE keys_seen(cam INTEGER,frame INTEGER,obj INTEGER,PRIMARY KEY(cam,frame,obj)) WITHOUT ROWID")
    per_camera = Counter()
    frame_counts = Counter()
    track_frames = defaultdict(set)
    track_counts = Counter()
    simultaneous = defaultdict(set)
    boxes = Counter()
    source_count = 0
    consumed_bytes = 0
    consumed_hash = hashlib.sha256()
    try:
        with source.open("rb") as stream:
            while raw := stream.readline(POLICY["gt"]["maximum_line_bytes"] + 1):
                # Bind provenance to the bytes consumed, even if the path is replaced
                # after authorization and restored before the final path check.
                consumed_bytes += len(raw)
                if consumed_bytes > POLICY["gt"]["maximum_bytes"]:
                    raise SourceError("GT_CONSUMED_BYTE_LIMIT")
                consumed_hash.update(raw)
                source_count += 1
                if source_count > POLICY["gt"]["maximum_rows"]:
                    raise SourceError("GT_ROW_LIMIT")
                fields, number, obj, index, values = parse_gt_row(raw)
                if db.execute("INSERT OR IGNORE INTO keys_seen VALUES(?,?,?)", (number, index, obj)).rowcount != 1:
                    raise SourceError("GT_DUPLICATE_KEY")
                if source_count % 10000 == 0:
                    db.commit()
                if not 0 <= index < 300:
                    continue
                camera = f"camera_{number:04d}"
                box = inspect_box(values[:4])
                record = {"schema_version": "1.0.0", "record_type": "PHYSICALAI_GT_OBSERVATION", "record_id": f"gt:scene041:{camera}:{index}:{obj}",
                          "data_mode": "GROUND_TRUTH", "dataset_scope": POLICY["scope"], "frame": gt_frame(camera, index, timings[camera][index]),
                          "source_annotation": {**source_annotation(), "source_line": source_count, "raw_fields": fields}, "provenance": "synthetic",
                          "publisher_object_id": obj, "camera_scoped_gt_id": f"gt:{POLICY['scope']['session_id']}:{camera}:{obj}",
                          "raw_box": box, "raw_world": {"xy": values[4:], "unit": "unknown", "semantics": "PUBLISHER_PROJECTED_BOTTOM_POINT_UNRESOLVED_AXES_ORIGIN_UNIT", "world_scoring_enabled": False},
                          "evaluation_eligibility": "PROTOCOL_APPROVAL_REQUIRED"}
                gt_sink.write(record)
                per_camera[camera] += 1
                frame_counts[(camera, index)] += 1
                track_frames[(camera, obj)].add(index)
                track_counts[(camera, obj)] += 1
                simultaneous[(index, obj)].add(camera)
                boxes[box["boundary_status"]] += 1
        if consumed_bytes != POLICY["gt"]["maximum_bytes"] or consumed_hash.hexdigest() != POLICY["assets"]["ground_truth.txt"]["sha256"]:
            raise SourceError("GT_CONSUMED_SOURCE_INTEGRITY")
        db.commit()
        unique = db.execute("SELECT COUNT(*) FROM keys_seen").fetchone()[0]
        if unique != source_count or db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise SourceError("GT_DUPLICATE_ACCOUNTING_FAILED")
        for camera in POLICY["camera_ids"]:
            for index in range(300):
                availability_sink.write(availability_record(camera, index, timings[camera][index], frame_counts[(camera, index)]))
    finally:
        db.close()
        gt_integrity = gt_sink.close()
        availability_integrity = availability_sink.close()
        if index_path.resolve().is_relative_to(output.resolve()):
            index_path.unlink(missing_ok=True)
    # Reuse existing path/size/hash authorization to reject persistent redirection.
    authorize_asset(root, "ground_truth.txt")
    ids = {obj for _, obj in track_frames}
    cameras_by_id = {obj: {cam for cam, oid in track_frames if oid == obj} for obj in ids}
    gaps = sum(sum(b > a + 1 for a, b in itertools.pairwise(sorted(frames))) for frames in track_frames.values())
    pair_counts = Counter()
    for cameras in simultaneous.values():
        pair_counts.update(itertools.combinations(sorted(cameras), 2))
    query_count = sum(count for (cam, obj), count in track_counts.items() if len(cameras_by_id[obj]) > 1)
    summary = {"source_annotations": source_count, "normalized_annotations": gt_integrity["record_count"], "global_publisher_ids": len(ids), "camera_scoped_tracks": len(track_frames),
               "annotation_gaps": gaps, "continuity_segments": len(track_frames) + gaps, "multicamera_identities": sum(len(cams) > 1 for cams in cameras_by_id.values()),
               "simultaneous_multicamera_identity_frame_groups": sum(len(cams) > 1 for cams in simultaneous.values()), "positive_observation_pairs": sum(pair_counts.values()),
               "positive_camera_pairs": sum(n > 0 for n in pair_counts.values()), "potential_crosscamera_queries": query_count,
               "partially_outside_boxes": boxes["PARTIALLY_OUTSIDE"], "fully_outside_boxes": boxes["FULLY_OUTSIDE"], "duplicate_full_keys": 0, "duplicate_pilot_keys": 0,
               "per_camera_records": dict(per_camera), "annotation_absent_camera_frames": sum(frame_counts[(cam, i)] == 0 for cam in POLICY["camera_ids"] for i in range(300)),
               "annotation_absent_indices": {cam: [i for i in range(300) if frame_counts[(cam, i)] == 0] for cam in POLICY["camera_ids"]},
               "world_scoring": "BLOCKED_UNRESOLVED_WORLD_SEMANTICS", "scientific_evaluation": "NOT_EVALUATED"}
    artifacts = []
    for name, kind, integrity in [("gt.jsonl", "GT_OBSERVATIONS", gt_integrity), ("annotation-availability.jsonl", "ANNOTATION_AVAILABILITY", availability_integrity)]:
        manifest = {"schema_version": "1.0.0", "artifact_kind": kind, "data_mode": "GROUND_TRUTH", "dataset_scope": POLICY["scope"], "relative_path": name,
                    "integrity": integrity, "status": "COMPLETE", "normalizer": "physicalai-raw-preserving-1.0.0"}
        (output / (name + ".manifest.json")).write_text(json.dumps(manifest, sort_keys=True, indent=2) + "\n", encoding="utf-8")
        artifacts.append(manifest)
    return {"summary": summary, "artifacts": artifacts}


def verify_runtime_binding(request: dict) -> dict:
    from dataclasses import asdict

    from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig

    strict_keys(request, {"mode", "dataset_scope", "configuration"})
    expected = {**asdict(ByteTrackConfig()), "nominal_frame_rate": 30}
    if request["mode"] != "RUNTIME" or request["dataset_scope"] != POLICY["scope"] or request["configuration"] != expected:
        raise SourceError("RUNTIME_SOURCE_BINDING_INVALID")
    tracker = ByteTrack(ByteTrackConfig(**request["configuration"]))
    if tracker.max_time_lost != 30:
        raise SourceError("RUNTIME_IMPLEMENTATION_CONTRADICTS_BINDING")
    return {"max_time_lost": tracker.max_time_lost, "expiry_comparison": "frame_id - track.end_frame > max_time_lost",
            "kalman_dt": "ONE_UPDATE", "actual_observations_processed": 0,
            "implementation_sha256": file_hash(ROOT / "packages/local_tracking/bytetrack.py")}
