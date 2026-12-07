"""RA-06 diagnostic geometry/metrics; authored source synthetic, never event output."""

import numpy as np

CLASSES = ("take", "put", "touch")
SCOPE = "ORACLE_INTERVAL_DIAGNOSTIC"


def interval_indices(count, start, end, size=8):
    """Conditional internal mapping i/(N-1), half-open; explicit nearest fallback."""
    if type(count) is not int or not 1 <= count <= 63 or not 0 <= start < end <= 1:
        raise ValueError("INVALID_CONDITIONAL_INTERVAL")
    u = np.arange(count) / max(count - 1, 1)
    eligible = np.flatnonzero((u >= start) & (u < end))
    fallback = not len(eligible)
    if fallback:
        eligible = np.array([int(np.argmin(np.abs(u - (start + end) / 2)))])
    chosen = eligible[np.linspace(0, len(eligible) - 1, size).round().astype(np.intp)]
    return chosen.tolist(), {
        "mapping": "i/(N-1), [start,end), N=1 maps0",
        "eligible_frames": 0 if fallback else len(eligible),
        "nearest_midpoint_fallback": fallback,
        "unique_selected": len(set(chosen.tolist())),
    }


def classification_metrics(labels, scores):
    labels = np.asarray(labels, dtype=np.int64)
    scores = np.asarray(scores)
    if scores.shape != (len(labels), 3) or not np.isfinite(scores).all():
        raise ValueError("CLASS_SCORE_SCOPE")
    predicted = scores.argmax(1)
    matrix = np.zeros((3, 3), dtype=np.int64)
    np.add.at(matrix, (labels, predicted), 1)
    rows = {}
    for index, name in enumerate(CLASSES):
        tp = int(matrix[index, index])
        support = int(matrix[index].sum())
        count = int(matrix[:, index].sum())
        rows[name] = {
            "tp": tp,
            "support": support,
            "precision": tp / count if count else 0.0,
            "recall": tp / support if support else None,
            "f1": 2 * tp / (support + count) if support + count else 0.0,
        }
    return {
        "class_order": list(CLASSES),
        "confusion_true_rows_predicted_columns": matrix.tolist(),
        "sample_count": len(labels),
        "correct": int((labels == predicted).sum()),
        "accuracy": float((labels == predicted).mean()),
        "per_class": rows,
        "macro_f1_all_three_classes": float(np.mean([row["f1"] for row in rows.values()])),
    }
