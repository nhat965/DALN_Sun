"""Đối chiếu lời giải trên đồ thị nhỏ bằng liệt kê mọi phân hoạch."""
import random
from itertools import combinations
import unittest

from packages.core2.partition import Edge, solve


def all_partitions(n):
    if not n:
        yield ()
        return
    for parts in all_partitions(n-1):
        yield (*parts, (n-1,))
        for j in range(len(parts)):
            yield (*parts[:j], (*parts[j], n-1), *parts[j+1:])


def arc(i, j, reward):
    return Edge(i, j, reward, "eligible", .1)


class PartitionTest(unittest.TestCase):
    def test_oracle_enumeration(self):
        rng = random.Random(391)
        for n in range(1, 8):
            for _ in range(10):
                scores = {(i, j): rng.randint(1, 99) for i, j in combinations(range(n), 2) if rng.random()<.6}
                graph = [arc(i, j, val) for (i, j), val in scores.items()]
                best = max(sum(scores.get(pair, -10_000) for g in p for pair in combinations(g, 2))
                           for p in all_partitions(n))
                s = solve(n, graph)
                self.assertEqual(s.value, best)
                self.assertEqual(sorted(i for b in s.blocks for i in b), list(range(n)))
                self.assertEqual(s, solve(n, reversed(graph)))

    def test_transitive_closure_is_not_enough(self):
        edges = [arc(0, 1, 1), arc(1, 2, 2), Edge(0, 2, 0., "conflict", .1)]
        for limit in (1, 10):
            s = solve(3, edges, limit=limit)
            self.assertEqual(s.blocks, ((0,), (1, 2)))
            self.assertEqual(s.fallback, int(limit < 3))
        self.assertEqual(solve(3, edges, must=[(0, 1)]).blocks, ((0, 1), (2,)))
        with self.assertRaises(ValueError):
            solve(3, edges, must=[(0, 1), (1, 2)])

    def test_coupled_choices(self):
        edges = [arc(0, 1, .9), arc(0, 2, .8), arc(1, 3, .8)]
        self.assertEqual(solve(4, edges).blocks, ((0, 2), (1, 3)))
        self.assertLess(solve(4, edges, limit=2).value, solve(4, edges).value)
        with self.assertRaises(ValueError):
            solve(4, edges + [arc(1, 3, .2)])

    def test_must_does_not_overrule_conflict(self):
        edges = [arc(0, 1, .1), arc(0, 2, .1), arc(1, 2, .2), arc(1, 3, .9)]
        self.assertEqual(solve(4, edges, must=[(0, 1)]).blocks, ((0, 1, 2), (3,)))
