"""Hand-computed synthetic fixtures for the internal evaluator.

Records emulate the real-channel wire types solely to exercise strict validation.
No media or annotations from the RetailAction release are used.
"""

from copy import deepcopy

import pytest

from packages.retailaction_evaluation import (
    PROTOCOL,
    classification_metrics,
    evaluate_b0,
    evaluate_clip_scores,
    evaluate_events,
    point_distance,
    temporal_iou,
)
from packages.retailaction_events.contract import ARCHIVES, COORDINATE, REVISION, TEMPORAL

VALIDATION = {"id": "RetailAction", "revision": REVISION, "split": "validation"}
TRAIN = {**VALIDATION, "split": "train"}
TEST = {**VALIDATION, "split": "test"}


def point(coordinates, *, missing="MISSING"):
    if coordinates is None:
        return {"state": missing, "x": None, "y": None}
    return {"state": "AVAILABLE", "x": coordinates[0], "y": coordinates[1]}


def event(
    event_id, *, score=None, sample="000000", label="take", interval=(0.25, 0.75),
    ranked_points=((0.0, 0.0), (0.25, 0.25)), scope=VALIDATION, missing="MISSING",
):
    prediction = score is not None
    clip_only = interval is None
    capabilities = ["ACTION_CLASS"]
    if prediction and not clip_only:
        capabilities.append("TEMPORAL_INTERVAL")
    if prediction and not clip_only and any(p is not None for p in ranked_points):
        capabilities.append("CONTACT_POINTS")
    if prediction and "CONTACT_POINTS" not in capabilities:
        missing = "NOT_PREDICTED"
    start, end = interval if interval else (None, None)
    split = scope["split"]
    return {
        "record_type": "RETAIL_EVENT", "schema_version": "1.0.0",
        "source_type": "PREDICTION" if prediction else "ANNOTATION",
        "asset_class": "real", "dataset": scope, "sample_id": sample, "event_id": event_id,
        "action_class": label, "task": "CLIP_CLASSIFICATION" if clip_only else "EVENT_LOCALIZATION",
        "temporal": {
            **TEMPORAL, "state": "NOT_PREDICTED" if clip_only else "AVAILABLE",
            "start": start, "end": end,
        },
        "contacts": {
            "rank0": point(ranked_points[0], missing=missing),
            "rank1": point(ranked_points[1], missing=missing),
        },
        "coordinate_convention": COORDINATE, "confidence": score,
        "model": {
            "revision": "synthetic-fixture", "checkpoint_sha256": "a" * 64,
            "preprocess_sha256": "b" * 64, "output_capabilities": capabilities,
        } if prediction else None,
        "annotation": None if prediction else {
            "archive_sha256": ARCHIVES[split], "metadata_sha256": "c" * 64,
            "member_path": f"{split}/{sample}/metadata.json",
        },
    }


def test_normalized_geometry_hand_computed():
    assert temporal_iou((0.25, 0.75), (0.5, 1)) == pytest.approx(1 / 3)
    assert temporal_iou((0, 0.25), (0.25, 1)) == 0
    assert temporal_iou((0.25, 0.25), (0.25, 0.25)) is None
    with pytest.raises(ValueError, match="inverted"):
        temporal_iou((1, 0), (0, 1))
    first = {"rank0": point((0.1, 0.1)), "rank1": point(None)}
    second = {"rank0": point((0.4, 0.5)), "rank1": point((1, 1))}
    assert point_distance(first, second) == pytest.approx({"rank0": 0.5})


