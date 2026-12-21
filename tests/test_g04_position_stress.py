"""S03 · Toàn bộ ca kiểm thử dùng synthetic."""
from copy import deepcopy
from math import dist
import unittest

from scripts import g04_position_stress as s, g04_position_sweep as sweep


class Stress(unittest.TestCase):
    def setUp(self):
        self.frames=[[dict(id="x",x=.5,y=1.,sources=[[1,"v"],[2,"u"]])] for _ in range(12)]

    def test_all(self):
        cases=list(sweep.schedule())
        self.assertEqual(len(cases),96)
        self.assertEqual(len(set(cases)),96)
        saved=deepcopy(self.frames)
        for kind,mm,seed in cases:
            x=s.displace(self.frames,"A",kind,mm,seed)
            self.assertEqual(x,s.displace(saved,"A",kind,mm,seed))
            self.assertNotEqual(x,s.displace(saved,"B",kind,mm,seed))
            points=[(a["x"],a["y"]) for a, in x]
            self.assertTrue(all(dist(p,(.5,1.))<=mm/1000 for p in points))
            self.assertEqual(len(set(points)),1 if kind=="camera" else len(points))
        self.assertEqual(saved,self.frames)

    def test_control_and_invalid(self):
        self.assertIs(s.displace(self.frames,"A","control",0,0),self.frames)
        for case in (("wrong",50,1),("control",50,0),("camera",50,-1),("point",10,1)):
            with self.assertRaises(ValueError):
                s.displace(self.frames,"A",*case)

    def test_support(self):
        noisy=s.displace(self.frames,"A","point",25,0)
        arms,_=s.build(noisy,15)
        self.assertEqual(tuple(arms),s.MODES)
        self.assertTrue(all(rows==noisy for rows in arms.values()))
        high=s.displace(self.frames,"A","point",100,0)
        for (a,),(b,) in zip(noisy,high,strict=True):
            self.assertAlmostEqual(a["x"]-.5,(b["x"]-.5)/4)
            self.assertAlmostEqual(a["y"]-1,(b["y"]-1)/4)
