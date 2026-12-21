"""T17 · Kiểm vùng trống synthetic."""
from copy import deepcopy
import unittest
from packages.identity import isolated_position as m
from test_g04_envelope_fusion import scene


class Isolation(unittest.TestCase):
    def setUp(self):
        frames,local,rig=scene()
        self.extent=rig[1].extent
        self.frames=[deepcopy(frames[0]) for _ in range(3)]
        self.samples=m.envelope_fusion.scan(self.frames,{c:s*3 for c,s in local.items()},rig,(640,360))

    def test_off(self):
        self.assertIs(m.refine(self.frames,None,None)[0],self.frames)

    def test_interpolation_and_borders(self):
        for mode,n,x in (("isolated",3,1.7),("temporal",1,1.7),("blend",1,1.825)):
            out,changes=m.refine(self.frames,self.samples,self.extent,mode=mode)
            self.assertEqual(len(changes),n)
            self.assertAlmostEqual(out[1][0]["x"],x)
            self.assertEqual(out[1][0]["id"],"g")
        self.assertEqual(self.frames[1][0]["x"],1.95)

    def test_neighbour(self):
        self.frames[1].append(dict(x=.8,y=3.5,id="other",sources=[[1,"v"]]))
        out,changes=m.refine(self.frames,self.samples,self.extent,mode="temporal")
        self.assertEqual(out,self.frames)
        self.assertFalse(changes)

    def test_no_evidence(self):
        for reason in ("lost","key","id"):
            frames=deepcopy(self.frames)
            if reason=="lost":
                frames[0]=[]
            elif reason=="key":
                frames[2][0]["sources"][0]=[1,"z"]
            else:
                frames[2][0]["id"]="v"
            self.assertFalse(m.refine(frames,self.samples,self.extent,mode="blend")[1])

    def test_reject_exchange(self):
        revised=deepcopy(self.frames)
        revised[1][0]["id"]="other"
        with self.assertRaises(ValueError):
            m.filter_points(self.frames,revised,[dict(t=1,i=0)],self.samples,mode="isolated")
