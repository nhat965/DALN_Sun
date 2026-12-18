"""Synthetic independent checks of the small-component IGA objective."""
from dataclasses import FrozenInstanceError
from itertools import combinations
import random
import unittest

from packages.iga.solver import Hypothesis as H, Result, margin, solve


class SolverTest(unittest.TestCase):
    def test_pathwide_conflict_and_repeated_observation(self):
        paths = [H("abc", ("a", "b", "c"), -8), H("ab", ("a", "b"), 1),
                 H("bc", ("b", "c"), 2), H("dup", ("a", "a"), -99)]
        p = dict.fromkeys("abc", 5)
        self.assertEqual(solve(paths, p, cannot=[("c", "a")]),
                         Result(("ab",), ("c",), 6., True))

    def test_exact_assignment_outperforms_greedy_and_respects_anchor(self):
        paths = [H("ab", ("a", "b"), 1), H("ac", ("a", "c"), 2, anchor="x"),
                 H("bd", ("b", "d"), 2, anchor="y"), H("solo", ("e",), 1, anchor="x")]
        p = dict.fromkeys("abcde", 5)
        self.assertEqual(solve(paths, p), Result(("ac", "bd"), ("e",), 9., True))
        self.assertEqual(solve(paths, p, exclusions=[("bd", "ac")]),
                         Result(("ab", "solo"), ("c", "d"), 12., True))

    def test_margin_removes_all_paths_preserves_constraints(self):
        link = ("u", "v")
        paths = [H("one", ("a", "b"), 1, (link,)), H("two", ("a", "b"), 2, (link,)),
                 H("a", ("a",), 2), H("b", ("b",), 2)]
        p = dict.fromkeys("ab", 6)
        kwargs = dict(exclusions=[("one", "two"), ("a", "b")])
        best = solve(paths, p, **kwargs)
        self.assertEqual(margin(iter(paths), p, best, link, **kwargs), 7.)
        self.assertIsNone(margin(paths, p, best, ("v", "u"), **kwargs))
        self.assertIsNone(margin(paths, p, best, link, timeout_s=0, **kwargs))
        timeout = solve(paths, p, timeout_s=0)
        self.assertEqual(timeout, Result((), ("a", "b"), 12., False))
        self.assertIsNone(margin(paths, p, timeout, link))

    def test_tie_order_and_no_link(self):
        link = ("a", "b")
        paths = [H("first", link, 1, (link,)), H("other", link, 1)]
        p = dict.fromkeys(link, 3)
        best = solve(paths, p)
        self.assertEqual(best, solve(reversed(paths), dict(reversed(list(p.items())))))
        self.assertEqual(margin(paths, p, best, link), 0.)
        self.assertEqual(margin(paths[:1], p, best, link), 5.)
        self.assertEqual(solve([], {}), Result((), (), 0., True))
        with self.assertRaises(FrozenInstanceError):
            best.cost = 0

    def test_reject_invalid_inputs(self):
        h = H("x", ("a",), 0)
        for rows, p, options in [([h, h], {"a": 1}, {}), ([h], {}, {}),
                                 ([h], {"a": float("nan")}, {}),
                                 ([H("x", (), 0)], {}, {}),
                                 ([h], {"a": 1}, {"cannot": [("a", "bad")]}),
                                 ([h], {"a": 1}, {"exclusions": [("x", "bad")]})]:
            with self.assertRaises(ValueError):
                solve(rows, p, **options)

    def test_against_exhaustive_subsets(self):
        rng = random.Random(431)
        for _ in range(60):
            p = {o: rng.randint(1, 7) for o in "abcdef"}
            paths = [H(str(i), tuple(rng.sample(list(p), rng.randint(1, 3))),
                       rng.randint(-2, 8), anchor=rng.choice([None, "x", "y"])) for i in range(8)]
            best = sum(p.values())
            for n in range(1, len(paths)+1):
                for subset in combinations(paths, n):
                    obs = [o for h in subset for o in h.obs]
                    anchors = [h.anchor for h in subset if h.anchor is not None]
                    if len(obs) != len(set(obs)) or len(anchors) != len(set(anchors)):
                        continue
                    if any({"a", "b"}.issubset(h.obs) for h in subset):
                        continue
                    if {"0", "1"}.issubset(h.key for h in subset):
                        continue
                    cost = sum(h.cost for h in subset) + sum(p[o] for o in p if o not in obs)
                    best = min(best, cost)
            actual = solve(paths, p, cannot=[("a", "b")], exclusions=[("0", "1")])
            self.assertTrue(actual.optimal)
            self.assertEqual(actual.cost, best)
