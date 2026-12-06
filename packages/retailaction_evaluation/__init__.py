"""Internal RetailAction recognition and normalized localization metrics."""

from collections import Counter
from collections.abc import Mapping
from math import hypot, isfinite
from re import fullmatch
from statistics import mean, median

from ..retailaction_events import validate_event
from ..retailaction_events.contract import CLASSES as ACTION_CLASSES
from ..retailaction_events.contract import RANKS, REVISION, check_sample

PROTOCOL = "ra02-internal-evaluator-1.0"


def _unit(value, label):
    if type(value) not in (int, float) or not 0 <= value <= 1 or not isfinite(value):
        raise ValueError(f"{label} must be a finite number in [0, 1]")
    return value


def _scope(scope, final_freeze, thresholds):
    if (
        not isinstance(scope, Mapping)
        or set(scope) != {"id", "revision", "split"}
        or scope["id"] != "RetailAction"
        or scope["revision"] != REVISION
        or scope["split"] not in ("train", "validation", "test")
    ):
        raise ValueError("expected the pinned RetailAction dataset scope")
    if scope["split"] == "test" and (
        not isinstance(final_freeze, Mapping)
        or final_freeze.get("protocol") != PROTOCOL
        or final_freeze.get("dataset") != scope
        or final_freeze.get("thresholds") != thresholds
        or not isinstance(final_freeze.get("sha256"), str)
        or not fullmatch("[0-9a-f]{64}", final_freeze["sha256"])
    ):
        raise ValueError("test split requires an explicit matching final freeze digest")


def _labels(value):
    if value is None:
        return frozenset()
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, (list, tuple, set, frozenset)):
        raise ValueError("labels must be an action class or an iterable of action classes")  # noqa: TRY004 - stable validation error contract
    if any(label not in ACTION_CLASSES for label in value):
        raise ValueError("unknown RetailAction class")
    return frozenset(value)


def _ratio(numerator, denominator):
    return numerator / denominator if denominator else 0.0


def _prf(tp, fp, fn):
    return {
        "tp": tp, "fp": fp, "fn": fn, "support": tp + fn,
        "precision": _ratio(tp, tp + fp),
        "recall": _ratio(tp, tp + fn),
        "f1": _ratio(2 * tp, 2 * tp + fp + fn),
    }


def _summary(per_class):
    macro = {
        metric: sum(per_class[label][metric] for label in ACTION_CLASSES) / len(ACTION_CLASSES)
        for metric in ("precision", "recall", "f1")
    }
    micro = _prf(*(sum(row[key] for row in per_class.values()) for key in ("tp", "fp", "fn")))
    return {"per_class": per_class, "macro": macro, "micro": micro}


def _unavailable(reason):
    return {"status": "NOT_EVALUATED", "reason": reason}


def classification_metrics(truth, pred):
    """Return multiclass or multilabel metrics for paired label observations."""
    truth, pred = list(truth), list(pred)
    if len(truth) != len(pred):
        raise ValueError("truth and prediction cardinalities differ")
    if not truth:
        return _unavailable("EMPTY_COHORT")
    is_multiclass = all(value is None or isinstance(value, str) for value in truth + pred)
    pairs = list(zip(map(_labels, truth), map(_labels, pred), strict=True))
    per_class = {}
    for label in ACTION_CLASSES:
        outcomes = Counter((label in actual, label in guess) for actual, guess in pairs)
        per_class[label] = _prf(outcomes[True, True], outcomes[False, True], outcomes[True, False])
        per_class[label]["tn"] = outcomes[False, False]
    if is_multiclass:
        axes = (*ACTION_CLASSES, "background")
        confusion = {actual: dict.fromkeys(axes, 0) for actual in axes}
        for actual, guess in pairs:
            confusion[next(iter(actual), "background")][next(iter(guess), "background")] += 1
        confusion_kind = "MULTICLASS_TRUTH_ROWS_PREDICTION_COLUMNS"
    else:
        confusion = {
            label: {key: row[key] for key in ("tp", "fp", "fn", "tn")}
            for label, row in per_class.items()
        }
        confusion_kind = "MULTILABEL_ONE_VS_REST"
    return {
        "status": "EVALUATED", "n": len(pairs),
        **_summary(per_class), "confusion": confusion, "confusion_kind": confusion_kind,
    }


