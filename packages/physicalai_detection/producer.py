"""Source-only mono wrapper around the unchanged YOLOX numerical producer."""

import copy
import json
import time

import numpy as np

from .authority import (
    FIXTURE_SCOPE,
    MAX_LINE,
    MAX_OUTPUT,
    PINS,
    ROOT,
    SOURCE,
    Bundle,
    disk_budget,
    execution_gate,
    expected_keys,
    frame,
    frozen,
    id_digest,
    integrity,
    plain_path,
    require,
    strict,
    validate_record,
)
from .metrics import canonical


def resolved_detector_config():
    from packages.person_detection.core import DetectorConfig

    frozen()
    return DetectorConfig(
        input_width=416,
        input_height=416,
        confidence_threshold=0.10,
        nms_threshold=0.45,
        maximum_detections=300,
    )


def load_real_detector(token):
    # Gate precedes import of the class, weight loading AND constructor warmup.
    execution_gate(token)
    from packages.person_detection.core import YoloXTinyDetector

    config = resolved_detector_config()
    path = plain_path(ROOT / "models/yolox/0.1.1rc0/yolox_tiny.onnx")
    return YoloXTinyDetector(str(path), PINS["model_sha256"], config)


def adapt_observation(observation, detector, scope):
    strict(observation, ("context", "rgb"))
    context, rgb = observation["context"], observation["rgb"]
    common_frame = frame(context, scope)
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

    model = json.loads((ROOT / "configs/models/yolox-tiny-0.1.1rc0.json").read_bytes())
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
        validate_record(r, scope)
        records.append(r)
    return sorted(records, key=lambda r: r["record_id"].encode())


def write_bundle(
    output, observations, detector, selection, evidence="SYNTHETIC_FIXTURE", token=None
):
    frozen()
    actual = evidence == "MODEL_PREDICTION"
    if actual:
        execution_gate(token)
        disk_budget(2500000000)
    scope = SOURCE["scope"] if actual else FIXTURE_SCOPE
    keys = expected_keys(selection, evidence)
    output = plain_path(output, exists=False)
    require(
        output.is_relative_to(ROOT / "reports/generated") and not output.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    output.mkdir()
    (output / "shards").mkdir()
    coverage, manifests, total, started = [], [], 0, time.monotonic()
    opened, current, count = None, None, 0
    iterator = iter(observations)
    model = json.loads((ROOT / "configs/models/yolox-tiny-0.1.1rc0.json").read_bytes())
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
                "integrity": integrity(output / current, count),
                "producer": producer_ref,
                "write_policy": {
                    "partial_write_handling": "TEMPORARY_FILE_THEN_ATOMIC_RENAME",
                    "ordering": "SOURCE_FRAME_THEN_RECORD_ID",
                },
            }
        )

    try:
        for camera, index in keys:
            require(time.monotonic() - started <= 3600, "PRODUCER_WALL_LIMIT")
            obs = next(iterator)
            require(
                (obs["context"]["camera_id"], obs["context"]["source_frame_index"])
                == (camera, index),
                "OBSERVATION_ORDER_OR_MISSING",
            )
            records = adapt_observation(obs, detector, scope)
            shard = f"shards/{camera}-{index // 10:03d}.jsonl"
            if shard != current:
                if actual:
                    disk_budget()
                seal_shard()
                current = shard
                count = 0
                opened = (output / (shard + ".partial")).open("xb")
            for r in records:
                data = canonical(r) + b"\n"
                require(len(data) <= MAX_LINE, "RECORD_SIZE")
                total += len(data)
                count += 1
                require(total <= MAX_OUTPUT - 5000000 and count <= 3000, "OUTPUT_RESOURCE_CAP")
                opened.write(data)
            coverage.append(
                {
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
            )
        require(next(iterator, None) is None, "UNEXPECTED_OBSERVATION")
        seal_shard()
        with (output / "coverage.jsonl").open("xb") as f:
            for c in coverage:
                f.write(canonical(c) + b"\n")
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
                "integrity": integrity(output / "coverage.jsonl", len(coverage)),
            },
            "shards": manifests,
        }
        pending = output / "run-manifest.pending.json"
        pending.write_bytes(canonical(manifest) + b"\n")
        with Bundle(output, output.parent, token, manifest_name=pending.name):
            pass
        pending.rename(output / "run-manifest.json")
        return manifest
    except BaseException as error:
        if opened:
            opened.close()
        # No COMPLETE manifest on interruption. Existing processed records remain audit evidence.
        remaining = keys[len(coverage) :]
        for missing_ordinal, (camera, index) in enumerate(remaining):
            from .authority import fixture_context

            coverage.append(
                {
                    "schema_version": "1.0.0",
                    "dataset_scope": scope,
                    "camera_id": camera,
                    "source_frame_index": index,
                    "timestamp": fixture_context(camera, index)["timestamp"],
                    "status": "FAILED" if missing_ordinal == 0 else "UNPROCESSED",
                    "prediction_count": 0,
                    "prediction_ids_sha256": id_digest([]),
                    "reason": "INTERRUPTED_OR_REJECTED",
                }
            )
        (output / "coverage.jsonl").write_bytes(b"".join(canonical(c) + b"\n" for c in coverage))
        (output / "FAILED.json").write_bytes(
            canonical({"status": "FAILED", "reason": type(error).__name__}) + b"\n"
        )
        raise
    finally:
        if hasattr(iterator, "close"):
            iterator.close()


def produce_real(source_request, output, kind, token):
    execution_gate(token)
    disk_budget(2500000000)
    destination = plain_path(output, exists=False)
    require(
        destination.is_relative_to(ROOT / "reports/generated") and not destination.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    from packages.physicalai_source.core import authorize_asset, authorize_request, iter_mono_frames

    root = authorize_request(source_request, "FRAMES")
    require(kind in ("SMOKE", "FULL"), "SELECTION_KIND")
    end = 3 if kind == "SMOKE" else 300
    detector = load_real_detector(token)

    def observations():
        for camera in SOURCE["camera_ids"]:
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
            "camera_ids": SOURCE["camera_ids"],
            "start": 0,
            "end_exclusive": end,
            "stride": 1,
        },
        "MODEL_PREDICTION",
        token,
    )
