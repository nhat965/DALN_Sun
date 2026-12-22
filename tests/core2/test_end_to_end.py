"""Kiểm nguồn hộp, phạm vi fixture, theo vết khoảng trống và cách đo mô phỏng."""
from dataclasses import replace
import unittest

from scripts.core2 import end_to_end, fixtures, journey
from packages.core2.pinhole import LocalStream, camera_model
from packages.core2.observations import Scope, Sample
from packages.core2.geometry import isotropic


class SyntheticCase(unittest.TestCase):
    def setUp(self):
        self.scope = Scope("shop", "test", "rev", "floor", (10,), 15, asset="synthetic")
        self.camera = dict(id="top", K=[[100, 0, 50], [0, 100, 50], [0, 0, 1]],
                           E=[[1, 0, 0, 0], [0, -1, 0, 0], [0, 0, -1, 2]],
                           camera_xyz=[0, 0, 2], resolutions=[[100, 100]])
        self.pipe = LocalStream(self.scope, [self.camera], noise_pixels=1.)
        self.det = dict(box=[45, 20, 55, 50], score=.9)

    def test_no_predicted_in_ledger(self):
        a = self.pipe.step(self.scope, 0, {"top": [self.det]})[0][0]
        self.assertEqual(a.sample.xy, (0., 0.))
        self.assertEqual(a.sample.camera, 10)
        gap, events = self.pipe.step(self.scope, 1, {"top": []})
        self.assertFalse(gap)
        self.assertEqual(events[0]["reason"], "LOST")
        b = self.pipe.step(self.scope, 2, {"top": [self.det]})[0][0]
        self.assertTrue(b.sample.reactivated)
        self.assertEqual(b.previous, (0, 0))
        self.assertNotEqual(a.tracklet_id, b.tracklet_id)

    def test_strict_scope_and_no_label(self):
        with self.assertRaises(ValueError):
            self.pipe.step(replace(self.scope, session="other"), 0, {"top": [self.det]})
        with self.assertRaises(ValueError):
            self.pipe.step(self.scope, 0, {"top": [{**self.det, "global_id": "123"}]})
        with self.assertRaises(RuntimeError):
            self.pipe.step(self.scope, 0, {"top": []})

    def test_no_real_camera_or_support(self):
        real = replace(self.scope, asset="real")
        with self.assertRaises(ValueError):
            LocalStream(real, [self.camera], noise_pixels=1.)
        from packages.core2.observations import Ledger
        sample = Sample(10, 0, "1", (0, 0, 1, 1), .95, (0., 0.), isotropic(.1), 1.)
        with self.assertRaises(ValueError):
            end_to_end.accept_observed([], Ledger(real).accept(real, 0, [sample]))

    def test_nonideal_camera_rejected(self):
        for patch in [dict(camera_xyz=[0, 0, 3]), dict(distortion=[.1]), dict(distortion_parameters=[]),
                      dict(K=[[100, 1, 50], [0, 100, 50], [0, 0, 1]])]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                camera_model({**self.camera, **patch})

    def test_occlusion_by_intersection(self):
        obj = [dict(rect=[1, 1, 2, 2], height=1.5)]
        self.assertTrue(fixtures.blocked((0, 0, 2), (3, 3), obj))
        self.assertFalse(fixtures.blocked((0, 0, 2), (10, 10), obj))
        self.assertFalse(fixtures.blocked((0, 0, 2), (0, 3), obj))
        self.assertFalse(fixtures.blocked((0, 0, 2), (.2, .2), obj))

    def test_order_of_points_and_radius(self):
        actual = [(0., 0.), (.4, 0.)]
        pred = [dict(x=.05, y=0), dict(x=-.49, y=0)]
        self.assertEqual([(i, j) for i, j, d in journey.matches(actual, pred)], [(0, 1), (1, 0)])
        self.assertEqual(journey.matches(actual, []), [])
        self.assertEqual(journey.matches([], pred), [])
        with self.assertRaises(ValueError):
            journey.matches(actual, [dict(x=float("nan"), y=0)])
        self.assertEqual(journey.route([0, 0, 1, None, 1, 0]), [0, 1, 0])
