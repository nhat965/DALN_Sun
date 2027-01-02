"""Independent known optical transforms, prior offsets and unknown support."""
from dataclasses import replace
import unittest

import numpy as np
from scipy.spatial.transform import Rotation

from packages.shopmap.capture import Capture, digest
from packages.shopmap.conditional_pose import conditional_fit, centre, in_camera, robust_image_residuals
from packages.shopmap.conditional_evidence import transfer_depth, repeat_cells
from packages.shopmap.rig_pose import Link
from packages.shopmap.stereo_depth import DepthEvidence
from scripts.spatial_conditional import study


def fixture():
    k = np.array([[180., 0., 159.5], [0., 180., 119.5], [0., 0., 1.]])
    xyz = np.random.default_rng(15).uniform([-1., -1., 4.], [1., 1., 7.], (72, 3))
    truth = [np.column_stack((np.eye(3), t)) for t in [[0., 0., 0.], [-1., 0., 0.], [0., -.9, 0.]]]
    gray = np.zeros((240, 320), dtype=np.uint8)
    views, uv, initial = [], [], {}
    for i, p in enumerate(truth):
        r = Rotation.from_rotvec([-.027*i, .01, .005]).as_matrix()
        views.append(Capture(digest(b"trial"), "f"+str(i), "c"+str(i), digest(bytes([i])),
                             gray, np.ones_like(gray, bool), k, "synthetic", 10, r @ p))
        uv.append(((xyz+p[:, 3]) @ k.T)[:, :2]/xyz[:, 2:])
        initial[i] = Rotation.from_rotvec([.01*i, .05, .03]).as_matrix() @ p
    tree = [(0, 1), (0, 2)]
    edges = [Link(i, j, np.column_stack((np.eye(3), truth[j][:, 3]-truth[i][:, 3])), len(xyz), 0.,
                  np.c_[uv[i], uv[j]], xyz+truth[i][:, 3]) for i, j in tree+[(1, 2)]]
    lookups = [lambda x: xyz[:, 2]]*3
    return views, (initial, tree, []), edges, lookups, truth


class TestInstallation(unittest.TestCase):
    def test_recovery_preserves_original_calibration(self):
        plan, _, criteria = study()
        views, component, edges, lookups, truth = fixture()
        inputs = [v.reference_e.copy() for v in views]
        for movable in (False, True):
            p, info = conditional_fit(views, component, edges, lookups, plan["ablation"], criteria, movable=movable)
            self.assertTrue(info["eligible"])
            self.assertLess(info["after"], info["before"])
            # All depth and pixel constraints are relative. A common angular bias in the
            # installation priors survives in the absolute orientation of the result.
            self.assertGreater(np.max(np.abs(p[0]-truth[0])), .01)
            for i, v in enumerate(views):
                np.testing.assert_array_equal(v.reference_e, inputs[i])
                np.testing.assert_allclose(centre(p[i]), -truth[i][:, 3], atol=.01 if movable else 1e-8)
                pair = in_camera(p[0], p[i])
                np.testing.assert_allclose(pair, truth[i], atol=.01)
                np.testing.assert_allclose(pair[:, :3], np.eye(3), atol=.001)
        # Unbiased absolute priors and the same perturbed initial graph.
        exact = [replace(v, reference_e=truth[i]) for i, v in enumerate(views)]
        p, info = conditional_fit(exact, component, edges, lookups, plan["ablation"], criteria, movable=True)
        self.assertTrue(info["eligible"])
        for i in p:
            np.testing.assert_allclose(p[i], truth[i], atol=1e-6)
        bad = [lambda x: np.full(len(x), np.nan)]*3
        _, info = conditional_fit(views, component, edges, bad, plan["ablation"], criteria, movable=False)
        self.assertFalse(info["eligible"])
        self.assertIn("LOST_STEREO_SUPPORT", info["rejectedBy"])
        with self.assertRaisesRegex(ValueError, "VIEW_SCOPE"):
            conditional_fit([replace(views[0], scope=digest(b"other")), *views[1:]], component, edges, lookups,
                            plan["ablation"], criteria, movable=False)

    def test_optical_invariance_and_order(self):
        views, _, edges, _, _ = fixture()
        a, b = views[:2]
        x = np.array([[1., 1., 4.], [-1., 3., 5.]])
        orig = x @ a.reference_e[:, :3].T + a.reference_e[:, 3]
        e = in_camera(a.reference_e, b.reference_e)
        np.testing.assert_allclose(orig @ e[:, :3].T+e[:, 3], x @ b.reference_e[:, :3].T+b.reference_e[:, 3])
        row = DepthEvidence(a.scope, a.image_id, a.camera_id, x, np.zeros((2, 2)), {}, a.reference_e)
        shifted = transfer_depth(a, row, b.reference_e)
        np.testing.assert_allclose(shifted.world @ b.reference_e[:, :3].T+b.reference_e[:, 3], orig)
        self.assertIs(shifted.pixels, row.pixels)
        with self.assertRaisesRegex(ValueError, "DEPTH_SCOPE"):
            transfer_depth(a, shifted, b.reference_e)
        from packages.shopmap.floor_screen import OpticalRays
        with self.assertRaisesRegex(ValueError, "SCREEN_SCOPE"):
            OpticalRays(replace(a, reference_e=b.reference_e), row)
        new_view = replace(a, reference_e=b.reference_e)
        np.testing.assert_allclose(OpticalRays(new_view, shifted).z, orig[:, 2])
        np.testing.assert_allclose(transfer_depth(new_view, shifted, a.reference_e).world, x)
        with self.assertRaisesRegex(ValueError, "DEPTH_SCOPE"):
            transfer_depth(b, row, a.reference_e)
        raw = np.array([-101., -1., 0., 2., 110.])
        np.testing.assert_allclose(robust_image_residuals(raw, 2.)**2, 8*(np.sqrt(1+(raw/2)**2)-1))

    def test_support_is_not_a_floor_boundary(self):
        g = dict(shape=[3, 4], bounds=[0, 0, 4, 3], cellSize=1., floor=[], cameras=[dict(cameraId="a")])
        self.assertIsNone(repeat_cells(g, g)["jaccard"])
        a = {**g, "floor": [[0, 1, 4]]}
        b = {**g, "floor": [[0, 2, 4], [1, 1, 2]]}
        self.assertEqual(repeat_cells(a, b), dict(fit=3, held=3, common=2, union=4, jaccard=.5))
        with self.assertRaisesRegex(ValueError, "DOMAIN"):
            repeat_cells(a, {**b, "cellSize": .25})

    def test_decode_domain_independent_of_source_pin(self):
        from packages.dataset_manifest.spatial_site import RasterIndex
        import cv2
        raw = np.full((9, 12, 3), 127, np.uint8)
        ok, png = cv2.imencode(".png", raw)
        self.assertTrue(ok)
        self.assertNotEqual(digest(png.tobytes()), digest(raw.tobytes()))
        cache = cv2.imdecode(png, cv2.IMREAD_GRAYSCALE)
        video = cv2.cvtColor(raw, cv2.COLOR_BGR2GRAY)
        seen = RasterIndex()
        seen.add("C2", 45, 0, cache)
        seen.add("C2", 45, 0, video)
        with self.assertRaisesRegex(ValueError, "REPEATED_SENSOR_IMAGE"):
            seen.add("C2", 337, 0, video)
        with self.assertRaisesRegex(ValueError, "RASTER_CHANGED"):
            seen.add("C2", 45, 0, video+1)
        seen.add("C2", 337, 0, video.T)
        self.assertEqual(len(seen.by_slot), 2)
