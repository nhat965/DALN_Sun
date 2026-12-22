"""K07. Bất biến đường đi và nghiệm gán lại toàn hậu tố."""
from itertools import permutations
import random
from types import SimpleNamespace
from unittest import TestCase

from packages.core2 import intervals, lifted
from scripts.core2.intervals import immutable


def sequence(n=50):
    frames, history = [], []
    for t in range(n):
        frames.append([dict(id=str((i+int(t >= n//2)) % 2), x=.1+.01*t, y=.1*i,
                            sources=[[1, str(i)]]) for i in range(2)])
        history.append({(1, str(i)): 0 for i in range(2)})
    return frames, intervals.collect(frames, history, 15, whole=True)


class TestLifted(TestCase):
    def test_assignment_against_every_permutation(self):
        rng = random.Random(2207)
        for size in range(1, 6):
            for _ in range(8):
                points = [SimpleNamespace(tick=t, xy=(0., 0.)) for t in (0, 1) for _ in range(size)]
                scores = {(i, j): rng.randrange(8) for i in range(size) for j in range(size)}
                benchmark = max(sum(scores[i, j] for i, j in enumerate(order))
                                for order in permutations(range(size)))
                baseline = sum(scores[j, j] for j in range(size))
                _, gain = lifted.matching(scores, dict(enumerate(range(size))),
                                          {j: [j+size] for j in range(size)}, {i: i for i in range(size)},
                                          points, 15, lifted.Config())
                self.assertEqual(benchmark, baseline+gain)

    def test_schedule_does_not_accept_first_small_change(self):
        self.assertEqual(lifted.schedule([0, 1, 7, 1, 6, 0, 1], 3), {2, 6})
        self.assertEqual(lifted.schedule([2, 3, 2], 2), {0, 2})
        self.assertEqual(lifted.schedule([], 1), set())

    def test_swap_and_conservation(self):
        rows, parts = sequence()
        for reverse in (False, True):
            revised, steps, stats = lifted.refine(rows, parts, [], 15, reverse_first=reverse)
            self.assertGreater(stats["after"], stats["before"])
            self.assertEqual(stats["issued"], 2)
            self.assertEqual(stats["after"]-stats["before"], sum(v for m in steps for _, v in m["events"]))
            self.assertTrue(all(r[0]["id"] == revised[0][0]["id"] for r in revised))
            immutable(rows, revised)

    def test_ambiguous_or_duplicate_source(self):
        f = [dict(id="1", sources=[[1, "k"], [2, "k"]])]
        b = [dict(id=str(c), sources=[[c, "k"]]) for c in (1, 2)]
        self.assertEqual(lifted.align(f, b), {})
        self.assertEqual(lifted.align(b, f), {})
        self.assertEqual(lifted.align(b, list(reversed(b))), {0: "1", 1: "2"})
        with self.assertRaises(ValueError):
            lifted.align(b, [b[0], b[0]])

    def test_random_gaps_ties_permutations_and_names(self):
        rng = random.Random(96)
        for _ in range(16):
            rows = []
            for t in range(24):
                idx = list(range(4))
                rng.shuffle(idx)
                rows.append([dict(id=str(cid), x=.5*i, y=.2*t, sources=[[1, str(i)]])
                             for i, cid in enumerate(idx) if rng.random() < .75])
            starts = [{(1, str(i)): 0 for i in range(4)} for _ in rows]
            def run(items):
                a = intervals.collect(items, starts, 4, whole=True)
                result = lifted.refine(items, a, [items], 4)[0]
                immutable(items, result)
                return result
            new = [[dict(p, id="z"+str(10-int(p["id"]))) for p in f] for f in rows]
            self.assertEqual(run(rows), run(new))

    def test_empty_and_forbidden(self):
        self.assertEqual(lifted.refine([[]], [], [], 10)[0], [[]])
        a, b = (SimpleNamespace(tick=t, xy=(0., 0.)) for t in (0, 46))
        self.assertFalse(lifted.feasible(a, b, 15, lifted.Config()))
        _, gain = lifted.matching({(0, 1): 100}, {0: 0}, {1: [1]}, {}, [a, b], 15, lifted.Config())
        self.assertEqual(gain, 0)
        with self.assertRaises(ValueError):
            lifted.refine([[]], [], [[], []], 15)
