from __future__ import annotations

import itertools
import json
import os
import subprocess
from pathlib import Path

import numpy as np
import pytest

from packages.video_decoding.core import (
    CropRectangle,
    DecodingError,
    RawVideoDecoder,
    analyze_frame_timing,
    encoded_to_region,
    extract_stereo_regions,
    make_frame_record,
    probe_frames,
    region_to_encoded,
    run_decoding_contract,
    validate_contract,
    validate_crop_rectangle,
)


def tool_path(name: str) -> str:
    explicit = os.environ.get(f"SMARTSTORE_{name.upper()}_PATH")
    if explicit:
        return explicit
    directory = os.environ.get("SMARTSTORE_FFMPEG_DIR")
    if directory:
        return str(Path(directory) / f"{name}.exe")
    project = Path(__file__).resolve().parents[2] / ".tools" / "ffmpeg" / "bin" / f"{name}.exe"
    if os.environ.get("SMARTSTORE_USE_PROJECT_TOOLS") == "1" and project.is_file():
        return str(project)
    return name


def base_contract(root: Path, asset: Path, *, artifact_root: Path | None = None) -> dict:
    return {
        "contract_version": "1.0.0",
        "generated_at": "2026-01-01T00:00:00.000Z",
        "git_commit": "synthetic-fixture",
        "authorized_dataset_root": str(root.resolve()),
        "dataset": {
            "dataset_id": "synthetic-video", "site_id": "synthetic-site",
            "session_id": "synthetic-session", "provenance": "synthetic", "nominal_fps": 5,
        },
        "configuration": {"stream_ordinal": 0, "timeout_seconds_per_asset": 30},
        "toolchain": {
            "ffmpeg_path": str(Path(tool_path("ffmpeg")).resolve()),
            "ffprobe_path": str(Path(tool_path("ffprobe")).resolve()),
            "ffmpeg_version": "synthetic test dependency",
            "ffprobe_version": "synthetic test dependency",
        },
        "hardware": {"scope": "synthetic fixture"},
        "stereo": {"layout": "side-by-side", "native_sensor_dimensions": None},
        "cameras": [{
            "camera_id": "synthetic-camera", "stream_id": "stream:synthetic-camera",
            "source_asset_id": "video:synthetic-camera", "stream_ordinal": 0,
            "canonical_asset_path": str(asset.resolve()), "packet_count": 6,
            "stream_reported_frame_count": 6,
        }],
        "publisher_video_hashes_verified": False,
        "artifact_root": str(artifact_root.resolve()) if artifact_root else None,
        "warning_evidence": {
            "decoded_duration_evidence": {"count": 0}, "calibration_revision_unknown": {"count": 0},
            "publisher_checksum_missing_non_video_assets": {"count": 0},
        },
    }


def synthetic_frames() -> list[np.ndarray]:
    frames = []
    for index in range(6):
        frame = np.zeros((24, 64, 3), dtype=np.uint8)
        frame[:, :32] = [20 + index * 10, 40, 200]
        frame[:, 32:] = [200, 30 + index * 10, 10]
        frame[index : index + 2, :, :] = [index * 20, 255 - index * 20, 80]
        frames.append(frame)
    return frames


def make_synthetic_video(root: Path) -> tuple[Path, list[np.ndarray]]:
    root.mkdir(parents=True, exist_ok=True)
    output = root / "synthetic stereo màu.mkv"
    frames = synthetic_frames()
    result = subprocess.run([
        tool_path("ffmpeg"), "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s:v", "64x24", "-r", "5", "-i", "pipe:0", "-c:v", "ffv1", "-level", "3",
        "-pix_fmt", "gbrp", str(output),
    ], input=b"".join(frame.tobytes() for frame in frames), capture_output=True, check=False)
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    return output, frames


def make_b_frame_video(root: Path) -> tuple[Path, list[np.ndarray]]:
    root.mkdir(parents=True, exist_ok=True)
    output = root / "synthetic b-frame ordering.mp4"
    frames = []
    for index in range(12):
        frame = np.zeros((24, 64, 3), dtype=np.uint8)
        frame[:, :32] = [20 + index * 14, 30, 210 - index * 8]
        frame[:, 32:] = [210 - index * 9, 25 + index * 13, 15]
        frame[4:20, 4 + index : 10 + index] = [index * 18, 240 - index * 10, 70]
        frames.append(frame)
    result = subprocess.run([
        tool_path("ffmpeg"), "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s:v", "64x24", "-r", "6", "-i", "pipe:0", "-c:v", "libx264", "-preset", "medium",
        "-crf", "18", "-g", "12", "-bf", "2", "-pix_fmt", "yuv420p", str(output),
    ], input=b"".join(frame.tobytes() for frame in frames), capture_output=True, check=False)
    assert result.returncode == 0, result.stderr.decode(errors="replace")
    return output, frames


