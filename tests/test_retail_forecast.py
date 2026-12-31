import os
import unittest
from unittest.mock import patch

import numpy as np

from packages.dataset_manifest.freshretail import DAY, batches, public_root
from packages.retail_dashboard.retail_features import (
    HORIZONS, FEATURES, Panel, examples, partitions, targets,
)
from packages.retail_dashboard.retail_metrics import (
    choose_threshold, clustered_ci, event_hits, summarize,
)


def make(values):
    return Panel(np.arange(len(values)), np.zeros((len(values), 7), dtype=int), values)


class TestForecastProtocol(unittest.TestCase):
    def test_ten_slot_release_is_cumulative_and_paired_by_store(self):
        from packages.dataset_validation.retail_pacing import paired_delta, schedule
        uniform = schedule(np.arange(13), np.full(13, .1), .2)
        self.assertEqual(uniform, [1, 2, 3, 4, 4, 5, 6, 7, 7, 8, 9, 10, 10])
        later = schedule(np.array([12]*100), np.full(100, .6), .2)
        self.assertTrue(later[-1] == 10 and later[11] < 10 and later == sorted(later))
        base = np.array([[10, 4, 2, 1], [10, 3, 2, 1]])
        self.assertFalse(paired_delta(base, base)["meetsCriterion"])
        diff = paired_delta(base + [0, 1, 1, 0], base)
        self.assertTrue(diff["meetsCriterion"])
        self.assertEqual(diff["false"]["ci95"], [-1., -1.])

    def test_margin_roundtrip_retains_sign_and_rejects_another_score(self):
        from scipy.special import expit
        from packages.retail_dashboard.retail_explanation import pack
        x = np.arange(len(FEATURES))[None, :]
        contributions = np.zeros((1, len(FEATURES)+1))
        contributions[0, [1, 2, 7, 9, -1]] = [.85, .2, -.6, .55, -1.5]
        scores = expit(contributions.sum(axis=1)).astype('float32')
        record, error = pack(x, contributions, scores)
        self.assertEqual(record[0, 3::3].tolist(), [1, 7, 9])
        self.assertLess(error, 1e-6)
        self.assertAlmostEqual(record[0, 2], .2)
        with self.assertRaisesRegex(ValueError, 'frozen score'):
            pack(x, contributions, scores + .05)

    def test_independent_capacity_prefix_and_unknown_score_guard(self):
        from packages.dataset_validation.retail_crosscheck import audit_block, rank_by_day
        ranks = rank_by_day(*map(np.array, (
            [0, 0, 1, 0, 0], [1, 1, 1, 2, 1], [0, 1, 0, 0, 0], [.3, .99, .5, .2, .3], [6, 5, 1, 3, 4])))
        self.assertEqual(ranks.tolist(), [2, 3, 1, 1, 1])
        stock = np.zeros((1, 7, 16), dtype='int8')
        risk = np.full(stock.shape, .3)
        risk[..., 13:] = -1
        stock[0, 0, 1] = 1
        with self.assertRaisesRegex(ValueError, 'Misaligned'):
            audit_block(stock, risk, .2)
        risk[0, 0, 1] = -1
        lead, issued, counts = audit_block(stock, risk, .2)
        self.assertEqual((lead[0, 0, 0], counts['reachable'], counts['afterCooldown']), (1, 1, 1))
        self.assertEqual(np.flatnonzero(issued[0, 0]).tolist(), [0, 2, 5, 8, 11])

    def test_horizon_and_censoring(self):
        m = np.zeros((1, 3, 16), dtype=np.uint8)
        m[0, 0, 4] = 1
        m[0, 1, 0] = 1
        self.assertEqual(targets(m, 3)[0, 0, :5].tolist(), [0, 3, 2, 1, 0])
        self.assertEqual(targets(m, 16)[0, :, 0].tolist(), [1, 0, -1])
        self.assertEqual(targets(m, 6)[0, 0, -1], 0)
        m[0, 1, 1] = 2
        self.assertEqual(targets(m, 16)[0, 0, 0], -1)
        self.assertEqual(targets(m, 3)[0, 1, 0], -1)

    def test_each_origin_blind_to_later_hours_and_day_totals(self):
        rng = np.random.default_rng(34)
        values = np.zeros((2, 37), dtype=DAY)
        values['sale'] = rng.integers(0, 10, size=values['sale'].shape)/10
        values['stock'] = rng.random(values['stock'].shape) < .12
        values['stock'][:, 32, :] = 0
        for h in HORIZONS:
            ref = examples(make(values), h, 32, 37)
            for slot in np.unique(ref['slot']):
                changed = values.copy()
                for field in ('stock', 'sale'):
                    changed[field][:, 32, int(slot)+7:] = 1
                    changed[field][:, 33:] = 1
                changed['activity'][:] = 1
                changed['discount'][:] = .4
                alt = examples(make(changed), h, 32, 37)
                def at(x):
                    return x['x'][(x['day'] == 32) & (x['slot'] == slot)]
                self.assertEqual(len(at(ref)), 2)
                np.testing.assert_array_equal(at(ref), at(alt))

    def test_execution_time_is_not_part_of_model_identity(self):
        from packages.retail_dashboard.retail_training import decisions
        a = {"3": {"name": "boost_history", "thresholds": {"boost_history": .2}, "refitSeconds": 3.2}}
        b = {"3": {**a["3"], "refitSeconds": 9.9}}
        self.assertEqual(decisions(a), decisions(b))
        self.assertEqual(decisions(a), decisions(decisions(a)))
        self.assertNotEqual(decisions(a), decisions({"3": {**a["3"], "name": "hour"}}))

    def test_eligibility_end_of_day_and_split(self):
        v = np.zeros((1, 18), dtype=DAY)
        v['stock'][0, 16, 6] = 1
        for h in (1, 3, 6):
            out = examples(make(v), h, 16, 17)
            self.assertEqual(list(out['slot']), list(range(1, 16-h)))
        last = examples(make(v), 16, 16, 17)
        self.assertEqual(last['lead'][0], -1)
        self.assertEqual(last['slot'][0], 15)

    def test_multiple_warnings_one_episode_and_null_precision(self):
        v = np.zeros((1, 16), dtype=DAY)
        v['stock'][0, 15, 11:] = 1
        x = examples(make(v), 3, 15, 16)
        n = len(x)
        p = np.linspace(0, 1, n).astype('float32')
        met = summarize(x, p, .5, 3, 1)
        self.assertEqual([met[k] for k in ('tp', 'warnedEvents', 'medianLeadBuckets', 'repeatedTrueSignals')], [3, 1, 3., 2])
        self.assertEqual(choose_threshold(x['lead'], p), .5)
        self.assertIsNone(summarize(x, np.zeros(n), 1., 3, 1)['precision'])
        self.assertEqual(clustered_ci(x, p, .5)['recall'], [1., 1.])

    @unittest.skipUnless(os.getenv("SMARTSTORE_TEST_PUBLIC") == "1", "Public integration opt-in")
    def test_train_only_stream_and_holdout_invariance(self):
        root = public_root()
        from packages.dataset_manifest import freshretail
        with patch.object(freshretail, "verify_file", wraps=freshretail.verify_file) as reader:
            _, keys, (v,), _ = next(batches(root, include_eval=False, size=32))
            self.assertEqual([call.args[1]['split'] for call in reader.call_args_list], ['train'])
        fit, dev = partitions(root)
        self.assertEqual(len(fit), 2048)
        self.assertGreater(len(dev), 3000)
        for horizon in HORIZONS:
            x = examples(make(v), horizon, 70, 80)
            hacked = v.copy()
            hacked['sale'][:, 80:] = 123
            hacked['stock'][:, 80:] ^= 1
            self.assertEqual(x.tobytes(), examples(make(hacked), horizon, 70, 80).tobytes())
            self.assertEqual(x['x'].shape[1], len(FEATURES))

    def test_evaluation_projection_and_multiple_starts(self):
        from packages.retail_dashboard.retail_evaluation import episode_scope, transfer
        from packages.retail_dashboard.retail_metrics import slices
        from packages.retail_dashboard.retail_models import NAMES
        v = np.zeros((2, 14), dtype=DAY)
        v["stock"][:, 13, [19, 21]] = 1
        panel = make(v)
        rows = examples(panel, 3, 13, 14)
        rows["store"] = rows["ordinal"]
        rows["sku"] = 22
        q = transfer(rows, np.zeros((len(rows), len(NAMES))), panel, 0)
        audits = slices(q, np.zeros(len(q)), .1, [[0, 22]])
        self.assertEqual(audits['storeNotInFit']['n'], 13)
        self.assertEqual(audits['skuSeenInFit']['n'], 26)
        self.assertEqual(episode_scope(v['stock'][:, 13:, 6:22], 3)['anyOrigin'], 4)
        self.assertEqual(event_hits(q, np.ones(len(q), dtype=bool), 3)['eligibleEvents'], 2)

    @unittest.skipUnless(os.getenv("SMARTSTORE_TEST_PUBLIC") == "1", "Requires fitted public models")
    def test_locked_inference_on_train_prefix_only(self):
        from packages.retail_dashboard.retail_evaluation import predict_block
        from packages.retail_dashboard.retail_training import load_locked
        from packages.retail_dashboard.retail_models import NAMES, Predictor
        from packages.retail_dashboard.retail_metrics import slices
        root = public_root()
        report, model = load_locked(root)
        _, ids, (v,), _ = next(batches(root, include_eval=False, size=30))
        # Reuse seven train days solely as an interface canary. No evaluation claims.
        panel = Panel(np.arange(30), ids, np.concatenate([v, v[:, -7:]], axis=1))
        for h in HORIZONS:
            k = str(h)
            scores, scored = predict_block(panel, h, Predictor(model['horizons'][k]),
                report['selection'][k], {n: [] for n in NAMES})
            self.assertTrue(np.isfinite(scored['p']).all())
            self.assertEqual(scores.shape, (30,7,16))
            self.assertTrue(np.all(scored['lead'] >= 0))
            if h == 3:
                self.assertGreater(slices(scored, scored['p'][:, -1], .2, model['fitKeys'])['storeSeenInFit']['n']
                                   + slices(scored, scored['p'][:, -1], .2, model['fitKeys'])['storeNotInFit']['n'], 0)

if __name__ == "__main__":
    unittest.main()
