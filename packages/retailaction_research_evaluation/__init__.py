"""Supplemental analysis for complete, sealed RetailAction validation bundles."""

from collections import Counter, defaultdict
from itertools import groupby
from statistics import mean, quantiles

from packages.retailaction_evaluation import evaluate_events, temporal_iou
from packages.retailaction_events.bundle import VerifiedBundle
from packages.retailaction_events.contract import CLASSES, RANKS

PROTOCOL = "ra03-internal-normalized-diagnostics-1.0"
TEMPORAL_IOU = 0.5


def divide(numerator, denominator):
    return numerator / denominator if denominator else None


def distribution(values):
    """Internal linear (inclusive) quantiles; preserve no-support as null."""
    if not values:
        return dict.fromkeys(("mean", "median", "p25", "p75", "p90", "p95"))
    values = list(values)
    points = quantiles(values, n=100, method="inclusive") if len(values) > 1 else [values[0]] * 99
    return {
        "mean": mean(values),
        "median": points[49],
        "p25": points[24],
        "p75": points[74],
        "p90": points[89],
        "p95": points[94],
    }


def retained_proposal_pr(ids, scores, positives):
    """Trace decisions over retained export scores without imputing missing scores."""
    ids, positives = set(ids), set(positives)
    if not set(scores) <= ids or not positives <= ids:
        raise ValueError("PR scope differs from cohort")
    ordered = sorted(scores.items(), key=lambda item: (-item[1], item[0]))
    points = []
    tp = fp = 0
    for threshold, group in groupby(ordered, key=lambda item: item[1]):
        for id_, _ in group:
            tp += id_ in positives
            fp += id_ not in positives
        points.append(
            {
                "threshold_inclusive": threshold,
                "tp": tp,
                "fp": fp,
                "precision": divide(tp, tp + fp),
                "recall": divide(tp, len(positives)),
            }
        )
    return {
        "sample_count": len(ids),
        "positive_support": len(positives),
        "scored_clips": len(scores),
        "clips_without_retained_score": len(ids) - len(scores),
        "maximum_recall_observed": divide(tp, len(positives)),
        "points": points,
    }


def _validate_pair(prediction, annotation):
    for bundle, source in [(prediction, "PREDICTION"), (annotation, "ANNOTATION")]:
        if not isinstance(bundle, VerifiedBundle) or bundle.manifest["source_type"] != source:
            raise ValueError("Expected independently verified prediction and annotation bundles")
        if bundle.manifest["dataset"]["split"] != "validation":
            raise ValueError("RA-03 supplemental protocol is validation-only")
        if not bundle.manifest["sample_ids"] or set(bundle.manifest["coverage"].values()) != {
            "PROCESSED"
        }:
            raise ValueError("A complete and nonempty processed cohort is required")
    ids = annotation.manifest["sample_ids"]
    if prediction.manifest["dataset"] != annotation.manifest["dataset"] or set(
        prediction.manifest["sample_ids"]
    ) != set(ids):
        raise ValueError("Prediction and annotation cohort differ")
    return ids


def _clip_pr(ids, predictions, annotations):
    positives = {label: set() for label in ("presence", *CLASSES)}
    scores = {label: {} for label in positives}
    for event in annotations:
        for label in ("presence", event["action_class"]):
            positives[label].add(event["sample_id"])
    for event in predictions:
        id_ = event["sample_id"]
        for label in ("presence", event["action_class"]):
            scores[label][id_] = max(scores[label].get(id_, 0), event["confidence"])
    return {
        label: retained_proposal_pr(ids, scores[label], positives[label]) for label in positives
    }


def _by_clip(events):
    clips = defaultdict(list)
    for row in events:
        clips[row["sample_id"]].append(row)
    return clips


def _key(row):
    return row["sample_id"], row["event_id"]


def _interval(row):
    return row["temporal"]["start"], row["temporal"]["end"]


def _overlaps(row, others):
    return [
        (temporal_iou(_interval(row), _interval(other)), other)
        for other in others.get(row["sample_id"], ())
    ]


def _unmatched_reason(overlaps, label, is_prediction):
    if not overlaps:
        return "no_annotation_clip" if is_prediction else "no_prediction_clip"
    if any(iou >= TEMPORAL_IOU and other["action_class"] == label for iou, other in overlaps):
        return "competing_duplicate" if is_prediction else "competing_proposal"
    if any(iou >= TEMPORAL_IOU for iou, _ in overlaps):
        return "wrong_class_overlap"
    if any(iou > 0 and other["action_class"] == label for iou, other in overlaps):
        return "same_class_low_iou"
    return "other_class_low_iou" if any(iou > 0 for iou, _ in overlaps) else "disjoint"


def _errors(predictions, annotations, matches):
    pred_index, truth_index = _by_clip(predictions), _by_clip(annotations)
    matched_pred = {(row["sample_id"], row["prediction_id"]) for row in matches}
    matched_gt = {(row["sample_id"], row["annotation_id"]) for row in matches}
    output = {}
    for channel, events, used, others in [
        ("unmatched_predictions", predictions, matched_pred, truth_index),
        ("missed_annotations", annotations, matched_gt, pred_index),
    ]:
        counters = {action: Counter() for action in CLASSES}
        for event in events:
            if _key(event) not in used:
                label = event["action_class"]
                reason = _unmatched_reason(
                    _overlaps(event, others), label, channel == "unmatched_predictions"
                )
                counters[label][reason] += 1
        output[channel] = {label: dict(values) for label, values in counters.items()}
    return output


