"""Kiểm lịch sử synthetic độc lập với tệp dự đoán."""
from unittest import TestCase
from packages.identity import interval_history as layer, windowed_fusion


class History(TestCase):
    def test_finite_windows_equal_all_phases_even_at_both_ends(self):
        for hz in (1, 2, 5, 15, 24):
            for n in (1, 16, 45, 400):
                chunks = [row for phase in range(hz)
                          for row in windowed_fusion.chunks(n, hz, 10, 1, phase)]
                for first in {0, n//2, n-1}:
                    last = min(first+4, n-1)
                    expected = {(a, b) for a, l, r, b in chunks if r > first and l <= last}
                    actual = layer._windows(first, last, n, hz, "all_windows")
                    self.assertEqual(set(actual), expected)

    def test_half_open_count_and_dominance(self):
        self.assertEqual(layer._count([1, 2, 3, 5], 2, 5), 2)
        source = (1, "a")
        key = ("b", ((source, "a"),))
        def accept(support, mode):
            return layer._accept(key, [dict(t=3)], ({source: [0,1,2,3,4,5]},
                                 {(source, "a"): support}), 6, 2, mode)
        self.assertTrue(accept([0,1,2,4], "context"))
        self.assertTrue(accept([0,1], "prior"))
        self.assertFalse(accept([0,4,5], "prior"))
        self.assertFalse(accept([0,4,5], "all_windows"))

    def test_no_prior_cannot_be_used_as_a_vote(self):
        history = layer._history([[dict(id="a",sources=[[2, "x"]])]])
        self.assertFalse(layer._accept(("b", (((2,"x"),"a"),)), [dict(t=0)], history, 1, 3, "prior"))

    def test_modes_and_inputs(self):
        rows = [[]]
        self.assertIs(layer.refine(rows, None, None)[0], rows)
        for mode in layer.MODES:
            self.assertEqual(layer.refine(rows, [{}], 2, mode=mode), (rows, []))
        for mode in ("", "bad"):
            with self.assertRaises(ValueError):
                layer.refine(rows, [{}], 2, mode=mode)
