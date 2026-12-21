"""Hình học synthetic, sàn chữ nhật không vuông."""
import unittest
import numpy as np
from packages.shopmap import grid_orientation as model


class Orientation(unittest.TestCase):
    def test_four_inverse_transforms_preserve_height_and_input(self):
        corners = np.array([[.12,.55,4.3],[1.,2.,.8]])
        original = corners.copy()
        for q in range(4):
            points,w,h = model.rotate(corners,1.,2.,q)
            self.assertEqual((w,h), (2.,1.) if q%2 else (1.,2.))
            xy = points[:,:2]
            box = [round(float(x),3) for x in [*xy.min(axis=0),*xy.max(axis=0)]]
            self.assertEqual(model.invert(box,1.,2.,q), [.12,.55,1.,2.])
            np.testing.assert_array_equal(points[:,2],corners[:,2])
        np.testing.assert_array_equal(corners,original)

    def test_identity_and_invalid_bounds(self):
        self.assertIsNone(model.audit(None,None,None))
        with self.assertRaises(ValueError):
            model.invert([0.,0.,1.,2.],1.,2.,1)
        for q in (-1,4,True):
            with self.assertRaises(ValueError):
                model.rotate(np.ones((1,3)),5.,2.,q)

    def test_exact_and_missing_matches(self):
        row = {"A":dict(kind="shelf",rect=[0.,0.,1.,1.],id="A")}
        self.assertEqual(model.compare(row,row)["footprintIoU"],1)
        self.assertEqual(model.compare(row,{})["lost"],1)
        self.assertEqual(model.compare({},row)["added"],1)
