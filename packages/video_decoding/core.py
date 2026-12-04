"""Bounded-memory FFmpeg decoding with explicit timestamp and crop provenance."""

from __future__ import annotations

import ctypes
import itertools
import json
import os
import platform
import statistics
import subprocess
import threading
import time
import tracemalloc
from collections.abc import Iterator
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from subprocess import TimeoutExpired
from types import TracebackType
from typing import Any, BinaryIO, Self

import cv2
import numpy as np


class DecodingError(RuntimeError):
    """A structured decoding failure that must not be hidden as a partial success."""

    def __init__(self, code: str, message: str, details: Any = None) -> None:
        super().__init__(message)
        self.code = code
        self.details = details

    def as_dict(self) -> dict[str, Any]:
        return {"code": self.code, "message": str(self), "details": self.details}


@dataclass(frozen=True)
class CropRectangle:
    x: int
    y: int
    width: int
    height: int

    def as_dict(self) -> dict[str, int]:
        return {"x": self.x, "y": self.y, "width": self.width, "height": self.height}


def _is_relative_to(candidate: Path, root: Path) -> bool:
    try:
        candidate.relative_to(root)
        return True
    except ValueError:
        return False


def validate_contract(contract: dict[str, Any]) -> dict[str, Any]:
    """Validate the Node-issued contract and recheck canonical containment in Python."""
    if contract.get("contract_version") != "1.0.0":
        raise DecodingError("CONTRACT_VERSION_UNSUPPORTED", "Unsupported decoding contract version.")
    root_value = contract.get("authorized_dataset_root")
    if not isinstance(root_value, str) or not root_value:
        raise DecodingError("AUTHORIZED_ROOT_REQUIRED", "A canonical authorized root is required.")
    try:
        root = Path(root_value).resolve(strict=True)
    except OSError as error:
        raise DecodingError("AUTHORIZED_ROOT_MISSING", "Authorized root is unavailable.", str(error)) from error
    if not root.is_dir():
        raise DecodingError("AUTHORIZED_ROOT_NOT_DIRECTORY", "Authorized root is not a directory.")
    cameras = contract.get("cameras")
    if not isinstance(cameras, list) or not cameras:
        raise DecodingError("CONTRACT_CAMERAS_MISSING", "The decoding contract has no cameras.")
    for camera in cameras:
        supplied = camera.get("canonical_asset_path")
        if not isinstance(supplied, str) or not Path(supplied).is_absolute():
            raise DecodingError("ASSET_PATH_INVALID", "Decoder assets must be absolute canonical paths.")
        try:
            asset = Path(supplied).resolve(strict=True)
        except OSError as error:
            raise DecodingError("VIDEO_ASSET_MISSING", f"Video asset is unavailable: {camera.get('camera_id')}", str(error)) from error
        if not _is_relative_to(asset, root):
            raise DecodingError("PATH_REDIRECTION_ESCAPE", "Video asset resolves outside the authorized root.")
        if os.path.normcase(str(asset)) != os.path.normcase(supplied):
            raise DecodingError("CANONICAL_PATH_MISMATCH", "Node/Python canonical asset paths disagree.")
        if not asset.is_file():
            raise DecodingError("VIDEO_ASSET_NOT_REGULAR", "Video asset must be a regular file.")
    for key in ("ffmpeg_path", "ffprobe_path"):
        value = contract.get("toolchain", {}).get(key)
        if not isinstance(value, str) or not Path(value).is_file():
            raise DecodingError("DECODER_TOOL_MISSING", f"Required executable '{key}' is unavailable.")
    artifact_root = contract.get("artifact_root")
    if artifact_root is not None and not Path(artifact_root).is_absolute():
        raise DecodingError("ARTIFACT_ROOT_INVALID", "Artifact root must be absolute when provided.")
    return contract


def validate_crop_rectangle(rectangle: CropRectangle, frame_width: int, frame_height: int) -> None:
    if min(rectangle.x, rectangle.y, rectangle.width, rectangle.height) < 0:
        raise DecodingError("CROP_RECTANGLE_INVALID", "Crop rectangle values cannot be negative.")
    if rectangle.width == 0 or rectangle.height == 0:
        raise DecodingError("CROP_RECTANGLE_INVALID", "Crop rectangle must have positive area.")
    if rectangle.x + rectangle.width > frame_width or rectangle.y + rectangle.height > frame_height:
        raise DecodingError("CROP_RECTANGLE_INVALID", "Crop rectangle exceeds encoded-frame bounds.")


