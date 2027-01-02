"""Independent pinhole controls for a nonuniform display. No owner data."""
from copy import deepcopy
import json
import unittest

import numpy as np
from scipy.spatial.transform import Rotation

from packages.shopmap.display_bundle import Display, fit_display, prior_display
from packages.shopmap.capture import Capture
from packages.shopmap.display_support import floor_votes, image_support, ridge_samples, transfer
from scripts.spatial_display import PREVIOUS, REPORTS, verify_split

SETTINGS = dict(softL1Px=2, optimizerEvaluations=180)


def look(eye):
    delta = np.array([.5, 0., .25])-eye
    forward = delta/np.linalg.norm(delta)
    v = np.cross(forward, [0, 0, 1])
    right = v/np.linalg.norm(v)
    r = np.stack([right, np.cross(forward, right), forward])
    return np.column_stack([r, -r @ eye])


def fixture():
    poses = np.stack([look(np.array(c)) for c in ((.85, -1.1, .8), (.15, -1.3, .94), (.51, -2, .87))])
    k = np.broadcast_to(np.array([[425., 0., 310.], [0., 430., 230.], [0., 0., 1.]]), (3, 3, 3))
    truth = Display(poses, k, np.array([0., .18, .41, .63, .79, 1.]), np.array([0., .17, .6]))
    views = []
    for i, (lens, e) in enumerate(zip(k, poses, strict=True)):
        def project(x, z):
            p = lens @ (e @ [x, 0., z, 1.])
            return (p[:2]/p[2]).tolist()
        views.append(dict(uprights=[[project(x, .52-.03*i), project(x, .03+.05*i)] for x in truth.columns],
                          rails=[[project(.05, z), project(.93, z)] for z in truth.heights[:2 if i else 3]]))
    return truth, views


class DisplayStudy(unittest.TestCase):
    def test_held_rasters_are_new_even_if_the_file_is_renamed(self):
        previous = {}
        for name, (field, _) in PREVIOUS.items():
            previous.update(json.loads((REPORTS/(name+".json")).read_bytes())[field])
        study = json.loads((REPORTS/"display_review.json").read_bytes())
        rasters = study["rectifiedGrayDigests"]
        args = study["views"], study["fit"], study["frameChecks"]
        verify_split(previous, rasters, *args)
        changed = dict(rasters, C2_f0117_eye0=previous["C1_f0045_eye0"])
        with self.assertRaisesRegex(ValueError, "DISPLAY_REPEATED_RASTER"):
            verify_split(previous, changed, *args)
        with self.assertRaisesRegex(ValueError, "DISPLAY_TRAIN_RASTER"):
            verify_split(previous, dict(rasters, C2_f0400_eye0="a"*64), *args)

    def test_recovers_unseen_rail_intersections_without_equal_bays(self):
        g, views = fixture()
        fitted, evidence = fit_display(views, g.k, SETTINGS)
        np.testing.assert_allclose(fitted.columns, g.columns, atol=1e-7)
        np.testing.assert_allclose(fitted.heights, g.heights, atol=1e-7)
        np.testing.assert_allclose(fitted.poses, g.poses, atol=1e-7)
        self.assertLess(evidence["normalResidualPx"].max(), 1e-6)
        self.assertEqual(evidence["lines"], 25)
        self.assertGreater(fitted.centers[:, 2].min(), 0)

    def test_fixed_prior_cancels_world_origin_yaw_and_scale(self):
        g, views = fixture()
        rot = Rotation.from_rotvec([0., 0., .73]).as_matrix()
        shift = np.array([2., 11., 0.])
        converted = []
        for pose in g.poses:
            r = pose[:, :3] @ rot.T
            converted.append(np.column_stack([r, pose[:, 3]*4.5-r @ shift]))
        prior = prior_display(views, g.k, converted)
        np.testing.assert_allclose(prior.poses, g.poses, atol=1e-7)
        np.testing.assert_allclose(prior.matrices(floor=True), g.matrices(floor=True), atol=1e-7)

    def test_collapsed_observations_and_left_handed_transforms_are_rejected(self):
        g, views = fixture()
        bad = deepcopy(views)
        bad[1]["uprights"] = bad[1]["uprights"][:1]*6
        with self.assertRaisesRegex(ValueError, "VANISHING_RANK"):
            fit_display(bad, g.k, SETTINGS)
        with self.assertRaisesRegex(ValueError, "DISPLAY_INTRINSICS"):
            fit_display(views, g.k[:1], SETTINGS)
        with self.assertRaisesRegex(ValueError, "DISPLAY_LIMIT"):
            fit_display(views, g.k, dict(SETTINGS, optimizerEvaluations=500))
        g.poses[0, 0] *= -1
        with self.assertRaisesRegex(ValueError, "DISPLAY_POSE"):
            g.validate()

    def test_vertical_pairs_need_two_edges_and_valid_raster(self):
        g, views = fixture()
        a = np.zeros((256, 256), dtype=np.uint8)
        a[:, 118:123] = 220
        mask = np.ones_like(a, dtype=bool)
        mask[:110] = False
        cam = Capture("f"*64, "mock1", "a", "b"*64, a, mask, g.k[0], "EXAMPLE", 0)
        cfg = dict(railSamples=21, searchPx=10, centerOffsetPx=4, halfWidthRange=[1, 9], minContrast=8)
        actual = ridge_samples(cam, [[118., 10.], [118., 220.]], cfg)
        self.assertEqual(len(actual), 11)
        np.testing.assert_allclose(actual[:, 0], 120.)
        self.assertEqual(len(ridge_samples(cam, [[10., 10.], [10., 220.]], cfg)), 0)
        with self.assertRaisesRegex(ValueError, "DISPLAY_SUPPORT_SCOPE"):
            image_support([cam]*3, views, cfg)

    def test_horizontal_and_vertical_planes_agree_only_on_their_intersection(self):
        g, _ = fixture()
        xyz = np.array([[.4, 0., 0., 1.], [.4, 0., .1, 1.]])
        a, b = [xyz @ (k @ e).T for k, e in zip(g.k[:2], g.poses[:2])]
        source, target = (v[:, :2]/v[:, 2:] for v in (a, b))
        face = transfer(g.matrices(), 0, 1, source, [640, 480])
        ground = transfer(g.matrices(floor=True), 0, 1, source, [640, 480])
        np.testing.assert_allclose(face, target)
        np.testing.assert_allclose(ground[0], target[0])
        self.assertGreater(np.linalg.norm(ground[1]-target[1]), 5)
        matrices = g.matrices()
        matrices[1] *= -1
        self.assertTrue(np.isnan(transfer(matrices, 0, 1, source, [640, 480])).all())

    def test_unknown_is_not_an_empty_or_free_cell_and_a_disagreement_is_not_a_vote(self):
        g, _ = fixture()
        masks = [np.ones((480, 640), dtype=np.uint8) for _ in range(3)]
        area = dict(origin=[.45, -.1], shape=[10, 10], step=.01)
        self.assertEqual(floor_votes(g, masks, area)["counts"]["agreement"], 100)
        masks[2][:] = 2
        a = floor_votes(g, masks, area)
        self.assertEqual(a["counts"]["conflict"], 100)
        self.assertIsNone(a["walkableAreas"])
        for m in masks:
            m[:] = 0
        self.assertEqual(floor_votes(g, masks, area)["counts"]["unknown"], 100)
