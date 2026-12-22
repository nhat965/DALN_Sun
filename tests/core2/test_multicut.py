"""Phân hoạch với dấu, bộ tham chiếu liệt kê độc lập."""
import unittest
from dataclasses import replace
from itertools import combinations
from random import Random
from packages.core2 import geometry, multicut, observations
from packages.core2.partition import Edge


def partitions(n):
    if n == 0:
        yield ()
        return
    for part in partitions(n-1):
        yield (*part, (n-1,))
        for i in range(len(part)):
            yield (*part[:i], (*part[i], n-1), *part[i+1:])


class SignedCase(unittest.TestCase):
    def test_enumeration(self):
        rng = Random(22012)
        for n in range(8):
            for iteration in range(12):
                weights = {(i, j): rng.randint(-7, 7) for i, j in combinations(range(n), 2) if rng.random() > .2}
                edges = [Edge(i, j, v, "eligible", .2) for (i, j), v in weights.items()]
                score = lambda p: sum(weights.get(pair, -10000) for b in p for pair in combinations(b, 2))
                exact = multicut.solve(n, edges)
                greedy = multicut.solve(n, edges, limit=1)
                self.assertEqual(sorted(i for b in exact.blocks for i in b), list(range(n)))
                self.assertEqual(sorted(i for b in greedy.blocks for i in b), list(range(n)))
                self.assertEqual(exact.value, max(map(score, partitions(n))))
                self.assertEqual(score(exact.blocks), exact.value)
                self.assertEqual(score(greedy.blocks), greedy.value)
                self.assertGreaterEqual(greedy.value, 0)

    def test_negative_is_distinct_from_veto(self):
        strong = [Edge(0, 1, 5., "eligible", .2), Edge(1, 2, 6., "eligible", .2)]
        negative = Edge(0, 2, -1., "eligible", .5)
        self.assertEqual(multicut.solve(3, strong+[negative]).value, 10.)
        self.assertEqual(multicut.solve(3, strong+[replace(negative, value=-30.)]).value, 6.)
        self.assertEqual(multicut.solve(3, strong+[replace(negative, reason="conflict")]).value, 6.)
        self.assertEqual(multicut.solve(3, strong).value, 6.)

    def test_clock_restart_and_no_feedback(self):
        scope = observations.Scope("x", "y", "z", "f", (1, 2), 10, asset="synthetic")
        ledger = observations.Ledger(scope)
        belief = multicut.Evidence(scope, (1,))
        s = observations.Sample(1, 1, "L", (1, 1, 2, 3), .99, (0., 0.), geometry.isotropic(.2), 1.)
        edge = Edge(0, 1, 1., "eligible", 0.)
        values = []
        for n, raw in enumerate([2., -1., -1., 2.]):
            data = ledger.accept(scope, n, (s, replace(s, camera=2, reactivated=n == 3)))
            _, _, out = belief.step(n, data, [edge], {(0, 1): raw})
            values.append(out[0].value)
        self.assertEqual(values, [2., .5, -1., 2.])
        with self.assertRaises(ValueError):
            belief.step(4, ledger.accept(scope, 4, (s, replace(s, camera=2))),
                        [replace(edge, reason="conflict")], {(0, 1): 1.})

    def test_invalid(self):
        e = Edge(0, 1, 1., "eligible", 0.)
        for edges in ([e, e], [replace(e, value=float("inf"))], [replace(e, i=0.)]):
            with self.assertRaises(ValueError):
                multicut.solve(2, edges)
