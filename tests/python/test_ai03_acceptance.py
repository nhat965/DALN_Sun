"""Independent AI-03 acceptance cases using synthetic inputs and no model weights."""

import hashlib
import inspect
import io
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from packages.person_detection import core as detection
from packages.physicalai_detection import authority, producer, worker
from packages.physicalai_detection.fixture import StubDetector
from packages.physicalai_detection.metrics import canonical
from packages.physicalai_source import core as source
from packages.video_decoding import core as decoding

CAMERA = "camera_0361"
SELECTION = {
    "kind": "FIXTURE", "camera_ids": [CAMERA], "start": 0, "end_exclusive": 1, "stride": 1,
}
VIDEO = Path("synthetic-ai03.mp4")
TIMEBASE = {"numerator": 1, "denominator": 15360, "unit": "second"}
NO_PTS = {"status": "MISSING", "source": "UNKNOWN"}
GRANTS = pytest.mark.skipif(
    not hasattr(authority, "authorized_worker_main"), reason="NOT_RUN: requires AI-03A authorized worker",
)
PROSPECTIVE = pytest.mark.skipif(
    not hasattr(producer, "DIAGNOSTIC_RESERVE"), reason="NOT_RUN: requires AI-03B prospective writes",
)
MONOTONIC = "deadline" in inspect.signature(source.iter_mono_frames).parameters


@pytest.fixture
def workspace():
    generated = authority.ROOT / "reports" / "generated"
    generated.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ai03-qa-", dir=generated) as directory:
        yield Path(directory)


def forbidden(*args, **kwargs):
    pytest.fail("rejection crossed a model, source, or evaluator boundary")


def grant(workspace, monkeypatch, phase, **fields):
    document = {"schema_version": "1.0.0", "phase": phase, **fields}
    path = workspace / f"synthetic-{phase.lower()}-grant.json"
    payload = canonical(document) + b"\n"
    path.write_bytes(payload)
    digest = hashlib.sha256(payload).hexdigest()
    monkeypatch.setenv(f"SMARTSTORE_NVIDIA_DETECTION_{phase}_AUTHORIZATION_SHA256", digest)
    return {"path": str(path), "sha256": digest}


def receipt(kind, bundle, **changes):
    return {
        "kind": kind, "bundle_directory": str(bundle), "images": 30 if kind == "SMOKE" else 3000,
        "run_manifest_sha256": "1" * 64, "authorization_sha256": "2" * 64,
        "execution": {"synthetic": True}, "smoke_manifest_sha256": None if kind == "SMOKE" else "3" * 64,
        **changes,
    }


def assert_worker_rejection(monkeypatch, capsys, request, code, *, wrong_owner=False):
    monkeypatch.setattr(worker, "run", forbidden)
    monkeypatch.setattr(worker, "evaluate_session", forbidden)
    monkeypatch.setattr(authority, "execution_evidence", forbidden)
    monkeypatch.setattr(authority, "implementation_evidence", forbidden)
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(buffer=io.BytesIO(canonical(request) + b"\n")))
    lock = getattr(authority, "BUDGET_LOCK", None)
    if lock is None:
        assert authority.authorized_worker_main() == 1
    else:
        # Stand in for the parent process, with the real lock/owner checks left active.
        lock.mkdir()
        owner = "a" * 64
        admission = request["mode"] in authority.PREDICTION_ADMISSION_MODES
        marker = lock / (f"owner-{owner}" if admission else "owner")
        try:
            marker.write_bytes(b"" if admission else owner.encode("ascii"))
            monkeypatch.setenv("SMARTSTORE_PHYSICALAI_BUDGET_OWNER", "b" * 64 if wrong_owner else owner)
            assert authority.authorized_worker_main() == 1
        finally:
            marker.unlink(missing_ok=True)
            lock.rmdir()
    output = capsys.readouterr()
    assert output.out == ""
    assert json.loads(output.err) == {"status": "FAILED", "reason": code}


