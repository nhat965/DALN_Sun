"""Bounded CPU reference: fixed RGB grid features and a learned event head.

Authored implementation: synthetic. Learned parameters are real-derived from
RetailAction training only. This is not X3D or the official RetailAction model.
"""

import hashlib
import itertools
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

CLASSES = ("take", "put", "touch", "null")
RANKS = ("rank0", "rank1")
FEATURES = 8 * 4 * 4 * 3 * 3


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def fingerprint(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def grid_features(rgb):
    """T=8 already selected/resized RGB frames, with no annotation input."""
    array = np.asarray(rgb)
    if array.shape != (8, 64, 64, 3) or array.dtype != np.uint8:
        raise ValueError("RGB_FEATURE_INPUT_SHAPE_OR_TYPE")
    cells = (array.astype(np.float32) / 255).reshape(8, 4, 16, 4, 16, 3)
    means = cells.mean(axis=(2, 4))
    stds = cells.std(axis=(2, 4))
    differences = np.concatenate([np.zeros_like(means[:1]), np.abs(np.diff(means, axis=0))], axis=0)
    features = np.concatenate([means.ravel(), stds.ravel(), differences.ravel()]).astype(np.float32)
    if features.shape != (FEATURES,) or not np.isfinite(features).all():
        raise ValueError("INVALID_FEATURES")
    return features


def fuse_features(pair, view, availability=None):
    pair = np.asarray(pair, dtype=np.float32)
    if pair.shape[-2:] != (2, FEATURES) or not np.isfinite(pair).all():
        raise ValueError("PAIR_FEATURE_SHAPE_OR_FINITE")
    available = (
        np.ones(pair.shape[:-1], dtype=np.float32)
        if availability is None
        else np.asarray(availability, dtype=np.float32)
    )
    if available.shape != pair.shape[:-1] or not np.isin(available, [0, 1]).all():
        raise ValueError("INVALID_VIEW_MASK")
    mask = available.copy()
    if view == "rank0":
        mask[..., 1] = 0
    elif view == "rank1":
        mask[..., 0] = 0
    elif view != "masked_mean_pair":
        raise ValueError("UNKNOWN_VIEW_MODE")
    if np.any(mask.sum(axis=-1) == 0):
        raise ValueError("NO_AVAILABLE_VIEW")
    combined = (pair * mask[..., None]).sum(axis=-2) / mask.sum(axis=-1)[..., None]
    return np.concatenate([combined, mask], axis=-1).astype(np.float32)


class EventHead(nn.Module):
    def __init__(self, hidden=64, queries=5):
        super().__init__()
        self.hidden, self.queries = hidden, queries
        self.layers = nn.Sequential(
            nn.Linear(FEATURES + 2, hidden), nn.ReLU(), nn.Linear(hidden, queries * 10)
        )

    def forward(self, x):
        output = self.layers(x).reshape(-1, self.queries, 10)
        return {
            "logits": output[..., :4],
            "intervals": torch.sort(torch.sigmoid(output[..., 4:6]), dim=-1).values,
            "points": torch.sigmoid(output[..., 6:10]),
        }


def class_weights(labels, queries=5):
    counts = np.zeros(4, dtype=np.int64)
    for events in labels:
        if len(events) > queries:
            raise ValueError("TOO_MANY_GT_EVENTS")
        for event in events:
            counts[CLASSES.index(event["label"])] += 1
        counts[3] += queries - len(events)
    weights = 1 / np.sqrt(np.maximum(counts, 1))
    weights /= weights.mean()
    return torch.tensor(weights, dtype=torch.float32), counts.tolist()


def set_loss(output, labels, view, weights, availability=None):
    """Exact small set assignment uses GT only inside supervised training."""
    if len(labels) != len(output["logits"]):
        raise ValueError("BATCH_LABEL_MISMATCH")
    requested = [0, 1] if view == "masked_mean_pair" else [RANKS.index(view)]
    if availability is not None and np.asarray(availability).shape != (len(labels), 2):
        raise ValueError("INVALID_BATCH_VIEW_MASK")
    terms = []
    for batch, events in enumerate(labels):
        view_indices = [i for i in requested if availability is None or availability[batch][i]]
        if not view_indices:
            raise ValueError("NO_AVAILABLE_VIEW")
        logits = output["logits"][batch]
        intervals = output["intervals"][batch]
        points = output["points"][batch].reshape(-1, 2, 2)
        target = torch.full((len(logits),), 3, dtype=torch.long, device=logits.device)
        if len(events) > len(logits):
            raise ValueError("TOO_MANY_GT_EVENTS")
        if events:
            classes = torch.tensor(
                [CLASSES.index(e["label"]) for e in events], device=logits.device
            )
            truth_intervals = torch.tensor(
                [[e["start"], e["end"]] for e in events], dtype=torch.float32, device=logits.device
            )
            cost = -logits.log_softmax(-1)[:, classes]
            cost = cost + 2 * (intervals[:, None] - truth_intervals[None]).abs().sum(-1)
            point_targets = []
            point_columns = []
            for event in events:
                targets = []
                for rank_index in view_indices:
                    point = event.get("spatial", {}).get("action_cam", {}).get(RANKS[rank_index])
                    if point is not None:
                        xy = torch.tensor(
                            [point["x"], point["y"]], dtype=torch.float32, device=logits.device
                        )
                        if not torch.isfinite(xy).all() or not ((xy >= 0) & (xy <= 1)).all():
                            raise ValueError("INVALID_GT_POINT")
                        targets.append((rank_index, xy))
                point_targets.append(targets)
                point_columns.append(
                    torch.stack(
                        [(points[:, rank_index] - xy).abs().mean(-1) for rank_index, xy in targets]
                    ).mean(0)
                    if targets
                    else logits.sum(-1) * 0
                )
            point_cost = torch.stack(point_columns, dim=-1)
            cost = cost + point_cost
            assignments = torch.tensor(
                list(itertools.permutations(range(len(logits)), len(events))), device=logits.device
            )
            columns = torch.arange(len(events), device=logits.device)
            best = int(cost.detach()[assignments, columns].sum(-1).argmin())
            query = assignments[best]
            target[query] = classes
            point_terms = [
                F.l1_loss(points[query[index], rank_index], xy)
                for index, targets in enumerate(point_targets)
                for rank_index, xy in targets
            ]
            point_loss = torch.stack(point_terms).mean() if point_terms else logits.sum() * 0
            localization = 2 * F.l1_loss(intervals[query], truth_intervals) + point_loss
        else:
            localization = logits.sum() * 0
        terms.append(
            F.cross_entropy(logits, target, weight=weights.to(logits.device)) + localization
        )
    loss = torch.stack(terms).mean()
    if not torch.isfinite(loss):
        raise ValueError("NONFINITE_LOSS")
    return loss


def predict_arrays(model, features):
    """Inference signature accepts only image-derived feature tensors, never GT."""
    model.eval()
    with torch.inference_mode():
        result = model(torch.as_tensor(features, dtype=torch.float32))
        return {key: value.cpu().numpy() for key, value in result.items()}


def prediction_records(arrays, sample_ids, view, model_ref, threshold=0.3, availability=None):
    records = []
    scores = {}
    probability = torch.softmax(torch.from_numpy(arrays["logits"]), dim=-1).numpy()
    for sample, sample_id in enumerate(sample_ids):
        scores[sample_id] = {label: 0.0 for label in CLASSES[:3]}
        for query in range(probability.shape[1]):
            category = int(probability[sample, query].argmax())
            confidence = float(probability[sample, query, category])
            if category == 3 or confidence < threshold:
                continue
            contacts = {}
            points = arrays["points"][sample, query].reshape(2, 2)
            for rank_index, rank in enumerate(RANKS):
                predicted = (view == "masked_mean_pair" or view == rank) and (
                    availability is None or bool(availability[sample][rank_index])
                )
                contacts[rank] = {
                    "state": "AVAILABLE" if predicted else "NOT_PREDICTED",
                    "x": float(points[rank_index, 0]) if predicted else None,
                    "y": float(points[rank_index, 1]) if predicted else None,
                }
            start, end = arrays["intervals"][sample, query].tolist()
            scores[sample_id][CLASSES[category]] = max(
                scores[sample_id][CLASSES[category]], confidence
            )
            records.append(
                {
                    "schema_version": "1.0.0",
                    "record_type": "RETAIL_EVENT",
                    "source_type": "PREDICTION",
                    "asset_class": "real",
                    "dataset": {
                        "id": "RetailAction",
                        "revision": "49cb590723db921a4bd5a38adea92f6abd3f7a00",
                        "split": "validation",
                    },
                    "sample_id": sample_id,
                    "event_id": f"query-{query}",
                    "action_class": CLASSES[category],
                    "task": "EVENT_LOCALIZATION",
                    "temporal": {
                        "state": "AVAILABLE",
                        "start": start,
                        "end": end,
                        "unit": "normalized_raw",
                        "convention": "RA02_INTERNAL_HALF_OPEN",
                        "source_semantics": "UNRESOLVED_FRAME_VS_DURATION",
                    },
                    "contacts": contacts,
                    "coordinate_convention": "normalized_image_xy_xright_ydown",
                    "confidence": confidence,
                    "model": dict(model_ref),
                    "annotation": None,
                }
            )
    return records, scores


def save_checkpoint(path, model, config, view):
    path = Path(path)
    if path.exists():
        raise ValueError("NEW_CHECKPOINT_REQUIRED")
    torch.save(
        {
            "state_dict": model.state_dict(),
            "hidden": model.hidden,
            "queries": model.queries,
            "config": config,
            "view": view,
        },
        path,
    )
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_checkpoint(path, expected_sha256):
    path = Path(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected_sha256:
        raise ValueError("CHECKPOINT_HASH_MISMATCH")
    saved = torch.load(path, map_location="cpu", weights_only=True)
    model = EventHead(saved["hidden"], saved["queries"])
    model.load_state_dict(saved["state_dict"], strict=True)
    return model, saved
