"""Three-class heads for explicitly oracle-conditioned diagnostics only."""

import numpy as np
from torch import nn

POLICY = {
    "scope": "ORACLE_INTERVAL_DIAGNOSTIC",
    "class_order": ["take", "put", "touch"],
    "representations": ["F0", "L1", "L2", "MOBILENET"],
    "seed": 1702,
    "normalizer": "fit-only per-dimension mean/std; floor1e-5; no dev fitting",
    "head": "Linear(input,64),ReLU,Linear(64,3)",
    "optimizer": "Adam",
    "tiny": {
        "steps": 1000,
        "lr": 0.01,
        "batch": "all24 fitting events8perclass",
        "open_expanded": "correct>=23/24 AND everyclass correct>=7/8; technicalgate only; no retries",
    },
    "expanded": {
        "steps": 1000,
        "lr": 0.003,
        "batch": 12,
        "sampler": "four events/class with replacement; identical seeded indices acrossrepresentations",
        "loss": "unweighted crossentropy balanced exposures",
        "checkpoint": "final step",
    },
    "unknown_interval_semantics": "conditional i/(N-1),[start,end), explicit nearest fallback and repeated frames",
    "capacity_note": "different representation dimensions change classifier parameter count; no isolated encoder causal claim",
    "heldout": "unchanged train-only development events; one seed; no original validation or test",
    "prohibited": "No event-engine publication or end-to-end quality/promotion claim",
}


class Head(nn.Module):
    def __init__(self, dimensions):
        super().__init__()
        self.layers = nn.Sequential(nn.Linear(dimensions, 64), nn.ReLU(), nn.Linear(64, 3))

    def forward(self, value):
        return self.layers(value)


def fit_normalizer(features):
    if features.ndim != 2 or not np.isfinite(features).all():
        raise ValueError("DIAGNOSTIC_FEATURES_INVALID")
    return features.mean(0, dtype=np.float64).astype(np.float32), np.maximum(
        features.std(0, dtype=np.float64), 1e-5
    ).astype(np.float32)


def balanced_steps(labels, steps, seed=1702):
    rng = np.random.default_rng(seed)
    groups = [np.flatnonzero(labels == value) for value in range(3)]
    if any(not len(group) for group in groups):
        raise ValueError("MISSING_CLASS_SUPPORT")
    return np.stack(
        [
            np.concatenate([rng.choice(group, 4, replace=True) for group in groups])
            for _ in range(steps)
        ]
    )
