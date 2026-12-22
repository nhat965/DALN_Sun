from dataclasses import replace
import unittest

from scripts.core2 import inspect as audit
from packages.core2 import observations, graph
from packages.core2.geometry import isotropic


class TestTrace(unittest.TestCase):
    def test_origin_order_and_gid_focus(self):
        scope = observations.Scope("a", "b", "c", "d", (1, 2), 15, first_frame=9, asset="synthetic")
        one = observations.Sample(1, 0, "1", (0., 0., 1., 1.), .90, (0., 0.), isotropic(.15), 1.)
        data = observations.Ledger(scope).accept(scope, 9, [replace(one, camera=2), one])
        groups, edges, _ = graph.Graph(scope).step(9, data)
        g, = groups
        events = [dict(**g.point(), id="n")]
        raw = [g.point()]
        base = (9, raw, data, [[*g.xy, g.sources, .3]], events, edges, {}, [], {(0, 0): {"t": 0}}, 0)
        self.assertIsNone(audit.describe(*base, "other"))
        record = audit.describe(*base, "n")
        self.assertEqual(record["nodes"][0]["camera"], 1)
        self.assertTrue(record["edges"][0]["selected"])
        self.assertEqual(record["focus"], [0])
        self.assertEqual(record["groups"][0]["duel"], {"t": 0})
        self.assertEqual(record["nodes"][1]["id"], [9, 2, 0])
        self.assertEqual(record["nodes"][0]["tracklet"], (1, "1", 9))