def _presence(truth, pred):
    if not truth:
        return _unavailable("EMPTY_COHORT")
    counts = Counter((bool(actual), bool(guess)) for actual, guess in zip(truth, pred, strict=True))
    fp, fn = counts[False, True], counts[True, False]
    return {
        "status": "EVALUATED",
        "n": len(truth),
        **_prf(counts[True, True], fp, fn),
        "tn": counts[False, False],
        "positive_clips": counts[True, True] + fn,
        "negative_clips": counts[False, False] + fp,
        "fp_negative": fp,
        "fn_positive": fn,
    }


def evaluate_clip_scores(scores, truth, *, threshold=0.5, scope=None, final_freeze=None):
    """Score independent class scores for each clip, including explicit background clips."""
    _unit(threshold, "clip score threshold")
    if scope is not None:
        _scope(scope, final_freeze, {"clip_score": threshold})
    if not isinstance(scores, Mapping) or not isinstance(truth, Mapping) or scores.keys() != truth.keys():
        raise ValueError("scores and truth must cover the exact same clip IDs")
    truth_rows, pred_rows = [], []
    for sample_id, labels in truth.items():
        row = scores[sample_id]
        if not isinstance(row, Mapping) or set(row) != set(ACTION_CLASSES):
            raise ValueError("each score row must contain exactly the three action classes")
        truth_rows.append(_labels(labels))
        pred_rows.append(frozenset(label for label in ACTION_CLASSES if _unit(row[label], label) >= threshold))
    return {
        "protocol": PROTOCOL, "threshold": threshold, "dataset": dict(scope) if scope else None,
        "presence": _presence(truth_rows, pred_rows),
        "classification": classification_metrics(truth_rows, pred_rows),
    }


def evaluate_b0(train_truth, eval_truth, scope, *, training_scope, final_freeze=None):
    """Score the train-majority oracle event and always-event clip references."""
    _scope(training_scope, None, {})
    _scope(scope, final_freeze, {})
    if training_scope["split"] != "train" or scope["split"] == "train":
        raise ValueError("B0 requires train fitting and a distinct evaluation split")
    counts = Counter()
    for events in train_truth.values():
        _labels(events)
        counts.update([events] if isinstance(events, str) else (() if events is None else events))
    if not counts:
        raise ValueError("B0 majority class requires at least one training annotation event")
    majority = max(ACTION_CLASSES, key=counts.__getitem__)
    oracle_truth, clip_truth = [], []
    for events in eval_truth.values():
        clip_truth.append(_labels(events))
        oracle_truth.extend([events] if isinstance(events, str) else (() if events is None else events))
    always = [majority] * len(clip_truth)
    return {
        "protocol": PROTOCOL, "dataset": dict(scope), "training_scope": dict(training_scope),
        "training_event_support": {label: counts[label] for label in ACTION_CLASSES},
        "majority_class": majority,
        "oracle_event_classification": {
            "kind": "ORACLE_EVENT_CLASSIFICATION",
            "input": "ANNOTATED_EVENT_COUNT_AND_MEMBERSHIP",
            "classification": classification_metrics(oracle_truth, [majority] * len(oracle_truth)),
        },
        "always_event_clip_reference": {
            "kind": "ALWAYS_EVENT_CLIP_REFERENCE",
            "input": "EVALUATION_CLIP_IDS_ONLY",
            "presence": _presence(clip_truth, always),
            "classification": classification_metrics(clip_truth, always),
        },
    }


