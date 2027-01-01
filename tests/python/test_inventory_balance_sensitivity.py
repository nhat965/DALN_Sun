"""Small exhaustive check of attainable extrema under the same completed binary labels."""
from itertools import product
import unittest

import json

from packages.dataset_validation.inventory_balance_sensitivity import Origin, brier, summarize, FILES, PLAN, REPO, REFERENCE
from packages.dataset_validation.inventory_balance_features import code_hashes


def origin(i, prob, reference, target):
    return Origin(("S", str(i), "X", "2026-03-01"), (prob, reference), (.33, .33), target)


class MissingOutcomes(unittest.TestCase):
    def test_published_bounds_use_registered_scores_and_same_workload(self):
        published = json.loads((REPO / REFERENCE).read_bytes())["intervalRisk"]
        audit = json.loads((REPO / REFERENCE).with_name("balance_sensitivity.json").read_bytes())
        self.assertEqual(audit["implementations"], code_hashes(FILES))
        self.assertEqual(published["sha256"], audit["index"])
        self.assertEqual(PLAN["forecastIndex"], audit["index"])
        for observed, bounds in zip([*published["folds"], published["pooled"]],
                                    [*audit["folds"], audit["pooled"]], strict=True):
            for k in ("evaluated", "missing", "negative", "origins"):
                self.assertEqual(bounds[k], observed[k])
            loss = bounds["brierDifference"]
            self.assertEqual(loss["denominator"], observed["evaluated"]+observed["missing"])
            for fixed in loss["fixedCount"]:
                self.assertLessEqual(loss["bounds"][0], fixed["bounds"][0])
                self.assertLessEqual(fixed["bounds"][0], fixed["bounds"][1])
                self.assertLessEqual(fixed["bounds"][1], loss["bounds"][1])
            for item in bounds["workloads"]:
                paired = item["pairedHitDifference"]
                self.assertEqual(sum(paired[k] for k in ("firstOnly", "secondOnly", "both", "neither")),
                                 bounds["missing"])
                for method, row in item["methods"].items():
                    old = next(v for v in observed["workloads"][method] if v["budget"] == item["budget"])
                    self.assertEqual(old["selected"], row["hit"]+row["false"]+row["negative"]+row["missing"])
                    self.assertEqual(old["unknown"], row["missing"]+row["negative"])

    def test_exact_paired_extrema_including_common_misses_and_hits(self):
        rows = [origin(0, .2, .75, 1), origin(1, .81, .8, 1), origin(2, .65, .12, 0),
                origin(3, .45, .44, -1), origin(4, .6, .3, -1), origin(5, .2, .7, -1),
                origin(6, .95, .95, -2)]
        diff = brier(rows)
        decisions = summarize(rows, 10)
        self.assertEqual(diff["denominator"], 6)
        # Direct enumeration also verifies fixed-count bounds without reusing the marginal-loss formula.
        values = []
        for unknown in product([0, 1], repeat=3):
            actual = [1, 1, 0, *unknown]
            losses = [sum((r.scores[j]-y)**2 for r, y in zip(rows[:-1], actual, strict=True))/6
                      for j in range(2)]
            hits = [sum(actual[i] for i in indices) for indices in ([1, 2, 3, 4], [0, 1, 3, 5])]
            values.append((sum(unknown), losses[0]-losses[1], hits[0]-hits[1], hits[0]/4, hits[0]/sum(actual)))
        def check(interval, field, count=None):
            entries = [row[field] for row in values if count is None or row[0] == count]
            self.assertAlmostEqual(interval[0], min(entries))
            self.assertAlmostEqual(interval[1], max(entries))
        check(diff["bounds"], 1)
        self.assertEqual(diff["fixedCount"][-1]["bounds"][0], diff["fixedCount"][-1]["bounds"][1])
        for case in diff["fixedCount"]:
            check(case["bounds"], 1, case["hypotheticalZeroBalances"])
        check(decisions["pairedHitDifference"]["bounds"], 2)
        model = decisions["methods"]["lightgbm"]
        self.assertEqual((model["negative"], model["selected"], model["missing"]), (1, 5, 2))
        check(model["precision"], 3)
        check(model["recall"], 4)
        self.assertEqual(summarize(rows, 1)["methods"]["lightgbm"]["precision"], [None, None])

    def test_capacity_and_deterministic_tie_displace_observed_outcome(self):
        rows = [origin(3, .4, .6, 1), origin(1, .4, .6, -1)]
        first = summarize(rows, 1)
        self.assertEqual(first, summarize(rows[::-1], 1))
        self.assertEqual(first["methods"]["lightgbm"]["hit"], 0)
        self.assertEqual(first["pairedHitDifference"]["bounds"], [0, 0])
        self.assertIsNone(brier([origin(0, .5, .5, 0)])["firstPossibleReversal"])
        self.assertEqual(brier([origin(0, .8, .7, 0), origin(1, .9, .1, -1)])["firstPossibleReversal"], 1)
