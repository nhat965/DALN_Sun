"""Hand-computable synthetic fixtures for RA-06 spatial diagnostics."""

import unittest

import numpy as np
import torch
from packages.retailaction_spatial_diagnostics import (
    CLASSES, ContactHead, TemporalHead, class_mean_intervals, contact_metrics,
    fit_standardizer, interval_metrics, masked_contact_mse, rank_mean_points,
    temporal_inputs, tiny_temporal_indices,
)


class SpatialDiagnosticsTests(unittest.TestCase):
    def test_temporal_iou_and_boundaries(self):
        truth = np.array([[.25, .75], [.5, .5625], [.25, .375], [.5, .5]])
        predicted = np.array([[0, .5], [.5, .5625], [.375, .5], [.5, .5]])
        classes = np.array(["take", "put", "touch", "touch"])
        result = interval_metrics(predicted, truth, classes)
        self.assertAlmostEqual(result["classes"]["take"]["iou_mean"], 1/3)
        self.assertAlmostEqual(result["classes"]["take"]["start_mae"], .25)
        self.assertAlmostEqual(result["classes"]["take"]["end_mae"], .25)
        self.assertEqual(result["classes"]["put"]["iou_mean"], 1)
        self.assertEqual(result["length"]["very_short_lt_0_125"]["n"], 2)
        self.assertEqual(result["length"]["medium_ge_0_125_lt_0_375"]["n"], 1)
        self.assertEqual(result["classes"]["touch"]["iou_mean"], 0)

    def test_fit_standardizer_and_class_baseline(self):
        x = np.array([[0, 5], [2, 5]], dtype=np.float32)
        rows = [{"class": "take"}, {"class": "touch"}]
        mean, scale = fit_standardizer(x)
        np.testing.assert_array_equal(mean, [1, 5])
        np.testing.assert_array_equal(scale, [1, 1])
        np.testing.assert_array_equal(temporal_inputs(x, rows, (mean, scale)),
                                      [[-1, 0, 1, 0, 0], [1, 0, 0, 0, 1]])
        intervals = np.array([[0, .5], [.5, 1], [.25, .5]])
        classes = np.array(["take", "take", "put"])
        np.testing.assert_array_equal(class_mean_intervals(intervals, classes, ["put", "take"]),
                                      [[.25, .5], [.25, .75]])

    def test_tiny_selection_bounded_and_order_invariant(self):
        rows = [{"event_key": f"train/{i:06}/0", "class": CLASSES[i % 3]} for i in range(33)]
        selected = [rows[i] for i in tiny_temporal_indices(rows)]
        reversed_rows = rows[::-1]
        self.assertEqual(selected, [reversed_rows[i] for i in tiny_temporal_indices(reversed_rows)])
        self.assertEqual(len({row["event_key"] for row in selected}), 24)

    def test_contact_availability_and_rank_specific_means(self):
        rows = [{"event_key": "train/000001/0", "class": "take"},
                {"event_key": "train/000002/0", "class": "put"}]
        truth = np.array([[[.25, .25], [0, 0]], [[.75, .25], [1, .5]]])
        mask = np.array([[True, False], [True, True]])
        baseline = rank_mean_points(truth, mask, len(rows))
        np.testing.assert_array_equal(baseline[0], [[.5, .25], [1, .5]])
        metrics = contact_metrics(baseline, truth, mask, rows)
        self.assertEqual(metrics["0"]["all"]["mean"], .25)
        self.assertEqual(metrics["1"]["all"]["coverage"], .5)
        self.assertEqual(metrics["1"]["common_event_ids"], ["train/000002/0"])
        self.assertIsNone(metrics["1"]["classes"]["take"]["mean"])
        tensor_truth = torch.tensor(truth)
        pred = tensor_truth.clone()
        pred[0, 0] = 0
        pred[0, 1] = 100.0
        pred.requires_grad_()
        loss = masked_contact_mse(pred, tensor_truth, torch.tensor(mask))
        self.assertAlmostEqual(float(loss.detach()), 2 * .25 ** 2 / 6)
        loss.backward()
        self.assertEqual(pred.grad[0, 1].abs().sum().item(), 0)

    def test_contact_head_geometry_and_interval_order(self):
        maps = torch.zeros((1, 2, 24, 2, 2))
        for kind in ("global", "spatial", "local"):
            head = ContactHead(kind)
            with torch.no_grad():
                for parameter in head.parameters():
                    parameter.zero_()
            self.assertTrue(torch.equal(head(maps), torch.full((1, 2, 2), .5)))
        local = ContactHead("local")
        with torch.no_grad():
            for parameter in local.parameters():
                parameter.zero_()
            local.layers[0].weight[0, 0] = 1
            local.layers[2].weight[0, 0] = 1
        maps[0, :, 0, 0, 1] = 12
        points = local(maps)
        self.assertTrue((points[..., 0] > .99).all())
        self.assertTrue((points[..., 1] < .01).all())
        interval = TemporalHead()(torch.ones((1, 389)))
        self.assertTrue((0 < interval[0, 0] <= interval[0, 1] < 1).item())


if __name__ == "__main__":
    unittest.main()