def test_clip_presence_and_multilabel_counts_include_background_and_all_classes():
    scores = {
        "a": {"take": 0.5, "put": 0.1, "touch": 0.1},
        "b": {"take": 0.1, "put": 0.5, "touch": 0.1},
        "c": {"take": 0.1, "put": 0.1, "touch": 0.1},
        "d": {"take": 0.1, "put": 0.1, "touch": 0.1},
    }
    truth = {"a": ["take", "put"], "b": [], "c": ["put"], "d": []}
    result = evaluate_clip_scores(scores, truth, scope=VALIDATION)
    assert result["presence"] == {
        "status": "EVALUATED", "n": 4, "support": 2, "tp": 1, "fp": 1, "fn": 1, "tn": 1,
        "precision": 0.5, "recall": 0.5, "f1": 0.5,
        "positive_clips": 2, "negative_clips": 2, "fp_negative": 1, "fn_positive": 1,
    }
    classification = result["classification"]
    assert classification["per_class"]["put"]["support"] == 2
    assert classification["macro"] == pytest.approx(dict.fromkeys(("precision", "recall", "f1"), 1 / 3))
    assert classification["micro"]["f1"] == pytest.approx(2 / 5)
    assert classification["confusion"]["touch"]["tn"] == 4
    assert classification["confusion_kind"] == "MULTILABEL_ONE_VS_REST"


def test_empty_and_missing_clip_cohorts_are_not_zero_metrics():
    result = evaluate_clip_scores({}, {})
    assert result["classification"]["status"] == "NOT_EVALUATED"
    assert result["presence"]["status"] == "NOT_EVALUATED"
    with pytest.raises(ValueError, match="same clip IDs"):
        evaluate_clip_scores({}, {"a": []})
    with pytest.raises(ValueError, match="same clip IDs"):
        evaluate_clip_scores({"a": {}}, {})
    with pytest.raises(ValueError, match="finite"):
        evaluate_clip_scores({"a": {"take": float("nan"), "put": 0, "touch": 0}}, {"a": []})


def test_multiclass_confusion_uses_truth_rows_and_prediction_columns():
    result = classification_metrics(["take", "put", None, "take"], ["take", "touch", "put", None])
    assert result["confusion"]["take"]["take"] == 1
    assert result["confusion"]["take"]["background"] == 1
    assert result["confusion"]["put"]["touch"] == 1
    assert result["confusion"]["background"]["put"] == 1
    assert result["per_class"]["touch"]["support"] == 0
    assert result["macro"]["f1"] == pytest.approx(2 / 9)
    assert result["micro"]["f1"] == pytest.approx(1 / 3)


def test_events_score_sorted_one_to_one_duplicates_wrong_class_and_multi_event():
    truth = [
        event("gt-a"), event("gt-b", interval=(0.75, 1)), event("gt-c", label="put", sample="000002"),
    ]
    predicted = [
        event("low-score-duplicate", score=0.2),
        event("highest", score=0.9),
        event("second-event", score=0.5, interval=(0.75, 1)),
        event("wrong-class", score=0.8, sample="000002"),
        event("background-fp", score=0.4, sample="000001"),
    ]
    result = evaluate_events(predicted, truth, VALIDATION, sample_ids=["000000", "000001", "000002"])
    for mode in ("temporal", "joint"):
        summary = result[mode]
        assert summary["status"] == "EVALUATED"
        assert [(m["prediction_id"], m["annotation_id"]) for m in summary["matches"]] == [
            ("highest", "gt-a"), ("second-event", "gt-b"),
        ]
        assert summary["micro"]["tp"] == 2
        assert summary["micro"]["fp"] == 3
        assert summary["micro"]["fn"] == 1
        assert summary["micro"]["f1"] == 0.5
    assert result["presence"]["fp_negative"] == 1
    assert result["clip_classification"]["per_class"]["put"]["fn"] == 1


def test_greedy_ties_are_independent_of_input_order():
    gt = [event("gt-b"), event("gt-a")]
    pred = [event("pred-b", score=0.6), event("pred-a", score=0.6)]
    result = evaluate_events(pred, gt, VALIDATION)
    reordered = evaluate_events(reversed(pred), reversed(gt), VALIDATION)
    assert result == reordered
    assert result["presence"]["reason"] == "NO_DECLARED_COHORT"
    assert [(m["prediction_id"], m["annotation_id"]) for m in result["joint"]["matches"]] == [
        ("pred-a", "gt-a"), ("pred-b", "gt-b"),
    ]