@GRANTS
@pytest.mark.parametrize(
    ("fault", "code"),
    [
        ("missing-receipt", "UNEXPECTED_FIELDS"),
        ("wrong-smoke-population", "RUN_RECEIPT_BINDING"),
        ("wrong-smoke-execution", "SMOKE_EXECUTION_BINDING"),
        ("receipt-without-saved-smoke-run", "PATH_MISSING"),
        ("changed-saved-smoke-manifest", "RUN_MANIFEST_BINDING"),
        ("fixture-as-smoke", "FIXTURE_ISOLATION"),
    ],
)
def test_full_requires_bound_smoke_acceptance(workspace, monkeypatch, capsys, fault, code):
    smoke = workspace / "synthetic-smoke"
    manifest_digest = "1" * 64
    if fault in ("changed-saved-smoke-manifest", "fixture-as-smoke"):
        assert write_fixture(smoke)["evidence_class"] == "SYNTHETIC_FIXTURE"
        manifest = smoke / "run-manifest.json"
        manifest_digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
        if fault == "changed-saved-smoke-manifest":
            with manifest.open("ab") as stream:
                stream.write(b" ")
    else:
        smoke.mkdir()
    destination = workspace / "synthetic-full"
    stage = workspace / ".physicalai-stage-ai03"
    stage.mkdir()
    scratch = stage / ".physicalai-scratch-ai03"
    scratch.mkdir()
    monkeypatch.setenv("SQLITE_TMPDIR", str(scratch))
    fields = {"bundle_directory": str(destination), "execution": {"synthetic": True}}
    if fault != "missing-receipt":
        fields["smoke_receipt"] = receipt("SMOKE", smoke, run_manifest_sha256=manifest_digest)
        if fault == "wrong-smoke-population":
            fields["smoke_receipt"]["images"] = 29
        if fault == "wrong-smoke-execution":
            fields["smoke_receipt"]["execution"] = {"synthetic": True, "other_run": True}
    request = {
        "mode": "PRODUCE", "source_request": {}, "selection_kind": "FULL",
        "authorization": grant(workspace, monkeypatch, "FULL", **fields),
        "output_directory": str(stage / "bundle"), "temp_directory": str(scratch),
    }
    assert_worker_rejection(monkeypatch, capsys, request, code)
    assert not destination.exists()
    assert not (stage / "bundle").exists()


@GRANTS
@pytest.mark.parametrize(
    ("fault", "code"),
    [
        ("missing-seal", "PATH_MISSING"),
        ("wrong-seal-digest", "FULL_SEAL_DIGEST"),
        ("wrong-run-scope", "FULL_MANIFEST_BINDING"),
        ("wrong-manifest-digest", "FULL_MANIFEST_BINDING"),
    ],
)
def test_scoring_denies_missing_or_misbound_full_seal(workspace, monkeypatch, capsys, fault, code):
    bundle = workspace / "synthetic-full"
    other_bundle = workspace / "synthetic-other-full"
    for directory in (bundle, other_bundle):
        directory.mkdir()
    receipt_bundle = other_bundle if fault == "wrong-run-scope" else bundle
    full = receipt("FULL", receipt_bundle)
    seal = {
        "schema_version": "1.0.0", "status": "SEALED_FULL", "full_receipt": full,
        "seal_authorization_sha256": "4" * 64,
    }
    seal_path = workspace / "synthetic-external-seal.json"
    payload = canonical(seal) + b"\n"
    if fault != "missing-seal":
        seal_path.write_bytes(payload)
    digest = "5" * 64 if fault == "wrong-seal-digest" else hashlib.sha256(payload).hexdigest()
    request = {
        "mode": "ADMIT_PREDICTIONS", "bundle_directory": str(bundle),
        "temp_directory": str(workspace),
        "manifest_sha256": "6" * 64 if fault == "wrong-manifest-digest" else full["run_manifest_sha256"],
        "authorization": grant(workspace, monkeypatch, "SCORING",
                               seal_path=str(seal_path), seal_sha256=digest),
    }
    assert_worker_rejection(monkeypatch, capsys, request, code)


