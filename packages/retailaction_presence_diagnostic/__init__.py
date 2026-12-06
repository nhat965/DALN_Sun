"""RA-06 CPU-only binary presence diagnostic and tie-aware measurement."""

import numpy as np
import torch


def fitting_policy():
    return {
        "task": "BINARY_PRESENCE_DIAGNOSTIC",
        "seed": 1702,
        "input": "frozen RA05 L1 full-clip RGB8x112 masked mean-view features + 2 availability values",
        "cohorts": ["S1", "S2"],
        "evaluation": "train/DEV_MODEL_SELECTION1024 only",
        "width": 386,
        "hidden": 64,
        "epochs": 40,
        "optimizer": "Adam",
        "lr": 0.003,
        "batch_size": 32,
        "positive_weight": "fitting_negatives/fitting_positives",
        "standardization": "fit-only mean/std per dimension; population std floor 1e-5",
        "threshold": 0.5,
        "bootstrap_seed": 1702,
        "bootstrap_replicates": 500,
        "checkpoint": "final epoch only",
        "threads": 2,
        "augmentation": "NONE",
        "mining": "NONE",
    }


def make_head():
    return torch.nn.Sequential(torch.nn.Linear(386, 64), torch.nn.ReLU(), torch.nn.Linear(64, 1))


def fit_scaler(x):
    if x.ndim != 2 or x.shape[1] != 386 or not len(x) or not np.isfinite(x).all():
        raise ValueError("Invalid fitting input")
    return x.mean(axis=0, dtype=np.float64).astype(np.float32), np.maximum(
        x.std(axis=0, dtype=np.float64), 1e-5
    ).astype(np.float32)


def _inputs(scores, labels):
    scores = np.asarray(scores, dtype=np.float64)
    labels = np.asarray(labels)
    if (
        scores.ndim != 1
        or scores.shape != labels.shape
        or not len(scores)
        or not np.isfinite(scores).all()
        or not np.isin(labels, [0, 1]).all()
    ):
        raise ValueError("Invalid binary diagnostic cohort")
    return scores, labels.astype(bool)


def roc_auc(scores, labels):
    """Mann–Whitney AUC with exact tie credit of one half."""
    scores, labels = _inputs(scores, labels)
    npos = int(labels.sum())
    nneg = len(labels) - npos
    if not npos or not nneg:
        return None
    order = np.argsort(scores, kind="stable")
    sorted_scores, sorted_labels = scores[order], labels[order]
    ends = np.flatnonzero(np.r_[sorted_scores[1:] != sorted_scores[:-1], True]) + 1
    starts = np.r_[0, ends[:-1]]
    positive_ranks = np.dot(
        np.add.reduceat(sorted_labels.astype(np.int64), starts), (starts + ends + 1) / 2
    )
    return float((positive_ranks - npos * (npos + 1) / 2) / (npos * nneg))


def fixed_metrics(scores, labels, threshold=0.5):
    scores, labels = _inputs(scores, labels)
    passed = scores >= threshold
    tp = int((passed & labels).sum())
    tn = int((~passed & ~labels).sum())
    fp = int((passed & ~labels).sum())
    fn = int((~passed & labels).sum())
    sensitivity = tp / (tp + fn) if tp + fn else None
    specificity = tn / (tn + fp) if tn + fp else None
    return {
        "threshold": threshold,
        "tp": tp,
        "tn": tn,
        "fp": fp,
        "fn": fn,
        "sensitivity": sensitivity,
        "specificity": specificity,
        "recall": sensitivity,
        "balanced_accuracy": (sensitivity + specificity) / 2
        if None not in (sensitivity, specificity)
        else None,
        "precision": tp / (tp + fp) if tp + fp else None,
        "f1": 2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else None,
    }


def threshold_curve(scores, labels):
    scores, labels = _inputs(scores, labels)
    order = np.argsort(-scores, kind="stable")
    scores, labels = scores[order], labels[order]
    ends = np.flatnonzero(np.r_[scores[1:] != scores[:-1], True])
    count_pos, count_neg = int(labels.sum()), int((~labels).sum())
    positives = np.cumsum(labels)
    rows = []
    for index in ends:
        tp = int(positives[index])
        fp = int(index + 1 - tp)
        rows.append(
            {
                "threshold_inclusive": float(scores[index]),
                "tp": tp,
                "fp": fp,
                "precision": tp / (tp + fp),
                "recall": tp / count_pos if count_pos else None,
                "fpr": fp / count_neg if count_neg else None,
            }
        )
    return rows


def bootstrap_auc(scores, labels, seed=1702, replicates=500):
    scores, labels = _inputs(scores, labels)
    rng = np.random.default_rng(seed)
    values = []
    for _ in range(replicates):
        draw = rng.integers(0, len(scores), size=len(scores))
        value = roc_auc(scores[draw], labels[draw])
        if value is not None:
            values.append(value)
    return {
        "seed": seed,
        "requested_replicates": replicates,
        "valid_replicates": len(values),
        "unit": "train-development clip; one fixed checkpoint per cohort, no grouping available",
        "percentile95": np.quantile(values, [0.025, 0.975]).tolist() if values else None,
    }


def distributions(scores, labels):
    scores, labels = _inputs(scores, labels)
    result = {}
    for name, cohort in (("positive", scores[labels]), ("negative", scores[~labels])):
        values = (
            np.quantile(cohort, [0.1, 0.25, 0.5, 0.75, 0.9]).tolist() if len(cohort) else [None] * 5
        )
        result[name] = {
            "count": len(cohort),
            "mean": float(cohort.mean()) if len(cohort) else None,
            **dict(zip(("p10", "p25", "median", "p75", "p90"), values, strict=True)),
        }
    return result
