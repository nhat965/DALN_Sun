"""K16R. Kiểm tra phát lại và nguồn hệ số."""
from io import StringIO
import json
from unittest import TestCase

from scripts.core2 import segment_replay as r
from packages.core2.geometry import PlaneCamera,isotropic
from packages.core2.observations import Scope,Sample,Ledger


class TestProjectionTracking(TestCase):
    def test_prefixes_have_the_same_output(self):
        def run(nlast,alter=False):
            scope = Scope("a","b","v","xy",(1,),15,0,"synthetic")
            ledger = Ledger(scope)
            bank = StringIO()
            cams = {1:PlaneCamera((0.,0.,3.),(1.,0.,0.,0.,-1.,0.,0.,0.,-1.),(200.,200.,100.,120.))}
            model = r.segment.Model("history",.3,(.01,)*len(r.segment.SETS["history"]))
            driver = r.Transform(scope,cams,model,bank)
            for i in range(nlast):
                x = 4. if i>=2 and alter else .1+i*.02
                s = Sample(1,0,"a",(10.,12.,78.,100.),.97,(x,1.),isotropic(.1),.8)
                q = r.projection.Hypotheses(1,"a",0,r.projection.SWAP,s.xy,s.xy,(x+.2,1.),s.xy)
                frame = ledger.accept(scope,i,[s])
                batch = driver.step(i,frame,[q],"history")
                with self.assertRaisesRegex(ValueError,"đồng hồ"):
                    driver.step(i,frame,[q],"history")
                driver.record(i,frame,batch)
            return [json.loads(x) for x in bank.getvalue().splitlines()]
        self.assertEqual(run(2),run(4,True)[:2])
        self.assertNotEqual(run(4),run(4,True))

    def test_frozen_split(self):
        for key in r.source.RECORDS:
            own = r.io.edge_model.recording(key)
            other = r.io.edge_model.recording(r.io.edge_model.fold(key))
            self.assertNotEqual(own,other)