@GRANTS
def test_seal_rejects_a_full_receipt_with_smoke_population(workspace, monkeypatch, capsys):
    bundle = workspace / "synthetic-full"
    bundle.mkdir()
    full = receipt("FULL", bundle, images=30)
    assert_worker_rejection(monkeypatch, capsys, {
        "mode": "SEAL", "bundle_directory": str(bundle), "temp_directory": str(workspace),
        "manifest_sha256": full["run_manifest_sha256"],
        "authorization": grant(workspace, monkeypatch, "SEAL", full_receipt=full),
    }, "RUN_RECEIPT_BINDING")


@pytest.mark.skipif(
    not hasattr(authority, "resource_session"), reason="NOT_RUN: requires AI-03A worker resource lock",
)
def test_worker_rejects_mismatched_aggregate_budget_owner(workspace, monkeypatch, capsys):
    assert_worker_rejection(monkeypatch, capsys, {
        "mode": "ADMIT_PREDICTIONS", "bundle_directory": str(workspace),
        "temp_directory": str(workspace), "manifest_sha256": "1" * 64, "authorization": None,
    }, "PHYSICALAI_RESOURCE_LOCK_REQUIRED", wrong_owner=True)


def test_unauthorized_loader_stops_before_constructor(monkeypatch):
    monkeypatch.setattr(detection, "YoloXTinyDetector", forbidden)
    with pytest.raises(ValueError, match="NVIDIA_EXECUTION_REQUIRES_SEPARATE_STAGE_D2_AUTHORIZATION"):
        producer.load_real_detector(None)


@pytest.mark.skipif(
    not hasattr(detection.YoloXTinyDetector, "from_model_file"),
    reason="NOT_RUN: requires AI-03B bounded from_model_file",
)
@pytest.mark.parametrize(
    ("extra", "code"), [(1, "MODEL_SIZE_MISMATCH"), (0, "MODEL_CHECKSUM_MISMATCH")],
    ids=["pinned-size-plus-one", "pinned-size-wrong-sha256"],
)
def test_bounded_onnx_rejects_before_allocation_constructor_or_warmup(
    tmp_path, monkeypatch, extra, code,
):
    config_path = authority.ROOT / "configs" / "models" / "yolox-tiny-0.1.1rc0.json"
    pin = json.loads(config_path.read_bytes())
    assert pin["artifact_sha256"] == authority.PINS["model_sha256"]
    limit = pin["artifact_size_bytes"]
    model = tmp_path / "synthetic-invalid.onnx"
    with model.open("wb") as stream:
        stream.truncate(limit + extra)
    assert model.stat().st_size == limit + extra

    original_open = Path.open
    bytes_read = 0

    class WatchedReader:
        def __init__(self, stream):
            self.stream = stream

        def __enter__(self):
            self.stream.__enter__()
            return self

        def __exit__(self, *args):
            return self.stream.__exit__(*args)

        def fileno(self):
            return self.stream.fileno()

        def read(self, size=-1):
            nonlocal bytes_read
            assert 0 <= size <= limit + 1 - bytes_read
            data = self.stream.read(size)
            bytes_read += len(data)
            return data

    def open_model(path, *args, **kwargs):
        stream = original_open(path, *args, **kwargs)
        if path == model:
            assert kwargs.get("buffering") == 0
            return WatchedReader(stream)
        return stream

    detector = detection.YoloXTinyDetector
    monkeypatch.setattr(Path, "open", open_model)
    monkeypatch.setattr(detector, "__new__", staticmethod(forbidden))
    monkeypatch.setattr(detector, "__init__", forbidden)
    monkeypatch.setattr(detector, "_initialize", forbidden)
    monkeypatch.setattr(detection.cv2.dnn, "readNetFromONNX", forbidden)
    with pytest.raises(detection.DetectionError) as rejection:
        detector.from_model_file(str(model), pin["artifact_sha256"], detection.DetectorConfig())
    assert rejection.value.code == code
    assert bytes_read == limit + extra


