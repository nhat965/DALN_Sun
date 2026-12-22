"""M19 · Hợp đồng từ chối và chiều của sàn synthetic."""
from unittest import TestCase
from itertools import product

import numpy as np
from packages.shopmap import bounded_frame as model


def cameras(points):
    return [dict(id=f"camera-{i}",camera_xyz=[*p,2.]) for i,p in enumerate(points)]


class Bound(TestCase):
    def test_refuse_ambiguous_or_missing(self):
        sample=cameras([(0.,0.),(1.,.1)])
        self.assertIsNone(model.choose(2.,1.,sample))
        self.assertIsNone(model.choose(1.,1.,sample,bound=0.))
        for items in ([(1.,0.),(1.,.2)],[(.1,0.),(.1,0.)],[(.85,0.),(.95,.1)]):
            self.assertIsNone(model.choose(2.,1.,cameras(items),bound=.1))
        for value in (-1.,float("nan"),True):
            with self.assertRaises(ValueError):
                model.choose(2.,1.,sample,bound=value)

    def test_all_extreme_perturbations(self):
        locations = np.array([[.2,.1],[.6,.3]])
        old = model.choose(2.,1.,cameras(locations),bound=.12)
        self.assertIsNotNone(old)
        for corners in product((-.12,.12),repeat=4):
            shifted = locations+np.asarray(corners).reshape(2,2)
            self.assertIn(model.choose(2.,1.,cameras(shifted),bound=.12),(old,None))

    def test_does_not_replace_output_when_unavailable(self):
        self.assertIsNone(model.extract(None,0,0,0,None,None))
        self.assertIsNone(model.extract(None,1.,2.,.07,[],None,enabled=True))
        def extractor(p,l,s,w,d,step):
            return [dict(rect=[0.,0.,w,d],views=["C2"])],None,None
        cloud=np.array([[.1,.1,1.]]),np.array([10]),np.array([1])
        result = model.extract(cloud,2.,1.,.07,cameras([(.1,.1),(.5,.2)]),extractor,
                               bound=.01,enabled=True)
        self.assertEqual(result,[dict(rect=[0.,0.,2.,1.],views=["camera-1"])])
