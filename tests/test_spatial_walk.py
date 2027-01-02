"""Independent checks of the moving-camera branch. Does not require external images."""
from dataclasses import replace
from io import BytesIO
import unittest

import cv2
import numpy as np
from PIL import Image

from packages.shopmap.capture import Capture, protocol, decode_photo
from packages.shopmap.experiment import summarize, capture_selection, capture_report
from packages.shopmap.multiview import Features
from packages.shopmap.synthetic_walk import camera, layout, K, Renderer
from packages.shopmap.walk_bundle import project, increment, refine
from packages.shopmap.walk_metrics import synthetic_metrics
from packages.shopmap.walk_plane import candidate
from packages.shopmap.walk_tracks import sequence, settings


def fixture():
    rng = np.random.default_rng(111)
    xyz = rng.uniform([-2., -.5, 4.], [2., 1.5, 8.], (95, 3))
    xyz[:70, 1] = 1.5
    gray = np.zeros((480, 640), np.uint8)
    poses, views, features, indices = {}, [], [], {}
    for i in range(5):
        e = np.column_stack((np.eye(3), np.array([-float(i), 0., 0.])))
        uv = cv2.projectPoints(xyz, np.zeros(3), e[:, 3], K, None)[0].reshape(-1, 2)
        view = Capture("a"*64, f"simulation-{i:02}", f"test-{i}", str(i)*64, gray, gray == 0, K,
                       "SUPPLIED_INTRINSICS_UNVERIFIED")
        views.append(view)
        poses[i] = e
        features.append(Features(view.key, "WALK_ROOTSIFT", uv, None, 0))
        indices.update({(i, k): k for k in range(len(xyz))})
    return views, poses, xyz, features, indices


