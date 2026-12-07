"""RA-04 image-only background modeling. Authored implementation: synthetic."""

import hashlib
from pathlib import Path

import numpy as np
import torch
from torch import nn

from packages.retailaction_model import FEATURES, EventHead, fuse_features


class PresenceHead(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(nn.Linear(FEATURES + 2, 32), nn.ReLU(), nn.Linear(32, 1))

    def forward(self, features):
        return self.layers(features).squeeze(-1)


class GatedHead(nn.Module):
    def __init__(self):
        super().__init__()
        self.event = EventHead()
        self.presence = PresenceHead()
        self.event.requires_grad_(False)

    def forward(self, features):
        with torch.no_grad():
            output = self.event(features)
        return {**output, "presence_logits": self.presence(features)}


class VideoHead(nn.Module):
    """Shared scratch frame CNN + ordered TCN; no pretrained weights or GT inputs."""

    def __init__(self):
        super().__init__()
        self.frame_encoder = nn.Sequential(
            nn.Conv2d(3, 16, 3, stride=2, padding=1),
            nn.ReLU(),
            nn.Conv2d(16, 32, 3, stride=2, padding=1),
            nn.ReLU(),
            nn.Conv2d(32, 48, 3, stride=2, padding=1),
            nn.ReLU(),
            nn.AvgPool2d(4, stride=4),
        )
        self.temporal = nn.Sequential(
            nn.Conv1d(192, 32, 3, padding=1),
            nn.ReLU(),
            nn.Conv1d(32, 32, 3, padding=2, dilation=2),
            nn.ReLU(),
        )
        self.hidden = nn.Sequential(nn.Linear(16 * 32 + 2, 64), nn.ReLU())
        self.events = nn.Linear(64, 50)
        self.presence = nn.Linear(64, 1)

    def forward(self, rgb, availability=None):
        if rgb.dtype != torch.uint8 or rgb.ndim != 6 or tuple(rgb.shape[1:]) != (2, 16, 64, 64, 3):
            raise ValueError("RAW_RGB_SHAPE")
        b = rgb.shape[0]
        mask = (
            torch.ones((b, 2), device=rgb.device, dtype=torch.float32)
            if availability is None
            else availability.to(rgb.device, dtype=torch.float32)
        )
        if (
            mask.shape != (b, 2)
            or not torch.isin(mask, torch.tensor([0.0, 1.0], device=rgb.device)).all()
            or (mask.sum(-1) == 0).any()
        ):
            raise ValueError("INVALID_VIEW_MASK")
        pixels = rgb.permute(0, 1, 2, 5, 3, 4).reshape(-1, 3, 64, 64).to(torch.float32) / 255
        encoded = self.frame_encoder(pixels).reshape(b, 2, 16, 192)
        combined = (encoded * mask[:, :, None, None]).sum(1) / mask.sum(1)[:, None, None]
        temporal = self.temporal(combined.transpose(1, 2)).flatten(1)
        hidden = self.hidden(torch.cat([temporal, mask], dim=-1))
        events = self.events(hidden).reshape(b, 5, 10)
        return {
            "logits": events[..., :4],
            "intervals": torch.sort(torch.sigmoid(events[..., 4:6]), dim=-1).values,
            "points": torch.sigmoid(events[..., 6:10]),
            "presence_logits": self.presence(hidden).squeeze(-1),
        }


def predict(model, data, *, device="cpu", batch_size=32):
    model.eval()
    rows = []
    with torch.inference_mode():
        for offset in range(0, len(data), batch_size):
            value = torch.from_numpy(np.array(data[offset : offset + batch_size], copy=True)).to(
                device
            )
            result = model(value)
            if torch.is_tensor(result):
                result = {"presence_logits": result}
            rows.append(
                {key: array.detach().float().cpu().numpy() for key, array in result.items()}
            )
    return {key: np.concatenate([row[key] for row in rows]) for key in rows[0]}


def make(kind):
    if kind == "video":
        return VideoHead()
    if kind == "presence":
        return PresenceHead()
    if kind == "gated":
        return GatedHead()
    if kind == "event":
        return EventHead()
    raise ValueError("UNKNOWN_MODEL_KIND")


def save(path, model, kind, metadata):
    path = Path(path)
    with path.open("xb") as stream:
        torch.save({"state_dict": model.state_dict(), "kind": kind, "metadata": metadata}, stream)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(path, digest, device="cpu"):
    path = Path(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError("CHECKPOINT_HASH_MISMATCH")
    state = torch.load(path, map_location="cpu", weights_only=True)
    model = make(state["kind"])
    model.load_state_dict(state["state_dict"], strict=True)
    return model.to(device), state


def pooled(pair):
    return fuse_features(pair, "masked_mean_pair")
