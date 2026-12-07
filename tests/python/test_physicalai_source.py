from __future__ import annotations

import dataclasses
import json
import subprocess

import pytest

from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection
from packages.physicalai_source import core

pytestmark = pytest.mark.physicalai_unit


def test_raw_row_preserves_publisher_tuple_and_zero_based_index():
    fields, camera, obj, index, values = core.parse_gt_row(b"361 2 2 918 414 78 216 -6.35622 -6.68688\n")
    assert (camera, obj, index) == (361, 2, 2)
    assert fields[3:7] == ["918", "414", "78", "216"]
    assert values[4:] == [-6.35622, -6.68688]


@pytest.mark.parametrize("row", [b"361 1 2 0 0 0 1 1 1", b"361 1 2 0 0 1 1 NaN 1", b"360 1 2 0 0 1 1 1 1", b"361 1 -1 0 0 1 1 1 1", b"361 1 23994 0 0 1 1 1 1", b"361 1 2 0 0 1 1 1", b"x 1 2 0 0 1 1 1 1", b"361 1 2 1e308 0 1e308 1 0 0"])
def test_malformed_rows_are_rejected_without_repair(row):
    with pytest.raises(core.SourceError):
        core.parse_gt_row(row)


def test_annotation_absence_is_unresolved_not_a_negative():
    r = core.availability_record("camera_0361", 0, 0, 0)
    assert r["annotation_status"] == "ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED"
    assert not r["verified_negative"] and not r["automatic_false_positive_scoring"]
    present = core.availability_record("camera_0361", 2, 1024, 4)
    assert present["completeness"] == "UNRESOLVED"
    assert core.availability_record("camera_0361", 2, 1024, 0, invalid=True)["annotation_status"] == "INVALID_OR_UNAVAILABLE"


def test_source_only_frame_context_contains_no_gt_identity_or_position():
    c = core.frame_context("camera_0361", 299, 299 * 512)
    assert c["image"]["width"] == 1920
    assert c["image"]["coordinate_space"] == "MONO_ENCODED_PIXELS"
    assert c["timestamp"]["timebase"]["denominator"] == 15360
    assert not any(k in c for k in ["publisher_object_id", "raw_box", "raw_world"])


@pytest.mark.parametrize("camera,index,pts", [("C0001055_v4", 0, 0), ("camera_0361", 300, 0), ("camera_0361", 0, None)])
def test_invalid_camera_frame_or_timestamp_is_rejected(camera, index, pts):
    with pytest.raises(core.SourceError):
        core.frame_context(camera, index, pts)


def test_gt_or_size_override_cannot_enter_frame_request():
    with pytest.raises(core.SourceError, match="SOURCE_REQUEST_FIELDS_INVALID"):
        core.authorize_request({"mode": "FRAMES", "publisher_object_id": 2}, "FRAMES")
    with pytest.raises(core.SourceError, match="SOURCE_REQUEST_FIELDS_INVALID"):
        core.authorize_request({"mode": "GT", "maximum_gt_bytes": 10**12}, "GT")


def test_arbitrary_oversized_gt_or_foreign_root_never_gets_streaming_exception(tmp_path):
    file = tmp_path / "ground_truth.txt"
    with file.open("wb") as stream:
        stream.truncate(64 * 1024 * 1024 + 1)
    with pytest.raises(core.SourceError, match="SOURCE_ROOT_INVALID"):
        core.authorize_asset(tmp_path, "ground_truth.txt")
    with pytest.raises(core.SourceError, match="UNAPPROVED_RAW_ASSET"):
        core.authorize_asset(core.ROOT / core.POLICY["raw_root"], "../ground_truth.txt")


def test_exact_source_hash_mismatch_is_rejected(monkeypatch):
    monkeypatch.setattr(core, "file_hash", lambda _: "0" * 64)
    with pytest.raises(core.SourceError, match="SOURCE_ASSET_INTEGRITY"):
        core.authorize_asset(core.ROOT / core.POLICY["raw_root"], "ground_truth.txt")


def test_runtime_uses_actual_bytetrack_formula_once_and_rejects_double_scaling():
    config = {**dataclasses.asdict(ByteTrackConfig()), "nominal_frame_rate": 30}
    result = core.verify_runtime_binding({"mode": "RUNTIME", "dataset_scope": core.POLICY["scope"], "configuration": config})
    assert result["max_time_lost"] == 30
    assert result["actual_observations_processed"] == 0
    assert ByteTrack().max_time_lost == 15
    config["track_buffer"] = 60
    with pytest.raises(core.SourceError, match="RUNTIME_SOURCE_BINDING_INVALID"):
        core.verify_runtime_binding({"mode": "RUNTIME", "dataset_scope": core.POLICY["scope"], "configuration": config})


