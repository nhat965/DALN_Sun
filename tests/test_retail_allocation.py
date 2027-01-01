"""Allocation truth semantics, input locks and time leakage checks."""
import os
import unittest
from unittest.mock import patch

import numpy as np

from packages.dataset_manifest.freshretail import HOURS, batches, public_root
from packages.dataset_manifest.retail_study import read_fold, read_locked, study_root
from packages.dataset_validation.allocation_check import (
    ARMS, COOL, EXHAUSTED, HELD, ISSUED, LOW, UNAVAILABLE, first_label, independent_day, prior_tables,
)
from packages.dataset_validation.allocation_events import FIELDS, adjudicate
from packages.retail_dashboard.allocation_forecast import Panel, RollingPredictor, examples


class OrderTests(unittest.TestCase):
    def test_reordering_compares_the_same_onset_and_distinct_false_origins(self):
        from packages.dataset_validation.allocation_order import ALT, BASE, paired_counts, review_rows

        stock = np.zeros((1, 16, 3), dtype="u1")
        stock[0, 3, :2] = 1
        lead = first_label(stock)
        codes = np.broadcast_to(np.where(stock[:, :13], UNAVAILABLE, LOW), (len(ARMS), 1, 13, 3)).copy()
        codes[:, 0, :2, :2] = HELD
        codes[:, 0, 2, 0] = ISSUED
        codes[:, 0, 1, 2] = ISSUED
        codes[ALT, 0, 0, 0] = ISSUED
        codes[ALT, 0, 1:3, 0] = COOL
        codes[ALT, 0, 1, 2] = HELD
        codes[ALT, 0, 1, 1] = ISSUED
        codes[ALT, 0, 2, 2] = ISSUED
        events = adjudicate(stock, lead, codes)
        counts, diff = paired_counts(events, codes[BASE] == HELD)
        self.assertEqual(counts["near_issuedAnyFalse_early"], 1)
        self.assertEqual(counts["near_issuedAnyFalse_atHeldOrigin"], 0)
        self.assertEqual(counts["missed_issuedAnyFalse_atHeldOrigin"], 1)
        self.assertEqual((counts["falseNew"], counts["falseAvoided"], counts["sharedFalse"]), (1, 1, 0))
        self.assertEqual(diff.tolist(), [[2, -1, 0]])
        score = np.full(lead.shape, .32, dtype="<f4")
        early = score.copy()
        early[0, 1, 1] = .6
        checks = review_rows(np.array([4, 8, 9]), score, early, codes[[BASE, ALT]], lead)[0]
        self.assertEqual([(x[1], x[5], x[8]) for x in checks if x[0] == 7], [(8, 2, 1), (9, 3, 3)])


class ContentionTests(unittest.TestCase):
    def test_one_false_check_cannot_pair_with_two_held_skus(self):
        from packages.dataset_validation.allocation_contention import by_origin

        stock = np.zeros((1, 16, 5), dtype="u1")
        stock[0, 3, :2] = 1
        stock[0, 6, 2] = 1
        reason = np.where(stock[:, :13], UNAVAILABLE, LOW)
        reason[0, 0, 4] = ISSUED
        reason[0, 1, 3] = ISSUED
        reason[0, :2, :2] = HELD
        reason[0, 2, 0] = ISSUED
        reason[0, 4, 2] = HELD
        calendar = np.array([1, 2, 3, 3, 3] + [10]*8)
        # SKU 0 and 1 both have two deferred origins. Keep the latest only.
        # SKU 0 is eventually caught at +1. SKU 2 faced no check at its origin.
        expected = [[0, 0, 1, 1, 0, 1, 1, 0, 1, 1]]
        np.testing.assert_array_equal(by_origin(stock, reason, calendar), expected)
        stock[0, 2, 3] = 1
        reason[0, 2, 3] = UNAVAILABLE
        np.testing.assert_array_equal(by_origin(stock, reason, calendar), [[0, 1, 0, 1, 1, 0, 1, 1, 0, 0]])
        with self.assertRaises(ValueError):
            by_origin(stock, reason, calendar + 1)
        stock[0, 15, 3] = 2
        with self.assertRaises(ValueError):
            by_origin(stock, reason, calendar)

    def test_early_grant_supersedes_prior_deferral_and_last_slot_cannot_be_deferred(self):
        from packages.dataset_validation.allocation_contention import by_origin

        stock = np.zeros((1, 16, 3), dtype="u1")
        stock[0, 3, 0] = stock[0, 14, 1] = 1
        reason = np.where(stock[:, :13], UNAVAILABLE, LOW)
        reason[0, 0, 1] = ISSUED
        reason[0, 0, 0] = HELD
        reason[0, 1, 0] = ISSUED
        reason[0, 11, 1] = HELD
        # At 18h P2 is always fully open, so only 17h can be held here.
        plan = np.array([1] + [2]*11 + [10])
        np.testing.assert_array_equal(by_origin(stock, reason, plan), [[0, 0, 0, 1, 0, 0, 1, 0, 0, 0]])
        reason[0, 12, 1] = HELD
        with self.assertRaises(ValueError):
            by_origin(stock, reason, plan)


