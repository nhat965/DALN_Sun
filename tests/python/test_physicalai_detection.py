"""Hand-derived D0 fixtures; no real predictions or weight constructor."""

import copy
import math

import numpy as np
import pytest

from packages.physicalai_detection.metrics import IOUS, POLICIES, evaluate_images, iou, transform_gt

pytestmark = pytest.mark.physicalai_detection
BASE = [0, 0, 10, 10]


def gt(b=BASE, object_id=1):
    return {
        "xywh": [b[0], b[1], b[2] - b[0], b[3] - b[1]],
        "object_id": object_id,
        "line": object_id,
    }


def pred(b=BASE, score=0.9, record_id="a", camera=0, frame=2):
    return {"box": b, "score": score, "id": record_id, "camera": camera, "frame": frame}


def image(gs=None, ps=None, camera=0, frame=2, eligible=True):
    return {
        "camera": camera,
        "frame": frame,
        "eligible": eligible,
        "gt": [gt()] if gs is None else gs,
        "predictions": [pred()] if ps is None else ps,
    }


def values(images, policy=0, cameras=(0,)):
    return evaluate_images(images, cameras)["policies"][POLICIES[policy]]["pooled"]


@pytest.mark.parametrize(
    "case,gs,ps,counts,expected",
    [
        ("T01", [gt()], [pred()], (1, 0, 0), (1, 1, 1, 1, 1)),
        ("T02", [gt()], [pred([20, 0, 30, 10])], (0, 1, 1), (0, 0, 0, 0, 0)),
        ("T03", [gt()], [], (0, 0, 1), (None, 0, 0, 0, 0)),
        ("T04", [gt()], [pred(), pred(score=0.8, record_id="b")], (1, 1, 0), (0.5, 1, 2 / 3, 1, 1)),
        (
            "T05",
            [gt()],
            [pred([20, 0, 30, 10]), pred(score=0.8, record_id="b")],
            (1, 1, 0),
            (0.5, 1, 2 / 3, 0.5, 0.5),
        ),
        (
            "T06",
            [gt(), gt([20, 0, 30, 10], 2)],
            [pred(), pred([40, 0, 50, 10], 0.8, "b"), pred([20, 0, 30, 10], 0.7, "c")],
            (2, 1, 0),
            (2 / 3, 1, 4 / 5, 253 / 303, 253 / 303),
        ),
        ("T07", [gt([0, 0, 2, 2])], [pred([0, 0, 1, 2])], (1, 0, 0), (1, 1, 1, 1, 0.1)),
        (
            "T08",
            [gt()],
            [pred(record_id="b"), pred([20, 0, 30, 10], record_id="a")],
            (1, 1, 0),
            (0.5, 1, 2 / 3, 0.5, 0.5),
        ),
        ("T09", [gt([0, 0, 1, 1])], [pred([1, 0, 2, 1])], (0, 1, 1), (0, 0, 0, 0, 0)),
        (
            "T10",
            [gt([1919, 1079, 1920, 1080])],
            [pred([1919, 1079, 1920, 1080])],
            (1, 0, 0),
            (1, 1, 1, 1, 1),
        ),
        ("T12", [], [pred()], (0, 1, 0), (0, None, 0, None, None)),
        ("T13", [], [], (0, 0, 0), (None, None, None, None, None)),
        ("T15", [gt()], [pred(score=0.1)], (1, 0, 0), (1, 1, 1, 1, 1)),
        (
            "T16",
            [gt(), gt([4, 0, 14, 10], 2)],
            [pred([2, 0, 12, 10]), pred(score=0.8, record_id="b")],
            (1, 1, 1),
            (0.5, 0.5, 0.5, 51 / 101, 357 / 1010),
        ),
    ],
)
def test_hand_calculated(case, gs, ps, counts, expected):
    result = values([image(gs, ps)])
    assert tuple(result["counts"][k] for k in ("TP", "FP", "FN")) == counts, case
    for k, v in zip(("precision", "recall", "f1", "ap50", "ap50_95"), expected, strict=True):
        assert result["metrics"][k]["value"] == (None if v is None else pytest.approx(v)), case


