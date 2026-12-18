"""Synthetic spatial ambiguity, timing and conservative fusion checks."""
from dataclasses import replace
import unittest

import numpy as np

from packages.iga.contracts import Observation
from packages.iga.spatial import groups


def sample(uid, x=0., *, t=0., camera=None, cov=(1., 0., 1.)):
    return Observation(uid, "session", camera or uid, 0, t, (5., 10., 15., 25.),
                       .9, (x, 0.), cov, True, "shared")


def multi(rows, **kwargs):
    return {g.obs: g for g in groups(rows, tolerance_s=0., **kwargs) if len(g.obs) > 1}


class SpatialTests(unittest.TestCase):
    def test_single_camera_and_degraded(self):
        rows = [sample("a"), sample("b", camera="a"), replace(sample("c"), clock_verified=False),
                replace(sample("d"), xy=None, cov=None)]
        result = groups(rows, tolerance_s=.2)
        self.assertEqual([g.obs for g in result], [(s.uid,) for s in rows])
        self.assertEqual([g.verified for g in result], [True, True, False, False])
        self.assertEqual([g.xy for g in result], [s.xy for s in rows])
        self.assertEqual(groups([], tolerance_s=0.), ())

    def test_spatial_chain_and_competing_assignments(self):
        rows = [sample("A", 0), sample("B", 3), sample("C", 6)]
        self.assertEqual(set(multi(rows)), {("A", "B"), ("B", "C")})
        self.assertEqual(len(multi(rows, top_k=1)), 1)
        rows[2] = sample("C", 0, camera="A")
        self.assertEqual(set(multi(rows)), {("A", "B"), ("B", "C")})
        self.assertEqual(groups(rows, tolerance_s=0.), groups(reversed(rows), tolerance_s=0.))

    def test_real_time_clique(self):
        rows = [sample("A", t=0.), sample("B", t=.5), sample("C", t=1.)]
        self.assertEqual([g.obs for g in groups(rows, tolerance_s=.5) if len(g.obs) > 1],
                         [("A", "B"), ("B", "C")])
        self.assertEqual(len(groups(rows, tolerance_s=.49)), 3)

    def test_correlated_covariance_and_local_token_independence(self):
        cov = (1., -.25, 2.)
        rows = [sample("A", -1, cov=cov), sample("B", cov=cov), sample("C", 1, cov=cov)]
        fused = multi(rows)[("A", "B", "C")]
        np.testing.assert_allclose(fused.cov, cov)
        np.testing.assert_allclose(fused.xy, (0., 0.), atol=1e-12)
        self.assertTrue(fused.verified)
        self.assertLess(fused.cost, 3.)
        self.assertEqual(multi(rows), multi([replace(row, local=None) for row in rows]))

    def test_center_rejects_outlier_inside_pair_gate(self):
        # Every pair passes (4.2²/2 < 9.21), but the fourth residual is 3.15².
        rows = [sample(k) for k in "abc"] + [sample("d", 4.2)]
        self.assertIn(("a", "d"), multi([rows[0], rows[-1]]))
        self.assertNotIn(("a", "b", "c", "d"), multi(rows, top_k=32))

    def test_independent_components(self):
        rows = [sample("a"), sample("b"), sample("c", 100), sample("d", 100)]
        self.assertEqual(set(multi(rows, top_k=1)), {("a", "b"), ("c", "d")})

    def test_invalid_scope_and_parameters(self):
        a = sample("a")
        for params in [dict(tolerance_s=-1.), dict(tolerance_s=np.nan),
                       dict(tolerance_s=0., top_k=True), dict(tolerance_s=0., top_k=0)]:
            with self.assertRaises(ValueError):
                groups([a], **params)
        for b in (a, replace(sample("b"), session="elsewhere")):
            with self.assertRaises(ValueError):
                groups([a, b], tolerance_s=0.)
