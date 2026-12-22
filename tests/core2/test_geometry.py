import math
import unittest
from packages.core2.geometry import Covariance, PlaneCamera, isotropic


class TestRay(unittest.TestCase):
    def setUp(self):
        self.cam = PlaneCamera((1, 2, 4), (1, 0, 0, 0, -0.8, -0.6, 0, 0.6, -0.8),
                               (400, 450, 320, 180))

    def test_jacobian_against_central_difference(self):
        for x, y in ((0, 10), (354, 233), (610, 351)):
            point, jac = self.cam.intersect(x, y)
            self.assertLess(math.dist(self.cam.pixel(*point), (x, y)), 1e-9)
            for j, (dx, dy) in enumerate(((1e-4, 0), (0, 1e-4))):
                low = self.cam.intersect(x-dx, y-dy)[0]
                high = self.cam.intersect(x+dx, y+dy)[0]
                for i in range(2):
                    self.assertAlmostEqual((high[i]-low[i])/2e-4, jac[i][j], places=8)

    def test_bad_rays(self):
        self.assertIsNone(self.cam.intersect(320, 780))
        self.assertIsNone(self.cam.intersect(320, 850))
        with self.assertRaises(ValueError):
            self.cam.intersect(math.nan, 180)
        with self.assertRaises(ValueError):
            PlaneCamera((0, 0, 1), (1, 0, 0, 0, 1, 0, 0, 0, -1), self.cam.intrinsics)

    def test_covariance(self):
        c = Covariance(4, 1, 2)
        self.assertEqual(c.propagate(((2, 0), (1, -1))), Covariance(16, 6, 4))
        self.assertAlmostEqual(c.distance2(1, 1), 4/7)
        self.assertEqual(isotropic(0.5).radius(2), 1)
        with self.assertRaises(ValueError):
            Covariance(1, 2, 1)
        with self.assertRaises(ValueError):
            isotropic(-1)