def test_t11_secondary_keeps_canonical_predictions_even_with_unclipped_provenance():
    p = pred()
    p["unclipped_values"] = [-10, 0, 10, 10]
    source = [image([gt([-10, 0, 10, 10])], [p])]
    before = copy.deepcopy(source)
    assert values(source)["metrics"]["ap50_95"]["value"] == 1
    assert values(source, 1)["metrics"]["ap50_95"]["value"] == pytest.approx(0.1)
    assert source == before


def test_t14_exclusion_is_not_a_negative_image():
    result = evaluate_images([image([], [pred(frame=0)], frame=0, eligible=False)], (0,))
    assert result["exclusions"] == {"images": 1, "predictions": 1, "gt": 0}
    assert result["policies"][POLICIES[0]]["pooled"]["counts"] == {
        "TP": 0,
        "FP": 0,
        "FN": 0,
        "GT": 0,
        "predictions": 0,
    }


def test_t17_pooled_is_not_macro_and_definedness_is_per_metric():
    images = [
        image(),
        image([gt([i * 20, 0, i * 20 + 10, 10], i + 1) for i in range(9)], [], camera=1),
    ]
    p = evaluate_images(images, (0, 1))["policies"][POLICIES[0]]
    assert p["pooled"]["metrics"]["ap50"]["value"] == pytest.approx(11 / 101)
    assert p["pooled"]["metrics"]["f1"]["value"] == pytest.approx(2 / 11)
    assert p["macro"]["ap50"]["value"] == 0.5
    assert p["macro"]["precision"]["defined_cameras"] == 1
    assert p["macro"]["precision"]["undefined"] == {1: "NO_PREDICTIONS"}


@pytest.mark.parametrize(
    "bad",
    [[0, 0, 0, 1], [0, 0, -1, 1], [0, 0, 1, math.nan], [0, 0, math.inf, 1], [0, 0, 1e308, 1e308]],
)
def test_invalid_boxes_fail(bad):
    with pytest.raises(ValueError):
        iou(bad, BASE)


@pytest.mark.parametrize("bad", [[0, 0, 0, 1], [2000, 0, 1, 1], [0, 0, 1, math.inf]])
def test_gt_is_not_silently_repaired(bad):
    with pytest.raises(ValueError):
        transform_gt(bad, POLICIES[0])


