"""Kiểm ràng buộc đoạn và bảo toàn điểm trước K05."""
import unittest
from packages.core2 import intervals as it
from scripts.core2.intervals import immutable


def examples(n=40):
    rows, starts = [], []
    for t in range(n):
        gid = "a" if t < 20 else "b"
        row = [dict(id=gid, x=.04*t, y=0., sources=[[1, "a"]])]
        if 15 <= t <= 25:
            row.append(dict(id="c", x=2.-.04*t, y=1., sources=[[1, "b"]]))
        starts.append({(1, "a"): 0, (1, "b"): 15})
        rows.append(row)
    return rows, starts


class IntervalsCase(unittest.TestCase):
    def test_immutable_and_overlap(self):
        samples, starts = examples()
        for mode in ("seconds", "stable", "whole"):
            rows, edits, stats = it.refine(samples, starts, 10, mode)
            immutable(samples, rows)
            self.assertEqual(len(edits), 1)
            self.assertEqual(rows[0][0]["id"], rows[-1][0]["id"])
            self.assertEqual(stats["new"], 2)
            self.assertNotEqual(rows[20][0]["id"], rows[20][1]["id"])

    def test_no_irreversible_edit_on_crossing(self):
        samples, starts = examples()
        parts = it.collect(samples, starts, 10, whole=True)
        with self.assertRaises(ValueError):
            it.apply(samples, parts, [0, 1, 2], {1: 0})

    def test_no_source_is_unknown(self):
        samples, starts = examples()
        starts[1].clear()
        with self.assertRaises(ValueError):
            it.refine(samples, starts, 10, "seconds")

    def test_distant_pair_kept_separate(self):
        samples, starts = examples()
        for row in samples[20:]:
            row[0]["x"] += 4.
        for mode in ("seconds", "stable", "whole"):
            rows, edits, _ = it.refine(samples, starts, 10, mode)
            self.assertFalse(edits)
            self.assertNotEqual(rows[0][0]["id"], rows[-1][0]["id"])

    def test_no_samples_or_only_weak(self):
        rows, edits, _ = it.refine([[], []], [{}, {}], 10, "stable")
        self.assertEqual((rows, edits), ([[], []], []))
        samples, starts = examples(3)
        result, _, count = it.refine(samples, starts, 10, "stable")
        immutable(samples, result)
        self.assertEqual(count["new"], 1)

    def test_change_one_coordinate_is_an_error(self):
        samples, _ = examples(1)
        with self.assertRaises(ValueError):
            immutable(samples, [[{**samples[0][0], "x": .1}]])
