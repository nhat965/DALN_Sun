"""M21 · Kiểm đầu vào synthetic khi trạm mất tín hiệu."""
from unittest import TestCase
import numpy as np

from packages.shopmap import reference_frame as study


class Frozen(TestCase):
    def setUp(self):
        self.cams = [dict(id=k,camera_xyz=[x,.5,2.]) for k,x in zip("ABC",(.7,.8,1.95))]
        self.scope = ("synthetic","shopmap:"+"a"*64,"b"*64)
        self.ref = study.freeze(self.scope,2.,3.,.1,self.cams,bound=.1)
        self.cloud = np.array([[.2,.3,1.]]),np.array([10]),np.array([0])

    def test_m19_counterexample_and_index(self):
        def pick(cams):
            return study.model.choose(2.,3.,cams,bound=.1)
        self.assertNotEqual(pick(self.cams),pick(self.cams[:2]))
        def extractor(x,l,s,w,h,step):
            self.assertAlmostEqual(x[0,0],1.8)
            self.assertEqual(s.tolist(),[1])
            return [dict(rect=[0.,0.,1.,1.],views=["C2"])],None,None
        items=study.extract(self.ref,self.scope,self.cams[1::-1],self.cloud,extractor,enabled=True)
        self.assertEqual(items,[dict(rect=[1.,0.,2.,1.],views=["B"])])

    def test_reject_unknown_pose_or_missing_points(self):
        def extractor(*unused):
            return [dict(rect=[0.,0.,1.,1.],views=["C3"])],None,None
        for cams in (self.cams[:2],self.cams,self.cams[:1],self.cams[:1]*2,
                     [self.cams[0],dict(id="C",camera_xyz=[1.,.5,2.])]):
            with self.assertRaises(ValueError):
                study.extract(self.ref,self.scope,cams,self.cloud,extractor,enabled=True)
        bad = (*self.cloud[:2],np.array([-1]))
        with self.assertRaises(ValueError):
            study.extract(self.ref,self.scope,self.cams,bad,extractor,enabled=True)

    def test_do_not_use_foreign_data(self):
        self.assertIsNone(study.extract(None,None,None,None,None))
        self.assertIsNone(study.freeze(self.scope,2.,3.,.1,self.cams))
        self.assertIsNone(study.extract(None,None,None,None,None,enabled=True))
        for i in range(3):
            scope = list(self.scope)
            scope[i] += "other"
            with self.assertRaises(ValueError):
                study.extract(self.ref,scope,self.cams,self.cloud,None,enabled=True)
        self.cams[1]["camera_xyz"][0] += .0001
        with self.assertRaises(ValueError):
            study.extract(self.ref,self.scope,self.cams,self.cloud,None,enabled=True)
