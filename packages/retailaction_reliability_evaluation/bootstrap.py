"""Paired clip-bootstrap summaries for complete RA-04 validation comparisons."""

import numpy as np

from . import score_bundle


def paired_presence_bootstrap(baseline, candidate, annotation, *, seed=1702, replicates=500):
    """Compute candidate-minus-baseline deltas with the same sample draws for both models."""
    score_bundle(baseline, annotation)
    score_bundle(candidate, annotation)
    if type(replicates) is not int or not 1 <= replicates <= 5000:
        raise ValueError("Replicates must be between one and 5,000")
    ids = annotation.manifest["sample_ids"]
    clip_sets = [
        {row["sample_id"] for row in bundle.records} for bundle in (annotation, baseline, candidate)
    ]
    target, base, trial = [
        np.fromiter((id_ in seen for id_ in ids), dtype=bool, count=len(ids)) for seen in clip_sets
    ]
    names = (
        "presence_f1",
        "sensitivity",
        "specificity",
        "balanced_accuracy",
        "false_positive_rate",
    )

    def scores(truth, predictions):
        tp = int(np.count_nonzero(truth & predictions))
        fp = int(np.count_nonzero(~truth & predictions))
        fn = int(np.count_nonzero(truth & ~predictions))
        tn = len(truth) - tp - fp - fn
        positive, negative = tp + fn, tn + fp
        f1_denom = 2 * tp + fp + fn
        sensitivity = tp / positive if positive else None
        specificity = tn / negative if negative else None
        return (
            2 * tp / f1_denom if f1_denom else None,
            sensitivity,
            specificity,
            (sensitivity + specificity) / 2 if positive and negative else None,
            fp / negative if negative else None,
        )

    def contrasts(labels, left, right):
        return [
            after - before if before is not None and after is not None else None
            for before, after in zip(scores(labels, left), scores(labels, right), strict=True)
        ]

    rng = np.random.default_rng(seed)
    sampled = {name: [] for name in names}
    for _ in range(replicates):
        indices = rng.integers(0, len(ids), len(ids))
        differences = contrasts(target[indices], base[indices], trial[indices])
        for name, difference in zip(names, differences, strict=True):
            if difference is not None:
                sampled[name].append(difference)
    return {
        "seed": seed,
        "replicates": replicates,
        "resampling_unit": "validation sample",
        "baseline_manifest_sha256": baseline.manifest_sha256,
        "candidate_manifest_sha256": candidate.manifest_sha256,
        "annotation_manifest_sha256": annotation.manifest_sha256,
        "estimates": {
            name: {
                "candidate_minus_baseline": difference,
                "valid_replicates": len(sampled[name]),
                "percentile_95": np.quantile(sampled[name], [0.025, 0.975]).tolist()
                if sampled[name]
                else None,
            }
            for name, difference in zip(names, contrasts(target, base, trial), strict=True)
        },
    }
