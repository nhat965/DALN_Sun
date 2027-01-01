"""Small offline checks. External data are exercised by the separate verify command."""
import tempfile
import unittest
from pathlib import Path

import numpy as np

from packages.dataset_manifest.retail_daily import reconcile, reserve_addition
from packages.dataset_validation.morning_study import decision, morning_changes, week_inputs


class ResearchTest(unittest.TestCase):
    def test_unknown_is_distinct_from_zero_and_negative(self):
        stock = [(1, 2, 3, 1, 2, 0), (1, 2, 3, 4, 5, -3)]
        days = [(1, 2, 3, d) for d in [1, 2, 3, 5, 6]] + [(1, 2, 4, 1)]
        self.assertEqual(reconcile(days, stock), dict(positive=0, zero=2, negative=1, missing=3))
        with self.assertRaises(ValueError):
            reconcile([], stock + [(1, 2, 3, 5, 9, 3)])

    def test_old_budget_is_fully_reserved(self):
        with tempfile.TemporaryDirectory() as temp:
            p = Path(temp)
            (p / "test.part").write_bytes(b"x")
            with self.assertRaisesRegex(ValueError, "Supplementary"):
                reserve_addition(p, 10_000_000_000)

    def test_morning_gross_loss_includes_downgrades_but_not_later_early_hits(self):
        hits = np.zeros((5, 1, 16, 1), dtype=np.uint8)
        hits[0, 0, [3, 8, 9], 0] = 3
        hits[4, 0, [3, 8, 11], 0] = [1, 2, 2]
        self.assertEqual(morning_changes(hits), (1, 0))
        gates = decision({"P4-P0Early": {"lower": .001}, "P4-P0False": {"upper": 0},
                          "morningLost": {"upper": .02001}})
        self.assertFalse(gates["morning"])

    def test_prior_preserves_a_discontinued_sku_and_ignores_future_sales(self):
        scores = np.full((2, 42, 13), .4, dtype=np.float32)
        scores[1, 35:] = -2
        stock = np.zeros((2, 42, 16), dtype=np.uint8)
        stock[0, :35, 4] = 1
        def run():
            cut, jobs, _ = week_inputs(35, np.array([3, 3]), np.array([1, 2]), stock, scores)
            return cut, jobs[0][1].shape, jobs[0][2].shape
        before = run()
        self.assertEqual(before[1:], ((2, 7, 13), (7, 13, 1)))
        scores[0, 36:] = .9
        stock[0, 35:] = 1
        self.assertEqual(before, run())
