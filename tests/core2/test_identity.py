from dataclasses import replace
import unittest

from scripts.core2 import runtime
runtime.bootstrap()
from packages.core2 import identity as mgr, graph, offline
from packages.core2.observations import Scope, Ledger, Sample
from packages.core2.geometry import isotropic


def point(gid, x, c=1):
    return dict(id=gid, sources=[[c, "source"]], x=float(x), y=0.)


class Identity(unittest.TestCase):
    def setUp(self):
        self.scope = Scope("shop", "s", "v", "xy", (1, 2), 5, asset="synthetic")
        self.ledger = Ledger(self.scope)
        self.m = mgr.Manager(self.scope)

    def group(self, data):
        samples = [Sample(c, idx, z, (0., 0., 12., 12.), .9, (x, .3), isotropic(.16), .8)
                   for idx, (c, z, x) in enumerate(data)]
        frame = self.ledger.accept(self.scope, self.ledger.next_frame, samples)
        return [graph.fuse([o], robust=False) for o in frame]

    def test_causal_order_and_invalid_session(self):
        groups = self.group([(1, "1", 0.)])
        with self.assertRaises(ValueError):
            self.m.step(1, groups)
        with self.assertRaises(ValueError):
            self.m.step(0, groups*2)
        with self.assertRaises(ValueError):
            mgr.Manager(replace(self.scope, store="b")).step(0, groups)
        first, = self.m.step(0, groups)
        for t in range(1, 10):
            self.m.step(t, self.group([(1, "1", .1*t)]))
        self.assertEqual((first.action, first.filtered), ("new", (0., .3)))

    def test_dormant_requires_witness_and_distance(self):
        d, = self.m.step(0, self.group([(1, "1", 0.)]))
        for i in range(1, 7):
            self.m.step(i, self.group([]))
            self.assertEqual(self.m.tracks[d.gid].status, "lost" if i<=5 else "dormant")
        a, b = self.m.step(7, self.group([(2, "1", 0.), (1, "1", 10.)]))
        self.assertNotIn(d.gid, (a.gid, b.gid))
        c, = self.m.step(8, self.group([(1, "1", .2)]))
        self.assertEqual(c.gid, d.gid)
        self.assertEqual(c.action, "reappeared")
        for i in range(9, 60):
            self.m.step(i, self.group([]))
        self.assertFalse(self.m.tracks)

    def test_ambiguity_recorded_one_to_one(self):
        self.m.step(0, self.group([(1, "a", 0.), (1, "b", .01)]))
        x, y = self.m.step(1, self.group([(2, "p", .005), (2, "q", .005)]))
        self.assertNotEqual(x.gid, y.gid)
        self.assertTrue(x.alternatives)
        self.assertEqual(x.status, "uncertain")
        self.assertEqual(len(self.m.tracks[x.gid].gallery), 0)

    def test_gallery_refuses_spread(self):
        m = mgr.Manager(self.scope, mgr.IdentityConfig(gallery=True))
        ledger = Ledger(self.scope, allow_embedding=True)
        s = Sample(1, 1, "a", (0., 0., 10., 10.), .9, (0., 0.), isotropic(.2), 1., embedding=(.3, .4))
        for i, x in enumerate((.1, .1, .9)):
            frame = ledger.accept(self.scope, i, [s, replace(s, camera=2, xy=(x, 0.))])
            out, = m.step(i, [graph.fuse(frame, robust=False)])
            self.assertEqual(len(m.tracks[out.gid].gallery), (0, 2, 2)[i])


class Offline(unittest.TestCase):
    def test_path_cover_competing(self):
        pred = offline.path_cover(4, [(0, 2, .8), (1, 2, 1.), (1, 3, .9)])
        self.assertEqual(pred, {2: 0, 3: 1})
        with self.assertRaises(ValueError):
            offline.path_cover(2, [(1, 0, .2)])

    def test_smoothing_gap_and_stitch(self):
        rows = [[point("a", .1)]]*4 + [[]] + [[point("b", .2)]]*4
        stitched, changes = offline.stitch(rows, 10)
        self.assertEqual(len(changes), 1)
        self.assertEqual(stitched[5][0]["id"], "a")
        self.assertEqual(stitched[4], [])
        result = offline.smooth(stitched, 10)
        self.assertAlmostEqual(result[3][0]["x"], .1)
        self.assertAlmostEqual(result[5][0]["x"], .2)
        self.assertEqual(rows[5][0]["id"], "b")

    def test_overlap_not_joined(self):
        rows = [[point("a", .1), point("b", .1, 2)]]*8
        self.assertEqual(offline.stitch(rows, 10), (rows, []))
