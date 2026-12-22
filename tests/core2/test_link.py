from dataclasses import replace
from math import dist
import unittest

from scripts.core2 import edge_model, fit_edges as trainer
from packages.core2 import graph, link, geometry, observations


class TestLink(unittest.TestCase):
    def setUp(self):
        self.scope = observations.Scope("a", "b", "c", "xy", (1, 2, 3), 15, asset="synthetic")
        self.p = observations.Sample(1, 1, "x", (1., 0., 5., 5.), .8, (0., 0.), geometry.isotropic(.2), 1.)

    def run_one(self, values):
        ledger = observations.Ledger(self.scope)
        data = ledger.accept(self.scope, 0, values)
        engine = link.Extract(self.scope, [800, 480])
        out, edges, _ = engine.step(0, data)
        self.assertEqual(out, graph.Graph(self.scope).step(0, data)[0])
        return data, engine, edges

    def test_fold_is_recording_disjoint(self):
        for key in edge_model.source.RECORDS:
            train = edge_model.fold(key)
            self.assertNotEqual(edge_model.recording(train), edge_model.recording(key))
            self.assertNotEqual(train, "63am-retail_3")
        with self.assertRaises(ValueError):
            edge_model.fold("novel")

    def test_relative_features(self):
        other = replace(self.p, camera=2, xy=(.3, .2))
        f1 = self.run_one([self.p, other])[1].features[0, 1]
        f2 = self.run_one([replace(other, camera=1, local="w", xy=(4.3, 1.2)),
                           replace(self.p, camera=3, local="z", xy=(4., 1.))])[1].features[0, 1]
        self.assertEqual(len(f1), len(link.SETS["rivals"]))
        self.assertLess(dist(f1, f2), 1e-10)

    def test_rejected_edge_cannot_be_reintroduced(self):
        data, engine, edges = self.run_one([self.p, replace(self.p, camera=2),
                                          replace(self.p, camera=3, xy=(2., 0.))])
        self.assertEqual(set(engine.features), {(0, 1)})
        self.assertEqual(len(link.regroup(data, edges, {(0, 1): -.5}, penalty=False)[0]), 3)
        self.assertEqual(len(link.regroup(data, edges, {(0, 1): 200.}, penalty=True)[0]), 2)

    def test_numerical_fit_and_both_classes(self):
        np = trainer.np
        features = np.zeros((10, len(link.SETS["rivals"])))
        features[:, 0] = np.arange(10.)
        y = (features[:, 0] < 5).astype(float)
        result = trainer.fit(features, y, "rivals")
        model = link.Model("rivals", result["bias"], tuple(result["slopes"]))
        self.assertGreater(model.value(features[1]), 0.)
        self.assertLess(model.value(features[8]), 0.)
        with self.assertRaises(ValueError):
            trainer.fit(features, y*0, "time")