@pytest.mark.unit
def test_crop_rectangle_and_bidirectional_mapping() -> None:
    rectangle = CropRectangle(896, 0, 896, 672)
    validate_crop_rectangle(rectangle, 1792, 672)
    assert encoded_to_region(896, 0, rectangle) == (0, 0)
    assert encoded_to_region(1791, 671, rectangle) == (895, 671)
    assert region_to_encoded(895, 671, rectangle) == (1791, 671)


@pytest.mark.unit
def test_invalid_crop_and_outside_pixel_are_rejected() -> None:
    with pytest.raises(DecodingError, match="exceeds"):
        validate_crop_rectangle(CropRectangle(8, 0, 4, 4), 10, 4)
    with pytest.raises(DecodingError, match="outside"):
        encoded_to_region(7, 0, CropRectangle(8, 0, 2, 2))


@pytest.mark.unit
def test_stereo_extraction_preserves_rgb_and_boundaries() -> None:
    frame = np.zeros((3, 8, 3), dtype=np.uint8)
    frame[:, :4] = [255, 0, 0]
    frame[:, 4:] = [0, 0, 255]
    left, right, left_rect, right_rect = extract_stereo_regions(frame, "side-by-side")
    assert left.shape == right.shape == (3, 4, 3)
    assert left[0, 0].tolist() == [255, 0, 0]
    assert right[0, 0].tolist() == [0, 0, 255]
    assert left_rect.as_dict() == {"x": 0, "y": 0, "width": 4, "height": 3}
    assert right_rect.x == 4


@pytest.mark.unit
def test_unsupported_layout_and_odd_width_are_rejected() -> None:
    frame = np.zeros((2, 7, 3), dtype=np.uint8)
    with pytest.raises(DecodingError, match="even"):
        extract_stereo_regions(frame, "side-by-side")
    with pytest.raises(DecodingError, match="Unsupported"):
        extract_stereo_regions(np.zeros((2, 8, 3), dtype=np.uint8), "top-bottom")


@pytest.mark.unit
def test_frame_timing_retains_rational_ticks() -> None:
    timings = [{"pts": str(index * 1024), "best_effort_timestamp": str(index * 1024),
                "duration": "1024", "time_base": "1/15360"} for index in range(3)]
    result = analyze_frame_timing(timings)
    assert result["first_timestamp_ticks"] == "0"
    assert result["last_timestamp_ticks"] == "2048"
    assert result["decoded_coverage_seconds"] == pytest.approx(0.2)
    assert result["intervals_seconds"]["median"] == pytest.approx(1 / 15)


@pytest.mark.unit
def test_missing_pts_uses_best_effort_with_explicit_provenance(tmp_path: Path) -> None:
    contract = base_contract(tmp_path, tmp_path / "unused")
    timing = {"pts": None, "best_effort_timestamp": "5", "duration": "1", "time_base": "1/10",
              "first_timestamp": 5, "source_stream_index": 2}
    record = make_frame_record(contract=contract, camera=contract["cameras"][0], timing=timing,
                               decoded_index=0, width=8, height=2)
    assert record["source_timestamp_ticks"] == "5"
    assert record["timestamp_provenance"] == "OBSERVED_FFPROBE_BEST_EFFORT_TIMESTAMP"
    assert record["session_relative_time_seconds"] is None


@pytest.mark.unit
def test_missing_all_timestamps_remains_missing(tmp_path: Path) -> None:
    contract = base_contract(tmp_path, tmp_path / "unused")
    timing = {"pts": None, "best_effort_timestamp": None, "duration": None, "time_base": "1/10",
              "first_timestamp": None, "source_stream_index": 0}
    record = make_frame_record(contract=contract, camera=contract["cameras"][0], timing=timing,
                               decoded_index=0, width=8, height=2)
    assert record["source_timestamp_ticks"] is None
    assert record["timestamp_provenance"] == "MISSING"


@pytest.mark.unit
def test_python_boundary_rejects_asset_outside_authorized_root(tmp_path: Path) -> None:
    root = tmp_path / "authorized"; root.mkdir()
    outside = tmp_path / "outside.mkv"; outside.write_bytes(b"synthetic")
    contract = base_contract(root, outside)
    with pytest.raises(DecodingError) as error:
        validate_contract(contract)
    assert error.value.code == "PATH_REDIRECTION_ESCAPE"


@pytest.mark.unit
def test_contract_accepts_unicode_contained_asset(tmp_path: Path) -> None:
    root = tmp_path / "dữ liệu có khoảng trắng"; root.mkdir()
    asset = root / "video thử.mkv"; asset.write_bytes(b"synthetic")
    assert validate_contract(base_contract(root, asset))["contract_version"] == "1.0.0"