def temporal_iou(first, second):
    """Compute normalized half-open interval IoU, or None for zero duration."""
    left, right = first
    start, end = second
    for name, value in (("left", left), ("right", right), ("start", start), ("end", end)):
        _unit(value, name)
    if left > right or start > end:
        raise ValueError("inverted temporal interval")
    if left == right or start == end:
        return None
    overlap = max(0.0, min(right, end) - max(left, start))
    return overlap / (max(right, end) - min(left, start)) if overlap else 0.0


def point_distance(first, second):
    """Minimum normalized Euclidean distance for the available shared ranks."""
    distances = {}
    for rank in RANKS:
        a, b = first[rank], second[rank]
        if a["state"] == b["state"] == "AVAILABLE":
            for point in (a, b):
                _unit(point["x"], "x")
                _unit(point["y"], "y")
            distances[rank] = hypot(a["x"] - b["x"], a["y"] - b["y"])
    return distances


def _event_key(record):
    return record["sample_id"], record["event_id"]


def _event_interval(record):
    temporal = record["temporal"]
    if temporal["state"] != "AVAILABLE" or temporal["start"] == temporal["end"]:
        return None
    return temporal["start"], temporal["end"]


def _validate_events(records, channel, scope, cohort):
    seen = set()
    for record in records:
        validate_event(record)
        if record["source_type"] != channel or record["dataset"] != scope:
            raise ValueError("unexpected event channel or scope")
        key = _event_key(record)
        if key in seen:
            raise ValueError("duplicate sample/event identifier within channel")
        seen.add(key)
        if cohort is not None and record["sample_id"] not in cohort:
            raise ValueError("event sample is outside the declared cohort")


def _match(predictions, annotations, mode, tiou_threshold, point_threshold):
    index = {}
    for annotation in annotations:
        key = annotation["sample_id"], annotation["action_class"]
        index.setdefault(key, []).append(annotation)
    matched_annotations, matched_predictions, matches = set(), set(), []
    for pred in predictions:
        key = pred["sample_id"], pred["action_class"]
        candidates = []
        for gt in index.get(key, ()):
            iou = temporal_iou(_event_interval(pred), _event_interval(gt))
            if iou < tiou_threshold or iou == 0:
                continue
            distances = point_distance(pred["contacts"], gt["contacts"])
            distance = min(distances.values(), default=None)
            if mode == "joint":
                if distance is None:
                    return _unavailable("NO_SHARED_CONTACT_VIEW")
                if distance > point_threshold:
                    continue
            if _event_key(gt) not in matched_annotations:
                distance_order = distance if mode == "joint" else 0
                candidates.append((-iou, distance_order, gt["event_id"], distances))
        if candidates:
            negative_iou, _, annotation_id, distances = min(candidates)
            matched_annotations.add((pred["sample_id"], annotation_id))
            matched_predictions.add(_event_key(pred))
            matches.append({
                "sample_id": pred["sample_id"], "prediction_id": pred["event_id"],
                "annotation_id": annotation_id, "temporal_iou": -negative_iou,
                "point_distance": min(distances.values(), default=None),
                "rank_distances": distances,
            })
    truth_counts = Counter(row["action_class"] for row in annotations)
    pred_counts = Counter(row["action_class"] for row in predictions)
    true_positives = Counter(row["action_class"] for row in predictions if _event_key(row) in matched_predictions)
    per_class = {
        label: _prf(true_positives[label], pred_counts[label] - true_positives[label],
                    truth_counts[label] - true_positives[label])
        for label in ACTION_CLASSES
    }
    return {"status": "EVALUATED", "matches": matches, **_summary(per_class)}


