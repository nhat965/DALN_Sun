"""Source-only mono wrapper around the unchanged YOLOX numerical producer."""

import copy
import time

import numpy as np

from .authority import (
    FIXTURE_SCOPE,
    MAX_LINE,
    MAX_OUTPUT,
    PINS,
    ROOT,
    Bundle,
    disk_budget,
    execution_gate,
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


def load_real_detector(token, configuration=None):
    # Gate precedes import of the class, weight loading AND constructor warmup.
    execution_gate(token)
    from packages.person_detection.core import YoloXTinyDetector

    config = resolved_detector_config(configuration)
    path = plain_path(ROOT / "models/yolox/0.1.1rc0/yolox_tiny.onnx")
    return YoloXTinyDetector(str(path), PINS["model_sha256"], config)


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
    *, configuration=None, temp_directory=None,
):
    configuration = frozen() if configuration is None else configuration
    source = configuration["source_policy"]
    actual = evidence == "MODEL_PREDICTION"
    if actual:
        execution_gate(token)
        disk_budget(2500000000)
    scope = source["scope"] if actual else FIXTURE_SCOPE
    keys = expected_keys(selection, evidence, source)
    output = plain_path(output, exists=False)
    require(
        output.is_relative_to(ROOT / "reports/generated") and not output.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    if actual:
        require(output.parent.name.startswith(".physicalai-stage-"), "PRIVATE_STAGING_REQUIRED")
    output.mkdir()
    (output / "shards").mkdir()
    coverage, manifests, total, started = [], [], 0, time.monotonic()
    opened, current, count = None, None, 0
    iterator = iter(observations)
    model = configuration["model_config"]
    coverage_path = output / "coverage.jsonl"
    pending = output / "run-manifest.pending.json"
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
        partial.rename(output / current)
        shard_integrity = integrity(output / current, count)
        if actual:
            with (output.parent / "checkpoint.jsonl").open("ab") as checkpoint:
                checkpoint.write(canonical({"relative_path": current, "integrity": shard_integrity}) + b"\n")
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
            require(time.monotonic() - started <= 3600, "PRODUCER_WALL_LIMIT")
            shard = f"shards/{camera}-{index // 10:03d}.jsonl"
            if shard != current:
                if actual:
                    disk_budget()
                current = shard
                count = 0
                opened = (output / (shard + ".partial")).open("xb")
            obs = next(iterator)
            require(
                (obs["context"]["camera_id"], obs["context"]["source_frame_index"])
                == (camera, index),
                "OBSERVATION_ORDER_OR_MISSING",
            )
            records = adapt_observation(obs, detector, scope, configuration)
            for r in records:
                data = canonical(r) + b"\n"
                require(len(data) <= MAX_LINE, "RECORD_SIZE")
                total += len(data)
                count += 1
                require(total <= MAX_OUTPUT - 5000000 and count <= 3000, "OUTPUT_RESOURCE_CAP")
                opened.write(data)
            opened.flush()
            row = {
                "schema_version": "1.0.0",
                "dataset_scope": scope,
                "camera_id": camera,
                "source_frame_index": index,
                "timestamp": obs["context"]["timestamp"],
                "status": "PROCESSED_DETECTIONS" if records else "PROCESSED_EMPTY",
                "prediction_count": len(records),
                "prediction_ids_sha256": id_digest([r["record_id"] for r in records]),
                "reason": None,
            }
            with coverage_path.open("ab") as stream:
                stream.write(canonical(row) + b"\n")
            coverage.append(row)
            if index % 10 == 9 or index + 1 == selection["end_exclusive"]:
                seal_shard()
        require(next(iterator, None) is None, "UNEXPECTED_OBSERVATION")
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
        with pending.open("xb") as stream:
            stream.write(canonical(manifest) + b"\n")
        with Bundle(
            output, output.parent if temp_directory is None else temp_directory, token,
            prepared=True, configuration=configuration,
        ) as bundle:
            if actual:
                return {
                    "status": "PREPARED",
                    "manifest_sha256": bundle.manifest_sha256,
                    "images": len(bundle.keys),
                    "records": bundle.db.execute("select count(*) from predictions").fetchone()[0],
                    "shards": len(manifests),
                }
        pending.rename(output / "run-manifest.json")
        return manifest
    except BaseException as error:
        if opened:
            opened.close()
        pending.unlink(missing_ok=True)
        # No COMPLETE manifest on interruption. Existing processed records remain audit evidence.
        remaining = keys[len(coverage) :]
        for missing_ordinal, (camera, index) in enumerate(remaining):
            coverage.append(
                {
                    "schema_version": "1.0.0",
                    "dataset_scope": scope,
                    "camera_id": camera,
                    "source_frame_index": index,
                    "timestamp": frame_timestamp(index, source),
                    "status": "FAILED" if missing_ordinal == 0 else "UNPROCESSED",
                    "prediction_count": 0,
                    "prediction_ids_sha256": id_digest([]),
                    "reason": "INTERRUPTED_OR_REJECTED",
                }
            )
        (output / "FAILED.json").write_bytes(
            canonical({"status": "FAILED", "reason": type(error).__name__}) + b"\n"
        )
        # Atomically replace the incremental journal, so a failed write leaves
        # the already recorded coverage available to the diagnostic collector.
        failed_coverage = output / "coverage.jsonl.partial"
        failed_coverage.write_bytes(b"".join(canonical(c) + b"\n" for c in coverage))
        failed_coverage.replace(coverage_path)
        raise
    finally:
        if hasattr(iterator, "close"):
            iterator.close()


def produce_real(source_request, output, kind, token, temp_directory):
    execution_gate(token)
    disk_budget(2500000000)
    destination = plain_path(output, exists=False)
    require(
        destination.is_relative_to(ROOT / "reports/generated")
        and destination.parent.name.startswith(".physicalai-stage-")
        and destination.parent.is_dir()
        and not destination.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    from packages.physicalai_source.core import authorize_asset, authorize_request, iter_mono_frames

    configuration = frozen()
    source = configuration["source_policy"]
    root = authorize_request(source_request, "FRAMES")
    require(kind in ("SMOKE", "FULL"), "SELECTION_KIND")
    end = 3 if kind == "SMOKE" else 300
    detector = load_real_detector(token, configuration)

    def observations():
        for camera in source["camera_ids"]:
            video = authorize_asset(root, camera + "/video.mp4")
            yield from iter_mono_frames(
                video,
                camera,
                source_request["toolchain"]["ffmpeg_path"],
                source_request["toolchain"]["ffprobe_path"],
                end=end,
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
    )
