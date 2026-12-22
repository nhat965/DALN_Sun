"""So hình học tia, bất biến thứ tự và AUC kể cả khi hòa."""
from dataclasses import replace
from unittest import TestCase

from packages.core2 import geometry, axes, observations
from scripts.core2 import axis_score


class TestAxes(TestCase):
    def test_skew_and_height_constraints(self):
        u, v = (1.,0.,0.), (0.,1.,0.)
        self.assertEqual(axes.skew_gap((0,0,0),u,(1,1,2),v),2)
        self.assertEqual(axes.skew_gap((0,0,0),u,(1,1,0),u),1)
        self.assertEqual(axes.same_level(((0,0),(1,0)),((1,0),(0,0))),0)
        self.assertEqual(axes.same_level(((0,0),(1,0)),((2,0),(2,0))),1)
        self.assertEqual(axes.same_level(((0,0),(1,0)),((0,1),(1,1))),1)
        self.assertIsNone(axes.same_level(((0,0),None),((0,1),(1,1))))

    def test_camera_geometry(self):
        scope = observations.Scope("store","abc","A","xyz",(1,2),15,0,"synthetic")
        rig = {i:geometry.PlaneCamera((u,0.,3.), (1.,0.,0.,0.,-1.,0.,0.,0.,-1.), (200.,200.,140.,120.))
               for i,u in ((1,-.4),(2,.4))}
        coords = [(c,*cam.pixel(.05,-.2,.85)) for c,cam in rig.items()]
        obs = observations.Ledger(scope).accept(scope,0,[
               observations.Sample(c,1,"aa",(u-9,m-20,u+9,m+20),.8,(.05,-.2),geometry.isotropic(.2),.5)
               for c,u,m in coords])
        left,right = (axes.axis(o,rig,height=1.7,raster=(280,240),margin=2) for o in obs)
        value = axes.compare(left,right)
        for k in ("current","middle","epipolar","same_level"):
            self.assertLess(value[k],1e-12)
        self.assertGreater(value["median"],0.)
        self.assertGreater(value["foot"],.1)
        reverse = axes.compare(right,left)
        for name in value:
            self.assertAlmostEqual(value[name],reverse[name])
        for bad in (left,replace(right, height=1.2),replace(right,observation=replace(obs[1],frame=1))):
            with self.assertRaises(ValueError):
                axes.compare(left,bad)

    def test_ranking(self):
        data = [(0.,False,False)]*8+[(1.,True,True)]*2
        result = axis_score.stats(data)
        self.assertEqual(result["auc"],1.)
        self.assertEqual(result["precision10"],1.)
        self.assertEqual(result["neverRecall10"],.5)
        tied = [(0.,False,False)]*8+[(0.,True,True)]*2
        q = axis_score.stats(tied)
        self.assertEqual(q["auc"],.5)
        self.assertEqual(q["hit10"],.2)
        self.assertIsNone(axis_score.stats(data[:1])["auc"])
        self.assertIsNone(axis_score.stats([])["precision10"])
        with self.assertRaises(ValueError):
            axis_score.stats([(1.,False,True)])

    def test_missing_is_compared_to_same_population(self):
        data = [({k:v for k in axes.MEASURES},v>4,False) for v in range(10)]
        data[0][0]["middle"] = None
        q = axis_score.rollup(data)["middle"]
        self.assertEqual(q["missing"],1)
        self.assertEqual(q["test"]["n"],q["reference"]["n"])
        self.assertFalse(q["meets"])
