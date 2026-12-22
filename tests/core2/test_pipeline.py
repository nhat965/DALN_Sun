"""Ca giao cắt, đồng hồ, ngân sách phiếu và tái sử dụng mã synthetic."""
from dataclasses import replace
import unittest
from packages.core2 import guidance, observations, pipeline, geometry


def present(groups, data):
    return [1.] * len(groups)


class StreamCase(unittest.TestCase):
    def setUp(self):
        self.scope = observations.Scope("a", "b", "c", "xy", (1, 2, 3), 10, asset="synthetic")
        self.log = observations.Ledger(self.scope)
        self.model = pipeline.Pipeline(self.scope, guidance.Guidance(), present)
        self.p = observations.Sample(1, 0, "1", (0., 0., 10., 10.), .9, (0., 0.), geometry.isotropic(.2), 1.)

    def cross(self, t, d):
        samples = [replace(self.p, camera=c, xy=(center, .1)) for c, center in ((1, 0.), (2, d))]
        return self.model.step(t, self.log.accept(self.scope, t, samples))

    def test_distinct_owners_prevent_direct_merge(self):
        for t in range(8):
            result = self.cross(t, 1.2-.11*t)
        self.assertEqual(len(result.decisions), 2)
        self.assertEqual(result.edges[0].reason, "track_conflict")
        self.assertEqual(len({d.gid for d in result.decisions}), 2)

    def test_same_camera_votes_are_exclusive(self):
        for t in range(4):
            self.cross(t, .1)
        row = self.log.accept(self.scope, 4, [self.p, replace(self.p, local="2", detection=1, xy=(.08, 0.))])
        result = self.model.step(4, row)
        self.assertLessEqual(len(result.hints), 1)
        self.assertEqual(len(result.points()), 2)

    def test_reused_local_after_gap_is_not_proof(self):
        first = self.cross(0, .12).decisions[0].gid
        for t in range(1, 9):
            self.model.step(t, self.log.accept(self.scope, t, []))
        end = self.model.step(9, self.log.accept(self.scope, 9, [replace(self.p, reactivated=True)]))
        self.assertNotEqual(end.decisions[0].gid, first)

    def test_reason_for_every_source(self):
        row = self.log.accept(self.scope, 0, [self.p, replace(self.p, camera=2, xy=None,
                                                              uncertainty=None, weight=0.)])
        self.model.support = lambda groups, data: [-.01]
        r = self.model.step(0, row)
        self.assertEqual([k for _, k in r.deferred], ["outside", "support"])
        self.assertFalse(r.points())
        self.assertEqual(len(r.evidence()), 1)

    def test_support_fails_closed(self):
        row = self.log.accept(self.scope, 0, [self.p])
        self.model.support = lambda groups, data: [float("nan")]
        with self.assertRaises(ValueError):
            self.model.step(0, row)
        with self.assertRaises(RuntimeError):
            self.model.step(0, row)
