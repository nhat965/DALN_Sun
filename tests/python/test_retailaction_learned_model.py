"""Synthetic model/contract tests; no RetailAction samples or measured metrics."""

import tempfile
import unittest
from pathlib import Path

import torch
from packages.retailaction_learned_model import (
    VideoEventModel,
    load_checkpoint,
    save_checkpoint,
    state_digest,
)


class LearnedModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(2)

    def test_both_models_train_spatial_temporal_parameters(self):
        for kind in ("L1", "L2"):
            torch.manual_seed(1702)
            model = VideoEventModel(kind)
            image = torch.randint(256, (1, 2, 8, 112, 112, 3), dtype=torch.uint8)
            old = state_digest(model)
            optimizer = torch.optim.SGD(model.parameters(), lr=0.1)
            result = model(image)
            self.assertEqual(result["logits"].shape, (1, 5, 4))
            self.assertEqual(result["points"].shape, (1, 5, 4))
            self.assertTrue((result["intervals"][..., 0] <= result["intervals"][..., 1]).all())
            sum(tensor.square().mean() for tensor in result.values()).backward()
            for group in (model.encoder, model.contact, model.events):
                self.assertTrue(any(p.grad is not None and p.grad.abs().sum() > 0
                                    for p in group.parameters()))
            optimizer.step()
            self.assertNotEqual(old, state_digest(model))

    def test_missing_view_is_invariant_to_its_pixels(self):
        for kind in ("L1", "L2"):
            model = VideoEventModel(kind).eval()
            image = torch.zeros((1, 2, 8, 112, 112, 3), dtype=torch.uint8)
            before = model(image, torch.tensor([[1, 0]]))
            image[:, 1] = 255
            after = model(image, torch.tensor([[1, 0]]))
            for key in before:
                self.assertTrue(torch.equal(before[key], after[key]))

    def test_refuse_scope_and_empty_view_masks(self):
        model = VideoEventModel()
        valid = torch.zeros((1, 2, 8, 112, 112, 3), dtype=torch.uint8)
        for pixels, mask in ((valid.float(), None), (valid[:, :, :4], None),
                             (valid, torch.zeros((1, 2))), (valid, torch.tensor([[1.0, 0.5]]))):
            with self.assertRaises(ValueError):
                model(pixels, mask)

    def test_strict_hash_checkpoint_roundtrip(self):
        model = VideoEventModel("L2").eval()
        image = torch.zeros((1, 2, 8, 112, 112, 3), dtype=torch.uint8)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "model.pt"
            pin = save_checkpoint(path, model, {"asset_class": "synthetic"})
            loaded, record = load_checkpoint(path, pin)
            self.assertEqual(record["kind"], "L2")
            self.assertEqual(state_digest(model), state_digest(loaded))
            for key, value in model(image).items():
                self.assertTrue(torch.equal(value, loaded(image)[key]))
            with self.assertRaises(ValueError):
                load_checkpoint(path, "0" * 64)
            with self.assertRaises(FileExistsError):
                save_checkpoint(path, model, {})


if __name__ == "__main__":
    unittest.main()
