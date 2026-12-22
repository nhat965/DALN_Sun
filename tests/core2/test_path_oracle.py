"""So cận O05 với liệt kê độc lập tất cả cách cấp đỉnh."""
from itertools import combinations, product
import random
from unittest import TestCase
from scripts.core2.path_oracle import bounds


def brute(values, edges):
    m, n = len(values), len(values[0])
    result = 0
    for assignment in product(range(-1, m), repeat=n):
        previous, score = {}, 0
        for j, owner in enumerate(assignment):
            if owner < 0:
                continue
            if owner in previous and (previous[owner], j) not in edges:
                break
            previous[owner] = j
            score += values[owner][j]
        else:
            result = max(result, score)
    return result


class PathOracle(TestCase):
    def test_zero_cost_intermediate_and_conflict(self):
        r = bounds([[2, 0, 3], [0, 2, 0]], [(0, 1), (1, 2)])
        self.assertEqual(r["lower"], 5)
        self.assertTrue(r["exact"])
        self.assertEqual(r["relaxed"], 7)

    def test_enumerate(self):
        rng = random.Random(22122026)
        for n in range(7):
            for k in range(8):
                values = [[rng.randrange(5) for _ in range(n)] for _ in range(3)]
                edges = [(i, j) for i, j in combinations(range(n), 2) if rng.random() < .55]
                target = brute(values, edges)
                for budget in (0, 1, 256):
                    est = bounds(values, edges, budget=budget)
                    self.assertLessEqual(est["lower"], target)
                    self.assertGreaterEqual(est["upper"], target)
                    if budget == 256:
                        self.assertTrue(est["exact"])

    def test_bad_edges(self):
        for edges in ([(0, 1), (0, 1)], [(1, 0)], [(0, 2)], [(1., 1)]):
            with self.assertRaises(ValueError):
                bounds([[1, 2]], edges)
