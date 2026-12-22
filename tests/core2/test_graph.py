import unittest
from dataclasses import replace
from packages.core2.graph import Graph, GraphConfig, fuse
from packages.core2.geometry import isotropic
from packages.core2.observations import Ledger, Sample, Scope


class TestGraph(unittest.TestCase):
    def setUp(self):
        self.scope = Scope("a", "s", "r", "xy", (1, 2, 3), 5, asset="synthetic")
        self.ledger, self.graph = Ledger(self.scope), Graph(self.scope)
        self.one = Sample(1, 0, "2", (10., 3., 20., 41.), .95, (0., 0.), isotropic(.12), .8)
        self.two = replace(self.one, camera=2, xy=(.2, 0.))

    def test_history_rejects_crossing(self):
        for t in range(5):
            row = self.ledger.accept(self.scope, t, [self.one, replace(self.two, xy=(2., 0.))])
            self.graph.step(t, row)
        now = self.ledger.accept(self.scope, 5, [self.one, self.two])
        groups, edges, _ = self.graph.step(5, now)
        self.assertEqual(edges[0].reason, "past_separation")
        self.assertEqual(len(groups), 2)

    def test_conflict_and_cannot_be_undone(self):
        frame = self.ledger.accept(self.scope, 0, [self.one, self.two, replace(self.one, camera=3)])
        denied = [((1, "2"), (3, "2"))]
        groups, edges, _ = self.graph.step(0, frame, cannot=denied)
        self.assertEqual(len(groups), 2)
        self.assertTrue(any(e.reason == "conflict" for e in edges))
        for g in groups:
            self.assertFalse(set(denied[0]) <= set(g.sources))

    def test_robust_center_bounds_outlier_influence(self):
        row = self.ledger.accept(self.scope, 0, [self.one, self.two,
                replace(self.two, camera=3, xy=(.6, 0.), uncertainty=isotropic(.6))])
        a, b = fuse(row, robust=False), fuse(row, robust=True)
        self.assertLess(b.xy[0], a.xy[0])
        self.assertEqual(b.sources, a.sources)
        self.assertGreater(b.covariance.det, 0.)
        with self.assertRaises(ValueError):
            fuse([row[0], row[0]], robust=True)

    def test_scope_and_camera_constraints(self):
        other = replace(self.one, detection=3, local="z")
        frame = self.ledger.accept(self.scope, 0, [self.one, other])
        groups, edges, _ = self.graph.step(0, frame)
        self.assertEqual(len(groups), 2)
        self.assertEqual(edges[0].reason, "same_camera")
        with self.assertRaises(ValueError):
            self.graph.step(0, frame)

    def test_unprojected_constraint(self):
        unknown = replace(self.one, xy=None, uncertainty=None, weight=0)
        row = self.ledger.accept(self.scope, 0, [unknown, self.two])
        condition = [(self.one.token, self.two.token)]
        with self.assertRaisesRegex(ValueError, "chưa chiếu"):
            self.graph.step(0, row, must=condition)
        groups, _, _ = self.graph.step(0, row, cannot=condition)
        self.assertEqual([g.sources for g in groups], [(self.two.token,)])

    def test_outside_projection_deferred(self):
        row = self.ledger.accept(self.scope, 0, [replace(self.one, xy=None, uncertainty=None, weight=0)])
        self.assertEqual(self.graph.step(0, row)[0], [])
        with self.assertRaises(ValueError):
            GraphConfig(radius=-.5)
