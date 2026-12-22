"""D12. Đối chiếu chọn mẫu, sai số có hướng và phép chiếu đơn giản."""
from unittest import TestCase
from scripts.core2 import ray_audit as a
from packages.core2.geometry import PlaneCamera


class RayAuditTest(TestCase):
    def setUp(self):
        self.cam = PlaneCamera((0.,0.,3.),(1.,0.,0.,0.,-1.,0.,0.,0.,-1.),(100.,100.,320.,180.))

    def test_directions_and_degenerate(self):
        self.assertEqual(a.radial(self.cam,(0,0),(1,1)),{})
        self.assertEqual(a.radial(self.cam,(0,2),(1,3)),dict(radial=1,transverse=-1))
        self.assertEqual(a.expected(self.cam,(1.,0.))[0],None)
        self.assertEqual(a.footprint((630,302,659,364))[:2],(3,2))
        with self.assertRaisesRegex(ValueError,"ngoài ảnh"):
            a.footprint((-7,32,-1,68))

    def test_ideal_axis(self):
        truth = (0.,1.)
        head = self.cam.pixel(*truth,a.HEIGHT)[1]
        bottom = self.cam.pixel(*truth,0.)[1]
        box = (310,head,330,bottom)
        values,flags = a.errors(dict(box=box,projected=truth),self.cam,truth,(1.,1.))
        self.assertTrue(all(flags[k] for k in ("foot","head","axis","adjusted")))
        for k in ("foot","head","axis","adjusted"):
            self.assertAlmostEqual(values[k],0.)

    def test_same_stratum_disjoint_tracks_and_no_reuse(self):
        def p(t,x,y,region=0):
            return a.Pair(t,((1,x,0),(2,y,0)),((1,region,1,4),(2,0,1,4)),True,False,False,({},{}),({},{}))
        cand = [p(1,"u","r"),p(5,"a","b"),p(4,"c","d",region=1),p(30,"e","f")]
        query = [p(1,"u","v"),p(2,"u","v"),p(3,"u","v")]
        hits = list(a.controls(cand,query))
        self.assertEqual([q for _,q in hits],[cand[1],cand[3],None])
        results = a.summarize([("same",x) for x in cand]+[("different",x) for x in query])
        self.assertEqual(results["summary"]["unmatched"]["count"]["pairs"],1)
        self.assertEqual(results["summary"]["control"]["count"]["pairs"],2)