def test_all_ten_thresholds_exact_and_reset_independently():
    assert IOUS == tuple(p / 100 for p in (50, 55, 60, 65, 70, 75, 80, 85, 90, 95))
    for p in (50, 55, 60, 65, 70, 75, 80, 85, 90, 95):
        r = values([image([gt([0, 0, 100, 1])], [pred([0, 0, p, 1])])])
        assert r["ap_by_iou"][str(p)] == 1
        assert r["metrics"]["ap50_95"]["value"] == pytest.approx(((p - 50) // 5 + 1) / 10)


def test_iou_symmetry_bounds_and_identity():
    rng = np.random.default_rng(709)
    for _ in range(100):
        a = rng.uniform(0, 100, 4)
        a[2:] += a[:2] + 1
        b = rng.uniform(0, 100, 4)
        b[2:] += b[:2] + 1
        assert 0 <= iou(a, b) <= 1
        assert iou(a, b) == pytest.approx(iou(b, a))
        assert iou(a, a) == 1


def test_tie_order_gt_numeric_and_prediction_utf8():
    a = image([gt(), gt(object_id=2)], [pred(record_id="é"), pred(record_id="z")])
    b = copy.deepcopy(a)
    b["predictions"].reverse()
    b["gt"].reverse()
    # Canonicalize logical ordering at the input authority; matching itself is permutation invariant.
    from packages.physicalai_detection.metrics import match_image

    assert match_image(a["predictions"], a["gt"], 0.5, POLICIES[0]) == match_image(
        b["predictions"], b["gt"], 0.5, POLICIES[0]
    )
    assert match_image(a["predictions"], a["gt"], 0.5, POLICIES[0])[0]["gt"] == [1, 1]


@pytest.fixture
def saved_fixture(tmp_path):
    from packages.physicalai_detection.fixture import create_fixture

    return create_fixture(tmp_path)


def test_adapter_full_mono_record_without_constructor(monkeypatch, tmp_path):
    from packages.person_detection import core

    def forbidden(*args, **kwargs):
        raise AssertionError("ACTUAL_MODEL_CONSTRUCTOR_FORBIDDEN")

    monkeypatch.setattr(core.YoloXTinyDetector, "__init__", forbidden)
    from packages.physicalai_detection.authority import Bundle
    from packages.physicalai_detection.fixture import create_fixture

    f = create_fixture(tmp_path)
    with Bundle(f["bundle"], tmp_path) as b:
        assert len(b.keys) == 6
        assert len(b.predictions(0, 2)) == 1
        assert b.predictions(1, 2) == []


def test_saved_fixture_two_replays_and_shard_order_identical(saved_fixture, tmp_path):
    import json
    from pathlib import Path

    from packages.physicalai_detection.authority import Bundle
    from packages.physicalai_detection.evaluator import evaluate_bundle

    def run():
        with Bundle(saved_fixture["bundle"], tmp_path) as b:
            return evaluate_bundle(b, saved_fixture["gt"])

    a = run()
    manifest = Path(saved_fixture["bundle"]) / "run-manifest.json"
    m = json.loads(manifest.read_bytes())
    m["shards"].reverse()
    manifest.write_text(json.dumps(m))
    b = run()
    assert a["semantic_sha256"] == b["semantic_sha256"]
    assert a["results"] == b["results"]
    assert a["input_bundle_byte_sha256"] != b["input_bundle_byte_sha256"]
    assert a["scientific_evaluation"] == "NOT_EVALUATED"
    assert a["results"]["exclusions"] == {"images": 4, "predictions": 2, "gt": 0}
    assert a["results"]["policies"][POLICIES[0]]["pooled"]["metrics"]["ap50"][
        "value"
    ] == pytest.approx(11 / 101)


@pytest.mark.parametrize(
    "mutation",
    [
        "missing_coverage",
        "duplicate_coverage",
        "failed_coverage",
        "unprocessed_coverage",
        "missing_shard",
        "unexpected_file",
        "duplicate_shard",
        "wrong_scope",
        "bad_protocol",
        "corrupt_bytes",
        "missing_newline",
        "duplicate_id",
        "bad_score",
        "wrong_class",
        "wrong_camera",
        "wrong_frame",
        "wrong_session",
        "nonfinite_box",
        "zero_box",
        "cap_301",
        "wrong_coverage_count",
        "wrong_id_digest",
        "wrong_pts",
    ],
)
def test_bundle_rejects_incomplete_and_contaminated_inputs(saved_fixture, tmp_path, mutation):
    import json
    from pathlib import Path

    from packages.physicalai_detection.authority import Bundle, integrity
    from packages.physicalai_detection.metrics import canonical

    root = Path(saved_fixture["bundle"])
    manifest = root / "run-manifest.json"
    m = json.loads(manifest.read_bytes())
    cov = root / "coverage.jsonl"
    cs = [json.loads(x) for x in cov.read_bytes().splitlines()]
    shard = root / m["shards"][0]["relative_path"]
    ps = [json.loads(x) for x in shard.read_bytes().splitlines()]
    if mutation == "missing_coverage":
        cs.pop()
    elif mutation == "duplicate_coverage":
        cs[-1] = cs[0]
    elif mutation == "failed_coverage":
        cs[0].update(status="FAILED", reason="test")
    elif mutation == "unprocessed_coverage":
        cs[0].update(status="UNPROCESSED", reason="test")
    elif mutation == "missing_shard":
        shard.unlink()
    elif mutation == "unexpected_file":
        (root / "unexpected.jsonl").write_bytes(b"")
    elif mutation == "duplicate_shard":
        m["shards"].append(m["shards"][0])
    elif mutation == "wrong_scope":
        m["dataset_scope"]["dataset_id"] = "another-site"
    elif mutation == "bad_protocol":
        m["protocol_sha256"] = "0" * 64
    elif mutation == "corrupt_bytes":
        shard.write_bytes(shard.read_bytes() + b" ")
    elif mutation == "missing_newline":
        shard.write_bytes(shard.read_bytes().rstrip(b"\n"))
    elif mutation == "duplicate_id":
        ps[1]["record_id"] = ps[0]["record_id"]
    elif mutation == "bad_score":
        ps[0]["payload"]["detection_score"]["value"] = 0.099999
    elif mutation == "wrong_class":
        ps[0]["payload"]["class"]["class_id"] = 1
    elif mutation == "wrong_camera":
        ps[0]["frame"]["camera_id"] = "camera_0362"
    elif mutation == "wrong_frame":
        ps[0]["frame"]["source_frame_index"] = 299
    elif mutation == "wrong_session":
        ps[0]["dataset_scope"]["session_id"] = "another-session"
    elif mutation == "nonfinite_box":
        ps[0]["payload"]["bounding_box"]["values"][2] = math.inf
    elif mutation == "zero_box":
        ps[0]["payload"]["bounding_box"]["values"][2] = 0
    elif mutation == "cap_301":
        ps = [copy.deepcopy(ps[0]) for _ in range(301)]
        for i, p in enumerate(ps):
            p["record_id"] = f"p{i}"
    elif mutation == "wrong_coverage_count":
        cs[0]["prediction_count"] = 2
    elif mutation == "wrong_id_digest":
        cs[0]["prediction_ids_sha256"] = "0" * 64
    elif mutation == "wrong_pts":
        cs[0]["timestamp"]["ticks"] = 1
    if mutation not in ("missing_shard", "corrupt_bytes", "missing_newline"):
        shard.write_bytes(b"".join(json.dumps(p).encode() + b"\n" for p in ps))
        m["shards"][0]["integrity"] = integrity(shard, len(ps))
    cov.write_bytes(b"".join(canonical(c) + b"\n" for c in cs))
    m["coverage"]["integrity"] = integrity(cov, len(cs))
    manifest.write_bytes(canonical(m))
    import sqlite3

    with (
        pytest.raises((ValueError, KeyError, sqlite3.IntegrityError, FileNotFoundError)),
        Bundle(root, tmp_path),
    ):
        pass


@pytest.mark.parametrize(
    "key", ["gt", "ground_truth", "publisher_object_id", "world_coordinates", "availability"]
)
def test_producer_context_gt_leakage_rejected_before_stub(key):
    from packages.physicalai_detection.authority import FIXTURE_SCOPE, fixture_context
    from packages.physicalai_detection.producer import adapt_observation

    class Never:
        def infer(self, *args):
            raise AssertionError("Must reject before infer")

    c = fixture_context()
    c[key] = []
    with pytest.raises(ValueError, match="GT_FREE"):
        adapt_observation(
            {"context": c, "rgb": np.zeros((1080, 1920, 3), dtype=np.uint8)}, Never(), FIXTURE_SCOPE
        )


def test_actual_constructor_and_worker_roles_gated(monkeypatch):
    from packages.physicalai_detection.producer import load_real_detector
    from packages.physicalai_detection.worker import run

    monkeypatch.delenv("SMARTSTORE_NVIDIA_DETECTION_EXECUTION", raising=False)
    with pytest.raises(ValueError, match="STAGE_D2"):
        load_real_detector(None)
    with pytest.raises(ValueError, match="ROLE"):
        run({"mode": "WORLD_SCORING"})
    with pytest.raises(ValueError, match="UNEXPECTED_FIELDS"):
        run({"mode": "PRODUCE", "gt_path": "forbidden"})


def test_resolved_parameters_match_frozen_config_without_legacy_default_change():
    import json

    from packages.person_detection.core import DetectorConfig
    from packages.physicalai_detection.authority import ROOT
    from packages.physicalai_detection.producer import resolved_detector_config

    c = resolved_detector_config()
    frozen = json.loads((ROOT / "configs/detection/physicalai-yolox-tiny-1.0.0.json").read_bytes())
    assert (
        c.confidence_threshold
        == frozen["resolved_producer_parameters"]["confidence_threshold"]
        == 0.1
    )
    assert c.nms_threshold == frozen["resolved_producer_parameters"]["nms_threshold"] == 0.45
    assert (
        c.maximum_detections
        == frozen["resolved_producer_parameters"]["maximum_detections_per_image"]
        == 300
    )
    assert (c.input_width, c.input_height) == (416, 416)
    assert DetectorConfig().confidence_threshold == 0.3


def test_interruption_leaves_failed_unprocessed_and_no_complete(tmp_path):
    from packages.physicalai_detection.authority import SOURCE, fixture_context, read_json
    from packages.physicalai_detection.fixture import StubDetector
    from packages.physicalai_detection.producer import write_bundle

    selection = {
        "kind": "FIXTURE",
        "camera_ids": SOURCE["camera_ids"][:1],
        "start": 0,
        "end_exclusive": 3,
        "stride": 1,
    }

    def observations():
        yield {
            "context": fixture_context(index=0),
            "rgb": np.zeros((1080, 1920, 3), dtype=np.uint8),
        }
        raise InterruptedError("synthetic interruption")

    out = tmp_path / "interrupted"
    with pytest.raises(InterruptedError):
        write_bundle(out, observations(), StubDetector(), selection)
    assert not (out / "run-manifest.json").exists()
    import json

    states = [json.loads(x)["status"] for x in (out / "coverage.jsonl").read_bytes().splitlines()]
    assert states == ["PROCESSED_DETECTIONS", "FAILED", "UNPROCESSED"]
    assert read_json(out / "FAILED.json")["status"] == "FAILED"


def test_evaluation_interruption_cannot_publish_results(saved_fixture, tmp_path, monkeypatch):
    from packages.physicalai_detection import evaluator

    def interrupted(*args, **kwargs):
        raise InterruptedError("synthetic interruption")

    monkeypatch.setattr(evaluator, "evaluate_images", interrupted)
    out = tmp_path / "interrupted-evaluation"
    with pytest.raises(InterruptedError):
        evaluator.write_evaluation(saved_fixture["bundle"], saved_fixture["gt"], out, tmp_path)
    assert list(out.iterdir()) == []


def test_full_3000_coverage_accepts_empty_but_rejects_2999(saved_fixture, tmp_path):
    import json
    from pathlib import Path

    from packages.physicalai_detection.authority import (
        SOURCE,
        Bundle,
        expected_keys,
        fixture_context,
        id_digest,
        integrity,
    )
    from packages.physicalai_detection.metrics import canonical

    root = Path(saved_fixture["bundle"])
    m = json.loads((root / "run-manifest.json").read_bytes())
    template = copy.deepcopy(m["shards"][0])
    m["shards"] = []
    m["selection"] = {
        "kind": "FIXTURE",
        "camera_ids": SOURCE["camera_ids"],
        "start": 0,
        "end_exclusive": 300,
        "stride": 1,
    }
    keys = expected_keys(m["selection"], "SYNTHETIC_FIXTURE")
    rows = []
    for c, f in keys:
        if f % 10 == 0:
            s = copy.deepcopy(template)
            s["relative_path"] = f"shards/{c}-{f // 10:03d}.jsonl"
            s["artifact_id"] = f"fixture:{c}:{f}"
            p = root / s["relative_path"]
            p.write_bytes(b"")
            s["integrity"] = integrity(p, 0)
            m["shards"].append(s)
        rows.append(
            {
                "schema_version": "1.0.0",
                "dataset_scope": m["dataset_scope"],
                "camera_id": c,
                "source_frame_index": f,
                "timestamp": fixture_context(c, f)["timestamp"],
                "status": "PROCESSED_EMPTY",
                "prediction_count": 0,
                "prediction_ids_sha256": id_digest([]),
                "reason": None,
            }
        )
    cov = root / "coverage.jsonl"
    manifest = root / "run-manifest.json"

    def save(records):
        cov.write_bytes(b"".join(canonical(c) + b"\n" for c in records))
        m["coverage"]["integrity"] = integrity(cov, len(records))
        manifest.write_bytes(canonical(m))

    save(rows)
    with Bundle(root, tmp_path) as b:
        assert len(b.keys) == 3000
    save(rows[:-1])
    with pytest.raises(ValueError, match="INCOMPLETE_COVERAGE"), Bundle(root, tmp_path):
        pass


def test_consumed_stream_bytes_are_hashed_even_if_path_is_restored(tmp_path):
    from packages.physicalai_detection.authority import integrity, jsonl

    p = tmp_path / "stream.jsonl"
    original = b'{"a":1}\n'
    modified = b'{"a":2}\n'
    p.write_bytes(original)
    pinned = integrity(p, 1)
    p.write_bytes(modified)
    it = jsonl(p, pinned)
    assert next(it) == {"a": 2}
    p.write_bytes(original)
    with pytest.raises(ValueError, match="CONSUMED_ARTIFACT_INTEGRITY"):
        next(it)


def test_stream_size_limit_has_no_arbitrary_exception(tmp_path):
    from packages.physicalai_detection.authority import MAX_BYTES, integrity, jsonl

    p = tmp_path / "too-large.jsonl"
    with p.open("wb") as f:
        f.truncate(MAX_BYTES + 1)
    try:
        with pytest.raises(ValueError, match="ARTIFACT_BOUNDS"):
            list(jsonl(p, integrity(p, 1)))
    finally:
        p.unlink()


def test_diagnostics_are_counts_without_invented_subset_metrics(saved_fixture, tmp_path):
    from packages.physicalai_detection.authority import Bundle
    from packages.physicalai_detection.evaluator import evaluate_bundle

    with Bundle(saved_fixture["bundle"], tmp_path) as b:
        r = evaluate_bundle(b, saved_fixture["gt"])
    d = r["results"]["diagnostics"]
    assert d["small"] == 10 and d["density_1_4"] == 1 and d["density_5_9"] == 1
    assert d["formal_subset_metrics"] is False and d["unmatched_predictions_have_no_gt_stratum"]


@pytest.mark.parametrize(
    "mutation",
    [
        "scope",
        "missing_image",
        "duplicate_image",
        "wrong_frame",
        "wrong_camera",
        "invalid_gt",
        "fully_outside_gt",
        "wrong_object_id",
        "unknown_gt_field",
        "false_eligibility",
    ],
)
def test_gt_authority_rejects_invalid_inputs_before_any_result(saved_fixture, tmp_path, mutation):
    import json
    import sqlite3
    from pathlib import Path

    from packages.physicalai_detection.authority import Bundle
    from packages.physicalai_detection.evaluator import evaluate_bundle

    p = Path(saved_fixture["gt"])
    g = json.loads(p.read_bytes())
    if mutation == "scope":
        g["dataset_scope"]["session_id"] = "another-session"
    elif mutation == "missing_image":
        g["images"].pop()
    elif mutation == "duplicate_image":
        g["images"][-1] = g["images"][0]
    elif mutation == "wrong_frame":
        g["images"][0]["source_frame_index"] = 299
    elif mutation == "wrong_camera":
        g["images"][0]["camera_id"] = "camera_0370"
    elif mutation == "invalid_gt":
        g["images"][2]["gt"][0]["xywh"] = [0, 0, 0, 1]
    elif mutation == "fully_outside_gt":
        g["images"][2]["gt"][0]["xywh"] = [2000, 0, 10, 10]
    elif mutation == "wrong_object_id":
        g["images"][2]["gt"][0]["object_id"] = "1"
    elif mutation == "unknown_gt_field":
        g["images"][2]["gt"][0]["invented_visibility"] = 1
    elif mutation == "false_eligibility":
        g["images"][2]["eligible"] = False
    p.write_text(json.dumps(g))
    with Bundle(saved_fixture["bundle"], tmp_path) as b, pytest.raises((ValueError, sqlite3.Error)):
        evaluate_bundle(b, p)
