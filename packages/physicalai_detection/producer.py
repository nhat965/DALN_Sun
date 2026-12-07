"""Source-only mono wrapper around the unchanged YOLOX numerical producer."""

import copy
import hashlib
import os
import re
import shutil
import stat
import sys
import time
from pathlib import Path

import numpy as np

from .authority import (
    FIXTURE_SCOPE,
    MAX_BYTES,
    MAX_LINE,
    MAX_OUTPUT,
    PINS,
    ROOT,
    Bundle,
    execution_gate,
    expected_frame_context,
    expected_keys,
    frame,
    frame_timestamp,
    frozen,
    id_digest,
    integrity,
    plain_path,
    require,
    strict,
    validate_record,
)
from .metrics import canonical

MAX_AGGREGATE = 12_000_000_000
FREE_RESERVE = 1_000_000_000
# Match the allowance used by the Node failure collector for its metadata.
DIAGNOSTIC_RESERVE = 65_536
PRODUCER_WALL_SECONDS = 3600
MISSING_TIMESTAMP = {"status": "MISSING", "source": "UNKNOWN"}


def _require_time(deadline):
    require(time.monotonic() < deadline, "PRODUCER_WALL_LIMIT")


def _directory_bytes(root, *, missing_ok=False):
    def fail(error):
        raise error

    try:
        root.stat()
    except FileNotFoundError:
        if missing_ok:
            return 0
        raise
    require(root.is_dir(), "DISK_BUDGET_DIRECTORY")
    total = 0
    for directory, directories, files in os.walk(root, followlinks=False, onerror=fail):
        parent = Path(directory)
        directories[:] = [
            name for name in directories
            if not (parent / name).is_symlink() and not (parent / name).is_junction()
        ]
        for name in files:
            item = os.lstat(os.path.join(directory, name))
            if stat.S_ISREG(item.st_mode):
                total += item.st_size
    return total


def _disk_usage(run_root):
    generated = plain_path(ROOT / "reports/generated")
    raw = plain_path(ROOT / "datasets/raw/physicalai-smartspaces", exists=False)
    # A sibling publisher can move its bundle while this scan is in progress.
    # Restart the inventory so a rename does not silently omit its bytes.
    for attempt in range(3):
        try:
            generated_bytes = _directory_bytes(generated)
            break
        except FileNotFoundError:
            if attempt == 2:
                raise
    return {
        "run_file_bytes": _directory_bytes(run_root, missing_ok=True),
        "aggregate_file_bytes": generated_bytes + _directory_bytes(raw, missing_ok=True),
        "output_volume_free_bytes": shutil.disk_usage(run_root.parent).free,
    }


def _check_write(run_root, additional_bytes, *, keep_diagnostic_room=True, minimum_run_bytes=0):
    usage = _disk_usage(run_root)
    reserve = DIAGNOSTIC_RESERVE if keep_diagnostic_room else 0
    projected = max(additional_bytes + reserve, minimum_run_bytes - usage["run_file_bytes"])
    require(usage["run_file_bytes"] + projected <= MAX_OUTPUT, "OUTPUT_RESOURCE_CAP")
    require(
        usage["aggregate_file_bytes"] + projected <= MAX_AGGREGATE
        and usage["output_volume_free_bytes"] >= FREE_RESERVE + projected,
        "DATASET_DISK_BUDGET",
    )
    return usage


def _resource_sample(started, cpu_started, phase, usage, camera=None):
    peak_rss = None
    if sys.platform == "win32":
        from packages.video_decoding.core import _working_set_bytes

        peak_rss = _working_set_bytes()
    elif sys.platform in ("darwin", "linux"):
        import resource

        peak_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        if sys.platform == "linux":
            peak_rss *= 1024
    sample = {
        "event": "PRODUCER_RESOURCES",
        "phase": phase,
        "camera_id": camera,
        "wall_seconds": time.monotonic() - started,
        "worker_cpu_seconds": time.process_time() - cpu_started,
        "worker_lifetime_peak_rss_bytes": peak_rss,
        "process_scope": "PYTHON_WORKER_ONLY",
        "disk_scope": "LOGICAL_FILE_BYTES_AND_OUTPUT_VOLUME_FREE_BYTES",
        **usage,
    }
    print(canonical(sample).decode("utf-8"), file=sys.stderr, flush=True)


