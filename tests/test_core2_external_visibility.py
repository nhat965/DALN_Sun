"""Mẫu giả lập cho các lớp góc nhìn, không ghép thành nhãn mới."""
from unittest import TestCase

from scripts.core2 import transfer_visibility as vis
from scripts.core2 import transfer_handover as hand


class VisibilityEvidence(TestCase):
    def test_no_bridge_through_missing_frame(self):
        gt = [[{"id": "a"}], [], [{"id": "a"}]]
        frames = [{1: {"a": None}}, {}, {1: {"a": None}}]
        self.assertFalse(list(vis.intervals(gt, frames, frames, frames)))
        self.assertEqual(vis.state(set(), set()), "none")
        self.assertEqual(vis.state({1}, set()), "single")
        self.assertEqual(vis.state({1}, {2}), "disjoint")
        self.assertEqual(vis.state({1, 2}, {2, 3}), "shared")

    def test_disjoint_only_after_projection(self):
        gt = [[{"id": "a"}]]*2
        x, y = (1, "q"), (2, "q")
        ref = [{1: {"a": ()}, 2: {"a": ()}}]*2
        before = [{1: {"a": x}, 2: {"a": y}}]*2
        after = [{1: {"a": (x, True)}, 2: {}}, {1: {}, 2: {"a": (y, True)}}]
        hits = vis.count_view(ref, before, after, [{x}, {y}])
        self.assertTrue(all(row["lost"] == row["lostExcluded"] == 1 for row in hits))
        interval = list(vis.intervals(gt, ref, before, after))
        self.assertEqual(interval, [(("a", 1), ("shared", "shared", "disjoint"), False)])
        _, codes = hand.outcomes(after, [{x: 0}, {y: 1}], [{x: 5}, {y: 5}])
        row, = vis.stats(interval, codes, "test")
        self.assertEqual((row["consistent"], row["stableConsistent"], row["unscored"]), (1, 1, 0))
        self.assertRaises(ValueError, vis.stats, [], codes, "test")

    def test_rematching_is_not_monotonic(self):
        labels = [{1: {"a": (), "b": ()}}]
        x, y = (1, "1"), (1, "2")
        before = [{1: {"a": x}}]
        after = [{1: {"b": (x, True)}}]
        r, = vis.count_view(labels, before, after, [{x}])
        self.assertEqual((r["added"], r["lost"], r["lostExcluded"]), (1, 1, 0))
        after[0][1] = {"a": (y, True)}
        r, = vis.count_view(labels, before, after, [{y}])
        self.assertEqual(r["changed"], 1)
        self.assertRaises(ValueError, vis.count_view, labels, before, after, [{x}])

    def test_no_label_is_not_no_detection(self):
        gt = [[{"id": "p"}]]*2
        ref = [{1: {}}, {1: {"p": ()}}]
        missing = [{1: {}}]*2
        items = list(vis.intervals(gt, ref, missing, missing))
        r, = vis.stats(items, {}, "test")
        self.assertEqual((r["annotated"], r["local"], r["unscored"]), ("single", "none", 1))
        self.assertEqual(sum(r[k] for k in hand.STATES), 0)
        self.assertRaises(ValueError, list, vis.intervals(gt, missing, ref, ref))
        self.assertRaises(ValueError, vis.actors, {1: {"ghost": ()}}, {"p"})

    def test_cross_check_with_previous_stage(self):
        cameras = [dict(camera=c, local=2, projected=1, reference=4) for c in range(1, 8)]
        local = {"cameras": {str(c): {"tp": 2} for c in range(1, 8)}}
        duel = {"cameras": {str(c): {"tp": 1, "reference": 4} for c in range(1, 8)}}
        truth = [[{"id": "a"}]]*2
        x, y = (1, "a"), (2, "b")
        hits = [{1: {"a": (x, True)}}, {2: {"a": (y, False)}}]
        starts = [{x: 0}, {y: 1}]
        owners = {arm: [{x: 1}, {y: 2}] for arm in hand.ARMS}
        _, transitions = hand.measure(hits, starts, owners)
        items = list(vis.intervals(truth, hits, hits, hits))
        rows = [row for arm, m in owners.items() for row in vis.stats(items, hand.outcomes(hits, starts, m)[1], arm)]
        vis.validate(rows, cameras, transitions, {"duel": duel, "local_all": local})
        rows[0]["disconnected"] += 1
        self.assertRaises(ValueError, vis.validate, rows, cameras, transitions, {"duel": duel, "local_all": local})
