"""No network, real training or index required for calendar leakage checks."""
import unittest
from dataclasses import replace

import numpy as np

from packages.retail_dashboard.inventory_features import History, features, future, retail_context, transfer_design
from packages.retail_dashboard.inventory_features import outage_length, prior_available_sales, demand_sensitivity
from packages.dataset_validation.inventory_forecast import metrics, risk_scores, platt_audit


def panel():
    sales = np.array([[2., np.nan, 0., 5., 2., 1., 0., 4., 1.], [3.]*9], dtype="f4")
    stock = np.where(np.isfinite(sales), 8.-sales, np.nan)
    return History("set-c", "synthetic", [("S", "A", "c"), ("S", "B", "c")],
                   np.arange(np.datetime64("2024-02-26"), np.datetime64("2024-03-06")),
                   sales, stock, np.where(np.isnan(stock), np.nan, 1.),
                   (sales > 2).astype("f4"), np.isfinite(sales))


class TestInventoryForecast(unittest.TestCase):
    def test_missing_period_excludes_label_never_imputed_zero(self):
        h = panel()
        y = future(h.sales, 2)
        self.assertTrue(np.isnan(y[0, 0]))
        self.assertEqual(y[0, 1], 5.)
        self.assertTrue(np.isnan(y[:, -2:]).all())
        x = features(h, 7)
        self.assertEqual(x["count7"][0, 2], 2.)
        self.assertEqual(x["season"][0, 6], 2.)
        self.assertEqual(x["mean7"][0, 2], 1.)
        self.assertTrue(np.isnan(x["prior1"][0, 2]))

    def test_later_values_and_held_product_cannot_change_fit(self):
        h = panel()
        def change(values):
            copy = values.copy()
            copy[1] = 99
            copy[:, 5:] = 22
            return copy
        changed = replace(h, sales=change(h.sales), stock=change(h.stock), available=change(h.available),
                          promotion=change(h.promotion))
        fitting = np.array([True, False])
        old, new = [features(hh, 7, peer_population=fitting) for hh in (h, changed)]
        for key, values in old.items():
            np.testing.assert_array_equal(values[0, :5], new[key][0, :5], err_msg=key)
        self.assertNotEqual(old["mean7"][0, -1], new["mean7"][0, -1])

    def test_price_age_and_scale_free_transfer_use_only_the_prefix(self):
        prices = np.array([[0., 10., 12., 3., 0.]], dtype="f4")
        age = np.array([[0., 1., np.nan, 3., 4.]], dtype="f4")
        old = retail_context(prices, age)
        self.assertTrue(np.isnan(old["priceChange"][0, 2]))
        self.assertAlmostEqual(old["priceChange"][0, 3], .2)
        self.assertTrue(np.isnan(old["priorReceiptAge"][0, 3]))
        prices[:, 3:] = 500
        age[:, 3:] = 100
        new = retail_context(prices, age)
        for k in old:
            np.testing.assert_array_equal(old[k][:, :4], new[k][:, :4])
        h = panel()
        cols, _, supported = transfer_design(features(h, 7))
        self.assertFalse(supported.any())
        self.assertFalse({"onHand", "positiveStock", "nextCalendar", "storeMean"}.intersection(cols))

    def test_demand_sensitivity_has_a_strict_past_and_no_unknown_as_zero(self):
        h = panel()
        run = outage_length(np.array([[0., 0., np.nan, 0., 1., 0.]]))
        np.testing.assert_equal(run[0], [1., 2., np.nan, 1., 0., 1.])
        i, t = np.array([0]), np.array([3])
        h.available[0, 2] = 0
        prior = prior_available_sales(h, i, t, 5)
        np.testing.assert_equal(prior[0], [np.nan, np.nan, 2., np.nan, np.nan])
        h.sales[:, 3:] = 93
        np.testing.assert_equal(prior, prior_available_sales(h, i, t, 5))
        prior = np.tile(np.array([0., 1., 0., 3.]*7), (4, 1))
        prior[3, :15] = np.nan
        n, matches, scenario = demand_sensitivity(prior, np.array([1., 4., 0., 0.]))
        np.testing.assert_equal(n, [28, 28, 28, 13])
        np.testing.assert_equal(matches, [14, 0, 28, 13])
        np.testing.assert_equal(scenario, [2., np.nan, 1., np.nan])

    def test_monotone_platt_fit_is_separate_from_evaluation(self):
        y = np.array([0, 1, 0, 1], dtype=bool)
        scores = np.array([.05, .15, .08, .9])
        a, b = (platt_audit(y, scores, labels, scores) for labels in (y, ~y))
        self.assertEqual((a["slope"], a["intercept"]), (b["slope"], b["intercept"]))
        self.assertGreater(a["slope"], 0)
        self.assertEqual(a["metrics"]["threshold"], b["metrics"]["threshold"])
        self.assertNotEqual(a["metrics"]["brier"], b["metrics"]["brier"])
        self.assertEqual(platt_audit(y & False, scores, y, scores)["status"], "ONE_CLASS")

    def test_metrics_without_positives_have_no_artificial_skill(self):
        y = np.array([False, False])
        res = risk_scores(y, np.array([.1, .6]), .5)
        self.assertEqual(res["fp"], 1)
        self.assertIsNone(res["prAuc"])
        self.assertIsNone(res["recall"])
        self.assertIsNone(metrics(y.astype(float), np.ones(2), None)["wape"])


if __name__ == "__main__":
    unittest.main()