def _temporal_groups(annotations, matches):
    matched = {(row["sample_id"], row["annotation_id"]) for row in matches}
    by_clip = _by_clip(annotations)
    cohorts = {
        name: []
        for name in (
            "u_span_below_0.125",
            "u_span_0.125_to_below_0.375",
            "u_span_0.375_or_more",
            "single_annotation_clip",
            "multi_annotation_clip",
        )
    }
    for row in annotations:
        start, end = _interval(row)
        duration = end - start
        group = (
            "u_span_below_0.125"
            if duration < 0.125
            else ("u_span_0.125_to_below_0.375" if duration < 0.375 else "u_span_0.375_or_more")
        )
        cohorts[group].append(row)
        cohorts[
            "single_annotation_clip"
            if len(by_clip[row["sample_id"]]) == 1
            else "multi_annotation_clip"
        ].append(row)
    result = {}
    for group, records in cohorts.items():
        found = sum(_key(row) in matched for row in records)
        result[group] = {
            "annotations": len(records),
            "matched_annotations": found,
            "matched_fraction": divide(found, len(records)),
        }
    return result


def _match_diagnostics(predictions, annotations, matches):
    pred_by_id = {_key(row): row for row in predictions}
    truth_by_id = {_key(row): row for row in annotations}
    contacts, boundaries = {}, {}
    for group in ("all", *CLASSES):
        truth = [row for row in annotations if group == "all" or row["action_class"] == group]
        sample_keys = {_key(row) for row in truth}
        group_matches = [
            row for row in matches if (row["sample_id"], row["annotation_id"]) in sample_keys
        ]
        for rank in RANKS:
            errors = [
                row["rank_distances"][rank]
                for row in group_matches
                if rank in row["rank_distances"]
            ]
            row = {
                "annotation_events": len(truth),
                "temporal_matches": len(group_matches),
                "point_pairs": len(errors),
                "point_pairs_per_annotation": divide(len(errors), len(truth)),
                "point_pairs_per_temporal_match": divide(len(errors), len(group_matches)),
                "temporal_matches_per_annotation": divide(len(group_matches), len(truth)),
                "error": distribution(errors),
            }
            contacts.setdefault(group, {})[rank] = row
        start, end = [], []
        for match in group_matches:
            sample = match["sample_id"]
            p1, p2 = _interval(pred_by_id[sample, match["prediction_id"]])
            t1, t2 = _interval(truth_by_id[sample, match["annotation_id"]])
            start.append(p1 - t1)
            end.append(p2 - t2)
        boundaries[group] = {
            "temporal_matches": len(group_matches),
            "tIoU": distribution([row["temporal_iou"] for row in group_matches]),
            "signed_start_error_u": distribution(start),
            "signed_end_error_u": distribution(end),
            "absolute_start_error_u": distribution([abs(x) for x in start]),
            "absolute_end_error_u": distribution([abs(x) for x in end]),
        }
    return contacts, boundaries


def evaluate_research(prediction, annotation):
    """Score the immutable validation artifacts; supplement, and retain, RA-02 matching."""
    ids = _validate_pair(prediction, annotation)
    predictions, annotations = prediction.records, annotation.records
    historical = evaluate_events(
        predictions,
        annotations,
        annotation.manifest["dataset"],
        sample_ids=ids,
        tiou_threshold=TEMPORAL_IOU,
        point_threshold=None,
    )
    presence = historical["presence"]
    specificity = divide(presence["tn"], presence["negative_clips"])
    sensitivity = divide(presence["tp"], presence["positive_clips"])
    temporal = historical["temporal"]
    result = {
        "protocol": PROTOCOL,
        "official_benchmark": False,
        "dataset": historical["dataset"],
        "sample_count": len(ids),
        "model": prediction.manifest["model"],
        "prediction_manifest_sha256": prediction.manifest_sha256,
        "annotation_manifest_sha256": annotation.manifest_sha256,
        "presence": {
            **presence,
            "specificity": specificity,
            "balanced_accuracy": (sensitivity + specificity) / 2
            if specificity is not None and sensitivity is not None
            else None,
        },
        "clip_classification": historical["clip_classification"],
        "retained_proposal_pr": _clip_pr(ids, predictions, annotations),
        "temporal": {key: value for key, value in temporal.items() if key != "matches"},
    }
    if temporal["status"] == "EVALUATED":
        matches = temporal["matches"]
        contacts, boundaries = _match_diagnostics(predictions, annotations, matches)
        result.update(
            {
                "contact_normalized_by_class_and_view": contacts,
                "temporal_error_counts_by_class": _errors(predictions, annotations, matches),
                "temporal_boundaries_by_class": boundaries,
                "temporal_annotation_groups": _temporal_groups(annotations, matches),
            }
        )
    else:
        result.update(
            dict.fromkeys(
                (
                    "contact_normalized_by_class_and_view",
                    "temporal_error_counts_by_class",
                    "temporal_boundaries_by_class",
                    "temporal_annotation_groups",
                )
            )
        )
    return result
