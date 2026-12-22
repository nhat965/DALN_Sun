"""P01. Giữ nguyên phạm vi, mã và khối lượng bằng chứng khi thử tọa độ khác."""
from unittest import TestCase

from packages.core2 import projection
from packages.core2.geometry import isotropic
from packages.core2.observations import Scope, Ledger, Sample
from scripts.core2 import project
import numpy as np


class TestProjection(TestCase):
    def test_same_origin_different_coordinates(self):
        domain = Scope("s","f","c","xy",(1,),15,0,"synthetic")
        sample = Sample(1,0,"42",(1.,2.,3.,4.),.9,(.5,.5),isotropic(.1),.34)
        observations = Ledger(domain).accept(domain,0,[sample])
        pts = ((.5,.5),(1.,2.),(2.,3.),(1.5,1.5))
        choice = projection.Hypotheses(1,"42",0,projection.SWAP,*pts)
        self.assertEqual(choice,projection.Hypotheses.from_record(choice.record()))
        for k,target in zip(projection.MODES,(*pts,pts[2]),strict=True):
            z, = projection.apply_frame(observations,[choice],k)
            self.assertEqual(z.sample.xy,target)
            self.assertEqual(z.observation_id,observations[0].observation_id)
            self.assertEqual(z.sample.weight,sample.weight)
            self.assertEqual(z.tracklet_id,observations[0].tracklet_id)
        wrong = projection.Hypotheses(1,"42",1,projection.SWAP,*pts)
        with self.assertRaisesRegex(ValueError,"Nhầm"):
            projection.apply_frame(observations,[wrong],"targeted")
        with self.assertRaisesRegex(ValueError,"ngoài vùng"):
            projection.Hypotheses(1,"42",0,"foot",*pts)
        with self.assertRaisesRegex(ValueError,"ngoài miền"):
            projection.Hypotheses(1,"42",0,"outside",*pts)

    def test_do_not_extend_domain_or_use_clipped_feet(self):
        class Camera:
            center = (0.,0.,3.)
            extent = np.array([6.,7.])
            def plane(self,u,v,h=0.):
                return np.array([2. if h else 4.,1.])
        camera = Camera()
        row = ["1",5,15,200,275,.9]
        previous = (camera.plane(5,15,1.7),.5)
        self.assertEqual(project.variation(camera,row,None),("outside",None))
        reason,(point,w) = project.variation(camera,row,previous)
        self.assertEqual((reason,tuple(point),w),("inferred_head",(4.,1.),.5))
        camera.extent = np.array([3.,7.])
        self.assertEqual(project.variation(camera,row,previous)[0],"foot_outside")
        row[-2] = 360
        self.assertEqual(project.variation(camera,row,previous)[0],"clipped_head")
