"""Kiểm thử mặt sàn và raster mô phỏng, không đọc dữ liệu Site03."""
from unittest import TestCase
import numpy as np

from packages.shopmap.floor_fit import fit, residuals
from scripts.shopmap_depth_audit import ratios, remap_stereo, scale_split


def initial(p, labels, views, centers):
    return np.zeros(3), np.array([0.,0.,1.]), centers[:,2], .85


class PlaneTest(TestCase):
    def setUp(self):
        rng = np.random.default_rng(7)
        self.p = np.column_stack([rng.normal(size=(400,2)),np.full(400,.03)])
        self.v = np.arange(400) % 2
        self.c = np.array([[0.,0.,3.],[1.,1.,3.]])

    def test_off_keeps_initial(self):
        pl = fit(self.p,self.v,self.c,initial)
        self.assertEqual(pl.initial_fraction,.85)
        self.assertAlmostEqual(residuals(self.p,pl,3.)["median"],.03)
        self.assertIsNone(residuals([],pl,3.))

    def test_refit_without_moving_outliers(self):
        self.p[-10:,2] = 1.
        original = self.p.copy()
        for method in ("huber","balanced"):
            pl = fit(self.p,self.v,self.c,initial,method=method)
            self.assertAlmostEqual(pl.center[2],.03)
            self.assertEqual(residuals(self.p,pl,3.)["inliers"],390)
        np.testing.assert_array_equal(original,self.p)

    def test_refuses_degeneracy(self):
        for bad in (self.p*0,self.p[:60],self.p*np.nan):
            with self.assertRaises(ValueError):
                fit(bad,self.v[:len(bad)],self.c,initial,method="balanced")
        with self.assertRaises(ValueError):
            fit(self.p,self.v*0,self.c,initial,method="huber")

    def test_folds_are_disjoint(self):
        z=np.ones((2,32,32))
        target=z.copy()*3
        raw=dict(z=z,labels=np.zeros_like(z,dtype=int))
        raw["labels"][0,0,0]=12
        raw["labels"][0,1,0]=255
        target[1,2,0]=0.
        train,test=scale_split(raw,target,side=8)
        self.assertFalse((train&test).any())
        self.assertEqual((train|test).sum(),z.size-3)
        target[test]=99.
        np.testing.assert_array_equal(ratios(z,target,train),[3.,3.])
        with self.assertRaises(ValueError):
            ratios(z,target,train&test)

    def test_crop_and_inverse_transform(self):
        z=np.arange(2*6*8).reshape(2,6,8)
        a=np.stack([np.eye(3),np.eye(3)])
        a[1,0,2]=1
        out=remap_stereo(z,a,(2,4,4),(2,1,4,4))
        np.testing.assert_array_equal(out[0],z[0,1:5,2:6])
        np.testing.assert_array_equal(out[1,:,1:],z[1,1:5,2:5])
        self.assertFalse(out[1,:,0].any())
        with self.assertRaises(ValueError):
            remap_stereo(z,a,(2,4,4),(5,0,4,4))
