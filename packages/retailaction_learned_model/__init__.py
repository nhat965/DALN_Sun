"""RA-05 scratch RGB video models. Authored implementation: synthetic.

Learned weights come only from the registered RetailAction fitting cohort.
Inference has no annotation, interval, pose, timestamp or identity input.
"""

import hashlib
from pathlib import Path

import torch
from torch import nn

FRAMES = 8
SIZE = 112
QUERIES = 5
REVISION = "ra05-learned-rgb8-112-1.0"


class VideoEventModel(nn.Module):
    def __init__(self, kind="L1"):
        super().__init__()
        self.kind = kind
        if kind == "L1":
            self.encoder = nn.Sequential(
                nn.Conv2d(3, 8, 3, stride=2, padding=1), nn.ReLU(),
                nn.Conv2d(8, 16, 3, stride=2, padding=1), nn.ReLU(),
                nn.Conv2d(16, 24, 3, stride=2, padding=1), nn.ReLU(),
                nn.AvgPool2d(7, stride=7),
            )
            self.temporal = nn.Sequential(
                nn.Conv1d(96, 48, 3, padding=1), nn.ReLU(),
                nn.Conv1d(48, 48, 3, padding=2, dilation=2), nn.ReLU(),
            )
            dimensions = FRAMES * 48
        elif kind == "L2":
            self.encoder = nn.Sequential(
                nn.Conv3d(3, 8, 3, stride=(1, 2, 2), padding=1), nn.ReLU(),
                nn.Conv3d(8, 16, 3, stride=2, padding=1), nn.ReLU(),
                nn.Conv3d(16, 24, 3, stride=2, padding=1), nn.ReLU(),
                nn.AvgPool3d((1, 7, 7), stride=(1, 7, 7)),
            )
            self.temporal = nn.Identity()
            dimensions = 24 * 2 * 2 * 2
        else:
            raise ValueError("UNKNOWN_LEARNED_MODEL")
        self.hidden = nn.Sequential(nn.Linear(dimensions + 2, 64), nn.ReLU())
        self.events = nn.Linear(64, QUERIES * 6)
        # Contacts retain each view's spatial/temporal features, rather than
        # treating the two ranked views as interchangeable independent samples.
        self.contact = nn.Sequential(nn.Linear(dimensions + 64, 64), nn.ReLU(),
                                     nn.Linear(64, QUERIES * 2))
        self.presence = nn.Linear(64, 1)

    def forward(self, rgb, availability=None):
        if (rgb.dtype != torch.uint8 or rgb.ndim != 6
                or tuple(rgb.shape[1:]) != (2, FRAMES, SIZE, SIZE, 3)):
            raise ValueError("EXPECTED_UINT8_PAIR_RGB8_112")
        batch = rgb.shape[0]
        mask = torch.ones((batch, 2), device=rgb.device) if availability is None else availability.to(
            device=rgb.device, dtype=torch.float32)
        if (mask.shape != (batch, 2) or not ((mask == 0) | (mask == 1)).all()
                or (mask.sum(1) == 0).any()):
            raise ValueError("INVALID_VIEW_AVAILABILITY")
        # Ignore unavailable pixels before feature extraction as well as fusion.
        pixels = rgb.permute(0, 1, 2, 5, 3, 4).float() / 255
        pixels = (pixels - 0.5) / 0.25
        pixels = pixels * mask[:, :, None, None, None, None]
        if self.kind == "L1":
            maps = self.encoder(pixels.reshape(-1, 3, SIZE, SIZE))
            sequence = maps.reshape(batch * 2, FRAMES, 96).transpose(1, 2)
            features = self.temporal(sequence).flatten(1).reshape(batch, 2, -1)
        else:
            sequence = pixels.reshape(batch * 2, FRAMES, 3, SIZE, SIZE).transpose(1, 2)
            features = self.encoder(sequence).flatten(1).reshape(batch, 2, -1)
        fused = (features * mask[..., None]).sum(1) / mask.sum(1)[:, None]
        hidden = self.hidden(torch.cat((fused, mask), -1))
        event = self.events(hidden).reshape(batch, QUERIES, 6)
        contacts = self.contact(torch.cat((features, hidden[:, None].expand(-1, 2, -1)), -1))
        contacts = contacts.reshape(batch, 2, QUERIES, 2).transpose(1, 2).reshape(batch, QUERIES, 4)
        return {"logits": event[..., :4],
                "intervals": event[..., 4:6].sigmoid().sort(-1).values,
                "points": contacts.sigmoid(),
                "presence_logits": self.presence(hidden).squeeze(-1)}


def state_digest(model):
    digest = hashlib.sha256()
    for name, tensor in sorted(model.state_dict().items()):
        digest.update(name.encode("utf-8"))
        digest.update(tensor.detach().cpu().contiguous().numpy().tobytes())
    return digest.hexdigest()


def save_checkpoint(path, model, metadata):
    path = Path(path)
    with path.open("xb") as stream:
        torch.save({"kind": model.kind, "revision": REVISION, "metadata": metadata,
                    "state_dict": model.state_dict()}, stream)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_checkpoint(path, expected_sha256, device="cpu"):
    path = Path(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected_sha256:
        raise ValueError("CHECKPOINT_HASH_MISMATCH")
    value = torch.load(path, weights_only=True, map_location="cpu")
    if value["revision"] != REVISION:
        raise ValueError("MODEL_REVISION_MISMATCH")
    model = VideoEventModel(value["kind"])
    model.load_state_dict(value["state_dict"], strict=True)
    return model.to(device), value
