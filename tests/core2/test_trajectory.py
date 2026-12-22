import unittest
from dataclasses import replace

from scripts.core2 import runtime
runtime.bootstrap()
from packages.core2 import trajectory as t, graph, observations, geometry


class TestTrajectory(unittest.TestCase):
    def setUp(self):
        self.scope = observations.Scope("a", "b", "c", "xy", (1, 2), 10, first_frame=40, asset="synthetic")
        self.book = observations.Ledger(self.scope)
        self.p = observations.Sample(1, 0, "o", (0., 0., 2., 3.), .9, (0., 0.), geometry.isotropic(.2), .9)

    def sequence(self, batches):
        result = []
        for tick, xs in enumerate(batches, self.scope.first_frame):
            values = [replace(self.p, local=k, detection=i, xy=(x, 0.)) for i, (k, x) in enumerate(xs)]
            data = self.book.accept(self.scope, tick, values)
            gs = [graph.fuse([o], robust=False) for o in data]
            result.append(t.anchors(self.scope, tick, gs))
        return result

    def test_crossing_with_slot_change(self):
        seq = self.sequence([[("a", -.2), ("b", .2)], [("a", 0.), ("b", 0.)],
                             [("b", -.2), ("a", .2)], [("a", .4)], [("a", .6), ("d", .9)]])
        for name, rows, _ in t.refine(seq, self.scope):
            self.assertEqual([len(r) for r in rows], [2, 2, 2, 1, 2])
            self.assertNotEqual(rows[1][0]["id"], rows[1][1]["id"])
            self.assertEqual(rows[0][0]["id"], rows[2][1]["id"])
            self.assertEqual(rows[0][1]["id"], rows[2][0]["id"])

    def test_gap_is_preserved_and_distant_track_stays_distinct(self):
        seq = self.sequence([[("a", .1)]]*5+[[]]+[[("b", .15)]]*4+[[]]+[[("b", 4.)]])
        result = {n: r for n, r, _ in t.refine(seq, self.scope)}
        self.assertNotEqual(result["adjacent"][0][0]["id"], result["adjacent"][6][0]["id"])
        symmetric = result["symmetric"]
        self.assertFalse(symmetric[5])
        self.assertEqual(symmetric[0][0]["id"], symmetric[6][0]["id"])
        self.assertNotEqual(symmetric[-1][0]["id"], symmetric[6][0]["id"])
        self.assertEqual(symmetric[0][0]["sources"], [[1, "a"]])

    def test_no_duplicates_or_missing(self):
        seq = self.sequence([[("a", .1)]])
        with self.assertRaises(ValueError):
            t.rows(seq, [], self.scope)
        with self.assertRaises(ValueError):
            t.rows(seq, [seq[0], seq[0]], self.scope)
        self.assertTrue(all(r == [[]] for _, r, _ in t.refine([[]], self.scope)))
        with self.assertRaises(ValueError):
            list(t.refine(seq, replace(self.scope, first_frame=0)))
