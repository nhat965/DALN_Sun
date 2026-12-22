"""D07. Phân biệt đúng ở biên với đúng tại các mốc sau đó."""
from unittest import TestCase

from scripts.core2 import followup


def sample(names, refs):
    return [[{"id": g}] if g else [] for g in names], [{0: a} if a else {} for a in refs]


class TestFollowup(TestCase):
    def test_preserved_error_then_new_bridge(self):
        rows, hits = sample("aaaa", "xyyy")
        old = sample("aabb", "")[0]
        truth = [[{"id": r} for r in "xy"] for _ in rows]
        counts, events = followup.direct(rows, old, hits, truth, 3)
        self.assertEqual(counts["P01"]["kept_noBridge"], 1)
        self.assertEqual(counts["P01"]["new_same"], 2)
        self.assertNotIn("lastBridgeAtFirstWrong", events[0]["counts"])
        self.assertEqual(events[0]["counts"]["firstWrong"], 1)
        self.assertEqual(followup.all_windows(rows, old, hits, truth, 3)[0]["new_same"], 2)

    def test_correct_ends_and_wrong_continuation(self):
        rows, hits = sample("aa.aaa", "xx.xyy")
        rows[2], hits[2] = [], {}
        old = sample("aa.bbb", "")[0]
        old[2] = []
        truth = [[{"id": r} for r in "xy"] for _ in rows]
        truth[4] = [dict(id="y")]
        counts, events = followup.direct(rows, old, hits, truth, 5)
        self.assertEqual([counts["P01"][k] for k in ("unknown", "missing", "other", "known_other")],
                         [1, 1, 2, 1])
        self.assertEqual(events[0]["counts"]["lastBridgeAtFirstWrong"], 3)
        self.assertEqual(followup.all_windows(rows, old, hits, truth, 5)[0]["new_same"], 1)
        self.assertEqual(followup.all_windows(rows, old, hits, truth, 2)[1]["kept_noBridge"], 1)
        self.assertEqual(followup.all_windows(rows, old, hits, truth, 2)[1]["new_same"], 0)

    def test_invalid_horizon_or_size(self):
        for func in (followup.direct, followup.all_windows):
            with self.assertRaises(ValueError):
                func([[]], [[]], [{}], [[]], 1)
            with self.assertRaises(ValueError):
                func([[], []], [[], []], [{}, {}], [[]], 1)
