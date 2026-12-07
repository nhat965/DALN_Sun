"""RA-05 learned predictions and reliability, preserving RA-02 event metrics."""

import numpy as np
from packages.retailaction_evaluation import evaluate_events
from packages.retailaction_events.contract import REVISION
from packages.retailaction_model import prediction_records
from packages.retailaction_reliability_evaluation.thresholds import gated_event_records

PROTOCOL = "ra05-learned-normalized-reliability-1.0"
SEEDS = (1702, 1703, 1704)


def probabilities(raw):
    return 1.0 / (1.0 + np.exp(-np.clip(raw["presence_logits"].astype(np.float64), -700, 700)))


def _validate(raw, ids, split):
    if split not in ("train", "validation"):
        raise ValueError("Evaluation requires training-development or validation split")
    size = len(ids)
    shape = {
        "logits": (size, 5, 4),
        "intervals": (size, 5, 2),
        "points": (size, 5, 4),
        "presence_logits": (size,),
    }
    if not size or size != len(set(ids)) or set(raw) != set(shape):
        raise ValueError("Wrong raw prediction scope")
    for name, expected in shape.items():
        item = raw[name]
        if (
            not isinstance(item, np.ndarray)
            or item.shape != expected
            or item.dtype != np.float32
            or not np.isfinite(item).all()
        ):
            raise ValueError(f"Invalid raw {name} tensor")
    if any(np.any((raw[name] < 0) | (raw[name] > 1)) for name in ("intervals", "points")):
        raise ValueError("Invalid normalized interval or contact")
    if np.any(raw["intervals"][:, :, 0] > raw["intervals"][:, :, 1]):
        raise ValueError("Inverted temporal intervals")


def _labels(annotations, ids):
    by_id = dict.fromkeys(ids, 0)
    for item in annotations:
        by_id[item["sample_id"]] += 1
    return by_id


def evaluate_raw(raw, ids, truth, model_ref, *, split="train", gate=None, event_cut=0.3):
    """Score a fixed operating point on an explicitly complete sample list."""
    _validate(raw, ids, split)
    if not 0 <= event_cut <= 1 or gate is not None and not 0 <= gate <= 1:
        raise ValueError("Operating point outside [0, 1]")
    truth = list(truth)
    ungated, _ = prediction_records(raw, ids, "masked_mean_pair", model_ref, event_cut)
    for row in ungated:
        row["dataset"]["split"] = split
    rows = gated_event_records(ungated, ids, probabilities(raw), gate, event_threshold=event_cut)
    result = evaluate_events(
        rows,
        truth,
        {"id": "RetailAction", "revision": REVISION, "split": split},
        sample_ids=ids,
        tiou_threshold=0.5,
        point_threshold=None,
    )
    present = result["presence"]
    sensitivity = present["recall"]
    specificity = present["tn"] / present["negative_clips"] if present["negative_clips"] else None
    balanced = (
        (sensitivity + specificity) / 2
        if specificity is not None and present["positive_clips"]
        else None
    )
    actual_counts = _labels(truth, ids)
    output_counts = _labels(rows, ids)
    before = {row["sample_id"] for row in ungated}
    after = {row["sample_id"] for row in rows}
    delta = [output_counts[sample] - actual_counts[sample] for sample in ids]
    duplicate = None
    if result["temporal"]["status"] == "EVALUATED":
        # Count redundant same-class proposals that lost one-to-one matching at tIoU >= .5.
        from packages.retailaction_evaluation import temporal_iou

        claimed = {
            (item["sample_id"], item["prediction_id"]) for item in result["temporal"]["matches"]
        }
        by_class = {}
        for label in truth:
            by_class.setdefault((label["sample_id"], label["action_class"]), []).append(
                label["temporal"]
            )
        duplicate = 0
        for proposal in rows:
            if (proposal["sample_id"], proposal["event_id"]) in claimed:
                continue
            span = proposal["temporal"]
            duplicate += any(
                (temporal_iou((span["start"], span["end"]), (label["start"], label["end"])) or 0)
                >= 0.5
                for label in by_class.get((proposal["sample_id"], proposal["action_class"]), [])
            )
    result["reliability"] = {
        "protocol": PROTOCOL,
        "sample_count": len(ids),
        "presence_threshold": gate,
        "event_threshold": event_cut,
        "sensitivity": sensitivity,
        "specificity": specificity,
        "balanced_accuracy": balanced,
        "false_positive_rate": 1 - specificity if specificity is not None else None,
        "proposal_count": len(rows),
        "duplicate_proposals_internal": duplicate,
        "count_mae": sum(abs(item) for item in delta) / len(ids),
        "count_bias": sum(delta) / len(ids),
        "gate_caused_positive_fn": sum(bool(actual_counts[id_]) for id_ in before - after),
        "gate_removed_negative_fp": sum(not actual_counts[id_] for id_ in before - after),
    }
    return result, rows


