"""Các đại lượng thống kê thời gian P01."""
from collections import Counter
from unittest import TestCase
from scripts import g04_history_latency as latency


class Latency(TestCase):
    def test_schedule_includes_every_branch(self):
        self.assertEqual(Counter(latency.schedule()),dict(context=20,all_windows=20,joint=20,unanimous=3))

    def test_small_n_and_percentiles(self):
        self.assertIsNone(latency.summarize([2,1,3])["p95"])
        result = latency.summarize(list(range(20,0,-1)))
        self.assertEqual((result["p50"],result["p95"]), (10.5,19))
        for rows in [[], [0], [-1], [float("nan")]]:
            with self.assertRaises(ValueError):
                latency.summarize(rows)

    def test_actual_memory(self):
        self.assertGreater(latency.peak_bytes(),0)
