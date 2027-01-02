"""Independent tilted-surface and direction checks. No data, world pose or detector required."""
from dataclasses import replace
import json
import unittest

import numpy as np

from packages.shopmap.capture import PROTOCOL, Capture, digest, protocol
from packages.shopmap.shelf_plane import (compare, fit_surface, intersect, region_geometry,
                                         roi_mask, separated, symmetric_error, transfer)

SETTINGS = json.loads(PROTOCOL.with_name("spatial-site03-shelf-v1.json").read_bytes())["protocol"]
K = np.array([[300., 0., 159.5], [0., 300., 119.5], [0., 0., 1.]])
E = np.eye(3, 4)
T = np.column_stack([np.eye(3), [-.5, .05, .1]])


def view(i):
    grey = np.random.default_rng(2+i).integers(0, 256, size=(240, 320), dtype=np.uint8)
    return Capture(digest(b"synthetic"), "im"+str(i), "c"+str(i), digest(grey.tobytes()), grey,
                   np.ones_like(grey, bool), K, "SYNTHETIC", 0)


def data():
    ax, ay = np.meshgrid(np.linspace(-.75, .9, 9), np.linspace(-.6, .7, 8))
    # X + 2Y + 10Z = 25 is a tilted face in the first camera.
    points = np.c_[ax.ravel(), ay.ravel(), (2.5-.1*ax-.2*ay).ravel()]
    def project(pose):
        px = np.c_[points, np.ones(len(points))] @ pose.T @ K.T
        return px[:, :2]/px[:, 2:]
    return points, np.c_[project(E), project(T)]


class SurfaceTransfer(unittest.TestCase):
    def test_tilted_plane_with_bad_matches(self):
        truth, xy = data()
        contaminated = xy.copy()
        contaminated[::5, 3] += 47.
        a, b = view(0), view(1)
        maps, q, info = fit_surface(a, b, E, T, contaminated, SETTINGS, protocol()["matching"])
        self.assertEqual(info["planeInliers"], 57)
        self.assertFalse(info["scaleVerified"])
        np.testing.assert_allclose(q, [.04, .08, .4], atol=1e-7)
        np.testing.assert_allclose(intersect(K, E, xy[:, :2], q), truth, atol=1e-7)
        for h in maps.values():
            self.assertLess(symmetric_error(h, xy[:, :2], xy[:, 2:]).max(), 1e-4)
            self.assertEqual(compare(h, contaminated, 3.)["supported"], 57)
            self.assertGreater(symmetric_error(np.linalg.inv(h), xy[:, :2], xy[:, 2:]).min(), 40.)
        # Deliberately nonzero world translation to catch a local/world direction swap.
        shift = np.array([1., 2., -3.])
        corners = [0, 8, 71, 63]
        regions = [dict(id="test", label="synthetic", corners=xy[corners, :2].tolist())]
        result = region_geometry(a, b, np.c_[np.eye(3), -shift], np.c_[np.eye(3), T[:, 3]-shift],
                                 maps, q, regions)[0]
        np.testing.assert_allclose(result["componentXYZ"], truth[corners]+shift, atol=1e-7)
        self.assertIsNone(result["shelfOnHand"])
        self.assertEqual(result["availability"], "UNKNOWN")

    def test_scope_checks_and_unseen_masks(self):
        _, xy = data()
        a, b = view(0), view(1)
        for invalid in (a, replace(b, scope=digest(b"different")), replace(b, frame=8)):
            with self.assertRaisesRegex(ValueError, "SHELF_VIEW_SCOPE"):
                fit_surface(a, invalid, E, T, xy, SETTINGS, protocol()["matching"])
        with self.assertRaisesRegex(ValueError, "SHELF_NO_BASELINE"):
            fit_surface(a, b, E, E, xy, SETTINGS, protocol()["matching"])
        with self.assertRaisesRegex(ValueError, "SHELF_BEHIND_CAMERA"):
            intersect(K, E, xy[:, :2], np.array([0., 0., -1.]))
        mask = separated(np.array([[2., 3., 7., 7.], [9., 9., 4., 0.], [9., 8., 7., 6.]]), np.zeros((1, 4)))
        self.assertEqual(mask.tolist(), [False, False, True])
        self.assertEqual(roi_mask(np.array([[1., 1.], [3., 4.]]),
                                  [[0., 0.], [2., 0.], [2., 2.], [0., 2.]]).tolist(), [True, False])
        self.assertTrue(np.isnan(transfer(np.zeros((3, 3)), xy[:, :2])).all())
        self.assertEqual(compare(np.zeros((3, 3)), xy, 3.)["invalid"], len(xy))


if __name__ == "__main__":
    unittest.main()