class CapacityTests(unittest.TestCase):
    def test_latest_qualified_early_origin_per_first_onset(self):
        from packages.dataset_validation.allocation_capacity import latest_origins

        stock = np.zeros((2, 16, 3), dtype=np.uint8)
        stock[0, [3, 4, 8], 0] = 1
        stock[0, [1, 3], 1] = 1
        stock[0, 15, 2] = 1
        scores = np.where(stock[:, :13] == 0, .2, -1).astype("f4")
        scores[0, 6, 0] = np.nextafter(np.float32(.2), np.float32(0))
        due, _, _ = latest_origins(stock, scores, .2)
        expected = np.zeros_like(due)
        # Both origins qualify for the first onset. Only +3 clears the
        # threshold for the second and only +3 exists for the closing onset.
        expected[0, [1, 5, 12]] = 1
        np.testing.assert_array_equal(due, expected)
        stock[1, 14, 1] = 2
        with self.assertRaises(ValueError):
            latest_origins(stock, scores, .2)

    def test_bound_matches_enumerating_subsets_across_scarce_early_slots(self):
        import itertools
        from packages.dataset_validation.allocation_capacity import ceiling

        cases = list(itertools.product(range(3), repeat=3))
        due = np.zeros((len(cases), 13), dtype=int)
        due[:, :3] = cases
        for prefix in itertools.combinations_with_replacement(range(4), 3):
            plan = np.array([*prefix, *([10]*10)])
            expected = []
            for counts in cases:
                feasible = (sum(used) for used in itertools.product(*(range(n+1) for n in counts))
                            if all(sum(used[:h+1]) <= cap for h, cap in enumerate(prefix)))
                expected.append(max(feasible))
            np.testing.assert_array_equal(ceiling(due, plan), expected)
        with self.assertRaises(ValueError):
            ceiling(due, np.array([1, 0, *([10]*11)]))


class TimingTests(unittest.TestCase):
    def test_first_only_and_timing_precedence(self):
        from packages.dataset_validation.allocation_timing import CAUSES, count_timing

        stock = np.zeros((1, 16, 2), dtype=np.uint8)
        stock[0, [1, 3], 0] = 1
        stock[0, 7, 1] = 1
        reasons = np.broadcast_to(np.where(stock[:, :13], UNAVAILABLE, LOW), (4, 1, 13, 2)).copy()
        reasons[:, 0, [0, 2], 0] = ISSUED
        reasons[:, 0, 6, 1] = ISSUED
        reasons[:, 0, 4, 1] = HELD
        # The forecast before the intervening outage cannot also reach the second one.
        result = count_timing(stock, reasons)
        self.assertTrue((result[0, :, 1+CAUSES.index('NO_WINDOW')] == 2).all())
        self.assertTrue((result[0, :, 1+CAUSES.index('DEFERRED')] == 1).all())
        reasons[:, 0, 6, 1] = EXHAUSTED
        reasons[:, 0, 5, 1] = EXHAUSTED
        result = count_timing(stock, reasons)
        self.assertTrue((result[0, :, 6+CAUSES.index('DEFERRED')] == 1).all())

    def test_same_day_false_context_and_gaps(self):
        from packages.dataset_validation.allocation_timing import TAILS, count_timing

        stock = np.zeros((1, 16, 6), dtype=np.uint8)
        stock[0, 4, 0] = stock[0, 5, 1] = stock[0, 7, 4] = 1
        stock[0, 4, 4] = 2
        stock[0, 2, 5] = 2
        reasons = np.broadcast_to(np.where(stock[:, :13], UNAVAILABLE, LOW), (4, 1, 13, 6)).copy()
        reasons[:, 0, 0, [0, 1, 2, 4, 5]] = ISSUED
        reasons[:, 0, 12, 3] = ISSUED
        result = count_timing(stock, reasons)
        # A gap within the three slots does not create a false warning. A gap
        # beyond them cannot be interpreted as continued availability.
        self.assertTrue((result[0, :, -len(TAILS):] == 1).all())


