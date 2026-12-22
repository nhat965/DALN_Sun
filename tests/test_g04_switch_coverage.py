"""D13 · Dữ liệu synthetic, không nạp ảnh."""
import unittest

from scripts.g04_switch_coverage import strict_links, summarize


class TestCoverage(unittest.TestCase):
    def test_support(self):
        row = [("a",), ("b",), ("c",)]
        data = dict(both=[[0, 0], [1, 1], [2, 2]], support=[3, 4, 24])
        self.assertEqual(strict_links(data, 2, row, [*row[:2], ("d",)]), {(2, "b")})
        self.assertEqual(strict_links(data, 2, row, row), {(2, "b"), (2, "c")})

    def test_empty(self):
        self.assertEqual(strict_links(dict(both=[], support=[]), 1, [], []), set())
        self.assertEqual(summarize([], 5), {})

    def test_order(self):
        events = [(i, dict(total=1, otherMatch=True, check=i)) for i in range(6)]
        self.assertEqual(summarize(events, 5), summarize(events[::-1], 5))
        self.assertEqual(summarize(events, 5)["check"], 5)
        self.assertEqual(summarize(events, 0)["total"], 6)