@pytest.mark.parametrize("fps,buffer", [(15, 15), (30, 30)])
def test_strict_greater_than_expiry_on_synthetic_observations(fps, buffer):
    tracker = ByteTrack(ByteTrackConfig(nominal_frame_rate=fps))
    tracker.update(0, [Detection("synthetic:test:1", (0, 0, 10, 10), 0.9)])
    for frame in range(1, buffer + 1):
        tracker.update(frame, [])
    assert not tracker.removed
    tracker.update(buffer + 1, [])
    assert len(tracker.removed) == 1


def test_malformed_timestamps_fail_before_decoding(monkeypatch):
    class Probe:
        returncode = 0
        stderr = b""
        stdout = json.dumps({"streams": [{}], "frames": [{"pts": 0}, {}]}).encode()
    monkeypatch.setattr(core.subprocess, "run", lambda *a, **k: Probe())
    with pytest.raises(core.SourceError, match="SOURCE_TIMESTAMP_MISSING"):
        core.probe_mono(core.ROOT / "not-opened.mp4", "not-executed", 2)


def test_mono_iterator_decodes_full_rgb_and_preserves_real_pts(tmp_path):
    ffmpeg = core.ROOT / ".tools/ffmpeg/bin/ffmpeg.exe"
    ffprobe = core.ROOT / ".tools/ffmpeg/bin/ffprobe.exe"
    video = tmp_path / "synthetic-mono.mp4"
    subprocess.run([str(ffmpeg), "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=1920x1080:r=30", "-frames:v", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360", str(video)], check=True, timeout=30)
    seen = []
    for item in core.iter_mono_frames(video, "camera_0361", str(ffmpeg), str(ffprobe), end=4):
        assert item["rgb"].shape == (1080, 1920, 3)
        assert int(item["rgb"][100, 1900, 0]) > 200
        seen.append(item["context"]["timestamp"]["ticks"])
    assert seen == [0, 512, 1024, 1536]


@pytest.fixture
def isolated_gt_source(tmp_path, monkeypatch):
    """Synthetic source, never mutates the acquired NVIDIA raw tree."""
    import hashlib
    import os

    source_root = tmp_path / "fixture-source"
    raw_root = source_root / "raw"
    raw_root.mkdir(parents=True)
    original = b"361 2 2 918 414 78 216 -6.35622 -6.68688\n"
    source = raw_root / "ground_truth.txt"
    source.write_bytes(original)
    video = raw_root / "camera_0361/video.mp4"
    video.parent.mkdir()
    video.write_bytes(b"synthetic-video-fixture-not-decoded")
    policy = json.loads(json.dumps(core.POLICY))
    policy["raw_root"] = "raw"
    policy["camera_ids"] = ["camera_0361"]
    policy["gt"]["maximum_bytes"] = len(original)
    policy["assets"] = {p.relative_to(raw_root).as_posix(): {"size_bytes": p.stat().st_size, "sha256": hashlib.sha256(p.read_bytes()).hexdigest()} for p in [source, video]}
    monkeypatch.setattr(core, "ROOT", source_root)
    monkeypatch.setattr(core, "POLICY", policy)
    tools = {}
    for name in ["ffmpeg", "ffprobe"]:
        tool = source_root / ".tools/ffmpeg/bin" / (name + (".exe" if os.name == "nt" else ""))
        tool.parent.mkdir(parents=True, exist_ok=True)
        tool.write_bytes(b"synthetic-tool-not-executed")
        tools[name + "_path"] = str(tool)
    monkeypatch.setattr(core, "probe_mono", lambda *a, **k: ({"width":1920,"height":1080,"time_base":"1/15360","r_frame_rate":"30/1","avg_frame_rate":"30/1"}, list(range(0,300*512,512))))
    output = source_root / "reports/generated/physicalai-integration/new-run"
    output.mkdir(parents=True)
    request = {"mode":"GT","dataset_scope":policy["scope"],"policy_sha256":core.POLICY_SHA256,"authorized_root":str(raw_root),"toolchain":tools,"output_directory":str(output)}
    return {"source":source,"original":original,"request":request,"output":output,"raw_root":raw_root,"video":video}


def test_gt_stream_hash_covers_consumed_bytes_even_if_path_is_restored(isolated_gt_source, monkeypatch):
    fixture = isolated_gt_source
    original_probe = core.probe_mono
    original_hash = core.file_hash
    gt_hash_calls = 0

    def replace_after_authorization(*args, **kwargs):
        fixture["source"].write_bytes(fixture["original"].replace(b"918", b"919"))
        return original_probe(*args, **kwargs)

    def restore_before_path_recheck(path):
        nonlocal gt_hash_calls
        if path == fixture["source"]:
            gt_hash_calls += 1
            if gt_hash_calls > 1:
                fixture["source"].write_bytes(fixture["original"])
        return original_hash(path)

    monkeypatch.setattr(core, "probe_mono", replace_after_authorization)
    monkeypatch.setattr(core, "file_hash", restore_before_path_recheck)
    with pytest.raises(core.SourceError, match="GT_CONSUMED_SOURCE_INTEGRITY"):
        core.normalize_ground_truth(fixture["request"])
    assert not list(fixture["output"].glob("*.manifest.json"))


def test_gt_stream_rejects_growth_after_authorization(isolated_gt_source, monkeypatch):
    fixture = isolated_gt_source
    original_probe = core.probe_mono

    def grow_after_authorization(*args, **kwargs):
        fixture["source"].write_bytes(fixture["original"] + b"361 3 3 1 2 3 4 5 6\n")
        return original_probe(*args, **kwargs)

    monkeypatch.setattr(core, "probe_mono", grow_after_authorization)
    with pytest.raises(core.SourceError, match="GT_CONSUMED_BYTE_LIMIT"):
        core.normalize_ground_truth(fixture["request"])
    assert not list(fixture["output"].glob("*.manifest.json"))


def test_gt_stream_rejects_truncation_after_authorization(isolated_gt_source, monkeypatch):
    fixture = isolated_gt_source
    original_probe = core.probe_mono

    def truncate_after_authorization(*args, **kwargs):
        fixture["source"].write_bytes(b"")
        return original_probe(*args, **kwargs)

    monkeypatch.setattr(core, "probe_mono", truncate_after_authorization)
    with pytest.raises(core.SourceError, match="GT_CONSUMED_SOURCE_INTEGRITY"):
        core.normalize_ground_truth(fixture["request"])


def test_gt_timeline_probe_authorizes_its_video_asset(isolated_gt_source, monkeypatch):
    fixture = isolated_gt_source
    fixture["video"].write_bytes(b"changed-unauthorized-video")
    with pytest.raises(core.SourceError, match="SOURCE_ASSET_INTEGRITY"):
        core.normalize_ground_truth(fixture["request"])


def test_unchanged_gt_stream_preserves_raw_output(isolated_gt_source):
    fixture = isolated_gt_source
    result = core.normalize_ground_truth(fixture["request"])
    assert result["summary"]["normalized_annotations"] == 1
    assert result["summary"]["source_annotations"] == 1
    record = json.loads((fixture["output"] / "gt.jsonl").read_text())
    assert record["source_annotation"]["raw_fields"] == fixture["original"].decode().split()
    assert record["raw_box"]["xywh"] == [918,414,78,216]


def test_frame_branch_does_not_open_or_normalize_gt(isolated_gt_source, monkeypatch):
    import numpy as np

    fixture = isolated_gt_source
    original_authorize = core.authorize_asset
    accesses = []

    def video_only(root, relative):
        accesses.append(relative)
        assert relative.endswith("/video.mp4")
        return original_authorize(root, relative)

    def forbid_gt(*args, **kwargs):
        pytest.fail("Frame branch attempted GT normalization")

    monkeypatch.setattr(core, "authorize_asset", video_only)
    monkeypatch.setattr(core, "normalize_ground_truth", forbid_gt)
    monkeypatch.setattr(core, "iter_mono_frames", lambda *a, **k: iter([{"context":core.frame_context("camera_0361",0,0),"rgb":np.zeros((1,1,3),dtype=np.uint8)}]))
    request = {k:v for k,v in fixture["request"].items() if k != "output_directory"}
    request["mode"] = "FRAMES"
    assert core.run_frame_adapter(request)["available"] == 1
    assert accesses == ["camera_0361/video.mp4"]