class WalkTest(unittest.TestCase):
    def test_tied_preview_is_separate_from_protocol_ranking(self):
        def trial(registered, three_view, total):
            return dict(solutions=[dict(registeredCameras=registered, multiViewLandmarks=three_view, pointCount=total)])
        values = dict(SIFT=trial(20, 1385, 1500), WALK_ROOTSIFT=trial(20, 1314, 1500))
        self.assertEqual(capture_selection(values), ("SIFT", "SIFT"))
        self.assertEqual(capture_selection(values, "WALK_ROOTSIFT"), ("SIFT", "WALK_ROOTSIFT"))
        values["WALK_ROOTSIFT"] = trial(19, 1500, 1500)
        self.assertEqual(capture_selection(values, "WALK_ROOTSIFT"), ("SIFT", "SIFT"))
        values["WALK_ROOTSIFT"] = trial(20, 1385, 1501)
        self.assertEqual(capture_selection(values), ("WALK_ROOTSIFT", "WALK_ROOTSIFT"))

    def test_walk_intake_bounds_and_unsolved_scope(self):
        def photo(i, size=(64, 64)):
            stream = BytesIO()
            Image.new("L", size, i).save(stream, "PNG")
            return decode_photo(stream.getvalue(), f"photo{i}", "f"*64)
        with self.assertRaisesRegex(ValueError, "PHOTO_DIMENSIONS"):
            photo(0, (64, 65535))
        for views in ([], [photo(1), photo(2)]):
            r, _, g = capture_report(views, protocol(), {}, walk=settings())
            self.assertIn(r["status"], ("NO_VALID_IMAGES", "NO_VALID_BASELINE"))
            self.assertEqual(len(r["walkProtocol"]), 64)
            self.assertEqual(r["previewPolicy"], "WALK_IF_EQUAL_REGISTRATION")
            self.assertIsNone(g)
        # Empty config proves the image budget is checked before matching.
        with self.assertRaisesRegex(ValueError, "WALK_LOCAL_IMAGES"):
            capture_report([photo(i) for i in range(21)], {}, {}, walk=settings())

    def test_optical_derivatives_use_left_rotation(self):
        e = camera(8)
        xyz = np.array([[4., 7., 0.], [6., 6., 1.], [7., 6., .3]])
        uv, jp, jc = project(xyz, e, K, derivatives=True)
        r = cv2.Rodrigues(e[:, :3])[0]
        np.testing.assert_allclose(uv, cv2.projectPoints(xyz, r, e[:, 3], K, None)[0].reshape(-1, 2))
        eps = 1.e-7
        for j in range(6):
            move = eps*np.eye(6)[j]
            slope = (project(xyz, increment(e, move), K)-project(xyz, increment(e, -move), K))/(2*eps)
            np.testing.assert_allclose(slope, jc[:, :, j], rtol=1.e-6, atol=2.e-6)
        for j in range(3):
            shift = eps*np.eye(3)[j]
            slope = (project(xyz+shift, e, K)-project(xyz-shift, e, K))/(2*eps)
            np.testing.assert_allclose(slope, jp[:, :, j], rtol=1.e-6, atol=2.e-6)

    def test_joint_refinement_gauge_and_conflicts(self):
        views, poses, xyz, features, indices = fixture()
        prior = dict(poses)
        prior[3] = increment(poses[3], [.02, .04, .01, .03, -.01, .06])
        shifted = xyz+np.random.default_rng(2).normal(0, .01, xyz.shape)
        result, refined, info = refine(views, features, prior, shifted, indices)
        self.assertEqual(info["status"], "REFINED")
        for i in range(5):
            np.testing.assert_allclose(result[i], poses[i], atol=1.e-6)
        np.testing.assert_allclose(xyz, refined, atol=1.e-6)
        self.assertFalse(np.array_equal(shifted, xyz))
        with self.assertRaisesRegex(ValueError, "TRACK_CONFLICT"):
            refine(views, features, prior, shifted, {**indices, (0, 3): 1})

    def test_unoriented_duplicate_and_unknown(self):
        views, poses, xyz, features, indices = fixture()
        with self.assertRaisesRegex(ValueError, "WALK_LOCAL_IMAGES"):
            sequence([replace(views[0], reference_e=poses[0]), *views[1:]], protocol())
        with self.assertRaisesRegex(ValueError, "WALK_LOCAL_IMAGES"):
            sequence([views[0], replace(views[1], camera_id=views[0].camera_id)], protocol())
        cfg = settings()["plane"]
        s = candidate(poses, xyz, indices, cfg, "test")
        self.assertEqual(s["status"], "SUPPORT_CANDIDATE")
        self.assertIsNone(s["walkableAreas"])
        self.assertIsNone(s["boundary"])
        self.assertFalse(s["scaleVerified"])
        transform = np.array(s["sourceToSupport"])
        np.testing.assert_allclose(transform[2], [0., -1., 0., 1.5], atol=1.e-7)
        self.assertAlmostEqual(np.linalg.det(transform[:, :3]), 1.)
        self.assertLess(len(s["supportIndices"]), len(xyz))
        opposite = {i: (np.diag([-1., -1., 1.]) @ e if i > 1 else e) for i, e in poses.items()}
        self.assertEqual(candidate(opposite, xyz, indices, cfg, "test")["reason"], "INCONSISTENT_UP")
        self.assertEqual(candidate(poses, xyz, {k: v for k, v in indices.items() if k[0] < 2},
                                   cfg, "test")["status"], "UNAVAILABLE")

    def test_score_alignment_uses_only_seed(self):
        views, poses, _, _, _ = fixture()
        cameras = [dict(imageId=v.image_id, worldToCamera=e.tolist()) for v, e in zip(views, poses.values())]
        fit = dict(registeredCameras=5, seedImages=[v.image_id for v in views[:2]], cameras=cameras)
        record = synthetic_metrics(views, list(poses.values()), fit)
        self.assertEqual(record["poseError"]["nonSeedCentreBaselineUnits"]["p95"], 0.)
        for c in cameras[2:]:
            c["worldToCamera"][0][3] -= 7
        moved = synthetic_metrics(views, list(poses.values()), fit)
        self.assertEqual(moved["poseError"]["nonSeedCentreBaselineUnits"]["p50"], 7.)
        self.assertEqual(moved["poseError"]["seedSecond"]["centreBaselineUnits"], 0.)

    def test_synthetic_projection_and_end_to_end(self):
        plan = settings()
        g = layout(plan["benchmark"]["registry"])
        renderer = Renderer(g, False)
        frames = []
        for i in range(5):
            e = camera(i)
            gray, depth = renderer.render(e, i)
            # Check the plane at a ray that misses all fixtures.
            u, v = 320, 451
            origin = -e[:, :3].T @ e[:, 3]
            ray = e[:, :3].T @ np.linalg.inv(K) @ [u, v, 1.]
            self.assertAlmostEqual(depth[v, u], -origin[2]/ray[2], places=5)
            frames.append(Capture("a"*64, f"test-{i}", f"cam-{i}", str(i)*64, gray, gray >= 0, K,
                                  "SUPPLIED_INTRINSICS_UNVERIFIED"))
        cfg = protocol()
        cv2.setNumThreads(cfg["selection"]["threads"])
        features, edges = sequence(frames, cfg)
        solution = summarize(frames, features, edges, cfg["matching"], walk=plan)
        self.assertGreaterEqual(solution["registeredCameras"], 3)
        self.assertEqual(solution["evidenceStatus"], "MAP_ONLY")
        self.assertFalse(solution["scaleVerified"])
        self.assertIsNone(solution["physicalAccuracy"])
        self.assertLessEqual(solution["pointCount"], 1500)
        self.assertTrue(all(edge.report["reference"] is None for edge in edges))