def encoded_to_region(x: int, y: int, rectangle: CropRectangle) -> tuple[int, int]:
    if not (rectangle.x <= x < rectangle.x + rectangle.width and rectangle.y <= y < rectangle.y + rectangle.height):
        raise DecodingError("PIXEL_OUTSIDE_REGION", "Encoded pixel is outside the crop rectangle.")
    return x - rectangle.x, y - rectangle.y


def region_to_encoded(x: int, y: int, rectangle: CropRectangle) -> tuple[int, int]:
    if not (0 <= x < rectangle.width and 0 <= y < rectangle.height):
        raise DecodingError("PIXEL_OUTSIDE_REGION", "Region-local pixel is outside the crop rectangle.")
    return x + rectangle.x, y + rectangle.y


def stereo_rectangles(width: int, height: int, layout: str) -> tuple[CropRectangle, CropRectangle]:
    if layout != "side-by-side":
        raise DecodingError("STEREO_LAYOUT_UNSUPPORTED", f"Unsupported stereo layout '{layout}'.")
    if width <= 0 or height <= 0 or width % 2 != 0:
        raise DecodingError("STEREO_DIMENSIONS_INVALID", "Side-by-side width must be positive and even.")
    half = width // 2
    left = CropRectangle(0, 0, half, height)
    right = CropRectangle(half, 0, half, height)
    validate_crop_rectangle(left, width, height)
    validate_crop_rectangle(right, width, height)
    return left, right


def extract_stereo_regions(frame_rgb: np.ndarray, layout: str) -> tuple[np.ndarray, np.ndarray, CropRectangle, CropRectangle]:
    if frame_rgb.dtype != np.uint8 or frame_rgb.ndim != 3 or frame_rgb.shape[2] != 3:
        raise DecodingError("FRAME_FORMAT_INVALID", "Expected an RGB uint8 HxWx3 frame.")
    height, width, _ = frame_rgb.shape
    left_rect, right_rect = stereo_rectangles(width, height, layout)
    left = frame_rgb[:, left_rect.x : left_rect.x + left_rect.width, :]
    right = frame_rgb[:, right_rect.x : right_rect.x + right_rect.width, :]
    if left.shape != (height, left_rect.width, 3) or right.shape != (height, right_rect.width, 3):
        raise DecodingError("STEREO_EXTRACTION_FAILED", "Extracted region dimensions are incorrect.")
    return left, right, left_rect, right_rect


def _parse_fraction(raw: str) -> Fraction:
    try:
        value = Fraction(raw)
    except (ValueError, ZeroDivisionError) as error:
        raise DecodingError("TIMEBASE_INVALID", f"Invalid rational timebase '{raw}'.") from error
    if value <= 0:
        raise DecodingError("TIMEBASE_INVALID", "Timebase must be positive.")
    return value


def _integer_or_none(value: Any) -> int | None:
    if value in (None, "", "N/A"):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def make_frame_record(
    *, contract: dict[str, Any], camera: dict[str, Any], timing: dict[str, Any],
    decoded_index: int, width: int, height: int,
) -> dict[str, Any]:
    time_base_raw = timing["time_base"]
    time_base = _parse_fraction(time_base_raw)
    pts = _integer_or_none(timing.get("pts"))
    best_effort = _integer_or_none(timing.get("best_effort_timestamp"))
    if pts is not None:
        timestamp, provenance = pts, "OBSERVED_FFPROBE_DECODED_FRAME_PTS"
    elif best_effort is not None:
        timestamp, provenance = best_effort, "OBSERVED_FFPROBE_BEST_EFFORT_TIMESTAMP"
    else:
        timestamp, provenance = None, "MISSING"
    first_timestamp = timing.get("first_timestamp")
    relative_ticks = timestamp - first_timestamp if timestamp is not None and first_timestamp is not None else None
    duration_ticks = _integer_or_none(timing.get("duration"))
    return {
        "dataset_id": contract["dataset"]["dataset_id"], "site_id": contract["dataset"]["site_id"],
        "session_id": contract["dataset"]["session_id"], "camera_id": camera["camera_id"],
        "stream_id": camera["stream_id"], "source_asset_id": camera["source_asset_id"],
        "source_stream_index": timing["source_stream_index"], "decoded_frame_index": decoded_index,
        "presentation_frame_index": decoded_index,
        "source_timestamp_ticks": str(timestamp) if timestamp is not None else None,
        "best_effort_timestamp_ticks": str(best_effort) if best_effort is not None else None,
        "source_time_base": time_base_raw,
        "presentation_time_seconds": float(timestamp * time_base) if timestamp is not None else None,
        "stream_relative_ticks": str(relative_ticks) if relative_ticks is not None else None,
        "stream_relative_time_seconds": float(relative_ticks * time_base) if relative_ticks is not None else None,
        "session_relative_time_seconds": None,
        "frame_duration_ticks": str(duration_ticks) if duration_ticks is not None else None,
        "frame_duration_seconds": float(duration_ticks * time_base) if duration_ticks is not None else None,
        "timestamp_provenance": provenance,
        "synchronization_status": "METADATA_ALIGNED_PHYSICAL_SYNC_UNVERIFIED",
        "dimensions": {"width": width, "height": height},
        "color_format": {"name": "RGB24", "dtype": "uint8", "channel_order": "RGB"},
        "decode_status": "EMITTED",
    }