def _point_error_by_view(temporal, predictions, annotations):
    if temporal["status"] != "EVALUATED":
        return {rank: _unavailable("TEMPORAL_MATCHING_UNAVAILABLE") for rank in RANKS}
    matches = temporal["matches"]
    pred_by_id = {_event_key(row): row for row in predictions}
    truth_by_id = {_event_key(row): row for row in annotations}
    result = {}
    for rank in RANKS:
        distances = [match["rank_distances"][rank] for match in matches if rank in match["rank_distances"]]
        pred_missing = truth_missing = 0
        for match in matches:
            sample_id = match["sample_id"]
            prediction = pred_by_id[sample_id, match["prediction_id"]]
            annotation = truth_by_id[sample_id, match["annotation_id"]]
            pred_missing += prediction["contacts"][rank]["state"] != "AVAILABLE"
            truth_missing += annotation["contacts"][rank]["state"] != "AVAILABLE"
        if distances:
            metrics = {"status": "EVALUATED", "mean": mean(distances), "median": median(distances)}
        else:
            metrics = {**_unavailable("NO_MATCHED_POINTS_FOR_VIEW"), "mean": None, "median": None}
        result[rank] = {
            **metrics, "support": len(distances), "temporal_match_count": len(matches),
            "prediction_unavailable": pred_missing, "annotation_unavailable": truth_missing,
        }
    return result


def evaluate_events(
    predictions, annotations, scope, *, sample_ids=None, tiou_threshold=0.5,
    point_threshold=0.1, final_freeze=None,
):
    """Evaluate independent event records on a declared RetailAction split."""
    _unit(tiou_threshold, "temporal IoU threshold")
    if point_threshold is not None:
        _unit(point_threshold, "point distance threshold")
    thresholds = {"temporal_iou": tiou_threshold, "point_distance": point_threshold}
    _scope(scope, final_freeze, thresholds)
    predictions, annotations = list(predictions), list(annotations)
    cohort = None
    if sample_ids is not None:
        sample_ids = list(sample_ids)
        for sample_id in sample_ids:
            check_sample(sample_id)
        cohort = set(sample_ids)
        if len(cohort) != len(sample_ids):
            raise ValueError("duplicate sample ID in the cohort")
    _validate_events(predictions, "PREDICTION", scope, cohort)
    _validate_events(annotations, "ANNOTATION", scope, cohort)
    result = {"protocol": PROTOCOL, "dataset": dict(scope), "thresholds": thresholds}
    all_events = annotations + predictions
    if cohort is None:
        result["presence"] = _unavailable("NO_DECLARED_COHORT")
        result["clip_classification"] = _unavailable("NO_DECLARED_COHORT")
    else:
        actual = _clip_event_labels(annotations, cohort)
        predicted = _clip_event_labels(predictions, cohort)
        result["presence"] = _presence(actual, predicted)
        result["clip_classification"] = classification_metrics(actual, predicted)
    if not all_events and not cohort:
        result["temporal"] = result["joint"] = _unavailable("EMPTY_COHORT")
    elif any(_event_interval(row) is None for row in all_events):
        result["temporal"] = result["joint"] = _unavailable("MISSING_OR_ZERO_SPAN_TEMPORAL_INTERVAL")
    else:
        predictions.sort(key=lambda row: (-row["confidence"], *_event_key(row)))
        result["temporal"] = _match(predictions, annotations, "temporal", tiou_threshold, point_threshold)
    result["point_error_by_view"] = _point_error_by_view(result["temporal"], predictions, annotations)
    if point_threshold is None:
        result["joint"] = _unavailable("JOINT_THRESHOLD_DISABLED")
    elif result["temporal"]["status"] != "EVALUATED":
        result["joint"] = result["temporal"]
    elif any(all(row["contacts"][rank]["state"] != "AVAILABLE" for rank in RANKS) for row in all_events):
        result["joint"] = _unavailable("MISSING_CONTACT_POINTS")
    else:
        result["joint"] = _match(predictions, annotations, "joint", tiou_threshold, point_threshold)
    return result


def _clip_event_labels(events, cohort):
    labels = {sample_id: set() for sample_id in sorted(cohort)}
    for event in events:
        labels[event["sample_id"]].add(event["action_class"])
    return list(labels.values())