def _write(stream, data):
    require(stream.write(data) == len(data), "SHORT_ARTIFACT_WRITE")


def resolved_detector_config(configuration=None):
    from packages.person_detection.core import DetectorConfig

    producer = (frozen() if configuration is None else configuration)["producer"]
    parameters = producer["resolved_producer_parameters"]
    return DetectorConfig(
        input_width=producer["input"]["width"],
        input_height=producer["input"]["height"],
        confidence_threshold=parameters["confidence_threshold"],
        nms_threshold=parameters["nms_threshold"],
        maximum_detections=parameters["maximum_detections_per_image"],
    )


def load_real_detector(token, configuration=None, *, deadline=None):
    # Gate precedes import of the class, weight loading AND constructor warmup.
    execution_gate(token)
    if deadline is not None:
        _require_time(deadline)
    from packages.person_detection.core import YoloXTinyDetector

    config = resolved_detector_config(configuration)
    path = plain_path(ROOT / "models/yolox/0.1.1rc0/yolox_tiny.onnx")
    if deadline is not None:
        _require_time(deadline)
    return YoloXTinyDetector.from_model_file(str(path), PINS["model_sha256"], config, deadline=deadline)


def _decoder_failure(observation, scope, source):
    context = observation["context"]
    status = context["status"]
    require(
        status in ("TIMESTAMP_PROBE_FAILED", "DECODE_FAILED", "MISSING_DECODED_FRAME")
        and observation["rgb"] is None,
        "DECODER_FAILURE_CONTEXT",
    )
    expected = expected_frame_context(
        context["camera_id"], context["source_frame_index"], scope, source
    )
    expected["status"] = status
    if status == "TIMESTAMP_PROBE_FAILED":
        expected["timestamp"] = MISSING_TIMESTAMP
    error_code = context.get("error_code")
    require(
        isinstance(error_code, str) and re.fullmatch(r"[A-Z][A-Z0-9_]{0,127}", error_code),
        "DECODER_ERROR_CODE",
    )
    require(context == {**expected, "error_code": error_code}, "DECODER_FAILURE_CONTEXT")
    return context["timestamp"], error_code


def adapt_observation(observation, detector, scope, configuration=None):
    strict(observation, ("context", "rgb"))
    context, rgb = observation["context"], observation["rgb"]
    configuration = frozen() if configuration is None else configuration
    source = configuration["source_policy"]
    common_frame = frame(context, scope, source)
    require(
        isinstance(rgb, np.ndarray) and rgb.shape == (1080, 1920, 3) and rgb.dtype == np.uint8,
        "MONO_RGB_REQUIRED",
    )
    detections, performance = detector.infer(rgb)
    require(isinstance(detections, list) and len(detections) <= 300, "PRODUCER_CAP")
    preprocessing = performance["preprocessing"]
    expected = {
        "scale": 416 / 1920,
        "resized_width": 416,
        "resized_height": 234,
        "pad_left": 0,
        "pad_top": 0,
        "pad_right": 0,
        "pad_bottom": 182,
        "padding_value": 114,
        "source_width": 1920,
        "source_height": 1080,
        "source_channel_order": "RGB",
        "model_channel_order": "BGR",
        "normalization": "NONE_0_TO_255",
    }
    require(preprocessing == expected, "FROZEN_PREPROCESSING")
    from packages.person_detection.core import build_detection_record

    model = configuration["model_config"]
    records = []
    for n, d in enumerate(detections):
        strict(d, ("bounding_box", "score"))
        r = build_detection_record(
            detection=copy.deepcopy(d),
            detection_index=n,
            frame=common_frame,
            dataset_scope=scope,
            preprocessing=preprocessing,
            model=model,
            experiment_id="physicalai-detection-1.0.0",
        )
        r["schema_version"] = "1.2.0"
        r["provenance"]["classification"] = "SYNTHETIC"
        if scope == FIXTURE_SCOPE:
            r["record_id"] = "synthetic:fixture:" + r["record_id"]
            r["producer"]["kind"] = "FIXTURE"
            r["producer"]["producer_id"] = "synthetic:deterministic-stub"
        r["payload"]["bounding_box"]["coordinate_space"] = "MONO_ENCODED_PIXELS"
        for name in ("input_coordinate_space", "output_coordinate_space"):
            r["payload"]["preprocessing"][name] = "MONO_ENCODED_PIXELS"
        validate_record(r, scope, source)
        records.append(r)
    return sorted(records, key=lambda r: r["record_id"].encode())


