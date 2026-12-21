"""Kiểm nghiệm khối bao synthetic, không lấy số đo con người."""
from itertools import product
from types import SimpleNamespace
import unittest

import numpy as np

from packages.identity import box_envelope as model


def camera():
    k=np.array([[400.,0.,320.],[0.,400.,180.],[0.,0.,1.]])
    r=np.array([[1.,0.,0.],[0.,-.6,-.8],[0.,.8,-.6]])
    return SimpleNamespace(geo=SimpleNamespace(_intrinsic=k,_world_to_camera=r),
                           center=np.array([1.,-1.,3.]))


def synthetic(p, shape):
    if shape=="circle":
        t=np.linspace(0.,2*np.pi,50000)
        xy=np.column_stack((np.cos(t),np.sin(t)))
    else:
        xy=np.array(list(product((-1.,1.),repeat=2)))
    points=np.array([[x,y,z,1.] for x,y in (xy*.25+[1.7,3.5]) for z in (0.,1.4)])
    projected=points @ p.T
    plane=projected[:,:2]/projected[:,2:]
    return np.concatenate([plane.min(0),plane.max(0)])


class Envelope(unittest.TestCase):
    def test_models(self):
        p=model.projection(camera())
        for mode in ("square","circle"):
            box=synthetic(p,mode)
            a,b=model.sides(p,np.asarray([box]),shape=mode)
            for r in (None,.25):
                q,rank,residual=model.fit(a,b,radius=r)
                self.assertTrue(rank[0])
                np.testing.assert_allclose(q[0],[1.7,3.5,1.4,.25],atol=1e-6)
                self.assertLess(residual[0],1e-6)

    def test_unobservable(self):
        a=np.ones((1,4,4))
        b=np.full((1,4),5.)
        self.assertFalse(model.fit(a,b)[1][0])
        self.assertFalse(model.fit(a[:,:2],b[:,:2])[1][0])

    def test_bad_input(self):
        p=model.projection(camera())
        for box in ([0,1,0,4],[5,3,9,np.nan]):
            with self.assertRaises(ValueError):
                model.sides(p,[box],shape="square")
        with self.assertRaises(ValueError):
            model.sides(p,[[1,1,4,4]],shape="bad")
        with self.assertRaises(ValueError):
            model.fit(None,None,radius=0.)

    def test_pixel_scale(self):
        p=model.projection(camera())
        box=synthetic(p,"square")
        a,b=model.sides(p,[box],shape="square")
        c,d=model.sides(np.diag([2,2,1])@p,[box*2],shape="square")
        np.testing.assert_allclose(a,c)
        np.testing.assert_allclose(b,d)
