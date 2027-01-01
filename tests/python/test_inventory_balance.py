"""Causal origins and allocation denominators for the independent daily balance task."""
import sqlite3
import unittest

import numpy as np

from packages.dataset_validation.inventory_balance import LABELS, level_rates, split, workload
from packages.dataset_validation.inventory_balance_features import validate_vector
from packages.dataset_validation.inventory_index import SQL


class BalanceForecast(unittest.TestCase):
    def test_next_day_unknown_and_negative_have_no_effect_on_selection(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(SQL)
        for line, (day, units, flag) in enumerate([("01", 1, 0), ("01", 2, 0), ("03", 2, 0), ("05", 1, -1),
                                                   ("06", 1, 0), ("06", -1, 1), ("07", 1, 0)]):
            db.execute("INSERT INTO activity VALUES ('S','p','x',?,?,'c',?,?,NULL,NULL,NULL,NULL)",
                       ("2026-01-"+day, line, units, flag))
        for line, (first, last, stock) in enumerate([("01", "01", 3), ("03", "03", 1), ("04", "04", -1),
                                                     ("05", "07", 4), ("08", "08", 0)]):
            db.execute("INSERT INTO spans VALUES ('S','p','x',?,?,'c',?,?)",
                       ("2026-01-"+first, line, "2026-01-"+last, stock))
        rows = db.execute(LABELS, ("2026-01-08",)).fetchall()
        self.assertEqual([r[-3:] for r in rows], [(3, 3, None), (1, 2, -1), (4, 1, 0)])
        db.execute("UPDATE spans SET stock=8 WHERE start='2026-01-08'")
        changed = db.execute(LABELS, ("2026-01-08",)).fetchall()
        self.assertEqual([r[:-1] for r in rows], [r[:-1] for r in changed])
        self.assertIsNone(db.execute(LABELS, ("2026-01-07",)).fetchall()[-1][-1])

    def test_split_excludes_held_groups_and_allocates_before_joining_outcomes(self):
        days = np.array([1, 1, 2, 3, 3, 28, 30, 31, 31, 31])
        known = np.array([True, True, False, True, True, False, True, False, True, True])
        fit = np.array([True, False, True, False, True, True, True, False, True, False])
        parts = split(days, known, fit, 31, 32)
        self.assertEqual([x.tolist() for x in parts], [[0], [4, 6], [7, 8, 9]])
        keys = [("S", sku, "channel", 31) for sku in ["b", "a", "c"]]
        result = workload(keys, np.array([.7, .7, .1]), np.array([.15]*3), np.array([1, -1, 0]), 1)
        self.assertEqual((result["selected"], result["hit"], result["deferred"], result["unknown"]), (1, 0, 1, 1))
        self.assertEqual(result["false"], 0)

    def test_stock_bucket_shrinks_to_fit_rate_and_checks_partial_balances(self):
        rates, n = level_rates(np.array([1, 1, 4, 8, 9]), np.array([1, 1, 0, 0, 0]))
        self.assertEqual(n, [2, 0, 0, 1, 1, 1])
        self.assertAlmostEqual(rates[0], 10/22)
        self.assertAlmostEqual(rates[2], .4)
        vector = [1, 1, 3, -2, -1, 0, 24, 7, 1.5, 0, 28, 6]
        validate_vector(vector)
        vector[4] = 0
        with self.assertRaisesRegex(ValueError, "Partial flow drift"):
            validate_vector(vector)
