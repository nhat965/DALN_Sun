"""Matched-contact and cross-model hypotheses on the unchanged normalized RA-02 protocol."""

from collections import defaultdict

from packages.retailaction_evaluation import evaluate_events
from packages.retailaction_events.bundle import VerifiedBundle
from packages.retailaction_events.contract import CLASSES, RANKS
from packages.retailaction_research_evaluation import distribution, divide

PROTOCOL = "ra04-reliability-diagnostics-1.0"


def key(row):
    return row["sample_id"], row["event_id"]


def span_group(row):
    temporal = row["temporal"]
    span = temporal["end"] - temporal["start"]
    if span < 0.125:
        return "very_short"
    if span < 0.375:
        return "medium"
    return "long"


def score_bundle(prediction, annotation):
    for bundle, channel in ((prediction, "PREDICTION"), (annotation, "ANNOTATION")):
        if not isinstance(bundle, VerifiedBundle) or bundle.manifest["source_type"] != channel:
            raise ValueError("Expected distinct verified bundles")
        if bundle.manifest["dataset"]["split"] != "validation":
            raise ValueError("Validation-only protocol")
        if set(bundle.manifest["coverage"].values()) != {"PROCESSED"}:
            raise ValueError("Complete cohort required")
    scope = annotation.manifest["dataset"]
    ids = annotation.manifest["sample_ids"]
    if prediction.manifest["dataset"] != scope or set(prediction.manifest["sample_ids"]) != set(
        ids
    ):
        raise ValueError("Bundle scopes differ")
    return evaluate_events(
        prediction.records,
        annotation.records,
        scope,
        sample_ids=ids,
        tiou_threshold=0.5,
        point_threshold=None,
    )


def compare_matches(baseline, candidate, annotation):
    """Use identical annotation IDs and a separate shared point population per view."""
    base = score_bundle(baseline, annotation)
    trial = score_bundle(candidate, annotation)
    if any(item["temporal"]["status"] != "EVALUATED" for item in (base, trial)):
        return {"status": "NOT_EVALUATED", "reason": "TEMPORAL_MATCHING_UNAVAILABLE"}
    left, right = (
        {(row["sample_id"], row["annotation_id"]): row for row in item["temporal"]["matches"]}
        for item in (base, trial)
    )
    common = left.keys() & right.keys()
    groups = defaultdict(list)
    for row in annotation.records:
        for group in ("all", row["action_class"], span_group(row)):
            groups[group].append(key(row))
    output = {}
    for group in ("all", *CLASSES, "very_short", "medium", "long"):
        truth_keys = set(groups[group])
        overlap = sorted(common & truth_keys)
        n = len(truth_keys)
        views = {}
        for rank in RANKS:
            pairs = [
                (left[k]["rank_distances"][rank], right[k]["rank_distances"][rank])
                for k in overlap
                if rank in left[k]["rank_distances"] and rank in right[k]["rank_distances"]
            ]
            views[rank] = {
                "common_point_pairs": len(pairs),
                "coverage_all_annotations": divide(len(pairs), n),
                "coverage_common_temporal_matches": divide(len(pairs), len(overlap)),
                "baseline": distribution([first for first, _ in pairs]),
                "candidate": distribution([second for _, second in pairs]),
                "paired_difference_candidate_minus_baseline": distribution(
                    [second - first for first, second in pairs]
                ),
            }
        output[group] = {
            "annotation_events": n,
            "baseline_temporal_matches": len(left.keys() & truth_keys),
            "candidate_temporal_matches": len(right.keys() & truth_keys),
            "common_temporal_matches": len(overlap),
            "views": views,
        }
    return {
        "status": "EVALUATED",
        "protocol": PROTOCOL,
        "point_units": "normalized_image_euclidean",
        "annotation_manifest_sha256": annotation.manifest_sha256,
        "baseline_manifest_sha256": baseline.manifest_sha256,
        "candidate_manifest_sha256": candidate.manifest_sha256,
        "groups": output,
    }