def write_bundle(
    output, observations, detector, selection, evidence="SYNTHETIC_FIXTURE", token=None,
    *, configuration=None, temp_directory=None, measurement_start=None, deadline=None,
):
    started, cpu_started = measurement_start or (time.monotonic(), time.process_time())
    if deadline is None:
        deadline = started + PRODUCER_WALL_SECONDS
    configuration = frozen() if configuration is None else configuration
    source = configuration["source_policy"]
    actual = evidence == "MODEL_PREDICTION"
    if actual:
        execution_gate(token)
    scope = source["scope"] if actual else FIXTURE_SCOPE
    keys = expected_keys(selection, evidence, source)
    output = plain_path(output, exists=False)
    require(
        output.is_relative_to(ROOT / "reports/generated") and not output.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    if actual:
        require(output.parent.name.startswith(".physicalai-stage-"), "PRIVATE_STAGING_REQUIRED")
    run_root = output.parent if actual else output
    _check_write(run_root, 0)
    last_sample = started
    previous_camera = None
    output.mkdir()
    (output / "shards").mkdir()
    coverage, manifests = [], []
    opened, current, count, shard_bytes = None, None, 0, 0
    iterator = iter(observations)
    model = configuration["model_config"]
    coverage_path = output / "coverage.jsonl"
    pending = output / "run-manifest.pending.json"
    frame_in_progress = False
    failure_timestamp = MISSING_TIMESTAMP
    failure_reason = "INTERRUPTED_OR_REJECTED"
    producer_ref = {
        "producer_id": "model:yolox-tiny-0.1.1rc0-opencv-dnn",
        "kind": "MODEL",
        "revision_status": "KNOWN",
        "revision": model["adapter_source_revision"],
        "artifact_status": "VERIFIED",
        "artifact_sha256": PINS["model_sha256"],
        "license_status": "VERIFIED",
        "license_id": "Apache-2.0",
    }
    if not actual:
        producer_ref.update(producer_id="synthetic:deterministic-stub", kind="FIXTURE")

    def seal_shard():
        nonlocal opened
        if opened is None:
            return
        opened.close()
        opened = None
        partial = output / (current + ".partial")
        shard_integrity = integrity(partial, count)
        if actual:
            entry = canonical({"relative_path": current, "integrity": shard_integrity}) + b"\n"
            _check_write(run_root, len(entry))
        partial.rename(output / current)
        if actual:
            with (output.parent / "checkpoint.jsonl").open("ab", buffering=0) as checkpoint:
                _write(checkpoint, entry)
        manifests.append(
            {
                "schema_version": "1.2.0",
                "artifact_id": "prediction:" + current.replace("/ ", ":"),
                "record_schema_id": "https://smartstore.local/schemas/prediction-record-1.2.0.schema.json",
                "record_schema_version": "1.2.0",
                "record_type": "DETECTION",
                "data_mode": "PREDICTED",
                "dataset_scope": scope,
                "media_type": "application/x-ndjson",
                "relative_path": current,
                "artifact_status": "COMPLETE",
                "integrity": shard_integrity,
                "producer": producer_ref,
                "write_policy": {
                    "partial_write_handling": "TEMPORARY_FILE_THEN_ATOMIC_RENAME",
                    "ordering": "SOURCE_FRAME_THEN_RECORD_ID",
                },
            }
        )

    try:
        coverage_path.touch(exist_ok=False)
        for camera, index in keys:
            _require_time(deadline)
            now = time.monotonic()
            if actual and (camera != previous_camera or now - last_sample >= 10):
                _resource_sample(started, cpu_started, "FRAMES", _disk_usage(run_root), camera)
                previous_camera, last_sample = camera, now
            shard = f"shards/{camera}-{index // 10:03d}.jsonl"
            if shard != current:
                require(opened is None, "UNSEALED_SHARD")
                current = shard
                count = 0
                shard_bytes = 0
            _require_time(deadline)
            frame_in_progress = True
            obs = next(iterator)
            strict(obs, ("context", "rgb"))
            context = obs["context"]
            require(
                (context["camera_id"], context["source_frame_index"]) == (camera, index),
                "OBSERVATION_ORDER_OR_MISSING",
            )
            if context["status"] != "AVAILABLE":
                failure_timestamp, failure_reason = _decoder_failure(obs, scope, source)
                raise ValueError(failure_reason)
            require(context["timestamp"] == frame_timestamp(index, source), "SOURCE_FRAME_BINDING")
            failure_timestamp = context["timestamp"]
            _require_time(deadline)
            records = adapt_observation(obs, detector, scope, configuration)
            lines = [canonical(record) + b"\n" for record in records]
            require(all(len(line) <= MAX_LINE for line in lines), "RECORD_SIZE")
            frame_bytes = sum(map(len, lines))
            require(
                count + len(lines) <= 3000 and shard_bytes + frame_bytes <= MAX_BYTES,
                "SHARD_RESOURCE_CAP",
            )
            row = {
                "schema_version": "1.0.0",
                "dataset_scope": scope,
                "camera_id": camera,
                "source_frame_index": index,
                "timestamp": context["timestamp"],
                "status": "PROCESSED_DETECTIONS" if records else "PROCESSED_EMPTY",
                "prediction_count": len(records),
                "prediction_ids_sha256": id_digest([r["record_id"] for r in records]),
                "reason": None,
            }
            coverage_data = canonical(row) + b"\n"
            _check_write(run_root, frame_bytes + len(coverage_data))
            _require_time(deadline)
            if opened is None:
                opened = (output / (shard + ".partial")).open("xb", buffering=0)
            for line in lines:
                _write(opened, line)
            with coverage_path.open("ab", buffering=0) as stream:
                _write(stream, coverage_data)
            count += len(lines)
            shard_bytes += frame_bytes
            coverage.append(row)
            frame_in_progress = False
            failure_timestamp = MISSING_TIMESTAMP
            if index % 10 == 9 or index + 1 == selection["end_exclusive"]:
                seal_shard()
        _require_time(deadline)
        require(next(iterator, None) is None, "UNEXPECTED_OBSERVATION")
        if hasattr(iterator, "close"):
            iterator.close()
        _require_time(deadline)
        manifest = {
            "schema_version": "1.0.0",
            "status": "COMPLETE",
            "evidence_class": evidence,
            "dataset_scope": scope,
            "selection": selection,
            **{
                name + "_sha256": PINS[name + "_sha256"]
                for name in ("protocol", "producer", "source_policy", "manifest", "model")
            },
            "coverage": {
                "relative_path": "coverage.jsonl",
                "integrity": integrity(coverage_path, len(coverage)),
            },
            "shards": manifests,
        }
        data = canonical(manifest) + b"\n"
        _check_write(run_root, len(data))
        _require_time(deadline)
        with pending.open("xb", buffering=0) as stream:
            _write(stream, data)
        if actual:
            # Node re-reads and verifies the prepared bundle before publishing.
            # Evaluation builds its SQLite index only after prediction admission.
            _resource_sample(started, cpu_started, "PREPARED", _check_write(run_root, 0))
            _require_time(deadline)
            return {
                "status": "PREPARED",
                "manifest_sha256": hashlib.sha256(data).hexdigest(),
                "images": len(keys),
                "records": sum(item["integrity"]["record_count"] for item in manifests),
                "shards": len(manifests),
            }
        with Bundle(
            output, output.parent if temp_directory is None else temp_directory, token,
            prepared=True, configuration=configuration,
        ):
            pass
        _require_time(deadline)
        pending.rename(output / "run-manifest.json")
        return manifest
    except BaseException as error:
        if hasattr(iterator, "close"):
            try:
                iterator.close()
            except Exception:
                pass
        if opened:
            try:
                opened.close()
            except OSError:
                pass
        try:
            pending.unlink(missing_ok=True)
        except OSError:
            pass
        # No COMPLETE manifest on interruption. Existing processed records remain audit evidence.
        remaining = keys[len(coverage) :]
        for missing_ordinal, (camera, index) in enumerate(remaining):
            failed = frame_in_progress and missing_ordinal == 0
            coverage.append(
                {
                    "schema_version": "1.0.0",
                    "dataset_scope": scope,
                    "camera_id": camera,
                    "source_frame_index": index,
                    "timestamp": failure_timestamp if failed else MISSING_TIMESTAMP,
                    "status": "FAILED" if failed else "UNPROCESSED",
                    "prediction_count": 0,
                    "prediction_ids_sha256": id_digest([]),
                    "reason": failure_reason if failed else "INTERRUPTED_OR_REJECTED",
                }
            )
        failure = canonical({"status": "FAILED", "reason": str(error)[:512],
                             "error_type": type(error).__name__}) + b"\n"
        try:
            _check_write(run_root, len(failure), keep_diagnostic_room=False)
            with (output / "FAILED.json").open("xb", buffering=0) as stream:
                _write(stream, failure)
        except (OSError, ValueError):
            pass
        # Atomically replace the incremental journal, so a failed write leaves
        # the already recorded coverage available to the diagnostic collector.
        failed_coverage = output / "coverage.jsonl.partial"
        try:
            data = b"".join(canonical(c) + b"\n" for c in coverage)
            _check_write(run_root, len(data), keep_diagnostic_room=False)
            with failed_coverage.open("xb", buffering=0) as stream:
                _write(stream, data)
            failed_coverage.replace(coverage_path)
        except (OSError, ValueError):
            pass
        if actual:
            try:
                _resource_sample(started, cpu_started, "FAILED", _disk_usage(run_root))
            except (OSError, ValueError):
                pass
        raise


def produce_real(source_request, output, kind, token, temp_directory, *, measurement_start=None, deadline=None):
    execution_gate(token)
    if measurement_start is None:
        measurement_start = (time.monotonic(), time.process_time())
    if deadline is None:
        deadline = measurement_start[0] + PRODUCER_WALL_SECONDS
    _require_time(deadline)
    destination = plain_path(output, exists=False)
    require(
        destination.is_relative_to(ROOT / "reports/generated")
        and destination.parent.name.startswith(".physicalai-stage-")
        and destination.parent.is_dir()
        and not destination.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    stage = destination.parent
    usage = _check_write(stage, 0, keep_diagnostic_room=False, minimum_run_bytes=MAX_OUTPUT)
    _resource_sample(*measurement_start, "BEFORE_MODEL", usage)
    _require_time(deadline)
    from packages.physicalai_source.core import authorize_asset, authorize_request, iter_mono_frames

    configuration = frozen()
    source = configuration["source_policy"]
    root = authorize_request(source_request, "FRAMES")
    require(kind in ("SMOKE", "FULL"), "SELECTION_KIND")
    end = 3 if kind == "SMOKE" else 300
    _require_time(deadline)
    detector = load_real_detector(token, configuration, deadline=deadline)
    _require_time(deadline)

    def observations():
        for camera in source["camera_ids"]:
            _require_time(deadline)
            video = authorize_asset(root, camera + "/video.mp4")
            _require_time(deadline)
            yield from iter_mono_frames(
                video,
                camera,
                source_request["toolchain"]["ffmpeg_path"],
                source_request["toolchain"]["ffprobe_path"],
                end=end,
                deadline=deadline,
            )

    return write_bundle(
        output,
        observations(),
        detector,
        {
            "kind": kind,
            "camera_ids": source["camera_ids"],
            "start": 0,
            "end_exclusive": end,
            "stride": 1,
        },
        "MODEL_PREDICTION",
        token,
        configuration=configuration,
        temp_directory=temp_directory,
        measurement_start=measurement_start,
        deadline=deadline,
    )
