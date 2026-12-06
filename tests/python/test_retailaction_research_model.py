"""Synthetic research model and availability tests; no dataset or external weights."""

import hashlib
import importlib.util
import json
import tempfile
from pathlib import Path

import numpy as np
import pytest
import torch
from packages.retailaction_model import FEATURES, class_weights
from packages.retailaction_research_model import (
    clip_alpha,
    inputs,
    load,
    make_head,
    research_loss,
    save,
)


@pytest.mark.parametrize("candidate", ["A", "B", "C"])
@pytest.mark.parametrize("view", ["rank0", "rank1", "masked_mean_pair", "paired_concat"])
def test_forward_backward_replay(candidate, view):
    torch.set_num_threads(2)
    torch.manual_seed(1702)
    pair = np.random.default_rng(9).random((2, 2, FEATURES), dtype=np.float32)
    feature = inputs(pair, view)
    model = make_head(candidate, view)
    labels = [
        [
            {
                "label": "touch",
                "start": 0.2,
                "end": 0.7,
                "spatial": {
                    "action_cam": {"rank0": {"x": 0.3, "y": 0.4}, "rank1": {"x": 0.2, "y": 0.5}}
                },
            }
        ],
        [],
    ]
    weights, _ = class_weights(labels)
    output = model(torch.from_numpy(feature))
    loss = research_loss(output, labels, view, weights, candidate, clip_alpha(labels))
    loss.backward()
    assert torch.isfinite(loss)
    assert sum(float(p.grad.abs().sum()) for p in model.parameters()) > 0
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "checkpoint.pt"
        digest = save(path, model, candidate, view, 1702, {"asset_class": "synthetic"})
        restored, _ = load(path, digest)
        for key, value in output.items():
            assert torch.equal(value, restored(torch.from_numpy(feature))[key])
        with pytest.raises(FileExistsError):
            save(path, model, candidate, view, 1702, {})


def test_concat_mask_removes_unavailable_pixels():
    pair = np.ones((1, 2, FEATURES), np.float32)
    result = inputs(pair, "paired_concat", [[1, 0]])
    assert np.all(result[:, FEATURES : 2 * FEATURES] == 0)
    assert result[0, -2:].tolist() == [1, 0]
    with pytest.raises(ValueError):
        inputs(pair, "paired_concat", [[0, 0]])


def test_temporal_head_uses_frame_order():
    torch.manual_seed(4)
    model = make_head("C", "rank0")
    pair = np.random.default_rng(4).random((1, 2, FEATURES), dtype=np.float32)
    reversed_pair = pair.reshape(1, 2, 3, 8, 48)[:, :, :, ::-1, :].copy().reshape(1, 2, FEATURES)
    assert not torch.equal(
        model(torch.from_numpy(inputs(pair, "rank0")))["logits"],
        model(torch.from_numpy(inputs(reversed_pair, "rank0")))["logits"],
    )


@pytest.mark.parametrize("target", ["manifest", "source"])
def test_frozen_inputs_reject_consumption_drift(tmp_path, monkeypatch, target):
    root = Path(__file__).resolve().parents[2]
    spec = importlib.util.spec_from_file_location(
        "research_runner_test", root / "scripts/retailaction_research.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
    folder = tmp_path / "TRAINING_DATA_MANIFESTS"
    folder.mkdir()
    for name, ids in [("S1", ["000000", "000001"]), ("CONTROL_FIT256", ["000000"])]:
        (folder / f"{name}.json").write_text(json.dumps({"sample_ids": ids}), encoding="utf-8")
    registry = {
        "fit_manifest_hashes": {
            name: digest(folder / f"{name}.json") for name in ["S1", "CONTROL_FIT256"]
        }
    }
    path = tmp_path / "EXPERIMENT_REGISTRY.json"
    path.write_text(json.dumps(registry), encoding="utf-8")
    monkeypatch.setattr(module, "REGISTRY_SHA", digest(path))
    monkeypatch.setattr(module, "STAGE", tmp_path)
    source = tmp_path / "model.py"
    source.write_text("frozen_model = True", encoding="utf-8")
    review = tmp_path / "SOURCE_REVIEW.json"
    review.write_text(json.dumps({"source_hashes": {"model.py": digest(source)}}), encoding="utf-8")
    review_sha = digest(review)
    assert module.verify_frozen(tmp_path, review_sha) == registry
    if target == "manifest":
        (folder / "S1.json").write_text(json.dumps({"sample_ids": ["000002"]}), encoding="utf-8")
    else:
        source.write_text("frozen_model = False", encoding="utf-8")
    with pytest.raises(ValueError, match="DRIFT"):
        module.verify_frozen(tmp_path, review_sha)
