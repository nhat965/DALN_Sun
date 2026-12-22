"""So chứng chỉ cận bằng giá với phép đếm từng nghiệm."""
from itertools import combinations
import random
from unittest import TestCase

from scripts.core2 import path_oracle, priced_paths as price
from test_path_oracle import brute


class Priced(TestCase):
    def test_exhaustive(self):
        rng = random.Random(2206)
        for n in range(7):
            for _ in range(8):
                v = [[rng.randrange(5) for _ in range(n)] for _ in range(3)]
                edges = [(i, j) for i, j in combinations(range(n), 2) if rng.random() < .45]
                target = brute(v, edges)
                for k in (0, 18):
                    result = price.solve(v, edges, budget=k)
                    self.assertLessEqual(result["lower"], target)
                    self.assertGreaterEqual(result["upper"], target)
                incoming = path_oracle.graph(n, edges)
                cert, _ = price.certificate(v, incoming, [rng.randrange(5*price.SCALE) for _ in range(n)])
                self.assertGreaterEqual(cert, target)

    def test_price_and_primal(self):
        col = price.Column
        values = [[3, 0, 4], [0, 1, 0]]
        arcs = [(0, 1), (1, 2)]
        graph = path_oracle.graph(3, arcs)
        result = price.solve(values, arcs)
        self.assertEqual((result["lower"], result["upper"]), (7, 7))
        with self.assertRaises(ValueError):
            price.certificate(values, graph, [1, -1, 1])
        for cs in ([col(0, (0, 1), 3), col(1, (1,), 1)], [col(0, (0, 2), 7)], [col(0, (0,), 10)],
                   [col(0, (0,), 3), col(0, (2,), 4)]):
            with self.assertRaises(ArithmeticError):
                price.feasible(values, graph, cs)