def test_point_threshold_uses_minimum_shared_rank_and_bound_is_inclusive():
    gt = [event("gt")]
    pred = [event("pred", score=0.6, ranked_points=((0.5, 0.0), (1, 1)))]
    result = evaluate_events(pred, gt, VALIDATION, point_threshold=0.5)
    assert result["joint"]["micro"]["tp"] == 1
    assert result["joint"]["matches"][0]["point_distance"] == 0.5
    assert result["point_error_by_view"]["rank0"]["mean"] == 0.5
    assert result["point_error_by_view"]["rank1"]["median"] == pytest.approx((2 * 0.75 ** 2) ** 0.5)
    assert evaluate_events(pred, gt, VALIDATION, point_threshold=0.49)["joint"]["micro"]["tp"] == 0


def test_joint_tie_breaks_by_distance_and_temporal_tie_breaks_by_identifier():
    gt = [
        event("gt-a", ranked_points=((0.5, 0), None)),
        event("gt-b", ranked_points=((0.25, 0), None)),
    ]
    pred = [event("pred", score=0.6, ranked_points=((0, 0), None))]
    result = evaluate_events(pred, gt, VALIDATION, point_threshold=0.5)
    assert result["temporal"]["matches"][0]["annotation_id"] == "gt-a"
    assert result["joint"]["matches"][0]["annotation_id"] == "gt-b"
    assert result["point_error_by_view"]["rank0"]["mean"] == 0.5


def test_identical_events_from_different_clips_cannot_match():
    gt = [event("gt", sample="000000")]
    pred = [event("pred", score=0.6, sample="000001")]
    result = evaluate_events(pred, gt, VALIDATION, sample_ids=["000000", "000001"])
    assert result["temporal"]["micro"]["tp"] == 0
    assert result["temporal"]["micro"]["fp"] == result["temporal"]["micro"]["fn"] == 1
    assert result["presence"]["fp_negative"] == result["presence"]["fn_positive"] == 1


def test_single_view_condition_keeps_rank_support_without_joint_threshold():
    gt = [event("gt")]
    pred = [event("pred", score=0.6, ranked_points=((0.4, 0.3), None), missing="NOT_PREDICTED")]
    result = evaluate_events(pred, gt, VALIDATION, point_threshold=None)
    assert result["temporal"]["micro"]["tp"] == 1
    assert result["joint"]["reason"] == "JOINT_THRESHOLD_DISABLED"
    assert result["point_error_by_view"]["rank0"]["mean"] == 0.5
    assert result["point_error_by_view"]["rank1"] == {
        "status": "NOT_EVALUATED", "reason": "NO_MATCHED_POINTS_FOR_VIEW",
        "mean": None, "median": None, "support": 0, "temporal_match_count": 1,
        "prediction_unavailable": 1, "annotation_unavailable": 0,
    }


def test_temporally_eligible_pred_and_annotation_without_shared_view():
    gt = [event("gt", ranked_points=(None, (0.1, 0.1)))]
    pred = [event("pred", score=0.6, ranked_points=((0.1, 0.1), None))]
    result = evaluate_events(pred, gt, VALIDATION)
    assert result["temporal"]["micro"]["tp"] == 1
    assert result["joint"]["reason"] == "NO_SHARED_CONTACT_VIEW"
    assert all(row["status"] == "NOT_EVALUATED" for row in result["point_error_by_view"].values())


def test_no_contact_capability_only_blocks_joint_localization():
    gt = [event("gt")]
    pred = [event("pred", score=0.6, ranked_points=(None, None))]
    result = evaluate_events(pred, gt, VALIDATION)
    assert result["temporal"]["micro"]["tp"] == 1
    assert result["joint"]["reason"] == "MISSING_CONTACT_POINTS"


