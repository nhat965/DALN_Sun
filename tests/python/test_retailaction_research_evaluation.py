"""Hand-calculated synthetic cases exercising the sealed wire channels."""

import hashlib
import json
from math import sqrt

import pytest
from packages.retailaction_events import annotation_events, publish_bundle
from packages.retailaction_events.contract import ARCHIVES, REVISION
from packages.retailaction_research_evaluation import (
    distribution,
    evaluate_research,
    retained_proposal_pr,
)
from packages.retailaction_research_evaluation.candidates import _paired_macro_bootstrap

SCOPE = {"id": "RetailAction", "revision": REVISION, "split": "validation"}
MODEL = {
    "revision": "synthetic-fixture",
    "checkpoint_sha256": "1" * 64,
    "preprocess_sha256": "2" * 64,
    "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
}
IDS = ["000000", "000001", "000002", "000003"]


def make_annotation(sample, action, start, end, *, scope=SCOPE):
    raw_point = {"x": 0.0, "y": 0.0}
    raw = [
        {
            "label": action,
            "start": start,
            "end": end,
            "spatial": {"action_cam": dict.fromkeys(("rank0", "rank1"), raw_point)},
        }
    ]
    raw_bytes = json.dumps({"content": {"labels": {"action": raw}}}).encode()
    lineage = {
        "metadata_sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "archive_sha256": ARCHIVES[scope["split"]],
        "member_path": f"{scope['split']}/{sample}/metadata.json",
    }
    return annotation_events(raw_bytes, {"dataset": scope, "sample_id": sample}, lineage)[0]


def prediction(source, name, *, score, rank0=(0.3, 0.4), rank1=None, action=None, interval=None):
    temporal = (
        source["temporal"]
        if interval is None
        else dict(zip(("start", "end"), interval, strict=True))
    )
    contacts = {}
    for rank, cord in {"rank0": rank0, "rank1": rank1}.items():
        contacts[rank] = (
            {"state": "NOT_PREDICTED", "x": None, "y": None}
            if cord is None
            else {
                "state": "AVAILABLE",
                "x": cord[0],
                "y": cord[1],
            }
        )
    return {
        **source,
        "event_id": name,
        "source_type": "PREDICTION",
        "annotation": None,
        "model": MODEL,
        "confidence": score,
        "action_class": action or source["action_class"],
        "temporal": {**source["temporal"], **temporal},
        "contacts": contacts,
    }


def seal(root, pred, truth, *, ids=IDS, pred_ids=IDS, unavailable=None, scope=SCOPE):
    lineage = {
        id_: make_annotation(id_, "take", 0.1, 0.2, scope=scope)["annotation"] for id_ in ids
    }
    lineage.update({row["sample_id"]: row["annotation"] for row in truth})
    annotation = publish_bundle(
        root,
        "truth",
        truth,
        dataset=scope,
        sample_ids=ids,
        source_type="ANNOTATION",
        coverage=dict.fromkeys(ids, "PROCESSED"),
        annotation_lineage=lineage,
    )
    coverage = dict.fromkeys(pred_ids, "PROCESSED")
    if unavailable is not None:
        coverage[unavailable] = "UNAVAILABLE"
    guesses = publish_bundle(
        root,
        "preds",
        pred,
        dataset=scope,
        sample_ids=pred_ids,
        source_type="PREDICTION",
        coverage=coverage,
        model=MODEL,
    )
    return guesses, annotation


