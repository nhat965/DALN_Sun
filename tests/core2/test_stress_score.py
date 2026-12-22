import unittest

from scripts.core2 import stress_score as evaluate
from packages.core2.perturb import Intervention


class TestStressScore(unittest.TestCase):
    def test_camera_vote_moves_with_original_source(self):
        source = [{(1, "t"): 1}, {(1, "t"): 2}]
        labels = [{(1, "t"): "a"}, {(1, "t"): "b"}]
        rows = [[], [(0, 1, "t", 1)]]
        rule = Intervention(camera=1, shift=1)
        self.assertEqual(evaluate.tags_on_clock(rows, labels, rule, source), [{}, {(1, "t"): "a"}])
        for invalid in ([[], [(1, 1, "t", 2)]], [[], [(0, 1, "t", 2)]], [[], rows[1]*2]):
            with self.assertRaises(ValueError):
                evaluate.tags_on_clock(invalid, labels, rule, source)

    def test_separate_gate_on_loss(self):
        keys = ("switches", "other", "missing", "known_other", "known_missing", "strictMixed", "tp", "fp", "fn")
        base = dict.fromkeys(keys, 100)
        base["idf1"] = .6
        result = evaluate.losses(dict(base, switches=80, missing=126, idf1=.51), base)
        self.assertEqual(result["warnings"], ["missing", "idf1"])
