"""Đối chứng tổng hợp cho TrackEval trên hai góc và nhiều phiên độc lập."""
import unittest

from scripts.core2 import runtime, transfer_hota as te

runtime.bootstrap()
import numpy as np


def prior(tp,n,p):
    return dict(reference=n,observed=p,IDTP=tp,IDFP=p-tp,IDFN=n-tp,IDF1=2*tp/(n+p))


class Matrices(unittest.TestCase):
    def test_bounds(self):
        m = te.overlap([[0,0,20,20]],[[0,0,10,20],[0,0,20,20]])
        np.testing.assert_array_equal(m,[[.5,1.]])
        self.assertEqual(te.overlap([],[]).shape,(0,0))
        self.assertRaises(ValueError,te.overlap,[[1,0,0,1]],[])
        self.assertRaises(ValueError,te.data,[([1],[1],np.array([[np.nan]]))])
        self.assertRaises(ValueError,te.data,[([1,1],[1],np.ones((2,1)))])
        self.assertRaises(ValueError,te.data,[([1],[1,1],np.ones((1,2)))])
        self.assertRaises(ValueError,te.data,[([1],[],np.zeros((1,1)))])

    def test_scope(self):
        rows = [(["p"],[1],np.ones((1,1))),(["p"],[2],np.ones((1,1)))]
        x = te.data(rows)
        self.assertEqual((x["num_gt_ids"],x["num_tracker_ids"]),(1,2))
        self.assertRaises(ValueError,te.combine,{})


@unittest.skipUnless((runtime.ROOT/".cache/multicamera-qualification-closure/trackeval/fixture-v1.json").is_file(),
                     "Cần TrackEval MIT đã chốt tại máy")
class TrackEval(unittest.TestCase):
    def test_view_consistency(self):
        a = (["p"],[1],np.ones((1,1)))
        b = (["p"],[2],np.ones((1,1)))
        parts = te.evaluate([a,b]*2,prior(2,4,4),temporal=False)
        te.compare_order([a,b]*2,parts,2)
        result = te.summary(parts)
        self.assertNotIn("IDSW",result)
        self.assertAlmostEqual(result["AssA"],.5)
        self.assertAlmostEqual(result["HOTA"],.5**.5)
        self.assertEqual(result["IDF1"],.5)
        separate = te.combine({i:te.evaluate([z]*2,prior(2,2,2)) for i,z in enumerate((a,b))})
        self.assertEqual(separate["HOTA"],1.)
        self.assertEqual(separate["IDF1"],1.)
        self.assertRaises(ValueError,te.combine,{"x":parts})
        self.assertRaises(ValueError,te.evaluate,[a,b]*2,prior(4,4,4))

    def test_misses_and_switch(self):
        frames = [([1],[k],np.ones((1,1))) for k in ("a","b")]+[([1],[],np.zeros((1,0)))]
        m = te.summary(te.evaluate(frames,dict(prior(1,3,2),active=2,observed=3)))
        self.assertEqual((m["IDSW"],m["CLR_FN"]),(1,1))
        self.assertAlmostEqual(m["MOTA"],1/3)
        self.assertAlmostEqual(m["DetA"],2/3)