class PressureTests(unittest.TestCase):
    def test_load_counts_unique_sku_days_and_obeys_unrounded_k_boundaries(self):
        from packages.dataset_validation.allocation_pressure import prior_load
        x = np.full((21, 7, 13), -1, dtype=np.float32)
        x[:10, :, :4] = .2
        self.assertEqual(prior_load(x, .2), (280, 70, 0))
        x[10, 0, 0] = np.nextafter(np.float32(.2), np.float32(0))
        self.assertEqual(prior_load(x, .2), (280, 70, 0))
        x[10, 0, 1] = .2
        self.assertEqual(prior_load(x, .2), (281, 71, 1))
        x[:20] = .2
        self.assertEqual(prior_load(x, .2)[1:], (140, 1))
        x[20, 4, 12] = .5
        self.assertEqual(prior_load(x, .2)[1:], (141, 2))
        x[0, 0, 0] = -2
        with self.assertRaises(ValueError):
            prior_load(x, .2)

    def test_shared_store_draws_keep_denominators_when_membership_changes(self):
        from packages.dataset_validation.allocation_pressure import STORES, summarize_bins
        n = STORES
        x = np.zeros((2, n, 4, len(FIELDS)), dtype=np.int64)
        x[:, :, :, 0] = 7
        x[0, :, 2, FIELDS.index("early")] = 7
        x[1, :, 2, FIELDS.index("early")] = 21
        bins = np.zeros((2, n), dtype=int)
        bins[1, :40] = 2
        bins[1, 40:50] = 1
        draws = np.ones((2, n), dtype=int)
        draws[1, :40] = 2
        draws[1, 40:80] = 0
        summary = summarize_bins(x, bins, draws)
        group = summary["bins"]["atMostK"]
        self.assertEqual(summary["switchingStores"], 50)
        self.assertEqual(group["storeDays"], (2*n-50)*7)
        self.assertIsNone(summary["bins"]["oneToTwoK"]["ci95"])
        effects = [3 - (n + 3*(n-i))/(2*n-i) for i in (50,80)]
        self.assertEqual(summary["highMinusLow"]["ci95"]["P2-P0"]["early"],
                         np.quantile(effects, [.025, .975]).tolist())


class AdjudicationTests(unittest.TestCase):
    def scene(self, outages, actions, gaps=()):
        status = np.zeros((1, 16, 1), dtype=np.uint8)
        status[0, outages, 0] = 1
        status[0, list(gaps), 0] = 2
        trace = np.full((4, 1, 13, 1), LOW, dtype=np.uint8)
        for h, code in actions.items():
            trace[:, 0, h] = code
        events = adjudicate(status, first_label(status), trace)
        return dict(zip(FIELDS, events.daily[0, 0].tolist(), strict=True))

    def test_at_most_one_first_episode_per_issue(self):
        x = self.scene([0, 13, 15], {12: ISSUED})
        self.assertEqual([x[k] for k in ("allEpisodes", "opening", "reachable", "near", "notFirst")],
                         [3, 1, 1, 1, 1])
        self.assertEqual(self.scene([11, 12, 13, 14, 15], {8: ISSUED})["early"], 1)
        self.assertEqual(self.scene([12, 13, 15], {9: ISSUED})["noOrigin"], 1)

    def test_precedence_of_deferral_and_later_issue(self):
        for first, last, key in [(COOL, COOL, "cooldown"), (HELD, EXHAUSTED, "deferred"),
                                 (LOW, EXHAUSTED, "exhausted"), (LOW, LOW, "below")]:
            self.assertEqual(self.scene([2], {0: first, 1: last})[key], 1)
        x = self.scene([2], {0: HELD, 1: ISSUED})
        self.assertEqual((x["near"], x["deferred"], x["false"]), (1, 0, 0))
        with self.assertRaises(ValueError):
            self.scene([2], {0: ISSUED, 1: ISSUED})

    def test_missing_data_never_means_false_or_recovery(self):
        x = self.scene([2], {0: ISSUED}, gaps=[1])
        self.assertEqual((x["incompleteWork"], x["false"], x["incompleteEpisodes"]), (1, 0, 1))
        self.assertEqual(self.scene([], {})["idleDays"], 1)

    def test_prior_and_float32_ties(self):
        history = np.full((2, 7, 13), .21, dtype=np.float32)
        plans, floor, n, _ = prior_tables(history, .21)
        self.assertEqual(n, 182)
        self.assertEqual(plans[2].tolist(), plans[1].tolist())
        s = np.full((7, 13, 2), .21, dtype=np.float32)
        status = np.zeros((7, 16, 2), dtype=np.uint8)
        status[:, 1, 0] = 1
        s[:, 1, 0] = -1
        issued = independent_day(status, s, s, .21, "P1", plans, floor) % 8
        self.assertEqual(issued[0, :3].tolist(), [[ISSUED, HELD], [UNAVAILABLE, ISSUED], [ISSUED, COOL]])


