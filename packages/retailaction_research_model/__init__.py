"""RA-03 bounded RGB-only research heads. Authored code: synthetic."""

import hashlib
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from packages.retailaction_model import FEATURES, EventHead, fuse_features, set_loss
from torch import nn


def inputs(pair, view, availability=None):
    if view != "paired_concat":
        return fuse_features(pair, view, availability)
    pair = np.asarray(pair, dtype=np.float32)
    if pair.shape[-2:] != (2, FEATURES) or not np.isfinite(pair).all():
        raise ValueError("INVALID_PAIR_FEATURES")
    mask = (
        np.ones(pair.shape[:-1], dtype=np.float32)
        if availability is None
        else np.asarray(availability, dtype=np.float32)
    )
    if (
        mask.shape != pair.shape[:-1]
        or not np.isin(mask, [0, 1]).all()
        or np.any(mask.sum(-1) == 0)
    ):
        raise ValueError("INVALID_VIEW_MASK")
    return np.concatenate(
        [(pair * mask[..., None]).reshape(*pair.shape[:-2], 2 * FEATURES), mask], axis=-1
    ).astype(np.float32)


class TemporalHead(nn.Module):
    """Ordered eight-frame TCN; raw normalized localization, no source-time claim."""

    def __init__(self, concat=False):
        super().__init__()
        self.concat = concat
        self.temporal = nn.Sequential(
            nn.Conv1d(288 if concat else 144, 32, 3, padding=1),
            nn.ReLU(),
            nn.Conv1d(32, 32, 3, padding=2, dilation=2),
            nn.ReLU(),
        )
        self.layers = nn.Sequential(nn.Linear(8 * 32 + 2, 64), nn.ReLU(), nn.Linear(64, 50))

    def forward(self, x):
        b = x.shape[0]
        if self.concat:
            frames = x[:, :-2].reshape(b, 2, 3, 8, 48).permute(0, 3, 1, 2, 4).reshape(b, 8, 288)
        else:
            frames = x[:, :-2].reshape(b, 3, 8, 48).permute(0, 2, 1, 3).reshape(b, 8, 144)
        hidden = self.temporal(frames.transpose(1, 2)).flatten(1)
        output = self.layers(torch.cat([hidden, x[:, -2:]], dim=-1)).reshape(b, 5, 10)
        return {
            "logits": output[..., :4],
            "intervals": torch.sort(torch.sigmoid(output[..., 4:6]), dim=-1).values,
            "points": torch.sigmoid(output[..., 6:10]),
        }


def make_head(candidate, view):
    if candidate == "C":
        return TemporalHead(view == "paired_concat")
    if candidate not in ("A", "B", "CONTROL"):
        raise ValueError("UNKNOWN_CANDIDATE")
    model = EventHead()
    if view == "paired_concat":
        model.layers[0] = nn.Linear(2 * FEATURES + 2, 64)
    return model


def clip_alpha(labels):
    counts = np.array(
        [
            sum(any(e["label"] == name for e in sample) for sample in labels)
            for name in ("take", "put", "touch")
        ]
    )
    return torch.tensor(np.clip(1 - counts / max(len(labels), 1), 0.05, 0.95), dtype=torch.float32)


def research_loss(output, labels, view, weights, candidate, alpha=None, availability=None):
    base = set_loss(
        output,
        labels,
        "masked_mean_pair" if view == "paired_concat" else view,
        weights,
        availability,
    )
    if candidate != "B":
        return base
    # Focal clip auxiliary supervision; inference remains RGB features only.
    probability = 1 - torch.prod(1 - output["logits"].softmax(-1)[..., :3], dim=1)
    probability = probability.clamp(1e-6, 1 - 1e-6)
    truth = torch.tensor(
        [
            [any(e["label"] == name for e in sample) for name in ("take", "put", "touch")]
            for sample in labels
        ],
        device=probability.device,
        dtype=probability.dtype,
    )
    alpha = alpha.to(probability.device)
    pt = torch.where(truth.bool(), probability, 1 - probability)
    weight = torch.where(truth.bool(), alpha, 1 - alpha)
    return (
        base
        + (
            weight
            * (1 - pt).square()
            * F.binary_cross_entropy(probability, truth, reduction="none")
        ).mean()
    )


def save(path, model, candidate, view, seed, lineage):
    path = Path(path)
    with path.open("xb") as stream:
        torch.save(
            {
                "state_dict": model.state_dict(),
                "candidate": candidate,
                "view": view,
                "seed": seed,
                "lineage": lineage,
            },
            stream,
        )
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(path, expected):
    path = Path(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError("CHECKPOINT_HASH_MISMATCH")
    saved = torch.load(path, map_location="cpu", weights_only=True)
    model = make_head(saved["candidate"], saved["view"])
    model.load_state_dict(saved["state_dict"], strict=True)
    return model, saved
