"""R05 · Lịch sử phải được xác nhận độc lập, gồm cạnh tranh cả hàng và cột."""
from dataclasses import replace
import unittest

from scripts.core2 import runtime
runtime.bootstrap()
from packages.core2 import graph, guidance, identity, observations, pipeline, geometry
from scripts.core2 import stream


class Evidence(unittest.TestCase):
    def setUp(self):
        self.scope = observations.Scope("a", "b", "c", "xy", (1, 2, 3), 10, asset="synthetic")
        self.log = observations.Ledger(self.scope, allow_embedding=True)
        self.pipe = pipeline.Pipeline(self.scope, guidance.Guidance(), lambda groups, data: [1.]*len(groups))
        self.o = observations.Sample(1, 1, "a", (0., 0., 4., 5.), .9, (0., 0.), geometry.isotropic(.18), 1.)

    def test_self_votes_bounded(self):
        groups = []
        for i in range(24):
            x = .4 if i < 3 else 0.
            frame = self.log.accept(self.scope, i, [replace(self.o, xy=(-x, 0.)),
                                                    replace(self.o, camera=2, xy=(x, 0.))])
            result = self.pipe.step(i, frame)
            groups.append(len(result.groups))
        self.assertEqual(groups[:3], [2, 2, 2])
        self.assertEqual(groups[-5:], [1]*5)

    def test_same_local_reactivation_not_penalized(self):
        for t in range(6):
            self.pipe.step(t, self.log.accept(self.scope, t, [self.o]))
        other = replace(self.o, reactivated=True, xy=(2., 0.))
        out = self.pipe.step(6, self.log.accept(self.scope, 6, [other]))
        self.assertEqual(out.decisions[0].action, "new")
        self.assertEqual(out.decisions[0].status, "tentative")

    def test_no_gallery_update_against_competing_observation(self):
        tracker = identity.Manager(self.scope, identity.IdentityConfig(gallery=True))
        pair = [replace(self.o, camera=c, embedding=(1., 0.)) for c in (1, 2)]
        for i in range(3):
            sample = pair if i == 0 else pair + [replace(self.o, camera=3, xy=(.04, 0.))]
            row = self.log.accept(self.scope, i, sample)
            gs = [graph.fuse(row[:2], robust=True)]
            if i > 0:
                gs.append(graph.fuse(row[2:], robust=True))
            if i == 1:
                d = tracker.step(i, gs)[0]
                self.assertFalse(tracker.tracks[d.gid].gallery)
                self.assertTrue(d.competitors)
                break
            tracker.step(i, gs)

    def test_support_inputs_not_confused_with_final_center(self):
        sample = [self.o, replace(self.o, camera=2, xy=(.50, 0.), uncertainty=geometry.isotropic(.5)),
                  replace(self.o, camera=3, xy=(2., 0.))]
        row = self.log.accept(self.scope, 0, sample)
        result = self.pipe.step(0, row)
        event = stream.event(result)
        self.assertNotAlmostEqual(event["support"][0]["center"][0], result.groups[0].xy[0])
        self.assertAlmostEqual(event["support"][0]["nearest"], 1.75)

    def test_benchmark_requires_control(self):
        with self.assertRaisesRegex(ValueError, "đối chứng"):
            stream.run(None, None, ["retail0-c"], ["scoped"])