@unittest.skipUnless(os.getenv("SMARTSTORE_TEST_ALLOCATION") == "1", "needs the locked d35 train forecasts")
class PublicPrefixTests(unittest.TestCase):
    def test_published_summary_uses_only_verified_past_results(self):
        from packages.dataset_validation import allocation_summary as report

        root = study_root()
        original = report.file_ref
        with patch.object(report, "file_ref", side_effect=original) as opened:
            dev = report.report_group(root, "development")
        for call in opened.call_args_list:
            self.assertIn(call.args[0].suffix, (".json", ".npz", ".csv"))
        stats = dev["P2-P0"]
        paired = dev["paired"]
        a, b = dev["policies"]["P0"], dev["policies"]["P2"]
        self.assertEqual(a["false"] - b["false"], stats["extraHits"] + stats["fewerJobs"])
        self.assertEqual(b["early"] - a["early"], stats["p2OnlyEarly"] - stats["p0OnlyEarly"]
                         + paired["nearToEarly"] - paired["earlyToNear"])
        for split in ("spend", "catalog"):
            self.assertEqual(sum(g["storeDays"] for g in stats[split].values()), 898*21)
            for k in report.KEYS:
                self.assertEqual(sum(g["delta"][k] for g in stats[split].values()), b[k]-a[k])

        def mismatch(path):
            ref = original(path)
            if path.name == "d42-counts.npz":
                ref["sha256"] = "0"*64
            return ref

        with patch.object(report, "file_ref", side_effect=mismatch):
            with self.assertRaisesRegex(ValueError, "Invalid weekly counts"):
                report.report_group(root, "development")

    def test_changed_features_abort_before_transfer(self):
        from scripts.retail_allocation import transfer_command
        from packages.retail_dashboard import allocation_transfer as lt

        # Substitute d35 so development-only CI never needs d77 or either LT split.
        root = study_root()
        source = read_locked(root / "d35.json")
        model = read_locked(root / "d35-model.json")
        with patch.object(lt, "read_fold", return_value=source), \
                patch.object(lt, "read_locked", return_value=model), \
                patch.object(lt.forecast, "input_signature", return_value="f"*64), \
                patch.object(lt, "evaluate_transfer") as score:
            with self.assertRaisesRegex(ValueError, "Wrong transfer source"):
                transfer_command(root, freeze=False)
            score.assert_not_called()

    def test_future_interventions_leave_feature_and_score_prefix_identical(self):
        root = study_root()
        from packages.retail_dashboard.retail_explanation import pack

        meta = read_fold(root, 35)
        model = read_locked(root / "d35-model.json")
        predictor = RollingPredictor(model["parameters"])
        off, keys, (values,), _ = next(batches(public_root(), include_eval=False, size=128))
        real = Panel(np.arange(off, off+len(keys)), keys, values)
        original = examples(real, 3, 35, 42)
        priors = predictor.predict(real, 28, history=True)[0]
        baseline = predictor.predict(real, 35, history=False)
        for end in (6, 12, 18):
            changed = real.select(slice(None))
            changed.values = changed.values.copy()
            for index in [(slice(None), 35, slice(end+1, 22)), (slice(None), slice(36, 42), HOURS)]:
                changed.values["stock"][index] ^= 1
                changed.values["sale"][index] += 20.
            changed.values["activity"][:, 35:] ^= 1
            after = examples(changed, 3, 35, 42)
            def prefix(rows):
                return rows[(rows["day"] == 35) & (rows["slot"] <= end-6)]
            a, b = prefix(original), prefix(after)
            self.assertTrue(np.any(a["lead"] != b["lead"]))
            for field in ["ordinal", "day", "slot", "x"]:
                np.testing.assert_array_equal(a[field], b[field])
            # Attribute only on the original above-threshold origins. Changing
            # tomorrow's sales and stock must not change any published term.
            scores = baseline[0][a["ordinal"]-off, 0, a["slot"]]
            eligible = scores >= np.float32(meta["threshold"])
            if end == 18:
                self.assertTrue(eligible.any())
            if eligible.any():
                tree = predictor.main.trees["boost_history"]

                def terms(rows):
                    features = rows["x"][eligible]
                    raw = tree.predict(features, pred_contrib=True, num_threads=2)
                    return pack(features, raw, scores[eligible])[0]

                np.testing.assert_array_equal(terms(a), terms(b))
            np.testing.assert_array_equal(priors, predictor.predict(changed, 28, history=True)[0])
            for p, q in zip(baseline, predictor.predict(changed, 35, history=False), strict=True):
                np.testing.assert_array_equal(p[:, 0, :end-5], q[:, 0, :end-5])
                self.assertTrue((p[:, 1:] != q[:, 1:]).any())


if __name__ == "__main__":
    unittest.main()
