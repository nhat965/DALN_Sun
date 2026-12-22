"""Kiểm mô hình luồng trên đồ thị nhỏ và nhánh cắt theo cận."""
from itertools import combinations
import random
from unittest import TestCase

from scripts.core2 import oracle_flow as flow
from test_path_oracle import brute


class FlowTests(TestCase):
    def test_enumeration(self):
        rng = random.Random(2207)
        for n in range(1, 7):
            for _ in range(10):
                v = [[rng.randrange(6) for _ in range(n)] for _ in range(3)]
                edges = [(i, j) for i, j in combinations(range(n), 2) if rng.random() < .5]
                optimum = brute(v, edges)
                for lo in (0, max(0, optimum-1), optimum):
                    result = flow.solve(v, edges, lower=lo)
                    self.assertLessEqual(result["lower"], optimum)
                    self.assertGreaterEqual(result["upper"], optimum)
                    if result.get("fullCertificate") is not None:
                        self.assertGreaterEqual(result["fullCertificate"], optimum)

    def test_flow_cannot_use_intermediate_for_free(self):
        arc = [(0, 1), (1, 2)]
        result = flow.solve([[2, 0, 3], [0, 2, 0]], arc)
        self.assertEqual(result["lower"], 5)
        self.assertTrue(result["exact"])
        with self.assertRaises(ValueError):
            flow.solve([[1, 2, 3]], arc, lower=7)
