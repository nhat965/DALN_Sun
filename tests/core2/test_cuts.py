"""R12/K09. Khi cạnh cũ vi phạm vận tốc, cắt được nhưng không tạo cạnh vi phạm mới."""
from dataclasses import replace
from itertools import permutations
from types import SimpleNamespace
from unittest import TestCase
import random

from scripts.core2 import runtime
runtime.bootstrap()
from packages.core2 import edits, intervals, lifted


def crossing():
    rows = [[dict(id="a", x=0., y=0., sources=[[1, "x"]]),
             dict(id="b", x=.7, y=0., sources=[[1, "y"]])],
            [dict(id="a", x=.6, y=0., sources=[[1, "y"]]),
             dict(id="b", x=.1, y=0., sources=[[1, "x"]])]]
    parts = intervals.collect(rows, [{(1, "x"): 0, (1, "y"): 0}]*2, 15, whole=True)
    return rows, parts


class TestCuts(TestCase):
    def test_crossed_impossible_links(self):
        rows, whole = crossing()
        for order in (False, True):
            trial, _, score = lifted.refine(rows, whole, [], 15, reverse_first=order)
            self.assertEqual(score["after"], 0)
            self.assertEqual(edits.index(rows), edits.index(trial))
            cfg = lifted.Config(allow_cut=True)
            trial, _, score = lifted.refine(rows, whole, [], 15, reverse_first=order, cfg=cfg)
            self.assertGreater(score["after"], 0)
            delta = edits.delta(rows, trial, 15, cfg)
            self.assertEqual(len(delta["added"]), 2)
            self.assertTrue(all(not e["withinGate"] for e in delta["removed"]))
            self.assertEqual(trial[0][0]["id"], trial[1][1]["id"])

    def test_cut_can_change_predecessor_with_same_parent(self):
        old = [[dict(id="a", x=1., y=.3)] for _ in range(5)]
        new = [[dict(p, id="z" if j in (1, 3) else "a") for p in f] for j, f in enumerate(old)]
        delta = edits.delta(old, new, 15, lifted.Config())
        self.assertEqual([q["left"] for q in delta["added"]], [0, 1, 2])
        self.assertFalse(any(q["parentChanged"] for q in delta["added"]))
        old[-1][0]["x"] = new[-1][0]["x"] = 10.
        with self.assertRaises(ValueError):
            edits.delta(old, new, 15, lifted.Config())

    def test_exact_swap_with_spatial_gate(self):
        rng = random.Random(2909)
        for size in range(1, 6):
            for _ in range(20):
                cfg = lifted.Config(allow_cut=True)
                pts = [SimpleNamespace(tick=t, xy=(rng.random(), 0.))
                       for t in (0, 1) for _ in range(size)]
                cross = {(i, j): rng.randrange(1, 30) for i in range(size) for j in range(size)}
                def value(i, j):
                    ok = i == j or lifted.feasible(pts[i], pts[size+j], 15, cfg)
                    return cross[i, j] if ok else 0
                optimum = max(sum(value(i, j) for i, j in enumerate(perm))
                              for perm in permutations(range(size)))
                links = {i: i for i in range(size)}
                _, gain = lifted.matching(cross, dict(links), {i: [i+size] for i in range(size)},
                                          links, pts, 15, cfg)
                self.assertEqual(sum(cross[i, i] for i in range(size))+gain, optimum)
                self.assertEqual(sum(value(i, j) for j, i in links.items()), optimum)
