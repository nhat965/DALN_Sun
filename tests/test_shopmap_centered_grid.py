"""Lưới synthetic và kiểm bất biến khi đổi trục."""
import unittest

import numpy as np

from packages.shopmap import centered_grid as grid


class Centering(unittest.TestCase):
    def test_symmetric_padding(self):
        for cell in (30, 70, 110):
            for n in range(1,1000):
                dx, span = grid.padding(n/1000,cell/1000)
                self.assertEqual(round(span*1000)%cell,0)
                self.assertAlmostEqual(span,n/1000+2*dx)
                self.assertLess(2*dx,cell/1000)
        for value in (True,0,.0025,float("nan")):
            with self.assertRaises(ValueError):
                grid.padding(value,.07)

    def test_hits_clipped_and_cloud_untouched(self):
        points = np.array([[0.,0.,-.1],[.1,.3,1.]])
        saved = points.copy()
        ids = np.arange(len(points))
        def extractor(xyz,labels,sources,w,h,step):
            self.assertEqual((w,h),(.14,.35))
            np.testing.assert_allclose(xyz,points+[.02,.025,0.])
            return [dict(rect=[0.,0.,w,h],kind="shelf")],None,None
        got = grid.extract(points,ids,ids,.1,.3,.07,extractor,enabled=True)
        self.assertEqual(got[0]["rect"],[0.,0.,.1,.3])
        np.testing.assert_array_equal(points,saved)

    def test_off_passes_original_cloud_and_invalid_flag_rejected(self):
        points = np.array([[.2,0.,0.]])
        ids = np.arange(len(points))
        def extractor(xyz,*args):
            self.assertIs(xyz, points)
            return ["ok"],None,None
        self.assertEqual(grid.extract(points,ids,ids,.1,.3,.07,extractor),["ok"])
        for mode in (True,"yes"):
            with self.assertRaises(ValueError):
                grid.extract(points,ids,ids,.1,.3,.07,extractor,enabled=mode)