def analyze_frame_timing(timings: list[dict[str, Any]]) -> dict[str, Any]:
    observed = [_integer_or_none(item.get("pts")) for item in timings]
    effective = [pts if pts is not None else _integer_or_none(item.get("best_effort_timestamp")) for pts, item in zip(observed, timings)]
    present = [value for value in effective if value is not None]
    time_base_raw = timings[0]["time_base"] if timings else None
    time_base = _parse_fraction(time_base_raw) if time_base_raw else None
    duplicates = len(present) - len(set(present))
    non_monotonic = sum(right < left for left, right in itertools.pairwise(present))
    intervals = [right - left for left, right in itertools.pairwise(present) if right > left]
    interval_seconds = [float(value * time_base) for value in intervals] if time_base else []
    durations = [_integer_or_none(item.get("duration")) for item in timings]
    last_duration = durations[-1] if durations else None
    span_ticks = present[-1] - present[0] if len(present) >= 2 else 0 if len(present) == 1 else None
    coverage_ticks = span_ticks + last_duration if span_ticks is not None and last_duration is not None else None
    stats = None
    if interval_seconds:
        stats = {"minimum": min(interval_seconds), "maximum": max(interval_seconds),
                 "mean": statistics.fmean(interval_seconds), "median": statistics.median(interval_seconds),
                 "standard_deviation": statistics.pstdev(interval_seconds)}
    return {
        "evidence_level": "decoded-frame", "decoded_frame_metadata_count": len(timings),
        "missing_pts": sum(value is None for value in observed),
        "missing_effective_timestamp": sum(value is None for value in effective),
        "duplicate_presentation_timestamps": duplicates,
        "non_monotonic_presentation_timestamps": non_monotonic,
        "first_timestamp_ticks": str(present[0]) if present else None,
        "last_timestamp_ticks": str(present[-1]) if present else None, "time_base": time_base_raw,
        "presentation_span_seconds": float(span_ticks * time_base) if span_ticks is not None and time_base else None,
        "decoded_coverage_seconds": float(coverage_ticks * time_base) if coverage_ticks is not None and time_base else None,
        "intervals_seconds": stats,
        "timing_status": "VERIFIED_MONOTONIC" if present and duplicates == 0 and non_monotonic == 0 else "ANOMALY",
    }


FFPROBE_TIMEOUT_SECONDS = 30
FFMPEG_TIMEOUT_SECONDS = 90


def subprocess_timeout(timeout_seconds: float, deadline: float | None, *, error_code: str) -> float:
    """Bound a subprocess timeout by an absolute time.monotonic() deadline."""
    if deadline is not None:
        remaining = deadline - time.monotonic()
        if not remaining > 0:
            raise DecodingError(error_code, "Deadline expired before subprocess startup.")
        timeout_seconds = min(timeout_seconds, remaining)
    if not timeout_seconds > 0:
        raise DecodingError(error_code, "No subprocess time budget remains.")
    return timeout_seconds


