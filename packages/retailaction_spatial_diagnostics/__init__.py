"""Metrics and small heads for explicitly oracle-conditioned RetailAction diagnostics."""

import hashlib

import numpy as np
import torch
from torch import nn

CLASSES = ("take", "put", "touch")
CONTACT_HEADS = ("global", "spatial", "local")
SEED = 1702
STEPS = 1000
BATCH = 32
LR = 0.003
SETTINGS = {
    "seed": SEED, "updates": STEPS, "batch_events": BATCH, "adam_lr": LR, "device": "cpu",
    "d3": {"scope": "ORACLE_ACTION_SINGLE_EVENT_DIAGNOSTIC", "hidden": 64,
           "tiny_per_class": 8, "tiny_salt": "ra06D3|", "loss": "endpoint_mse",
           "baseline": "per_class_mean_interval_fitting_only",
           "tiny_gate": "final fitting endpoint MSE strictly below initial and class-mean MSE"},
    "d4": {"scope": "ORACLE_INTERVAL_CONDITIONED", "hidden": 32, "local_hidden": 16,
           "head_names": list(CONTACT_HEADS), "tiny_events": 24, "loss": "masked_xy_mse",
           "baseline": "per_rank_mean_xy_fitting_only", "shared_view_head": True,
           "tiny_gate": "final MSE <= half initial and Euclidean mean beats constant in both ranks"},
}


def tiny_temporal_indices(rows):
    """Stable event selection for already validated single-event fitting clips."""
    ranked = sorted(range(len(rows)), key=lambda i: hashlib.sha256(
        ("ra06D3|" + rows[i]["event_key"]).encode("utf-8")).digest())
    return [i for kind in CLASSES for i in [j for j in ranked if rows[j]["class"] == kind][:8]]


def fit_standardizer(features):
    mean = features.mean(axis=0, dtype=np.float64).astype(np.float32)
    scale = features.std(axis=0, dtype=np.float64).astype(np.float32)
    return mean, np.where(scale < 1e-6, 1.0, scale)


def temporal_inputs(features, rows, standardizer):
    mean, scale = standardizer
    one_hot = np.eye(len(CLASSES), dtype=np.float32)[[CLASSES.index(row["class"]) for row in rows]]
    return np.concatenate(((features - mean) / scale, one_hot), axis=1)


def class_mean_intervals(targets, classes, query_classes):
    fallback = targets.mean(axis=0)
    means = {kind: targets[classes == kind].mean(axis=0) if (classes == kind).any() else fallback
             for kind in CLASSES}
    return np.stack([means[kind] for kind in query_classes])


def interval_metrics(predictions, targets, classes):
    start_error = abs(predictions[:, 0] - targets[:, 0])
    end_error = abs(predictions[:, 1] - targets[:, 1])
    intersection = np.maximum(0.0, np.minimum(predictions[:, 1], targets[:, 1])
                              - np.maximum(predictions[:, 0], targets[:, 0]))
    span = np.maximum(predictions[:, 1], targets[:, 1]) - np.minimum(predictions[:, 0], targets[:, 0])
    iou = np.divide(intersection, span, out=np.zeros_like(intersection), where=span > 0)
    lengths = targets[:, 1] - targets[:, 0]

    def group(mask):
        if not mask.any():
            return {"n": 0, "iou_mean": None, "start_mae": None, "end_mae": None}
        return {"n": int(mask.sum()), "iou_mean": float(iou[mask].mean()),
                "start_mae": float(start_error[mask].mean()), "end_mae": float(end_error[mask].mean())}

    return {"all": group(np.ones(len(lengths), dtype=bool)),
            "classes": {kind: group(classes == kind) for kind in CLASSES},
            "length": {"very_short_lt_0_125": group(lengths < 0.125),
                       "medium_ge_0_125_lt_0_375": group((lengths >= .125) & (lengths < .375)),
                       "long_ge_0_375": group(lengths >= .375)}}


def rank_mean_points(targets, mask, size):
    if not mask.any(axis=0).all():
        raise ValueError("Rank-mean baseline requires a fitting contact in each rank")
    averages = np.stack([targets[mask[:, rank], rank].mean(axis=0) for rank in range(2)])
    return np.broadcast_to(averages, (size, 2, 2))


def masked_contact_mse(predictions, targets, mask):
    if not mask.any():
        raise ValueError("No available contact")
    return (predictions[mask] - targets[mask]).square().mean()


def contact_metrics(predictions, targets, mask, rows):
    classes = np.asarray([row["class"] for row in rows])
    ids = np.asarray([row["event_key"] for row in rows])
    distances = np.linalg.norm(predictions - targets, axis=-1)

    def group(rank, selected):
        common = mask[:, rank] & selected
        values = distances[common, rank]
        possible = int(selected.sum())
        return {"n": len(values), "eligible_events": possible,
                "coverage": len(values) / possible if possible else None,
                "mean": float(values.mean()) if len(values) else None,
                "median": float(np.median(values)) if len(values) else None,
                "p90": float(np.quantile(values, .90)) if len(values) else None}

    return {str(rank): {"all": group(rank, np.ones(len(rows), dtype=bool)),
                        "classes": {kind: group(rank, classes == kind) for kind in CLASSES},
                        "common_event_ids": ids[mask[:, rank]].tolist()} for rank in range(2)}


class TemporalHead(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(nn.Linear(389, 64), nn.ReLU(), nn.Linear(64, 2))

    def forward(self, features):
        return self.layers(features).sigmoid().sort(dim=-1).values


class ContactHead(nn.Module):
    def __init__(self, kind):
        super().__init__()
        if kind not in CONTACT_HEADS:
            raise ValueError(f"Unknown contact head {kind}")
        self.kind = kind
        if kind == "local":
            self.layers = nn.Sequential(nn.Conv2d(24, 16, 1), nn.ReLU(), nn.Conv2d(16, 1, 1))
            self.register_buffer("xy", torch.tensor([[0., 0.], [1., 0.], [0., 1.], [1., 1.]]))
        else:
            self.layers = nn.Sequential(nn.Linear(24 if kind == "global" else 96, 32),
                                        nn.ReLU(), nn.Linear(32, 2))

    def forward(self, features):
        if self.kind == "local":
            locations = self.layers(features.reshape(-1, 24, 2, 2)).flatten(1)
            return (locations.softmax(dim=-1) @ self.xy).reshape(len(features), 2, 2)
        inputs = features.mean(dim=(-2, -1)) if self.kind == "global" else features.flatten(2)
        return self.layers(inputs).sigmoid()