def test_clip_only_and_zero_span_intervals_keep_clip_metrics():
    gt = [event("gt")]
    clip_pred = [event("pred", score=0.6, interval=None, ranked_points=(None, None))]
    zero_pred = [event("pred", score=0.6, interval=(0.5, 0.5))]
    for pred in (clip_pred, zero_pred):
        result = evaluate_events(pred, gt, VALIDATION, sample_ids=["000000"])
        assert result["temporal"]["status"] == "NOT_EVALUATED"
        assert result["joint"]["status"] == "NOT_EVALUATED"
        assert result["clip_classification"]["micro"]["tp"] == 1


def test_no_events_cohort_and_zero_overlap():
    result = evaluate_events([], [], VALIDATION, sample_ids=["000000"])
    assert result["presence"]["tn"] == 1
    assert result["joint"]["micro"]["support"] == 0
    assert evaluate_events([], [], VALIDATION)["joint"]["status"] == "NOT_EVALUATED"
    gt = [event("gt", interval=(0, 0.5))]
    pred = [event("pred", score=0.6, interval=(0.5, 1))]
    result = evaluate_events(pred, gt, VALIDATION, tiou_threshold=0)
    assert result["temporal"]["micro"]["tp"] == 0
    assert result["temporal"]["micro"]["fp"] == result["temporal"]["micro"]["fn"] == 1


def test_scope_channels_sample_coverage_and_duplicates_are_validated():
    a = event("gt")
    p = event("pred", score=0.8)
    with pytest.raises(ValueError, match="channel or scope"):
        evaluate_events([a], [p], VALIDATION)
    with pytest.raises(ValueError, match="channel or scope"):
        evaluate_events([event("pred", score=0.8, scope=TRAIN)], [a], VALIDATION)
    with pytest.raises(ValueError, match="outside"):
        evaluate_events([p], [a], VALIDATION, sample_ids=["000001"])
    with pytest.raises(ValueError, match="duplicate sample ID"):
        evaluate_events([p], [a], VALIDATION, sample_ids=["000000", "000000"])
    with pytest.raises(ValueError, match="duplicate sample/event"):
        evaluate_events([p, deepcopy(p)], [a], VALIDATION)
    with pytest.raises(ValueError, match="Predictions cannot carry annotation lineage"):
        evaluate_events([{**p, "annotation": a["annotation"]}], [a], VALIDATION)


def test_test_default_closed_and_freeze_thresholds_must_match():
    with pytest.raises(ValueError, match="final freeze"):
        evaluate_events([], [], TEST)
    with pytest.raises(ValueError, match="final freeze"):
        evaluate_clip_scores({}, {}, scope=TEST)
    freeze = {
        "protocol": PROTOCOL, "dataset": TEST, "sha256": "d" * 64,
        "thresholds": {"temporal_iou": 0.5, "point_distance": 0.1},
    }
    assert evaluate_events([], [], TEST, final_freeze=freeze)["dataset"] == TEST
    with pytest.raises(ValueError, match="final freeze"):
        evaluate_events([], [], TEST, point_threshold=None, final_freeze=freeze)


def test_b0_oracle_and_always_event_reference_give_different_denominators():
    train_truth = {"000000": ["put", "put"], "000001": ["take"], "000002": []}
    eval_truth = {"000000": ["put", "take"], "000001": [], "000002": ["touch"]}
    result = evaluate_b0(train_truth, eval_truth, VALIDATION, training_scope=TRAIN)
    assert result["majority_class"] == "put"
    assert result["training_event_support"] == {"take": 1, "put": 2, "touch": 0}
    oracle = result["oracle_event_classification"]["classification"]
    assert oracle["n"] == 3
    assert oracle["confusion"]["take"]["put"] == 1
    assert oracle["micro"]["f1"] == pytest.approx(1 / 3)
    always = result["always_event_clip_reference"]["presence"]
    assert always["fp_negative"] == 1
    assert always["precision"] == pytest.approx(2 / 3)
    assert always["recall"] == 1
    assert evaluate_b0({"x": ["put", "take"]}, {}, VALIDATION, training_scope=TRAIN)["majority_class"] == "take"
    with pytest.raises(ValueError, match="distinct evaluation split"):
        evaluate_b0(train_truth, eval_truth, TRAIN, training_scope=TRAIN)
