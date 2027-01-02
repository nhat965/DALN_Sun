"""Gauge, scale, held landmark and Schur checks on known pinhole projection."""
from dataclasses import replace
import unittest

import cv2
import numpy as np

from packages.shopmap.capture import Capture, protocol
from packages.shopmap.multiview import Features
from packages.shopmap.walk_bundle import increment, measurements, project, step
from packages.shopmap.walk_focus import scale_k, refine_focus, update
from packages.shopmap.walk_resection import resect


def example(n=64):
    rng = np.random.default_rng(43)
    points = rng.uniform([-1.5, -1., 4.], [2., 2., 7.], (n, 3))
    truth = np.array([[320., 0., 199.5], [0., 320., 149.5], [0., 0., 1.]])
    gray = np.zeros((300, 400), np.uint8)
    k = scale_k(truth, np.log(1.02))
    views, features, poses, indices = [], [], {}, {}
    desc = rng.uniform(size=(n, 128)).astype(np.float32)
    for i in range(5):
        rotation = np.array([i*.02, i*.13, -.035*i])
        t = np.array([-float(i), 0., 0.])
        uv = cv2.projectPoints(points, rotation, t, truth, None)[0][:, 0]
        poses[i] = np.column_stack((cv2.Rodrigues(rotation)[0], t))
        v = Capture("a"*64, str(i), f"cam-{i}", str(i)*64, gray, gray == 0, k, "ESTIMATED_INTRINSICS")
        views.append(v)
        features.append(Features(v.key, "WALK_ROOTSIFT", uv, desc, 0))
        indices.update({(i, key): key for key in range(n)})
    return views, features, poses, points, indices, truth


class FocusChecks(unittest.TestCase):
    def test_joint_schur_against_dense_finite_differences(self):
        views, features, poses, xyz, index, k = example(5)
        # Force unit robust weights so this compares like with like.
        views = [replace(v, k=scale_k(k, .001)) for v in views]
        obs = measurements(views, features, poses, xyz, index)
        damping, prior = .02, 6.
        dc, dp, df = step(obs, poses, xyz, damping, sphere=True, lens=(0., prior))
        actual = np.r_[dc.ravel(), dp.ravel(), df]

        def residual(x):
            trial = update(poses, x[:dc.size].reshape(dc.shape))
            cloud = xyz+x[dc.size:-1].reshape(xyz.shape)
            predictions = [project(cloud, e, scale_k(views[i].k, x[-1])) for i, e in trial.items()]
            return np.r_[np.asarray([uv-features[i].xy for i, uv in enumerate(predictions)]).ravel(),
                         np.sqrt(prior)*x[-1]]
        eps = 1.e-6
        jac = np.stack([(residual(dx)-residual(-dx))/(2*eps) for dx in eps*np.eye(len(actual))], axis=1)
        normal = jac.T @ jac
        expected = np.linalg.solve(normal+np.diag(np.maximum(1.e-8, np.diag(normal))*damping),
                                   -jac.T @ residual(np.zeros_like(actual)))
        np.testing.assert_allclose(actual, expected, atol=2.e-7)

    def test_anchor_is_fixed_secondary_direction_can_move_and_unverified_lens_stays_estimated(self):
        views, features, poses, points, indices, truth = example()
        poses[1] = increment(poses[1], np.array([-.002, .005, .001, 0., 0., 0.]))
        lens, fitted, _, info = refine_focus(views, features, poses, points, indices, focal=True)
        self.assertEqual(info["status"], "REFINED")
        self.assertLess(info["finalCost"], info["initialCost"])
        self.assertLess(abs(lens[0].k[0, 0]-truth[0, 0]), 1.)
        self.assertTrue(all(v.intrinsic_source == "ESTIMATED_INTRINSICS" for v in lens))
        np.testing.assert_array_equal(fitted[0], poses[0])
        self.assertAlmostEqual(np.linalg.norm(fitted[1][:, 3]), 1.)
        self.assertFalse(np.allclose(fitted[1], poses[1]))
        views[3] = replace(views[3], intrinsic_source="SUPPLIED_INTRINSICS_UNVERIFIED")
        with self.assertRaisesRegex(ValueError, "SHARED_LENS_REQUIRED"):
            refine_focus(views, features, poses, points, indices, focal=True)

    def test_unused_image_requires_support_from_reserved_points_and_a_distinct_center(self):
        views, features, poses, points, indices, k = example(128)
        views = [replace(v, k=k) for v in views]
        last = poses.pop(4)
        index = {key: v for key, v in indices.items() if key[0] in poses}
        def solve():
            return resect(views, features, poses, points, index, protocol()["matching"])
        extra, audit = solve()
        self.assertEqual(audit[0]["heldInliers"], 32)
        np.testing.assert_allclose(last, extra[4][0], atol=1.e-6)
        self.assertEqual(len(poses), 4)
        pixels = features[4].xy.copy()
        pixels[::4] += 40
        features[4] = replace(features[4], xy=pixels)
        self.assertEqual(solve()[1][0]["reason"], "HELD_DISAGREEMENT")
        features[4] = replace(features[4], xy=features[0].xy)
        self.assertEqual(solve()[1][0]["reason"], "REPEATED_CENTER")
