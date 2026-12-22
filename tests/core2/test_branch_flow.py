"""Vét cạn và kiểm cơ chế chia xung đột của luồng nguyên."""
from itertools import combinations
import random
from unittest import TestCase

from scripts.core2 import branch_flow as branch
from test_path_oracle import brute


class BranchTests(TestCase):
    def test_feasible_certificate(self):
        rng = random.Random(2208)
        for _ in range(40):
            edges = [(i, j) for i, j in combinations(range(6), 2) if rng.random() < .45]
            weights = [[rng.randrange(4) for _ in range(6)] for _ in range(3)]
            target = brute(weights, edges)
            for budget in (0, 20):
                result = branch.solve(weights, edges, 0, branch.dag.bounds(weights, edges, budget=0)['upper'], budget=budget)
                self.assertLessEqual(result["lower"], target)
                self.assertGreaterEqual(result["upper"], target)
                if budget:
                    self.assertTrue(result["exact"])

    def test_disjoint_cases(self):
        arcs = [(0, -1, 1), (0, 0, 1), (1, 0, 1)]
        v = [[1, 4], [1, 2]]
        self.assertEqual(branch.conflict(arcs, [.2, .3, .5], v), ((0, 1), (1, 1)))
        self.assertIsNone(branch.conflict(arcs, [.2, .3, 0], v))
        layers = branch.restrict(v, [[], [0]], 0, {(1, 0)})
        self.assertIn(0, layers[1][1])
        self.assertFalse(layers[1][0][1])