@pytest.mark.synthetic
def test_lossless_synthetic_full_decode_and_stereo_patterns(tmp_path: Path) -> None:
    asset, source_frames = make_synthetic_video(tmp_path / "nguồn tổng hợp")
    artifact_root = tmp_path / "kết quả tổng hợp"
    report = run_decoding_contract(base_contract(asset.parent, asset, artifact_root=artifact_root))
    assert report["completion"] == {"requested_videos": 1, "passed_videos": 1, "failed_videos": 0, "status": "COMPLETE"}
    assert report["totals"]["actual_ffmpeg_decoded_frames"] == 6
    assert report["totals"]["extracted_regions"] == 12
    assert report["cameras"][0]["encoded_dimensions"] == [64, 24]
    assert report["cameras"][0]["left_region"]["dimensions"] == [32, 24]
    assert report["cameras"][0]["frame_timing"]["timing_status"] == "VERIFIED_MONOTONIC"
    assert report["artifacts"]["sample_count"] == 3
    assert Path(report["artifacts"]["contact_sheet"]).is_file()
    assert source_frames[0][10, 2].tolist() == [20, 40, 200]


@pytest.mark.synthetic
def test_raw_decoder_emits_known_frame_order(tmp_path: Path) -> None:
    asset, source_frames = make_synthetic_video(tmp_path)
    decoder = RawVideoDecoder(ffmpeg_path=tool_path("ffmpeg"), asset_path=str(asset), stream_ordinal=0,
                              width=64, height=24, timeout_seconds=30)
    decoded = [np.frombuffer(frame, dtype=np.uint8).reshape(24, 64, 3).copy() for frame in decoder]
    assert len(decoded) == len(source_frames) == 6
    for actual, expected in zip(decoded, source_frames):
        assert np.max(np.abs(actual.astype(int) - expected.astype(int))) <= 1


@pytest.mark.synthetic
def test_b_frame_pixels_match_decoded_presentation_timestamps(tmp_path: Path) -> None:
    asset, source_frames = make_b_frame_video(tmp_path)
    packet_result = subprocess.run([
        tool_path("ffprobe"), "-v", "error", "-select_streams", "v:0",
        "-show_entries", "packet=pts,dts", "-show_packets", "-of", "json", str(asset),
    ], capture_output=True, text=True, check=False)
    assert packet_result.returncode == 0, packet_result.stderr
    packets = json.loads(packet_result.stdout)["packets"]
    packet_pts = [int(packet["pts"]) for packet in packets]
    packet_dts = [int(packet["dts"]) for packet in packets]
    assert any(right < left for left, right in itertools.pairwise(packet_pts))
    assert packet_dts == sorted(packet_dts)

    _stream, timings = probe_frames(tool_path("ffprobe"), str(asset), 0, 30)
    presentation_pts = [int(timing["pts"]) for timing in timings]
    assert presentation_pts == sorted(presentation_pts)
    assert len(presentation_pts) == len(source_frames) == 12

    decoder = RawVideoDecoder(ffmpeg_path=tool_path("ffmpeg"), asset_path=str(asset), stream_ordinal=0,
                              width=64, height=24, timeout_seconds=30)
    decoded_frames = [np.frombuffer(frame, dtype=np.uint8).reshape(24, 64, 3).copy() for frame in decoder]
    assert len(decoded_frames) == len(timings)
    for decoded, source in zip(decoded_frames, source_frames):
        mean_absolute_error = np.mean(np.abs(decoded.astype(np.int16) - source.astype(np.int16)))
        assert mean_absolute_error < 8


@pytest.mark.synthetic
def test_early_consumer_stop_terminates_decoder(tmp_path: Path) -> None:
    asset, _frames = make_synthetic_video(tmp_path)
    decoder = RawVideoDecoder(ffmpeg_path=tool_path("ffmpeg"), asset_path=str(asset), stream_ordinal=0,
                              width=64, height=24, timeout_seconds=30)
    next(decoder)
    decoder.close()
    assert decoder.process.poll() is not None


@pytest.mark.synthetic
def test_truncated_video_is_reported_not_hidden(tmp_path: Path) -> None:
    asset, _frames = make_synthetic_video(tmp_path / "original")
    truncated_root = tmp_path / "truncated"; truncated_root.mkdir()
    truncated = truncated_root / "broken.mkv"
    data = asset.read_bytes(); truncated.write_bytes(data[: max(64, len(data) // 3)])
    report = run_decoding_contract(base_contract(truncated_root, truncated))
    assert report["completion"]["failed_videos"] == 1
    assert report["verification_status"] == "FAIL"
    assert report["failures"][0]["error"]["code"] in {
        "FFPROBE_FRAME_FAILED", "FFMPEG_DECODE_FAILED", "FRAME_TIMELINE_ANOMALY"
    }