def test_presence_pr_class_dedup_and_matched_point_denominators(tmp_path):
    truth = [
        make_annotation(IDS[0], "take", 0.20, 0.60),
        make_annotation(IDS[2], "touch", 0.25, 0.35),
    ]
    wrong = make_annotation(IDS[1], "put", 0.10, 0.30)
    preds = [
        prediction(truth[0], "first", score=0.9, interval=(0.25, 0.65)),
        prediction(truth[0], "duplicate", score=0.8),
        prediction(wrong, "background", score=0.9),
    ]
    guesses, annotation = seal(tmp_path, preds, truth)
    result = evaluate_research(guesses, annotation)
    counts = result["presence"]
    assert (counts["tp"], counts["fp"], counts["fn"], counts["tn"]) == (1, 1, 1, 1)
    assert counts["specificity"] == counts["balanced_accuracy"] == 0.5
    assert result["retained_proposal_pr"]["presence"]["points"] == [
        {"threshold_inclusive": 0.9, "tp": 1, "fp": 1, "precision": 0.5, "recall": 0.5},
    ]
    assert result["clip_classification"]["macro"]["f1"] == pytest.approx(1 / 3)
    assert result["clip_classification"]["per_class"]["touch"]["support"] == 1
    assert result["retained_proposal_pr"]["touch"]["maximum_recall_observed"] == 0
    assert result["temporal"]["micro"]["tp"] == 1
    assert result["temporal_error_counts_by_class"]["unmatched_predictions"]["take"] == {
        "competing_duplicate": 1
    }
    assert result["temporal_error_counts_by_class"]["unmatched_predictions"]["put"] == {
        "no_annotation_clip": 1
    }
    assert result["temporal_error_counts_by_class"]["missed_annotations"]["touch"] == {
        "no_prediction_clip": 1
    }
    assert result["temporal_annotation_groups"]["u_span_below_0.125"]["matched_fraction"] == 0
    assert result["temporal_boundaries_by_class"]["take"]["signed_start_error_u"][
        "median"
    ] == pytest.approx(0.05)
    coverage = result["contact_normalized_by_class_and_view"]["all"]
    assert coverage["rank0"]["error"]["p95"] == pytest.approx(0.5)
    assert coverage["rank0"]["point_pairs_per_temporal_match"] == 1
    assert coverage["rank0"]["point_pairs_per_annotation"] == 0.5
    assert coverage["rank1"]["point_pairs_per_annotation"] == 0
    assert coverage["rank1"]["error"]["mean"] is None


def test_class_confusion_and_same_class_low_iou(tmp_path):
    truth = [make_annotation(IDS[0], "touch", 0.2, 0.6), make_annotation(IDS[2], "put", 0.25, 0.5)]
    preds = [
        prediction(truth[0], "different", score=0.9, action="take"),
        prediction(truth[1], "small", score=0.5, interval=(0.45, 0.7)),
    ]
    result = evaluate_research(*seal(tmp_path, preds, truth))
    misses = result["temporal_error_counts_by_class"]["missed_annotations"]
    assert misses["touch"] == {"wrong_class_overlap": 1}
    assert misses["put"] == {"same_class_low_iou": 1}
    assert (
        result["contact_normalized_by_class_and_view"]["all"]["rank0"][
            "point_pairs_per_temporal_match"
        ]
        is None
    )


def test_zero_span_disables_temporal_diagnostics_only(tmp_path):
    truth = [make_annotation(IDS[0], "take", 0.2, 0.2)]
    result = evaluate_research(*seal(tmp_path, [], truth))
    assert result["presence"]["status"] == "EVALUATED"
    assert result["temporal"]["status"] == "NOT_EVALUATED"
    assert result["contact_normalized_by_class_and_view"] is None


@pytest.mark.parametrize(
    "kwargs, message",
    [
        ({"unavailable": IDS[3]}, "complete"),
        ({"pred_ids": IDS[:3]}, "cohort differ"),
        ({"scope": {**SCOPE, "split": "test"}}, "validation-only"),
    ],
)
def test_rejects_unavailable_mismatched_and_test_cohorts(tmp_path, kwargs, message):
    with pytest.raises(ValueError, match=message):
        evaluate_research(*seal(tmp_path, [], [], **kwargs))


def test_absent_support_is_null_and_quantiles_are_linear():
    assert retained_proposal_pr(IDS, {IDS[0]: 0.9}, [])["points"][0]["recall"] is None
    assert distribution([])["median"] is None
    assert distribution([0, sqrt(2)])["p90"] == pytest.approx(0.9 * sqrt(2))


def test_paired_macro_bootstrap_retains_all_classes_and_pairing():
    truth = [{"take", "put", "touch"}, {"take", "put", "touch"}]
    first = [{"take"}, {"take"}]
    actual = _paired_macro_bootstrap(truth, first, truth, 1702, replicates=20)
    assert actual["delta_pair_minus_single"] == pytest.approx(2 / 3)
    assert actual["percentile_95"] == pytest.approx([2 / 3, 2 / 3])
    assert actual == _paired_macro_bootstrap(truth, first, truth, 1702, replicates=20)
