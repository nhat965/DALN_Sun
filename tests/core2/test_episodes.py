"""Phân biệt đổi mã bền, rung ID và khoảng ngắt chưa rõ."""
from unittest import TestCase

from scripts.core2 import episodes


class EpisodeTests(TestCase):
    def test_ignore_transient_and_tied_blocks(self):
        samples = {t: {"id": "X" if t in (2, 10, 11, 12, 13, 14) else "Y"} for t in range(30)}
        blocks = episodes.label_blocks(samples, 10)
        self.assertEqual([(b["start"], b["end"], b["count"]) for b in blocks], [(0, 0, 9), (2, 2, 10)])
        with self.assertRaises(ValueError):
            episodes.label_blocks(samples, 10, 10)

    def test_swap_without_source_proof(self):
        samples = {t: {"id": "X" if t < 10 else "Y", "sources": [[1, str(t//10)]]} for t in range(20)}
        segments = episodes.label_blocks(samples, 10)
        mapping = [{"Y": 2}]*10+[{"X": 2}]*10
        target = [{1: (0., 0.), 2: (.4, 0.)}]*20
        state = [{(1, "0"): 0, (1, "1"): 10}]*20
        change = episodes.describe(segments, 1, samples, mapping, target, [{}]*20, state, 10)[0]
        self.assertTrue(change["swap"] and change["close"])
        self.assertFalse(change["stableEvidence"] or change["shared"] or change["gap"])
        self.assertEqual(change["sharedCam"], 1)