def probe_frames(ffprobe_path: str, asset_path: str, stream_ordinal: int, timeout_seconds: float,
                 *, deadline: float | None = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    args = [ffprobe_path, "-v", "error", "-select_streams", f"v:{stream_ordinal}", "-show_entries",
            "stream=index,codec_type,codec_name,pix_fmt,width,height,time_base,nb_frames:frame=media_type,stream_index,pts,best_effort_timestamp,duration,pkt_duration,width,height,pix_fmt",
            "-show_streams", "-show_frames", "-of", "json", asset_path]
    try:
        timeout_seconds = subprocess_timeout(min(timeout_seconds, FFPROBE_TIMEOUT_SECONDS), deadline,
                                             error_code="FFPROBE_FRAME_TIMEOUT")
        result = subprocess.run(args, check=False, capture_output=True, text=True, timeout=timeout_seconds)
    except subprocess.TimeoutExpired as error:
        raise DecodingError("FFPROBE_FRAME_TIMEOUT", "Decoded-frame metadata probe timed out.") from error
    if result.returncode != 0:
        raise DecodingError("FFPROBE_FRAME_FAILED", "Decoded-frame metadata probe failed.", result.stderr[-4000:])
    try:
        payload = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise DecodingError("FFPROBE_FRAME_JSON_INVALID", "Decoded-frame probe returned invalid JSON.") from error
    streams = [stream for stream in payload.get("streams", []) if stream.get("codec_type") == "video"]
    if len(streams) != 1:
        raise DecodingError("FFPROBE_STREAM_SELECTION_INVALID", "Exactly one selected video stream is required.")
    stream = streams[0]
    time_base = stream.get("time_base")
    _parse_fraction(time_base)
    frames = [frame for frame in payload.get("frames", []) if frame.get("media_type") == "video"]
    first_timestamp = next((_integer_or_none(frame.get("pts")) for frame in frames if _integer_or_none(frame.get("pts")) is not None), None)
    if first_timestamp is None:
        first_timestamp = next((_integer_or_none(frame.get("best_effort_timestamp")) for frame in frames if _integer_or_none(frame.get("best_effort_timestamp")) is not None), None)
    normalized = [{"source_stream_index": _integer_or_none(frame.get("stream_index")), "pts": frame.get("pts"),
                   "best_effort_timestamp": frame.get("best_effort_timestamp"),
                   "duration": frame.get("duration", frame.get("pkt_duration")),
                   "width": _integer_or_none(frame.get("width")), "height": _integer_or_none(frame.get("height")),
                   "pixel_format": frame.get("pix_fmt"), "time_base": time_base, "first_timestamp": first_timestamp}
                  for frame in frames]
    return stream, normalized


class RawVideoDecoder(Iterator[bytes]):
    """Iterate fixed-size RGB frames and always terminate the child process on close."""

    def __init__(self, *, ffmpeg_path: str, asset_path: str, stream_ordinal: int,
                 width: int, height: int, timeout_seconds: float, deadline: float | None = None,
                 count_wait_only: bool = False) -> None:
        self.frame_size = width * height * 3
        self._stderr = bytearray()
        self._timed_out = False
        self._finished = False
        self._timer: threading.Timer | None = None
        self._deadline = deadline
        timeout_seconds = min(timeout_seconds, FFMPEG_TIMEOUT_SECONDS)
        self._remaining_wait = timeout_seconds if count_wait_only else None
        args = [ffmpeg_path, "-v", "error", "-nostdin", "-noautorotate", "-i", asset_path,
                "-map", f"0:v:{stream_ordinal}", "-fps_mode", "passthrough",
                "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]
        started = time.monotonic()
        timeout = subprocess_timeout(timeout_seconds, deadline,
                                     error_code="FFMPEG_DECODE_TIMEOUT")
        self.process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
        self._stderr_thread = threading.Thread(target=self._drain_stderr, daemon=True)
        self._stderr_thread.start()
        if not count_wait_only:
            self._start_timer(max(0.0, timeout - (time.monotonic() - started)))

    def _start_timer(self, timeout: float) -> None:
        self._timer = threading.Timer(timeout, self._timeout)
        self._timer.daemon = True
        self._timer.start()

    def _stop_timer(self) -> None:
        if self._timer is not None:
            self._timer.cancel()
            self._timer.join()
            self._timer = None

    def _timeout(self) -> None:
        if self.process.poll() is None:
            self._timed_out = True
            self.process.kill()
            self.process.wait()

    def _drain_stderr(self) -> None:
        assert self.process.stderr is not None
        while chunk := self.process.stderr.read(8192):
            if len(self._stderr) < 65536:
                self._stderr.extend(chunk[: 65536 - len(self._stderr)])

    def __iter__(self) -> RawVideoDecoder:
        return self

    def __next__(self) -> bytes:
        if self._finished:
            raise StopIteration
        if self._remaining_wait is None:
            buffer, return_code = self._read_frame()
        else:
            buffer, return_code = self._read_with_budget()
        if self._timed_out or return_code is not None:
            self._finish(len(buffer), return_code)
            raise StopIteration
        return bytes(buffer)

    def _read_with_budget(self) -> tuple[bytearray, int | None]:
        """Charge a camera's shared budget only while reading or waiting after EOF."""
        assert self._remaining_wait is not None
        try:
            started = time.monotonic()
            timeout = subprocess_timeout(self._remaining_wait, self._deadline, error_code="FFMPEG_DECODE_TIMEOUT")
            self._start_timer(max(0.0, timeout - (time.monotonic() - started)))
            try:
                return self._read_frame()
            finally:
                elapsed = time.monotonic() - started
                # Join a racing callback before accepting RGB or starting the next read.
                self._stop_timer()
                self._remaining_wait -= elapsed
                self._timed_out |= elapsed >= timeout
        except BaseException:
            self.close()
            raise

    def _read_frame(self) -> tuple[bytearray, int | None]:
        assert self.process.stdout is not None
        buffer = bytearray()
        while len(buffer) < self.frame_size:
            chunk = self.process.stdout.read(self.frame_size - len(buffer))
            if not chunk:
                break
            buffer.extend(chunk)
        if self._timed_out or len(buffer) != self.frame_size:
            # Keep the watchdog armed even if stdout closed before the process exited.
            return buffer, self.process.wait()
        return buffer, None

    def _finish(self, buffered_bytes: int, return_code: int | None) -> None:
        self.close()
        if self._timed_out:
            raise DecodingError("FFMPEG_DECODE_TIMEOUT", "FFmpeg decoding timed out.")
        if buffered_bytes:
            raise DecodingError("INCOMPLETE_PIXEL_BUFFER", f"Decoder emitted {buffered_bytes} of {self.frame_size} bytes for a frame.")
        if return_code != 0:
            raise DecodingError("FFMPEG_DECODE_FAILED", "FFmpeg exited non-zero while decoding.", self._stderr.decode("utf-8", errors="replace")[-4000:])

    def close(self) -> None:
        if self._finished:
            return
        self._stop_timer()
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self._stderr_thread.join()
        assert self.process.stdout is not None and self.process.stderr is not None
        self.process.stdout.close()
        self.process.stderr.close()
        self._finished = True

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        _type: type[BaseException] | None,
        _value: BaseException | None,
        _traceback: TracebackType | None,
    ) -> None:
        self.close()


def _working_set_bytes() -> int | None:
    if os.name != "nt":
        return None
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
                    ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    get_process = ctypes.windll.kernel32.GetCurrentProcess
    get_process.argtypes = []
    get_process.restype = ctypes.c_void_p
    get_memory = ctypes.windll.psapi.GetProcessMemoryInfo
    get_memory.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]
    get_memory.restype = ctypes.c_int
    if get_memory(get_process(), ctypes.byref(counters), counters.cb):
        return int(counters.PeakWorkingSetSize)
    return None


