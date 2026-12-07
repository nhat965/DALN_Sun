"""Synthetic model/data-path fixtures. No external pretrained model downloads."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import torch

from packages.retailaction_model import (
    FEATURES,
    EventHead,
    class_weights,
    fuse_features,
    grid_features,
    load_checkpoint,
    predict_arrays,
    prediction_records,
    save_checkpoint,
    set_loss,
)


class ModelTests(unittest.TestCase):
    def test_existing_run_is_not_modified_by_failure_reporting(self):
        root = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "completed-run"
            output.mkdir()
            selection = output / "selection.json"
            selection.write_text(
                json.dumps({"train_sample_ids": ["000000"], "validation_sample_ids": ["000001"]}),
                encoding="utf-8",
            )
            before = {path.name: path.read_bytes() for path in output.iterdir()}
            result = subprocess.run(
                [
                    sys.executable,
                    str(root / "scripts/run_retailaction_baseline.py"),
                    "--index",
                    str(Path(folder) / "never-opened.sqlite3"),
                    "--out",
                    str(output),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("NEW_EXPERIMENT_RUN_REQUIRED", result.stderr)
            self.assertEqual(before, {path.name: path.read_bytes() for path in output.iterdir()})

    def test_grid_rgb_no_annotation_and_order(self):
        rgb = np.zeros((8, 64, 64, 3), dtype=np.uint8)
        rgb[..., 0] = 255
        feature = grid_features(rgb)
        self.assertEqual(feature.shape, (FEATURES,))
        self.assertTrue(np.isfinite(feature).all())
        self.assertTrue(np.all(feature[:384].reshape(8, 4, 4, 3)[..., 0] == 1))
        with self.assertRaises(ValueError):
            grid_features(rgb[:7])

    def test_missing_view_mask_is_not_fake_observation(self):
        pair = np.stack([np.ones(FEATURES), np.ones(FEATURES) * 3])
        self.assertTrue(np.all(fuse_features(pair, "masked_mean_pair")[:-2] == 2))
        self.assertTrue(np.all(fuse_features(pair, "masked_mean_pair", [1, 0])[:-2] == 1))
        with self.assertRaises(ValueError):
            fuse_features(pair, "rank1", [1, 0])

    def test_finite_loss_gradient_and_checkpoint_replay(self):
        torch.manual_seed(3)
        model = EventHead()
        feature = np.ones((2, FEATURES + 2), np.float32)
        event = {
            "label": "touch",
            "start": 0.2,
            "end": 0.6,
            "spatial": {"action_cam": {r: {"x": 0.4, "y": 0.5} for r in ("rank0", "rank1")}},
        }
        labels = [[event], []]
        weights, _ = class_weights(labels)
        loss = set_loss(model(torch.from_numpy(feature)), labels, "masked_mean_pair", weights)
        loss.backward()
        self.assertTrue(torch.isfinite(loss))
        self.assertGreater(sum(float(p.grad.abs().sum()) for p in model.parameters()), 0)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "head.pt"
            digest = save_checkpoint(path, model, {"seed": 3}, "rank0")
            restored, _ = load_checkpoint(path, digest)
            self.assertTrue(
                np.array_equal(
                    predict_arrays(model, feature)["logits"],
                    predict_arrays(restored, feature)["logits"],
                )
            )
            with self.assertRaises(ValueError):
                save_checkpoint(path, model, {}, "rank0")
            with self.assertRaises(ValueError):
                load_checkpoint(path, "0" * 64)

    def test_single_view_does_not_predict_unseen_contact(self):
        arrays = {
            "logits": np.array([[[8.0, 0.0, 0.0, -2.0]]], np.float32),
            "intervals": np.array([[[0.1, 0.9]]]),
            "points": np.ones((1, 1, 4)) * 0.4,
        }
        rows, _ = prediction_records(arrays, ["000000"], "rank0", {"revision": "test"})
        self.assertEqual(
            rows[0]["contacts"]["rank1"], {"state": "NOT_PREDICTED", "x": None, "y": None}
        )
        self.assertEqual(rows[0]["source_type"], "PREDICTION")

    def test_unavailable_view_is_not_spatial_supervision_or_prediction(self):
        model = EventHead()
        event = {
            "label": "take",
            "start": 0.2,
            "end": 0.8,
            "spatial": {"action_cam": {"rank0": {"x": 0.3, "y": 0.4}}},
        }
        weights, _ = class_weights([[event]])
        outputs = model(torch.ones(1, FEATURES + 2))
        self.assertTrue(torch.isfinite(set_loss(outputs, [[event]], "rank0", weights)))
        self.assertTrue(
            torch.isfinite(set_loss(outputs, [[event]], "masked_mean_pair", weights, [[1, 0]]))
        )
        arrays = {
            "logits": np.array([[[8.0, 0.0, 0.0, -2.0]]], np.float32),
            "intervals": np.array([[[0.1, 0.9]]]),
            "points": np.ones((1, 1, 4)) * 0.4,
        }
        rows, _ = prediction_records(
            arrays, ["000000"], "masked_mean_pair", {"revision": "test"}, availability=[[1, 0]]
        )
        self.assertEqual(rows[0]["contacts"]["rank1"]["state"], "NOT_PREDICTED")

    def test_null_argmax_has_no_presence_proposal(self):
        arrays = {
            "logits": np.array([[[1.0, 0.0, 0.0, 2.0]]], np.float32),
            "intervals": np.array([[[0.1, 0.9]]]),
            "points": np.ones((1, 1, 4)) * 0.4,
        }
        rows, scores = prediction_records(
            arrays, ["000000"], "rank0", {"revision": "test"}, threshold=0.1
        )
        self.assertEqual(rows, [])
        self.assertEqual(scores["000000"], {"take": 0.0, "put": 0.0, "touch": 0.0})


if __name__ == "__main__":
    unittest.main()
