"""Tầm nhìn tổng hợp và các nhánh từ chối an toàn."""
import unittest
from dataclasses import replace

import numpy as np

from packages.core2 import capture as cap
from scripts.core2 import capture as trial


class TestCapture(unittest.TestCase):
    def setUp(self):
        self.mask = np.full((18, 22), "unknown", dtype="U8")
        self.mask[:, :10] = "floor"
        self.area = np.full(self.mask.shape, .04)
        self.center = np.zeros_like(self.mask, dtype=bool)
        self.center[8, 5] = True
        self.blocked = np.zeros_like(self.center)

    def solve(self):
        return cap.proposals(self.mask, self.blocked, self.center, self.area, .20)

    def test_no_survey(self):
        self.center[:] = False
        self.assertEqual(self.solve(), ([], "no_position"))
        self.mask[:] = "floor"
        self.assertEqual(self.solve(), ([], "no_target"))
        with self.assertRaises(ValueError):
            cap.CameraPlan(directions=2.5)

    def test_wall_forbids_gain(self):
        self.mask[:, 10] = "obstacle"
        self.assertEqual(self.solve(), ([], "no_sight"))
        self.mask[:, 10] = "unknown"
        self.blocked[8, 5] = True
        self.assertEqual(self.solve(), ([], "no_position"))

    def test_coverage_without_double_count(self):
        before = self.mask.copy()
        views, state = self.solve()
        self.assertEqual(state, "proposed")
        self.assertLessEqual(sum(v["newCells"] for v in views), (self.mask == "unknown").sum())
        self.assertTrue(np.array_equal(before, self.mask))
        self.assertTrue(all((v["row"], v["column"]) == (8, 5) for v in views))

    def test_independent_segment_intersection(self):
        u = np.array([0., -3., .25, 2., 2.])
        v = np.array([1., 0., 0., 0., 2.])
        hit = trial.segment_blockage(0., 0., u, v, (1., -.25, 2., .25))
        self.assertEqual(hit.tolist(), [False, False, False, True, False])

    def test_hidden_obstacles_in_experiment(self):
        d = trial.experiment(30, replace(cap.CameraPlan(), budget=3))
        self.assertEqual(d["count"], 3)
        self.assertGreater(d["hiddenObstacleCells"], 0)
        self.assertLessEqual(d["proposed"], d["available"])
