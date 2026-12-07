"""Synthetic video/presence semantics, without original videos or external weights."""

import hashlib
import importlib.util
import json
import tempfile
from pathlib import Path

import numpy as np
import pytest
import torch

from packages.retailaction_reliable_model import PresenceHead, VideoHead, load, save


def test_presence_balanced_gradient_roundtrip():
    torch.set_num_threads(2)
    model = PresenceHead()
    data = torch.randn(4, 1154)
    loss = torch.nn.functional.binary_cross_entropy_with_logits(
        model(data), torch.tensor([1.0, 1.0, 1.0, 0.0]), pos_weight=torch.tensor(1 / 3)
    )
    loss.backward()
    assert torch.isfinite(loss) and sum(float(p.grad.abs().sum()) for p in model.parameters()) > 0
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "presence.pt"
        digest = save(path, model, "presence", {"asset_class": "synthetic"})
        loaded, _ = load(path, digest)
        assert torch.equal(model(data), loaded(data))
        with pytest.raises(ValueError):
            load(path, "0" * 64)
        with pytest.raises(FileExistsError):
            save(path, model, "presence", {})


def test_video_forward_backward_and_mask():
    torch.set_num_threads(2)
    torch.manual_seed(3)
    model = VideoHead()
    rgb = torch.randint(0, 256, (1, 2, 16, 64, 64, 3), dtype=torch.uint8)
    mask = torch.tensor([[1.0, 0.0]])
    first = model(rgb, mask)
    changed = rgb.clone()
    changed[:, 1] = 255 - changed[:, 1]
    second = model(changed, mask)
    assert all(torch.equal(first[key], second[key]) for key in first)
    loss = sum(value.square().mean() for value in first.values())
    loss.backward()
    assert torch.isfinite(loss)
    assert model.frame_encoder[0].weight.grad.abs().sum() > 0
    with pytest.raises(ValueError):
        model(rgb, torch.zeros(1, 2))


def test_video_chronology_and_bounds():
    torch.set_num_threads(2)
    torch.manual_seed(4)
    model = VideoHead()
    rgb = torch.from_numpy(
        np.random.default_rng(4).integers(0, 256, (1, 2, 16, 64, 64, 3), dtype=np.uint8)
    )
    first = model(rgb)
    reversed_output = model(rgb.flip(2))
    assert not torch.equal(first["logits"], reversed_output["logits"])
    assert ((first["intervals"] >= 0) & (first["intervals"] <= 1)).all()
    assert (first["intervals"][..., 0] <= first["intervals"][..., 1]).all()
    assert ((first["points"] >= 0) & (first["points"] <= 1)).all()


def test_fixed_pool_preserves_frozen_spatial_semantics():
    value = torch.randn(2, 48, 8, 8, requires_grad=True)
    fixed = torch.nn.AvgPool2d(4, stride=4)(value)
    adaptive = torch.nn.AdaptiveAvgPool2d((2, 2))(value)
    assert torch.allclose(fixed, adaptive, atol=1e-6, rtol=1e-6)
    fixed.sum().backward()
    assert torch.isfinite(value.grad).all()


@pytest.mark.parametrize("changed", ["checkpoint", "raw", "result", "order"])
def test_consumption_rejects_run_drift(tmp_path, changed):
    root = Path(__file__).resolve().parents[2]
    spec = importlib.util.spec_from_file_location(
        "reliability_runner_fixture", root / "scripts/run_ra04_reliability.py"
    )
    runner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runner)
    digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
    (tmp_path / "model.pt").write_bytes(b"synthetic-checkpoint-not-loadable")
    ids = {"development": ["000000"], "validation": ["000001"]}
    inference = {}
    for scope, sample_ids in ids.items():
        path = tmp_path / f"{scope}-raw.npz"
        np.savez(path, logits=np.zeros((1, 5, 4), np.float32))
        inference[scope] = {"sample_ids": sample_ids, "arrays_sha256": digest(path)}
    result = {
        "family": "E2",
        "seed": 1702,
        "test_used": False,
        "checkpoint_sha256": digest(tmp_path / "model.pt"),
        "inference": inference,
    }
    path = tmp_path / "result.json"
    path.write_text(json.dumps(result), encoding="utf-8")
    receipt = {"result_sha256": digest(path), "checkpoint_sha256": result["checkpoint_sha256"]}
    assert runner.check_run(tmp_path, receipt, ids, "E2", 1702) == result
    if changed == "checkpoint":
        (tmp_path / "model.pt").write_bytes(b"corrupt")
    elif changed == "raw":
        (tmp_path / "validation-raw.npz").write_bytes(b"corrupt")
    elif changed == "result":
        path.write_text("{}", encoding="utf-8")
    else:
        result["inference"]["validation"]["sample_ids"] = ["000002"]
        path.write_text(json.dumps(result), encoding="utf-8")
        receipt["result_sha256"] = digest(path)
    with pytest.raises(ValueError, match="DRIFT"):
        runner.check_run(tmp_path, receipt, ids, "E2", 1702)
