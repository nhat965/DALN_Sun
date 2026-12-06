"""Synthetic operating-point fixtures, with no RetailAction video access."""

import numpy as np
import pytest
from packages.retailaction_events.contract import ARCHIVES, REVISION
from packages.retailaction_learned_evaluation import choose_threshold, evaluate_raw

IDS = ["000000", "000001", "000002", "000003"]
REF = {
    "revision": "synthetic-fixture",
    "checkpoint_sha256": "a" * 64,
    "preprocess_sha256": "b" * 64,
    "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
}
POLICY = {
    "presence": [None, 0.25, 0.5, 0.75],
    "event": [0.3, 0.5, 0.7],
    "each_seed_sensitivity_floor": 0.7,
    "mean_sensitivity_floor": 0.75,
}


def data():
    logits = np.full((4, 5, 4), -8, dtype=np.float32)
    logits[:, :, 3] = 8
    for position, cls in [(0, 0), (1, 1), (2, 0), (3, 2)]:
        logits[position, 0, 3] = -8
        logits[position, 0, cls] = 8
    intervals = np.broadcast_to(np.array([0.25, 0.75], dtype=np.float32), (4, 5, 2)).copy()
    return {
        "logits": logits,
        "intervals": intervals,
        "points": np.full((4, 5, 4), 0.5, dtype=np.float32),
        "presence_logits": np.array([2.0, 0.0, -2.0, 3.0], dtype=np.float32),
    }


def record(sample, label, split="train"):
    return {
        "record_type": "RETAIL_EVENT",
        "schema_version": "1.0.0",
        "source_type": "ANNOTATION",
        "asset_class": "real",
        "dataset": {"id": "RetailAction", "split": split, "revision": REVISION},
        "sample_id": sample,
        "event_id": "annotation-0",
        "action_class": label,
        "task": "EVENT_LOCALIZATION",
        "temporal": {
            "state": "AVAILABLE",
            "start": 0.25,
            "end": 0.75,
            "unit": "normalized_raw",
            "convention": "RA02_INTERNAL_HALF_OPEN",
            "source_semantics": "UNRESOLVED_FRAME_VS_DURATION",
        },
        "contacts": {
            rank: {"state": "AVAILABLE", "x": 0.5, "y": 0.5} for rank in ("rank0", "rank1")
        },
        "coordinate_convention": "normalized_image_xy_xright_ydown",
        "confidence": None,
        "model": None,
        "annotation": {
            "archive_sha256": ARCHIVES[split],
            "metadata_sha256": "c" * 64,
            "member_path": f"{split}/{sample}/metadata.json",
        },
    }


TRUTH = [record(IDS[0], "take"), record(IDS[1], "put"), record(IDS[3], "touch")]


def test_gate_keeps_scope_and_reports_presence_count_tradeoff():
    scores, rows = evaluate_raw(data(), IDS, TRUTH, REF, gate=0.75)
    assert all(row["source_type"] == "PREDICTION" and row["annotation"] is None for row in rows)
    stats = scores["reliability"]
    assert (
        stats["sample_count"] == 4
        and stats["gate_caused_positive_fn"] == 1
        and stats["gate_removed_negative_fp"] == 1
    )
    assert stats["count_mae"] == 0.25 and stats["count_bias"] == -0.25
    assert scores["clip_classification"]["per_class"]["touch"]["tp"] == 1


def test_duplicate_reporting_does_not_change_historical_matching():
    inputs = data()
    inputs["logits"][0, 1] = inputs["logits"][0, 0]
    metrics, _ = evaluate_raw(inputs, IDS, TRUTH, REF, gate=0.5)
    assert metrics["reliability"]["duplicate_proposals_internal"] == 1
    assert metrics["reliability"]["count_mae"] == 0.25
    assert metrics["temporal"]["micro"]["tp"] == 3 and metrics["temporal"]["micro"]["fp"] == 1


def test_shared_selection_prefers_count_and_preserves_per_seed_recall_floors():
    cases = {seed: data() for seed in (1702, 1703, 1704)}
    refs = dict.fromkeys(cases, REF)
    receipt = choose_threshold(cases, IDS, TRUTH, refs, POLICY)
    assert receipt["feasible"] and not receipt["used_validation"]
    assert (
        receipt["selected"]["presence_threshold"] == 0.5
        and receipt["selected"]["event_threshold"] == 0.3
    )
    assert receipt["selected"]["mean_objective"] == 1
    assert all(not row["eligible"] for row in receipt["grid"] if row["presence_threshold"] == 0.75)


def test_selection_rejects_validation_and_has_explicit_infeasible_result():
    cases = {seed: data() for seed in (1702, 1703, 1704)}
    refs = dict.fromkeys(cases, REF)
    with pytest.raises(ValueError, match="training-development"):
        choose_threshold(cases, IDS, [record(IDS[0], "take", "validation")], refs, POLICY)
    for arrays in cases.values():
        arrays["logits"][:, :, :3] = -100
    result = choose_threshold(cases, IDS, TRUTH, refs, POLICY)
    assert not result["feasible"] and result["selected"]["presence_threshold"] == 0.5
    assert result["status"] == "INFEASIBLE_FLOORS_FIXED_RETAINED"
