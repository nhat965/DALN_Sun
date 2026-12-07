"""Independent audit of threshold decisions and end-to-end gated presence."""


import numpy as np

from packages.retailaction_events.contract import CLASSES
from packages.retailaction_research_evaluation import retained_proposal_pr


def verify_development_scope(source, declared_id_order, fitting_ids, *, expected_revision):
    """Verify ordered evaluation rows against the frozen, independent train-dev manifest."""
    dataset = source["dataset"]
    expected = source["sample_ids"]
    if dataset != {"id": "RetailAction", "revision": expected_revision, "split": "train"}:
        raise ValueError("Threshold selection requires train-only development")
    if not expected or len(set(expected)) != len(expected) or list(declared_id_order) != expected:
        raise ValueError("Threshold scores do not exactly cover frozen train-development order")
    if set(expected) & set(fitting_ids):
        raise ValueError("Fitting and train-development sample scopes overlap")


def gated_event_records(records, id_order, scores, gate, *, event_threshold):
    """Apply explicit cuts to exported records, preserving the caller's full sample cohort."""
    approved = _confidence(scores, (len(id_order),))
    allowed = dict(zip(id_order, approved, strict=True))
    if len(allowed) != len(id_order):
        raise ValueError("Duplicate prediction IDs")
    if any(
        row["source_type"] != "PREDICTION" or row["sample_id"] not in allowed for row in records
    ):
        raise ValueError("Incompatible gated event records")
    return [
        row
        for row in records
        if row["confidence"] >= event_threshold
        and (gate is None or allowed[row["sample_id"]] >= gate)
    ]


def _confidence(value, shape):
    array = np.asarray(value, dtype=np.float64)
    if array.shape != shape or not np.isfinite(array).all() or np.any((array < 0) | (array > 1)):
        raise ValueError("Invalid confidence array")
    return array


def raw_presence_pr(id_order, scores, truth):
    """Precision-recall for the binary head before event or gate thresholds."""
    probabilities = _confidence(scores, (len(id_order),))
    if len(id_order) != len(truth) or len(set(id_order)) != len(id_order):
        raise ValueError("Wrong presence confidence scope")
    positive = [id_ for id_, actions in zip(id_order, truth, strict=True) if actions]
    return retained_proposal_pr(
        id_order, dict(zip(id_order, probabilities.tolist(), strict=True)), positive
    )


def clip_actions(query_probs, presence_probs, event_threshold, gate_threshold):
    """Use every clip. The gate clears proposals without filtering the evaluation cohort."""
    if not 0 <= event_threshold <= 1 or gate_threshold is not None and not 0 <= gate_threshold <= 1:
        raise ValueError("Threshold must be in [0, 1]")
    probabilities = np.asarray(query_probs)
    if probabilities.ndim != 3 or probabilities.shape[1] == 0:
        raise ValueError("Expected clip/query/class probabilities")
    n, queries, _ = probabilities.shape
    probabilities = _confidence(probabilities, (n, queries, len(CLASSES) + 1))
    if not np.allclose(probabilities.sum(axis=-1), 1, atol=1e-5, rtol=0):
        raise ValueError("Query probabilities must sum to one")
    presence = _confidence(presence_probs, (n,))
    chosen = probabilities.argmax(axis=-1)
    confidence = probabilities.max(axis=-1)
    active = confidence >= event_threshold
    pre_gate = np.stack(
        [np.any(active & (chosen == action), axis=1) for action in range(len(CLASSES))], axis=1
    )
    keep = np.ones(n, dtype=bool) if gate_threshold is None else presence >= gate_threshold
    return pre_gate, pre_gate & keep[:, None], keep


def _ratio(numerator, denominator):
    return numerator / denominator if denominator else None


def _mean(numbers):
    return float(np.mean(list(numbers), dtype=np.float64))


def _counts(truth, prediction):
    tp = int(np.count_nonzero(truth & prediction))
    fp = int(np.count_nonzero(~truth & prediction))
    fn = int(np.count_nonzero(truth & ~prediction))
    tn = len(truth) - tp - fp - fn
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "precision": _ratio(tp, tp + fp),
        "recall": _ratio(tp, tp + fn),
        "specificity": _ratio(tn, tn + fp),
        "f1": _ratio(2 * tp, 2 * tp + fp + fn),
        "support": tp + fn,
    }


