import unittest
from dataclasses import replace

import numpy as np

from packages.shopmap.capture import Capture
from packages.shopmap.floor_screen import (
    NOMINAL, OpticalRays, evaluate, fit_levels, label_image, rates, region_at, tile_partition,
)
from packages.shopmap.stereo_depth import DepthEvidence
from scripts.spatial_screen import audit_cells


class FloorScreenTest(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(tilePx=32, marginPx=4, minTilePoints=10, minTiles=2, tiltTiles=5,
                        tiltLimitDeg=15, stepPx=4, band=.15)
        # Camera looks straight down from Z=4. Optical +Y runs along world -Y.
        k = np.array([[90., 0., 79.5], [0., 90., 79.5], [0., 0., 1.]])
        e = np.array([[1., 0., 0., 0.], [0., -1., 0., 0.], [0., 0., -1., 4.]])
        self.view = Capture("a"*64, "test", "cam", "c"*64, np.zeros((160, 160), np.uint8),
                            np.ones((160, 160), bool), k, "TEST", reference_e=e)
        v, u = np.indices((160, 160))
        uv = np.column_stack((u.ravel(), v.ravel()))
        self.mask = np.where(v < 128, 1, 2).astype(np.uint8)
        z = np.where(self.mask.ravel() == 1, .2, 1.)
        world = np.column_stack(((uv[:, 0]-79.5)*(4-z)/90, (79.5-uv[:, 1])*(4-z)/90, z))
        self.data = DepthEvidence(self.view.scope, "test", "cam", world, uv, {}, e)

    def test_held_pixels_never_enter_fit(self):
        data = self.data
        tiles, fit = tile_partition(data.pixels, self.cfg, training=True)
        _, score = tile_partition(data.pixels, self.cfg, training=False)
        self.assertFalse((fit & score).any())
        self.assertTrue(np.all(tiles[fit].sum(axis=1) % 2 == 1))
        original = fit_levels(data, self.mask, self.cfg)
        self.assertAlmostEqual(original["medianZ"], .2)
        np.testing.assert_allclose(original["tilted"], [0., 0., .2], atol=1e-6)
        rays = OpticalRays(self.view, data)
        results = evaluate(rays, self.mask, self.cfg, .2, original)["methods"]
        self.assertEqual(results["nominal"]["floor"]["near"], 0)
        for name in ("tilted", "local", "shared"):
            row = results[name]
            self.assertGreater(row["floor"]["near"], 0)
            self.assertEqual(row["floor"]["near"], row["floor"]["tested"])
            self.assertEqual(row["furniture"]["near"], 0)
        data.world[score, 2] = 10.
        self.assertEqual(original, fit_levels(data, self.mask, self.cfg))

    def test_backward_or_missing_is_unassessed(self):
        data = replace(self.data, pixels=self.data.pixels[:2], world=self.data.world[:2])
        fit = fit_levels(data, self.mask, self.cfg)
        self.assertIsNone(fit["medianZ"])
        rays = OpticalRays(self.view, data)
        results = evaluate(rays, self.mask, self.cfg, None, fit)["methods"]
        for row in results.values():
            for cls in row.values():
                self.assertEqual(cls["unknown"], cls["tested"])
                self.assertIsNone(cls["nearAmongAssessed"])
        backward = rays.residual(np.array([[75, 75]]), [0., 0., 5.], np.array([4.]))
        self.assertTrue(np.isnan(backward[0]))
        with self.assertRaisesRegex(ValueError, "SCREEN_SCOPE"):
            OpticalRays(self.view, replace(data, scope="d"*64))

    def test_context_requires_independent_neighbours(self):
        rays = OpticalRays(self.view, self.data)
        uv = np.array([[60, 60], [15, 145], [165, 170]])
        residual = rays.residual(uv, NOMINAL, rays.sample(uv))
        np.testing.assert_allclose(residual[:2], [-.2, -1.])
        assessed, hit = rays.context(uv, residual, .22)
        self.assertEqual(assessed.tolist(), [True, True, False])
        self.assertEqual(hit.tolist(), [True, False, False])
        with self.assertRaisesRegex(ValueError, "SCREEN_COUNTS"):
            rates([dict(floor=dict(tested=1, assessed=0, near=1))])

    def test_review_veto_and_uninspected_frames(self):
        a = [[1, 1], [12, 1], [12, 12], [1, 12]]
        b = [[14, 2], [21, 2], [21, 15], [14, 15]]
        with self.assertRaisesRegex(ValueError, "SCREEN_AMBIGUITY"):
            label_image(dict(floor=[a], furniture=[a]), [24, 24], 1)
        mask = label_image(dict(floor=[a], furniture=[b]), [24, 24], 1)
        self.assertEqual(region_at(mask, [[0, 1], [11, 5], [12, 5], [18, 11], [-9, 5]]).tolist(),
                         [0, 1, 0, 2, 0])
        pose = np.array([[1., 0., 0., 5.], [0., 1., 0., 5.], [0., 0., 0., 1.]])
        poses = dict(C2=pose, C3=pose, C4=pose.copy())
        poses["C4"][0, 3] = 17.
        grid = dict(bounds=[0., 0., 24., 24.], cellSize=1.)
        def vote(names):
            trace = dict(points=[dict(column=0, row=0, evidence=[[n, 0., False] for n in names],
                                      repeatedViews=0, stableViews=0)])
            return audit_cells(trace, grid, poses, {k: mask for k in poses}, [45, 89])["cells"][0]["status"]
        self.assertEqual(vote(["C2_f0045", "C2_f0089", "C3_f0255"]), "INCONCLUSIVE")
        self.assertEqual(vote(["C2_f0045", "C3_f0089", "C4_f0255"]), "DUAL_FLOOR_REGION")
        self.assertEqual(vote(["C2_f0045", "C3_f0089", "C4_f0045"]), "FURNITURE_VETO")
