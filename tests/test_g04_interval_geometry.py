"""Dữ liệu synthetic cho T22."""
import unittest
from packages.identity.interval_geometry import refine


def row(i):
    fixed = dict(id="a",x=.1,y=0,sources=[[1,"x"],[2,"y"]])
    if 3<=i<6:
        return [fixed,dict(id="b",x=.5,y=0,sources=[[3,"z"]])]
    return [dict(fixed,sources=fixed["sources"]+[[3,"z"]])]


class TestGeometry(unittest.TestCase):
    def setUp(self):
        self.rows = [row(t) for t in range(9)]
        self.rays = {(t,c,k):((.15,0),(.1,0)) for t in (3,4,5)
                     for c,k in ((1,"x"),(2,"y"),(3,"z"))}

    def test_agreement_and_off(self):
        self.assertIs(refine(self.rows,15,self.rays)[0],self.rows)
        out,log = refine(self.rows,15,self.rays,mode="joint")
        self.assertEqual(len(log),3)
        self.assertEqual(out,[row(0)]*9)

    def test_missing_and_conflicting_samples_veto_whole_interval(self):
        self.rays[4,3,"z"] = (None,(.38,0))
        for mode in ("box","foot","joint","isolated"):
            self.assertEqual(refine(self.rows,15,self.rays,mode=mode),(self.rows,[]))
        self.assertEqual(len(refine(self.rows,15,self.rays,mode="motion")[1]),3)

    def test_third_track_and_bad_input(self):
        self.rows[3].append(dict(id="rival",x=.7,y=0,sources=[[2,"other"]]))
        self.assertEqual(refine(self.rows,15,self.rays,mode="isolated")[1],[])
        self.rays[4,1,"x"] = ((float("nan"),0),None)
        self.assertEqual(refine(self.rows,15,self.rays,mode="foot")[1],[])

    def test_motion_disagrees_on_one_tick(self):
        self.rows[4][0]["x"] = .5
        self.assertEqual(refine(self.rows,15,self.rays,mode="joint")[1],[])
        self.assertEqual(len(refine(self.rows,15,self.rays,mode="box")[1]),3)