def gated_clip_metrics(query_probs, presence_probs, truth, *, event_threshold, gate_threshold):
    """Count gate losses against publisher-labeled validation or train-dev events."""
    if not truth:
        raise ValueError("Declared cohort is empty")
    labels = [set(row) for row in truth]
    if any(not row <= set(CLASSES) for row in labels):
        raise ValueError("Unrecognized action class")
    actual = np.asarray([[label in row for label in CLASSES] for row in labels], dtype=bool)
    pre_gate, after_gate, gate_open = clip_actions(
        query_probs, presence_probs, event_threshold, gate_threshold
    )
    if len(after_gate) != len(actual):
        raise ValueError("Truth and predictions cover different clip counts")
    truth_presence = actual.any(axis=1)
    raw_presence = pre_gate.any(axis=1)
    final_presence = after_gate.any(axis=1)
    presence = _counts(truth_presence, final_presence)
    sensitivity, specificity = presence["recall"], presence["specificity"]
    per_class = {
        label: _counts(actual[:, position], after_gate[:, position])
        for position, label in enumerate(CLASSES)
    }

    return {
        "sample_count": len(actual),
        "presence": {
            **presence,
            "sensitivity": sensitivity,
            "balanced_accuracy": (sensitivity + specificity) / 2
            if sensitivity is not None and specificity is not None
            else None,
        },
        "per_class": per_class,
        "macro_f1": sum(row["f1"] or 0 for row in per_class.values()) / len(CLASSES),
        "coverage": {
            "gated_clips": int(np.count_nonzero(~gate_open)),
            "gated_positive_clips": int(np.count_nonzero(~gate_open & truth_presence)),
            "gated_negative_clips": int(np.count_nonzero(~gate_open & ~truth_presence)),
            "positive_fn_introduced_by_gate": int(
                np.count_nonzero(~gate_open & truth_presence & raw_presence)
            ),
            "negative_fp_removed_by_gate": int(
                np.count_nonzero(~gate_open & ~truth_presence & raw_presence)
            ),
        },
    }


def select_shared_threshold(
    seed_inputs,
    truth,
    *,
    gates,
    events,
    min_mean_recall,
    min_seed_recall,
    temporal_scores,
    proximity,
):
    """Search the registered grid once on train-dev scores, including every registered seed."""
    if len(seed_inputs) != 3 or not gates or not events:
        raise ValueError("Three seeds and a nonempty registered grid are required")
    rows = []
    for gate in gates:
        for event in events:
            metrics = [
                gated_clip_metrics(
                    queries, presence, truth, event_threshold=event, gate_threshold=gate
                )
                for queries, presence in seed_inputs
            ]
            recalls = [item["presence"]["recall"] for item in metrics]
            balanced = [item["presence"]["balanced_accuracy"] for item in metrics]
            if any(value is None for value in [*recalls, *balanced]):
                raise ValueError("Both positive and negative train-development support required")
            put_recall = _mean(item["per_class"]["put"]["recall"] or 0 for item in metrics)
            put_precision = _mean(item["per_class"]["put"]["precision"] or 0 for item in metrics)
            eligible = min(recalls) >= min_seed_recall and _mean(recalls) >= min_mean_recall
            score = (
                _mean(balanced),
                put_precision if put_recall > 0 else 0,
                _mean(item["macro_f1"] for item in metrics),
            )
            rows.append(
                {
                    "gate": gate,
                    "event": event,
                    "eligible": eligible,
                    "score": score,
                    "seeds": metrics,
                }
            )
    candidates = [row for row in rows if row["eligible"]]
    if not candidates:
        return {"winner": None, "grid": rows}
    # Temporal is a tie-break only. Only evaluate rows still tied after the clip-scale objectives.
    best_clip_score = max(row["score"] for row in candidates)
    tied = [row for row in candidates if row["score"] == best_clip_score]
    for row in tied:
        row["mean_temporal_f1"] = _mean(temporal_scores(row["gate"], row["event"]))
    winner = max(
        tied, key=lambda row: (row["mean_temporal_f1"], *proximity(row["gate"], row["event"]))
    )
    return {"winner": winner, "grid": rows}
