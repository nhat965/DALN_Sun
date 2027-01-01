"""Independent optical-space tests for camera matching and registration."""
from dataclasses import replace
import json
import unittest

import cv2
import numpy as np

from packages.shopmap.capture import Capture, digest, protocol
from packages.shopmap.rig_matching import affine_bank, plane_bank, unique_votes
from packages.shopmap.rig_pose import Link, estimate, forest, relative, stereo_support
from packages.shopmap.rig_refinement import fit_component, diagnostics
from packages.shopmap.stereo_depth import DepthEvidence
from scripts.spatial_rig_study import STUDY
from scripts.spatial_refine import FOLLOW


CFG = json.loads(STUDY.read_bytes())["selection"]
K = np.array([[180., 0., 159.5], [0., 180., 119.5], [0., 0., 1.]])


def view(i, rotation=None):
    gray = np.random.default_rng(2+i).integers(0, 256, size=(240, 320), dtype=np.uint8)
    e = np.eye(3, 4)
    if rotation is not None:
        e[:, :3] = rotation
    return Capture(digest(b"synthetic"), "im"+str(i), "c"+str(i), digest(gray.tobytes()), gray,
                   np.ones_like(gray, bool), K, "SYNTHETIC", 0, e)


class RegistrationStudy(unittest.TestCase):
    def test_perturbed_component_after_stereo_optimization(self):
        views = [view(i) for i in range(3)]
        xyz = np.random.default_rng(7).uniform([-1., -1., 4.], [1., 1., 7.], (48, 3))
        truth = [np.column_stack((np.eye(3), t)) for t in [[0., 0., 0.], [-1., 0., 0.], [0., -.9, 0.]]]
        pixel = lambda i: ((xyz+truth[i][:, 3]) @ K.T)[:, :2]/xyz[:, 2:]
        edges = [Link(i, j, relative(truth[i], truth[j]), len(xyz), 0.,
                      np.c_[pixel(i), pixel(j)], xyz+truth[i][:, 3]) for i, j in ((0, 1), (1, 2), (0, 2))]
        initial = {i: p.copy() for i, p in enumerate(truth)}
        initial[2][1, 3] += .15
        initial[1][:, :3] = cv2.Rodrigues(np.array([.07, -.08, 0.]))[0]
        cfg = json.loads(FOLLOW.read_bytes())["refinement"]
        poses, outcome = fit_component(views, initial, edges, [lambda x: xyz[:, 2]]*3, cfg)
        self.assertEqual(outcome["status"], "REFINED")
        self.assertGreater(outcome["robustCostBefore"], outcome["robustCostAfter"])
        for i in range(3):
            np.testing.assert_allclose(poses[i], truth[i], atol=1e-6)
        diagnostics_rows, samples = diagnostics(views, poses, edges, protocol()["matching"])
        self.assertEqual(len(samples), 144)
        self.assertTrue(all(d["projectionPx"]["p95"] < 1e-6 for d in diagnostics_rows))

    def test_warps_never_add_cameras_or_duplicate_votes(self):
        v = view(0)
        bank = list(affine_bank(v, CFG)) + list(plane_bank(v, v, CFG))
        self.assertEqual(len(bank), 10)
        for chart in bank:
            self.assertEqual(chart.view_key, v.key)
            self.assertTrue(len(chart.pixels))
            self.assertTrue((chart.pixels >= -.5).all() and (chart.pixels < [319.5, 239.5]).all())
        a, b, c = np.array([[10., 1.], [11., 1.], [20., 30.]])
        points = unique_votes([(.45, a, c), (.3, b, a), (.5, c, b), (.72, c, c)], 2)
        np.testing.assert_equal(points, [[11., 1., 10., 1.], [20., 30., 20., 30.]])

    def test_depth_rejects_mixed_scope_and_moving_support(self):
        a = view(0)
        b = replace(a, image_id="second", frame=1)
        xyz = np.array([[1., 1., 2.], [0., 1., 2.], [0., 0., 2.]])
        pixel = np.array([[1., 0.], [1., 1.], [0., 0.]])
        d = DepthEvidence(a.scope, a.image_id, a.camera_id, xyz, pixel, {})
        with self.assertRaisesRegex(ValueError, "DEPTH_SCOPE"):
            stereo_support([a, b], [d, d], CFG)
        e = replace(d, image_id="second")
        good = stereo_support([a, b], [d, e], CFG)(pixel)
        np.testing.assert_equal(good, [2., 2., 2.])
        bad = stereo_support([a, b], [d, replace(e, world=xyz*3)], CFG)
        self.assertTrue(np.isnan(bad(pixel)).all())

    def test_pnp_essential_and_missing_baseline(self):
        xyz = np.random.default_rng(29).uniform([-1.7, -1.4, 4.], [1.7, 1.4, 7.], (80, 3))
        R = cv2.Rodrigues(np.array([.03, -.1, .1]))[0]
        xyz2 = xyz @ R.T - [1., 0., 0.]
        project = lambda p: (p @ K.T)[:, :2]/p[:, 2:]
        xy = np.c_[project(xyz), project(xyz2)]
        views = [view(0), view(1)]
        parent = protocol()["matching"]
        report, edge = estimate(views, (0, 1), xy, [lambda x: xyz[:, 2], lambda x: xyz2[:, 2]], CFG, parent)
        self.assertEqual(report["status"], "STEREO_CANDIDATE")
        np.testing.assert_allclose(edge.pose, np.c_[R, [-1., 0., 0.]], atol=1e-5)
        self.assertEqual(edge.support, 80)
        missing = [lambda x: np.full(len(x), np.nan)]*2
        self.assertIsNone(estimate(views, (0, 1), xy, missing, CFG, parent)[1])

    def test_forest_directions_loop_and_singleton(self):
        def link(i, j, support, t):
            return Link(i, j, np.column_stack((np.eye(3), t)), support, 1., None, None)
        links = [link(0, 1, 30, [-1., 0., 0.]), link(1, 2, 20, [0., -1., 0.]), link(0, 2, 12, [-1., -1., 0.])]
        parts = forest(4, links)
        poses, tree, loops = parts[0]
        self.assertEqual(list(poses)[0], 1)
        self.assertEqual(set(parts[1][0]), {3})
        np.testing.assert_allclose(relative(poses[0], poses[2]), links[2].pose)
        self.assertAlmostEqual(loops[0]["scaleRatio"], 1.)
        self.assertEqual(tree, [(0, 1), (1, 2)])
