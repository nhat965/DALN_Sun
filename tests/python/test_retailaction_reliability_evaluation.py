"""Hand-calculated synthetic fixture for identical GT event pairing."""

import pytest
from test_retailaction_research_evaluation import (
    IDS,
    MODEL,
    SCOPE,
    make_annotation,
    prediction,
    seal,
)

from packages.retailaction_events import publish_bundle
from packages.retailaction_reliability_evaluation import compare_matches, span_group
from packages.retailaction_reliability_evaluation.bootstrap import paired_presence_bootstrap
from packages.retailaction_reliability_evaluation.thresholds import (
    gated_clip_metrics,
    select_shared_threshold,
    verify_development_scope,
)


def test_compare_matches_intersects_annotations_and_shared_rank_support(tmp_path):
    first = make_annotation(IDS[0], "take", 0.25, 0.5)
    second = make_annotation(IDS[1], "put", 0.25, 0.3125)
    third = make_annotation(IDS[2], "take", 0.25, 0.75)
    baseline, annotation = seal(
        tmp_path,
        [prediction(first, "one", score=0.8), prediction(second, "two", score=0.7)],
        [first, second, third],
    )
    trial = publish_bundle(
        tmp_path,
        "trial",
        [
            prediction(first, "one", score=0.8, rank0=(0.0, 0.0), rank1=(0.1, 0.1)),
            prediction(third, "three", score=0.7),
        ],
        dataset=SCOPE,
        sample_ids=IDS,
        source_type="PREDICTION",
        coverage=dict.fromkeys(IDS, "PROCESSED"),
        model=MODEL,
    )
    groups = compare_matches(baseline, trial, annotation)["groups"]
    whole = groups["all"]
    assert [
        whole[k]
        for k in (
            "baseline_temporal_matches",
            "candidate_temporal_matches",
            "common_temporal_matches",
        )
    ] == [2, 2, 1]
    assert whole["views"]["rank0"]["common_point_pairs"] == 1
    assert whole["views"]["rank0"]["coverage_all_annotations"] == 1 / 3
    assert whole["views"]["rank0"]["paired_difference_candidate_minus_baseline"]["mean"] == -0.5
    assert whole["views"]["rank1"]["common_point_pairs"] == 0
    assert whole["views"]["rank1"]["baseline"]["p95"] is None
    assert groups["very_short"]["baseline_temporal_matches"] == 1
    assert groups["very_short"]["common_temporal_matches"] == 0
    interval = paired_presence_bootstrap(baseline, baseline, annotation, seed=12, replicates=30)
    assert interval["estimates"]["presence_f1"]["percentile_95"] == [0.0, 0.0]
    assert interval["estimates"]["balanced_accuracy"]["candidate_minus_baseline"] == 0.0
    assert interval["estimates"]["specificity"]["valid_replicates"] < 30


def test_span_boundary_uses_release_normalized_units():
    assert span_group(make_annotation(IDS[0], "take", 0.0, 0.125)) == "medium"
    assert span_group(make_annotation(IDS[0], "take", 0.0, 0.375)) == "long"


def test_gating_counts_positive_false_negatives_and_credits_removed_background():
    probabilities = [
        [[0.5, 0.2, 0.1, 0.2]],
        [[0.2, 0.5, 0.1, 0.2]],
        [[0.5, 0.2, 0.1, 0.2]],
        [[0.1, 0.1, 0.1, 0.7]],
    ]
    truth = [{"take"}, {"put"}, set(), {"touch"}]
    observed = gated_clip_metrics(
        probabilities, [0.5, 0.49, 0.49, 0.49], truth, event_threshold=0.5, gate_threshold=0.5
    )
    assert observed["sample_count"] == 4
    assert observed["presence"]["tp"] == 1
    assert observed["presence"]["fn"] == 2
    assert observed["presence"]["fp"] == 0
    assert observed["coverage"] == {
        "gated_clips": 3,
        "gated_positive_clips": 2,
        "gated_negative_clips": 1,
        "positive_fn_introduced_by_gate": 1,
        "negative_fp_removed_by_gate": 1,
    }
    assert observed["per_class"]["put"]["fn"] == observed["per_class"]["touch"]["fn"] == 1


def test_gate_is_inclusive_independent_of_interaction_ground_truth():
    queries = [[[0.5, 0.2, 0.1, 0.2]]]
    kwargs = {"event_threshold": 0.5, "gate_threshold": 0.5}
    assert gated_clip_metrics(queries, [0.5], [set()], **kwargs)["presence"]["fp"] == 1
    assert gated_clip_metrics(queries, [0.5], [{"take"}], **kwargs)["presence"]["tp"] == 1
    assert gated_clip_metrics(queries, [0.49], [{"take"}], **kwargs)["presence"]["fn"] == 1


def test_selection_rejects_validation_train_overlap_and_reordered_scores():
    data = {"dataset": {**SCOPE, "split": "train"}, "sample_ids": IDS}
    verify_development_scope(data, IDS, ["000004"], expected_revision=SCOPE["revision"])
    with pytest.raises(ValueError, match="train-only"):
        verify_development_scope(
            {**data, "dataset": SCOPE}, IDS, [], expected_revision=SCOPE["revision"]
        )
    with pytest.raises(ValueError, match="order"):
        verify_development_scope(data, reversed(IDS), [], expected_revision=SCOPE["revision"])
    with pytest.raises(ValueError, match="overlap"):
        verify_development_scope(data, IDS, IDS[:1], expected_revision=SCOPE["revision"])


def test_shared_threshold_applies_min_seed_recall_before_scientific_objective():
    scores = [[[0.7, 0.1, 0.1, 0.1]], [[0.1, 0.7, 0.1, 0.1]]] * 2
    independent_seeds = [
        (scores, [0.8, 0.8, 0.2, 0.2]),
        (scores, [0.8, 0.45, 0.2, 0.2]),
        (scores, [0.9, 0.9, 0.2, 0.2]),
    ]
    result = select_shared_threshold(
        independent_seeds,
        [{"take"}, {"put"}, set(), set()],
        gates=[None, 0.4, 0.5],
        events=[0.3, 0.5],
        min_mean_recall=0.75,
        min_seed_recall=0.7,
        temporal_scores=lambda _gate, _event: [0.2, 0.4, 0.3],
        proximity=lambda gate, event: (-abs((gate or 0) - 0.5), -abs(event - 0.3)),
    )
    assert result["winner"]["gate"] == 0.4
    assert result["winner"]["event"] == 0.3
    assert all(not row["eligible"] for row in result["grid"] if row["gate"] == 0.5)