def write_fixture(output):
    observation = {
        "context": authority.fixture_context(CAMERA, 0),
        "rgb": np.zeros((1080, 1920, 3), dtype=np.uint8),
    }
    return producer.write_bundle(output, iter([observation]), StubDetector(), SELECTION)


def test_admission_caps_sqlite_heap_without_disk_spill(workspace):
    bundle_path = workspace / "prediction"
    write_fixture(bundle_path)
    code = """
import sys
from pathlib import Path
from packages.physicalai_detection import authority

authority.ADMISSION_SQLITE_HEAP_BYTES = 1024 * 1024
authority._RESOURCE_MODE.set('ADMIT_PREDICTIONS')
root = Path(sys.argv[1])
with authority.Bundle(root, root.parent) as bundle:
    assert bundle.db_path is None
    assert bundle.db.execute('pragma temp_store').fetchone() == (2,)
    assert bundle.db.execute('pragma hard_heap_limit').fetchone() == (1024 * 1024,)
    try:
        bundle.db.execute('select randomblob(2097152)').fetchone()
    except MemoryError:
        pass
    else:
        raise AssertionError('SQLite allocated beyond its admission heap cap')
assert list(root.parent.iterdir()) == [root]
"""
    result = subprocess.run(
        [sys.executable, "-c", code, str(bundle_path)],
        check=False, capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 0, result.stderr


def directory_bytes(directory):
    return sum(file.stat().st_size for file in directory.rglob("*") if file.is_file())


@PROSPECTIVE
@pytest.mark.parametrize("over_by", [0, 1], ids=["exact-fit", "one-byte-over"])
def test_prospective_manifest_write_budget(workspace, monkeypatch, over_by):
    control = workspace / "control"
    assert write_fixture(control)["evidence_class"] == "SYNTHETIC_FIXTURE"
    output = workspace / "prediction"
    cap = directory_bytes(control) + 65_536 - over_by
    monkeypatch.setattr(producer, "MAX_OUTPUT", cap)
    shard = output / "shards" / "camera_0361-000.jsonl"
    if over_by == 0:
        assert write_fixture(output)["evidence_class"] == "SYNTHETIC_FIXTURE"
        for file in control.rglob("*"):
            if file.is_file():
                assert (output / file.relative_to(control)).read_bytes() == file.read_bytes()
        assert directory_bytes(output) + 65_536 == cap
    else:
        with pytest.raises(ValueError, match="OUTPUT_RESOURCE_CAP"):
            write_fixture(output)
        assert shard.read_bytes() == (control / shard.relative_to(output)).read_bytes()
        assert not (output / "run-manifest.json").exists()
        assert not (output / "run-manifest.pending.json").exists()
        assert json.loads((output / "FAILED.json").read_bytes())["status"] == "FAILED"
        assert directory_bytes(output) <= cap


@PROSPECTIVE
@pytest.mark.parametrize("budget", ["run", "aggregate"])
def test_prospective_frame_write_rejects_one_byte_over_before_shard_write(
    workspace, monkeypatch, budget,
):
    control = workspace / "control"
    write_fixture(control)
    frame_bytes = directory_bytes(control) - (control / "run-manifest.json").stat().st_size
    output = workspace / "prediction"
    if budget == "run":
        cap = frame_bytes + 65_536 - 1
        monkeypatch.setattr(producer, "MAX_OUTPUT", cap)
        code = "OUTPUT_RESOURCE_CAP"
    else:
        sibling = workspace / "sibling-run"
        sibling.mkdir()
        before = producer._disk_usage(output)["aggregate_file_bytes"]
        (sibling / "synthetic-other-run.bin").write_bytes(b"x" * 41)
        cap = before + 41 + frame_bytes + 65_536 - 1
        monkeypatch.setattr(producer, "MAX_AGGREGATE", cap)
        code = "DATASET_DISK_BUDGET"
    with pytest.raises(ValueError, match=code):
        write_fixture(output)
    assert list((output / "shards").iterdir()) == []
    assert not (output / "run-manifest.pending.json").exists()
    assert not (output / "run-manifest.json").exists()
    (row,) = map(json.loads, (output / "coverage.jsonl").read_bytes().splitlines())
    assert row["status"] == "FAILED"
    assert row["prediction_count"] == 0
    assert json.loads((output / "FAILED.json").read_bytes())["reason"] == code
    if budget == "run":
        assert directory_bytes(output) <= cap
    else:
        assert before + 41 + directory_bytes(output) <= cap


class FakeDecodeProcess:
    def __init__(self, pixels, *, resist_terminate=False):
        self.stdout = io.BytesIO(pixels)
        self.stderr = io.BytesIO()
        self.returncode = None
        self.resist_terminate = resist_terminate
        self.events = []

    def poll(self):
        return self.returncode

    def terminate(self):
        self.events.append("terminate")
        if not self.resist_terminate:
            self.returncode = 1

    def kill(self):
        self.events.append("kill")
        self.returncode = -9

    def wait(self, timeout=None):
        self.events.append("wait")
        if self.returncode is None and self.resist_terminate:
            assert timeout == 3
            raise subprocess.TimeoutExpired("fake-ffmpeg", timeout)
        if self.returncode is None:
            self.returncode = 0
        return self.returncode


def fake_decode(monkeypatch, pixels, *, resist_terminate=False):
    process = FakeDecodeProcess(pixels, resist_terminate=resist_terminate)
    timers = []

    class ManualTimer:
        def __init__(self, seconds, callback):
            self.seconds = seconds
            self.callback = callback
            self.started = self.cancelled = self.joined = False
            timers.append(self)

        def start(self):
            self.started = True

        def cancel(self):
            self.cancelled = True

        def join(self):
            assert self.cancelled
            self.joined = True

        def expire(self):
            assert self.started and not self.cancelled
            self.callback()

    def launch(args, *, stdout, stderr, bufsize):
        assert args[0] == "fake-ffmpeg"
        assert (stdout, stderr, bufsize) == (subprocess.PIPE, subprocess.PIPE, 0)
        return process

    monkeypatch.setattr(decoding.threading, "Timer", ManualTimer)
    monkeypatch.setattr(decoding.subprocess, "Popen", launch)
    return process, timers


def install_probe(monkeypatch, ticks=None, *, seconds=30):
    def run(args, *, check, capture_output, timeout):
        assert args[0] == "fake-ffprobe"
        assert args[-1] == str(VIDEO)
        assert check is False and capture_output is True and timeout == seconds
        if ticks is None:
            raise subprocess.TimeoutExpired(args, timeout)
        payload = {
            "streams": [{"width": 1920, "height": 1080, "time_base": "1/15360",
                         "r_frame_rate": "30/1", "avg_frame_rate": "30/1"}],
            "frames": [{"pts": pts} for pts in ticks],
        }
        return subprocess.CompletedProcess(args, 0, json.dumps(payload).encode(), b"")

    monkeypatch.setattr(source.subprocess, "run", run)


def test_probe_timeout_prevents_decode_and_reports_missing_pts(monkeypatch):
    monkeypatch.setattr(decoding.subprocess, "Popen", forbidden)
    if MONOTONIC:
        monkeypatch.setattr(decoding, "time", SimpleNamespace(monotonic=lambda: 100.0))
        install_probe(monkeypatch, seconds=5)
        frames = source.iter_mono_frames(
            VIDEO, CAMERA, "fake-ffmpeg", "fake-ffprobe", end=2, deadline=105.0,
        )
        observations = list(frames)
        assert [item["context"]["source_frame_index"] for item in observations] == [0, 1]
        for item in observations:
            assert item["rgb"] is None
            assert item["context"]["status"] == "TIMESTAMP_PROBE_FAILED"
            assert item["context"]["error_code"] == "SOURCE_TIMESTAMP_PROBE_TIMEOUT"
            assert item["context"]["timestamp"] == NO_PTS
    else:
        install_probe(monkeypatch)
        frames = source.iter_mono_frames(VIDEO, CAMERA, "fake-ffmpeg", "fake-ffprobe", end=1)
        with pytest.raises(subprocess.TimeoutExpired) as failure:
            next(frames)
        assert failure.value.timeout == 30
        assert list(frames) == []


def decoder(**kwargs):
    return decoding.RawVideoDecoder(
        ffmpeg_path="fake-ffmpeg", asset_path=str(VIDEO), stream_ordinal=0,
        width=2, height=1, timeout_seconds=90, **kwargs,
    )


def test_decode_timeout_classifies_failure_and_reaps_process(monkeypatch):
    # Include partial pixels so timeout must take precedence over partial-buffer classification.
    process, timers = fake_decode(monkeypatch, b"12345" if MONOTONIC else b"")
    options = {}
    if MONOTONIC:
        monkeypatch.setattr(decoding, "time", SimpleNamespace(monotonic=lambda: 100.0))
        options["deadline"] = 104.0
    with decoder(**options) as frames:
        (timer,) = timers
        assert timer.seconds == (4 if MONOTONIC else 90)
        timer.expire()
        with pytest.raises(decoding.DecodingError) as failure:
            next(frames)
        assert failure.value.code == "FFMPEG_DECODE_TIMEOUT"
        assert list(frames) == []
    assert process.events == (["kill", "wait", "wait"] if MONOTONIC else ["kill", "wait"])
    assert timer.cancelled
    if MONOTONIC:
        assert timer.joined and process.stdout.closed and process.stderr.closed


def test_partial_decode_never_emits_pixels(monkeypatch):
    process, timers = fake_decode(monkeypatch, b"12345", resist_terminate=not MONOTONIC)
    with decoder() as frames:
        with pytest.raises(decoding.DecodingError) as failure:
            next(frames)
        assert failure.value.code == "INCOMPLETE_PIXEL_BUFFER"
        assert list(frames) == []
    assert process.events == (["wait"] if MONOTONIC else ["terminate", "wait", "kill", "wait"])
    assert timers[0].cancelled
    if MONOTONIC:
        assert timers[0].joined and process.stdout.closed and process.stderr.closed


@pytest.mark.skipif(not MONOTONIC, reason="NOT_RUN: requires AI-03C decoder lifecycle")
def test_closing_a_running_decoder_escalates_and_reaps_subprocess(monkeypatch):
    process, timers = fake_decode(monkeypatch, b"", resist_terminate=True)
    with decoder():
        assert process.poll() is None
    assert process.events == ["terminate", "wait", "kill", "wait"]
    assert process.poll() == -9
    assert timers[0].cancelled and timers[0].joined
    assert process.stdout.closed and process.stderr.closed


@pytest.mark.skipif(not MONOTONIC, reason="NOT_RUN: requires AI-03C subprocess deadlines")
def test_expired_deadline_prevents_probe_and_decoder_launch(monkeypatch):
    monkeypatch.setattr(decoding, "time", SimpleNamespace(monotonic=lambda: 100.0))
    monkeypatch.setattr(decoding.subprocess, "run", forbidden)
    monkeypatch.setattr(decoding.subprocess, "Popen", forbidden)
    with pytest.raises(source.SourceError) as probe:
        source.probe_mono(VIDEO, "fake-ffprobe", end=1, deadline=100.0)
    assert probe.value.code == "SOURCE_TIMESTAMP_PROBE_TIMEOUT"
    with pytest.raises(decoding.DecodingError) as decode:
        decoder(deadline=100.0)
    assert decode.value.code == "FFMPEG_DECODE_TIMEOUT"


@pytest.mark.skipif(
    "deadline" not in inspect.signature(producer.write_bundle).parameters,
    reason="NOT_RUN: requires AI-03B/AI-03C producer deadline",
)
def test_expired_bundle_deadline_prevents_observation_and_inference(workspace, monkeypatch):
    monkeypatch.setattr(producer, "time", SimpleNamespace(monotonic=lambda: 100.0, process_time=lambda: 1.0))
    output = workspace / "expired"

    def observations():
        yield forbidden()

    with pytest.raises(ValueError, match="PRODUCER_WALL_LIMIT"):
        producer.write_bundle(
            output, observations(), SimpleNamespace(infer=forbidden), SELECTION, deadline=100.0,
        )
    assert not (output / "run-manifest.json").exists()
    assert not (output / "run-manifest.pending.json").exists()
    (row,) = map(json.loads, (output / "coverage.jsonl").read_bytes().splitlines())
    assert row["status"] == "UNPROCESSED"
    assert row["timestamp"] == NO_PTS
    assert row["prediction_count"] == 0
    assert json.loads((output / "FAILED.json").read_bytes())["reason"] == "PRODUCER_WALL_LIMIT"


def test_deadline_after_onnx_verification_prevents_construction_and_warmup(tmp_path, monkeypatch):
    model = tmp_path / "synthetic-onnx-verification-stub.onnx"
    # Valid for the byte verifier. OpenCV must never be asked to parse the stub.
    stub = bytes(detection.YOLOX_TINY_ONNX_SIZE)
    model.write_bytes(stub)
    digest = hashlib.sha256(stub).hexdigest()
    deadline = 101.0
    clock = SimpleNamespace(monotonic=lambda: 100.0, perf_counter=lambda: 0.0)
    verifier = detection._verified_model_bytes
    verified = False

    def verify_then_expire(path, expected_sha256, **kwargs):
        nonlocal verified
        assert (path, expected_sha256) == (str(model), digest), "HARNESS: incorrect stub binding"
        payload = verifier(path, expected_sha256, **kwargs)
        assert payload == stub, "HARNESS: verification did not consume the synthetic stub"
        verified = True
        clock.monotonic = lambda: deadline
        return payload

    def crossed_boundary(*args, **kwargs):
        pytest.fail("PRODUCTION: expired detector construction, parsing, or warmup was reached")

    detector = detection.YoloXTinyDetector
    monkeypatch.setattr(detection, "time", clock)
    monkeypatch.setattr(detection, "_verified_model_bytes", verify_then_expire)
    monkeypatch.setattr(detector, "__new__", staticmethod(crossed_boundary))
    monkeypatch.setattr(detector, "__init__", crossed_boundary)
    monkeypatch.setattr(detector, "_initialize", crossed_boundary)
    monkeypatch.setattr(detection.cv2.dnn, "readNetFromONNX", crossed_boundary)
    with pytest.raises(detection.DetectionError) as rejection:
        detector.from_model_file(str(model), digest, detection.DetectorConfig(), deadline=deadline)
    assert verified, "HARNESS: the deadline must expire after successful verification"
    assert rejection.value.code == "PRODUCER_WALL_LIMIT"


def test_verified_probe_pts_survive_decode_failure(monkeypatch):
    ticks = [0, 512, 1024]
    install_probe(monkeypatch, ticks)
    process, timers = fake_decode(monkeypatch, b"\0" * (1920 * 1080 * 3 + 1))
    frames = list(source.iter_mono_frames(VIDEO, CAMERA, "fake-ffmpeg", "fake-ffprobe", end=3))
    assert [frame["context"]["status"] for frame in frames] == [
        "AVAILABLE", "DECODE_FAILED", "DECODE_FAILED",
    ]
    assert frames[0]["rgb"].shape == (1080, 1920, 3)
    assert all(frame["rgb"] is None for frame in frames[1:])
    assert frames[1]["context"]["error_code"] == "INCOMPLETE_PIXEL_BUFFER"
    assert [frame["context"]["timestamp"] for frame in frames] == [
        {"status": "AVAILABLE", "source": "PRESENTATION_TIMESTAMP", "ticks": pts, "timebase": TIMEBASE}
        for pts in ticks
    ]
    assert process.events == (["wait"] if MONOTONIC else ["terminate", "wait"])
    assert timers[0].cancelled
    if MONOTONIC:
        assert frames[2]["context"]["error_code"] == "INCOMPLETE_PIXEL_BUFFER"
        assert timers[0].joined and process.stdout.closed and process.stderr.closed


def synthetic_frames(frames):
    # Keep decoder status, PTS and error_code. Only bind the fake video to fixture provenance.
    for observation in frames:
        context = observation["context"]
        fixture = authority.fixture_context(context["camera_id"], context["source_frame_index"])
        namespace = {key: fixture[key] for key in ("dataset_scope", "timeline_id", "video_asset_id")}
        yield {**observation, "context": {**context, **namespace}}


def test_failed_coverage_after_probe_timeout_does_not_claim_observed_pts(workspace, monkeypatch):
    install_probe(monkeypatch)
    output = workspace / "probe-timeout"

    frames = source.iter_mono_frames(VIDEO, CAMERA, "fake-ffmpeg", "fake-ffprobe", end=1)
    error = ValueError if MONOTONIC else subprocess.TimeoutExpired
    with pytest.raises(error) as failure:
        producer.write_bundle(output, synthetic_frames(frames), SimpleNamespace(infer=forbidden), SELECTION)

    assert not (output / "run-manifest.json").exists()
    (row,) = map(json.loads, (output / "coverage.jsonl").read_bytes().splitlines())
    assert row["dataset_scope"] == authority.FIXTURE_SCOPE
    assert row["status"] == "FAILED"
    assert row["prediction_count"] == 0
    timestamp = row["timestamp"]
    assert timestamp == NO_PTS, f"unprobed timestamp presented as observed PTS: {timestamp}"
    if MONOTONIC:
        assert str(failure.value) == "SOURCE_TIMESTAMP_PROBE_TIMEOUT"
        assert row["reason"] == "SOURCE_TIMESTAMP_PROBE_TIMEOUT"
        assert json.loads((output / "FAILED.json").read_bytes())["reason"] == row["reason"]


@pytest.mark.skipif(not MONOTONIC, reason="NOT_RUN: requires AI-03C decoder failure contexts")
def test_failed_coverage_preserves_verified_pts_and_error_code(workspace, monkeypatch):
    install_probe(monkeypatch, [0, 512, 1024])
    fake_decode(monkeypatch, b"\0" * (1920 * 1080 * 3 + 1))
    output = workspace / "partial-frame"
    frames = source.iter_mono_frames(VIDEO, CAMERA, "fake-ffmpeg", "fake-ffprobe", end=3)
    detector = StubDetector()
    with pytest.raises(ValueError, match="INCOMPLETE_PIXEL_BUFFER"):
        producer.write_bundle(
            output, synthetic_frames(frames), detector, {**SELECTION, "end_exclusive": 3},
        )
    assert detector.calls == 1
    assert not (output / "run-manifest.json").exists()
    assert not (output / "run-manifest.pending.json").exists()
    rows = list(map(json.loads, (output / "coverage.jsonl").read_bytes().splitlines()))
    assert [row["status"] for row in rows] == ["PROCESSED_DETECTIONS", "FAILED", "UNPROCESSED"]
    assert rows[1]["timestamp"] == {
        "status": "AVAILABLE", "source": "PRESENTATION_TIMESTAMP", "ticks": 512, "timebase": TIMEBASE,
    }
    assert rows[1]["reason"] == "INCOMPLETE_PIXEL_BUFFER"
    assert rows[1]["prediction_count"] == 0
    assert rows[2]["timestamp"] == NO_PTS