def objective(metrics):
    reliability = metrics["reliability"]
    temporal = metrics["temporal"]
    if reliability["balanced_accuracy"] is None or temporal["status"] != "EVALUATED":
        return None
    classes = metrics["clip_classification"]
    return (
        reliability["balanced_accuracy"]
        + classes["per_class"]["put"]["f1"]
        + classes["macro"]["f1"]
        + temporal["micro"]["f1"]
        + 1 / (1 + reliability["count_mae"])
    ) / 5


def choose_threshold(raw_by_seed, ids, truth, refs, policy):
    """Use only the registered training-development cohort and three seeds."""
    truth = list(truth)
    if set(raw_by_seed) != set(SEEDS) or set(refs) != set(SEEDS):
        raise ValueError("Shared threshold requires all three registered seeds")
    if any(row["dataset"]["split"] != "train" for row in truth):
        raise ValueError("Threshold selection accepts only training-development labels")
    grid = []
    for gate in policy["presence"]:
        for cut in policy["event"]:
            results = {}
            for seed in SEEDS:
                metrics, _ = evaluate_raw(
                    raw_by_seed[seed],
                    ids,
                    truth,
                    refs[seed],
                    split="train",
                    gate=gate,
                    event_cut=cut,
                )
                results[seed] = {
                    "presence_recall": metrics["presence"]["recall"],
                    "put_precision": metrics["clip_classification"]["per_class"]["put"][
                        "precision"
                    ],
                    "balanced_accuracy": metrics["reliability"]["balanced_accuracy"],
                    "put_f1": metrics["clip_classification"]["per_class"]["put"]["f1"],
                    "macro_f1": metrics["clip_classification"]["macro"]["f1"],
                    "temporal_f1": metrics["temporal"].get("micro", {}).get("f1"),
                    "count_mae": metrics["reliability"]["count_mae"],
                    "objective": objective(metrics),
                }
            rows = list(results.values())
            recalls = [item["presence_recall"] for item in rows]
            usable = all(item["objective"] is not None for item in rows)
            eligible = (
                usable
                and np.mean(recalls) >= policy["mean_sensitivity_floor"]
                and min(recalls) >= policy["each_seed_sensitivity_floor"]
            )
            grid.append(
                {
                    "presence_threshold": gate,
                    "event_threshold": cut,
                    "eligible": bool(eligible),
                    "mean_objective": float(np.mean([item["objective"] for item in rows]))
                    if usable
                    else None,
                    "mean_put_precision": float(np.mean([item["put_precision"] for item in rows])),
                    "seeds": results,
                }
            )
    pool = [row for row in grid if row["eligible"]]

    def ranking(row):
        gate, event = row["presence_threshold"], row["event_threshold"]
        value = -1 if gate is None else gate
        return (
            row["mean_objective"],
            row["mean_put_precision"],
            -abs(value - 0.5),
            -abs(event - 0.3),
            -value,
            -event,
        )

    selected = (
        max(pool, key=ranking)
        if pool
        else next(
            row
            for row in grid
            if row["presence_threshold"] == 0.5 and row["event_threshold"] == 0.3
        )
    )
    return {
        "status": "REGISTERED_TRAIN_DEV_SELECTION" if pool else "INFEASIBLE_FLOORS_FIXED_RETAINED",
        "feasible": bool(pool),
        "used_validation": False,
        "selection_scope": "train/DEV_MODEL_SELECTION1024",
        "selected": selected,
        "grid": grid,
    }
