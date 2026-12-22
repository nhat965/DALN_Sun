"""Bằng chứng synthetic có đáp án, ba điểm cùng camera chỉ là một phiếu."""
from dataclasses import replace
import unittest

import numpy as np

from packages.core2.reconstruction import Cloud, Reconstruction, coverage
from packages.shopmap.support_grid import SupportGrid


def scene_grid():
    def camera(name, x):
        e = np.array([[1., 0., 0., -x], [0., -1., 0., 1.], [0., 0., -1., 2.]])
        h = e[:, [0, 1, 3]]
        return dict(id=name, K=np.eye(3), E=e, floor_to_pixel=h, pixel_to_floor=np.linalg.inv(h),
                    camera_xyz=[x, 1., 2.])

    scene = dict(version=1, asset_type="synthetic", synthetic_fixture=True, scale_verified=False,
                 width=2.25, depth=2., cameras=[camera("a", 0), camera("b", 1)],
                 quality=dict(grid_m=1., point_count=10))
    support = dict(step_m=1., observed_floor=np.array([[2, 3, 0], [0, 1, 0]]),
                   obstacle_support=np.array([[0, 0, 0], [2, 2, 0]]))
    xyz = np.array([[.1, .3, 0]]*2 + [[1.2, .4, 0]]*3 + [[.2, 1.5, 2.]]*2
                   + [[1.6, 1.8, 0]] + [[1.3, 1.1, 1.]]*2)
    cloud = Cloud(xyz, np.array([3, 28, 3, 3, 3, 24, 24, 3, 24, 24]),
                  np.array([0, 1, 1, 1, 1, 0, 1, 1, 0, 0]))
    grid = SupportGrid("a"*64, "b"*64, "synthetic", 2.25, 2., 1.,
                       np.array([["floor", "floor", "unknown"], ["obstacle", "conflict", "unknown"]]),
                       np.array([[1., 1., .25]]*2), np.zeros((2, 3)), 0, ())
    return Reconstruction(scene, cloud, support, "synthetic", grid.map_version, grid.support_sha256), grid


class TestEvidence(unittest.TestCase):
    def test_distinct_centers_and_dropout(self):
        r, g = scene_grid()
        v = coverage(r, g)
        self.assertEqual(v.floor_views.tolist(), [[2, 1, 0], [0, 1, 0]])
        self.assertEqual(v.counts["observed"]["area"], 2.)
        self.assertEqual(v.counts["unknown"]["area"], .5)
        self.assertEqual(v.counts["inferred"]["cells"], 0)
        self.assertFalse(v.counts["release"])
        self.assertIsNone(v.counts["physicalAccuracy"])
        self.assertEqual(v.counts["byCamera"]["b"]["addedUnknown"], 2.)
        self.assertEqual(v.counts["byCamera"]["a"]["addedUnknown"], 1.)
        self.assertEqual(v.walkable_candidate.sum(), 1)
        g.block_area_m2[0, 0] = .01
        self.assertFalse(coverage(r, g).walkable_candidate.any())
        with self.assertRaises(ValueError):
            v.status[0, 0] = "inferred"

    def test_invalid_scope_and_geometry(self):
        r, g = scene_grid()
        for other in (replace(g, provenance="reconstructed"), replace(g, support_sha256="f"*64),
                      replace(g, map_version="e"*64), replace(g, cell_area_m2=np.ones((2, 3))),
                      replace(g, states=np.full(g.states.shape, "floor"))):
            with self.assertRaises(ValueError):
                coverage(r, other)
        r.cloud.xyz[0, 0] = 2.1
        with self.assertRaisesRegex(ValueError, "đám mây"):
            coverage(r, g)

    def test_camera_scope_and_pose(self):
        for field, value in (("id", "b"), ("camera_xyz", 1.), ("camera_xyz", [1., 1., 1.]),
                             ("pixel_to_floor", np.eye(3)), ("K", np.ones((2, 2)))):
            r, _ = scene_grid()
            r.scene["cameras"][0][field] = value
            with self.assertRaises(ValueError):
                r.check()
        r, _ = scene_grid()
        r.cloud.camera_index[0] = 2
        with self.assertRaises(ValueError):
            r.check()

    def test_cloud_and_scale(self):
        for field, value in (("version", True), ("scale_verified", True), ("synthetic_fixture", False)):
            r, _ = scene_grid()
            r.scene[field] = value
            with self.assertRaises(ValueError):
                r.check()
        for x in (-.01, 2.25, np.nan):
            r, _ = scene_grid()
            r.cloud.xyz[0, 0] = x
            with self.assertRaises(ValueError):
                r.check()