def _write_rgb(path: Path, rgb: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ok, encoded = cv2.imencode(".png", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
    if not ok:
        raise DecodingError("SAMPLE_WRITE_FAILED", f"Could not write sample artifact '{path.name}'.")
    path.write_bytes(encoded.tobytes())


def _read_image(path: Path) -> np.ndarray | None:
    try:
        encoded = np.frombuffer(path.read_bytes(), dtype=np.uint8)
    except OSError:
        return None
    return cv2.imdecode(encoded, cv2.IMREAD_COLOR)


def _sample_artifacts(artifact_root: Path, camera_id: str, index: int, timestamp_seconds: float | None,
                      encoded: np.ndarray, left: np.ndarray, right: np.ndarray) -> dict[str, Any]:
    safe_camera = camera_id.replace("/", "_").replace("\\", "_")
    base = artifact_root / "samples" / safe_camera / f"frame-{index:06d}"
    encoded_path = base.with_name(f"{base.name}-encoded.png")
    left_path = base.with_name(f"{base.name}-left-region.png")
    right_path = base.with_name(f"{base.name}-right-region.png")
    panel_path = base.with_name(f"{base.name}-panel.png")
    _write_rgb(encoded_path, encoded); _write_rgb(left_path, left); _write_rgb(right_path, right)
    panel = np.vstack([encoded, np.hstack([left, right])])
    label = f"{camera_id} frame={index} pts={timestamp_seconds} sensor identity=UNVERIFIED"
    cv2.putText(panel, label, (12, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 0), 2, cv2.LINE_AA)
    _write_rgb(panel_path, panel)
    return {"frame_index": index, "presentation_timestamp_seconds": timestamp_seconds,
            "encoded": str(encoded_path), "left_region": str(left_path),
            "right_region": str(right_path), "panel": str(panel_path)}


def _make_contact_sheet(samples: list[dict[str, Any]], output_path: Path) -> str | None:
    middle = [sample for sample in samples if sample.get("sample_position") == "middle"]
    if not middle:
        return None
    cells = []
    for sample in middle:
        image = _read_image(Path(sample["panel"]))
        if image is None:
            raise DecodingError("CONTACT_SHEET_READ_FAILED", "Could not read a sample panel.")
        scale = 480 / image.shape[1]
        cells.append(cv2.resize(image, (480, max(1, round(image.shape[0] * scale))), interpolation=cv2.INTER_AREA))
    height = max(cell.shape[0] for cell in cells)
    padded = [cv2.copyMakeBorder(cell, 0, height - cell.shape[0], 0, 0, cv2.BORDER_CONSTANT) for cell in cells]
    rows = []
    for offset in range(0, len(padded), 3):
        row = padded[offset : offset + 3]
        while len(row) < 3:
            row.append(np.zeros_like(padded[0]))
        rows.append(np.hstack(row))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    ok, encoded = cv2.imencode(".png", np.vstack(rows))
    if not ok:
        raise DecodingError("CONTACT_SHEET_WRITE_FAILED", "Could not write the contact sheet.")
    output_path.write_bytes(encoded.tobytes())
    return str(output_path)


def _process_camera(contract: dict[str, Any], camera: dict[str, Any], timeline: BinaryIO | None,
                    artifact_root: Path | None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    started = time.perf_counter()
    stream, timings = probe_frames(contract["toolchain"]["ffprobe_path"], camera["canonical_asset_path"],
                                   camera["stream_ordinal"], contract["configuration"]["timeout_seconds_per_asset"])
    width, height = _integer_or_none(stream.get("width")), _integer_or_none(stream.get("height"))
    if not width or not height:
        raise DecodingError("DECODE_DIMENSIONS_MISSING", "Selected stream dimensions are missing.")
    for timing in timings:
        if timing["width"] not in (None, width) or timing["height"] not in (None, height):
            raise DecodingError("FRAME_DIMENSIONS_UNEXPECTED", "Decoded-frame metadata dimensions changed.")
    timing_summary = analyze_frame_timing(timings)
    if timing_summary["timing_status"] != "VERIFIED_MONOTONIC":
        raise DecodingError("FRAME_TIMELINE_ANOMALY", "Decoded frame timestamps are not unique and monotonic.", timing_summary)
    layout = contract["stereo"]["layout"]
    left_rect, right_rect = stereo_rectangles(width, height, layout)
    sample_indices = {0: "beginning", len(timings) // 2: "middle", len(timings) - 1: "end"}
    sample_results = []
    decoded_count = extracted_count = 0
    extraction_seconds = 0.0
    decode_started = time.perf_counter()
    decoder = RawVideoDecoder(ffmpeg_path=contract["toolchain"]["ffmpeg_path"], asset_path=camera["canonical_asset_path"],
                              stream_ordinal=camera["stream_ordinal"], width=width, height=height,
                              timeout_seconds=contract["configuration"]["timeout_seconds_per_asset"])
    try:
        for pixel_bytes in decoder:
            if decoded_count >= len(timings):
                raise DecodingError("FRAME_METADATA_PIXEL_MISMATCH", "FFmpeg emitted more pixel frames than FFprobe frame records.")
            frame = np.frombuffer(pixel_bytes, dtype=np.uint8).reshape((height, width, 3))
            extraction_started = time.perf_counter()
            left, right, actual_left, actual_right = extract_stereo_regions(frame, layout)
            extraction_seconds += time.perf_counter() - extraction_started
            if actual_left != left_rect or actual_right != right_rect:
                raise DecodingError("CROP_RECTANGLE_MISMATCH", "Per-frame crop rectangles changed unexpectedly.")
            record = make_frame_record(contract=contract, camera=camera, timing=timings[decoded_count],
                                       decoded_index=decoded_count, width=width, height=height)
            if timeline is not None:
                timeline.write((json.dumps(record, separators=(",", ":")) + "\n").encode("utf-8"))
            if artifact_root is not None and decoded_count in sample_indices:
                sample = _sample_artifacts(artifact_root, camera["camera_id"], decoded_count,
                                           record["presentation_time_seconds"], frame, left, right)
                sample.update({"camera_id": camera["camera_id"], "sample_position": sample_indices[decoded_count],
                               "encoded_dimensions": [width, height], "region_dimensions": [left_rect.width, left_rect.height],
                               "sensor_identity_status": "UNVERIFIED"})
                sample_results.append(sample)
            decoded_count += 1; extracted_count += 2
    finally:
        decoder.close()
    decode_seconds = time.perf_counter() - decode_started
    if decoded_count != len(timings):
        raise DecodingError("FRAME_METADATA_PIXEL_MISMATCH", "FFmpeg pixel count and FFprobe decoded-frame count differ.",
                            {"ffmpeg": decoded_count, "ffprobe": len(timings)})
    if decoded_count == 0:
        raise DecodingError("DECODE_EARLY_TERMINATION", "Decoder emitted no frames.")
    total_seconds = time.perf_counter() - started
    return {
        "camera_id": camera["camera_id"], "source_asset_id": camera["source_asset_id"],
        "source_stream_index": _integer_or_none(stream.get("index")),
        "packet_count_from_p0_06": camera.get("packet_count"),
        "container_reported_frame_count": camera.get("stream_reported_frame_count"),
        "ffprobe_decoded_frame_count": len(timings), "actual_ffmpeg_decoded_frame_count": decoded_count,
        "successfully_emitted_frame_count": decoded_count, "encoded_dimensions": [width, height],
        "ffmpeg_output_color_format": "RGB24 uint8",
        "left_region": {"name": "left_region", "dimensions": [left_rect.width, left_rect.height], "crop_rectangle": left_rect.as_dict()},
        "right_region": {"name": "right_region", "dimensions": [right_rect.width, right_rect.height], "crop_rectangle": right_rect.as_dict()},
        "extracted_region_count": extracted_count, "frame_timing": timing_summary, "decoder_exit_status": 0,
        "decode_errors": [], "early_termination": False,
        "pixel_timestamp_association": "VERIFIED_BY_SAME_ASSET_STREAM_PRESENTATION_ORDER_DIMENSIONS_AND_EQUAL_DECODED_COUNTS",
        "performance": {"probe_and_decode_seconds": total_seconds, "ffmpeg_pixel_decode_seconds": decode_seconds,
                        "stereo_extraction_seconds": extraction_seconds,
                        "decode_throughput_frames_per_second": decoded_count / decode_seconds,
                        "extraction_throughput_regions_per_second": extracted_count / extraction_seconds if extraction_seconds else None,
                        "end_to_end_throughput_frames_per_second": decoded_count / total_seconds},
        "verification_status": "PASS",
    }, sample_results


def run_decoding_contract(contract: dict[str, Any]) -> dict[str, Any]:
    validate_contract(contract)
    started = time.perf_counter(); tracemalloc.start()
    artifact_root = Path(contract["artifact_root"]) if contract.get("artifact_root") else None
    if artifact_root is not None:
        artifact_root.mkdir(parents=True, exist_ok=True)
    timeline_path = artifact_root / "site03-scenario007-frame-timeline.jsonl" if artifact_root else None
    timeline = timeline_path.open("wb") if timeline_path else None
    cameras, samples, failures = [], [], []
    try:
        for camera in contract["cameras"]:
            try:
                result, camera_samples = _process_camera(contract, camera, timeline, artifact_root)
                cameras.append(result); samples.extend(camera_samples)
            except Exception as error:  # noqa: BLE001
                failure = error.as_dict() if isinstance(error, DecodingError) else {"code": "VIDEO_DECODE_UNEXPECTED", "message": str(error), "details": None}
                failures.append({"camera_id": camera.get("camera_id"), "error": failure})
    finally:
        if timeline is not None:
            timeline.close()
    contact_sheet = _make_contact_sheet(samples, artifact_root / "site03-scenario007-contact-sheet.png") if artifact_root is not None and samples else None
    _current_python, peak_python = tracemalloc.get_traced_memory(); tracemalloc.stop()
    total_seconds = time.perf_counter() - started
    decoded_frames = sum(camera["actual_ffmpeg_decoded_frame_count"] for camera in cameras)
    extracted_regions = sum(camera["extracted_region_count"] for camera in cameras)
    complete = not failures and len(cameras) == len(contract["cameras"])
    return {
        "report_version": "1.0.0", "report_type": "full-video-decoding-frame-timeline-and-stereo-extraction",
        "generated_at": contract["generated_at"], "git_commit": contract["git_commit"], "dataset": contract["dataset"],
        "decoder_configuration": {"backend": "FFmpeg rawvideo RGB24 plus FFprobe decoded-frame metadata",
            "hardware_mode": "CPU software decode; no GPU decoder requested",
            "selected_video_stream_ordinal": contract["configuration"]["stream_ordinal"], "batch_size": 1, "workers": 1,
            "pixel_buffering": "one encoded RGB frame plus two zero-copy crop views",
            "ffmpeg_version": contract["toolchain"]["ffmpeg_version"], "ffprobe_version": contract["toolchain"]["ffprobe_version"],
            "python_version": platform.python_version(), "opencv_version": cv2.__version__, "numpy_version": np.__version__},
        "hardware": contract.get("hardware"),
        "security": {"manifest_driven": True, "node_secure_resolution": True,
                     "python_canonical_containment_recheck": True,
                     "publisher_video_hashes_verified_before_decode": contract["publisher_video_hashes_verified"],
                     "residual_toctou_risk": "Path checks and decoder open are not one atomic OS no-follow operation."},
        "completion": {"requested_videos": len(contract["cameras"]), "passed_videos": len(cameras),
                       "failed_videos": len(failures), "status": "COMPLETE" if complete else "PARTIAL" if cameras else "FAILED"},
        "cameras": cameras, "failures": failures,
        "totals": {"ffprobe_decoded_frames": sum(camera["ffprobe_decoded_frame_count"] for camera in cameras),
                   "actual_ffmpeg_decoded_frames": decoded_frames,
                   "successfully_emitted_frames": sum(camera["successfully_emitted_frame_count"] for camera in cameras),
                   "extracted_regions": extracted_regions},
        "stereo": {"layout": contract["stereo"]["layout"], "region_names": ["left_region", "right_region"],
                   "sensor_identity_status": "UNVERIFIED", "native_sensor_dimensions": contract["stereo"].get("native_sensor_dimensions"),
                   "native_to_encoded_transform": "UNVERIFIED",
                   "coordinate_convention": "zero-based integer pixels; crop rectangles are half-open [x,x+width) × [y,y+height)"},
        "multi_camera_timeline": {"stream_local_frame_timing": "VERIFIED" if complete else "PARTIAL",
            "metadata_alignment": "ALIGNED_BY_REPORTED_AND_DECODED_METADATA" if complete else "NOT_EVALUATED",
            "physical_synchronization": "UNVERIFIED", "global_master_timeline_created": False, "camera_offsets_invented": False},
        "performance": {"total_processing_seconds": total_seconds,
            "end_to_end_frames_per_second": decoded_frames / total_seconds if total_seconds else None,
            "end_to_end_regions_per_second": extracted_regions / total_seconds if total_seconds else None,
            "source_fps": contract["dataset"].get("nominal_fps"),
            "real_time_factor": (decoded_frames / len(cameras) / contract["dataset"].get("nominal_fps", 1)) / total_seconds if cameras and total_seconds else None,
            "python_tracemalloc_peak_bytes": peak_python, "python_worker_peak_working_set_bytes": _working_set_bytes(),
            "memory_scope": "Python worker only; child FFmpeg peak memory is not included.",
            "output_writing_included": artifact_root is not None},
        "artifacts": {"frame_timeline_jsonl": str(timeline_path) if timeline_path else None, "sample_count": len(samples),
                      "samples": samples, "contact_sheet": contact_sheet, "git_policy": "generated and ignored"},
        "warning_evidence": contract["warning_evidence"],
        "limitations": ["Physical camera synchronization remains unverified.",
                        "Left/right regions are geometric names and are not mapped to publisher sensor0/sensor1.",
                        "The native 2592×1944 to encoded 896×672 transformation remains unverified.",
                        "No calibration, rectification, depth, detection, tracking, or identity inference was performed."],
        "verification_status": "PASS_WITH_UNVERIFIED_PHYSICAL_SYNCHRONIZATION" if complete else "PARTIAL" if cameras else "FAIL",
    }
