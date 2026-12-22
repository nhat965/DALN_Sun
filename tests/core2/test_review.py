"""R04 · Hồi quy từ các trường hợp tối thiểu của người kiểm tra độc lập."""
from dataclasses import replace
import unittest

from scripts.core2 import runtime
runtime.bootstrap()
from packages.core2 import graph, identity, offline, tracklets
from packages.core2.geometry import isotropic
from packages.core2.observations import Ledger, Sample, Scope
from scripts.core2 import manager, counterfactual


class Review(unittest.TestCase):
    def setUp(self):
        self.scope = Scope("a", "b", "cal", "xy", (1, 2), 5, asset="synthetic")
        self.ledger = Ledger(self.scope, allow_embedding=True)
        self.a = Sample(1, 4, "a", (0., 0., 10., 10.), .9, (0., 0.), isotropic(.18), 1.)
        self.b = replace(self.a, camera=2, local="b", xy=(.65, 0.), uncertainty=isotropic(.26), weight=.8)

    def test_causal_parent_required(self):
        modes = manager.config("abc", ["buffer", "witness", "rival", "joint"])["modes"]
        for delayed in ("buffer", "witness", "rival"):
            for arm in ("raw", "causal"):
                self.assertFalse(modes[delayed+"_"+arm]["online"])
        self.assertTrue(modes["joint_causal"]["online"])
        self.assertFalse(modes["joint_stitch"]["online"])
        with self.assertRaises(ValueError):
            manager.config("abc", ["unknown"])

    def test_dag_index_validation(self):
        for n, arc in ((2, (.1, .9, 1.)), (2, (False, 1, .2)), (0, (0, 1, .2))):
            with self.assertRaises(ValueError):
                offline.path_cover(n, [arc])

    def test_collision_detection_and_future(self):
        a, = self.ledger.accept(self.scope, 0, [self.a])
        alias = replace(a, sample=replace(a.sample, local="other"))
        tracker = identity.Manager(self.scope)
        with self.assertRaises(ValueError):
            tracker.step(0, [graph.fuse([o], robust=False) for o in (a, alias)])
        self.assertEqual(tracker.frame, 0)
        self.assertFalse(tracker.tracks)
        g = tracklets.WindowGraph(self.scope, tracklets.WindowConfig())
        for other in (alias, replace(a, sample=replace(a.sample, detection=5))):
            with self.assertRaises(ValueError):
                g.step_window(0, [a], [[replace(o, frame=1) for o in (a, other)]])
        self.assertEqual(g.next_frame, 0)

    def test_robust_weight_reconstruction(self):
        frame = self.ledger.accept(self.scope, 0, [self.a, self.b])
        expected = graph.fuse(frame, robust=True)
        evidence = [[*expected.xy, expected.sources, .01]]
        plain = manager.restore(frame, evidence)
        revised = manager.restore(frame, evidence, robust=True)
        self.assertGreater(plain[0].spread, .35)
        self.assertLess(expected.spread, .35)
        self.assertEqual(revised, [expected])
        with self.assertRaises(ValueError):
            manager.restore(frame, [[0., 0., expected.sources, .01]], robust=True)

    def test_uncertain_must_not_confirm_itself(self):
        m = identity.Manager(self.scope, identity.IdentityConfig(gallery=True))
        f = self.ledger.accept(self.scope, 0, [self.a, replace(self.a, detection=8, local="d")])
        m.step(0, [graph.fuse([a], robust=False) for a in f])
        c = replace(self.a, local="z", embedding=(1., 0.))
        for t in range(1, 7):
            row = self.ledger.accept(self.scope, t, [c, replace(c, camera=2)])
            d, = m.step(t, [graph.fuse(row, robust=False)])
            if t == 1:
                self.assertEqual(d.status, "uncertain")
            self.assertFalse(m.tracks[d.gid].gallery)

    def test_crossover_preserves_decision_being_tested(self):
        base = [[1., 2., [[1, "x"]], -.1], [0., 1., [[2, "y"]], .2]]
        other = [[2., 2., [[1, "x"]], .4], [4., 1., [[2, "z"]], .3]]
        self.assertEqual(counterfactual.transfer(base, other, "membership"), [base[0], other[1]])
        self.assertEqual(counterfactual.transfer(base, other, "support")[0], [1., 2., [[1, "x"]], .4])
        self.assertEqual(counterfactual.transfer(base, other, "center")[0], [2., 2., [[1, "x"]], -.1])
        self.assertEqual(counterfactual.accepted(base), [dict(x=0., y=1., sources=[[2, "y"]])])
