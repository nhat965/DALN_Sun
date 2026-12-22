"""Kiểm tập nguồn và các tiêu chí không đánh đổi trên dữ liệu nhỏ."""
from copy import deepcopy
from collections import Counter
from unittest import TestCase

from scripts.core2 import context_quality as m


class TestContextQuality(TestCase):
    def setUp(self):
        self.old = [[0.,0.,[[1,"a"],[2,"b"]],1.],[2.,1.,[[2,"c"]],1.]]
        self.new = [[0.,1.,[[1,"a"],[2,"c"]],1.],[2.,0.,[[2,"b"]],1.]]
        self.raw = dict(base=[z[2] for z in self.old],
                        proposals=[[0,1,1,[z[2] for z in self.new],.8,.8,"applied"]],
                        scores=[[[[1,"a"],[2,"b"]],.1], [[[1,"a"],[2,"c"]],.9]],
                        denied=0,tested=1,fallback=False)

    def test_change_set(self):
        counts = Counter()
        owner,scores,a,b = m.compare_frame(self.old,self.new,self.raw,counts)
        self.assertEqual((counts["centers"],counts["swap"],counts["changed"]),(2,1,2))
        self.assertEqual(set(scores), a | b)
        self.assertEqual(owner[2,"c"],1)
        same = deepcopy(self.old)
        same[0][0] += .01
        with self.assertRaises(ValueError):
            m.compare_frame(self.old,same,dict(self.raw,proposals=[],base=[]),Counter())
        with self.assertRaises(ValueError):
            m.compare_frame(self.old,self.old,self.raw,Counter())
        with self.assertRaises(ValueError):
            m.compare_frame(self.old,self.new,dict(self.raw,scores=self.raw["scores"][1:]),Counter())
        with self.assertRaises(ValueError):
            m.pairs(self.old+self.new)

    def test_monitoring_is_not_acceptance(self):
        x = dict(eligible=11,unknown=1,n=10,same=2,ece=.2,logLoss=.05)
        base = dict(all=x,between=x)
        y = dict(x,ece=.1,logLoss=.054)
        new = dict(all=y,between=y)
        pair = dict(fp=100,tp=50,strictMixed=20)
        keep = dict(pair,fp=95)
        self.assertEqual(m.thresholds(base,new,pair,keep), dict(calibration=True,association=True))
        for bad in (dict(keep,fp=96),dict(keep,tp=49),dict(keep,strictMixed=21)):
            self.assertFalse(m.thresholds(base,new,pair,bad)["association"])
        for data in (dict(new,all=dict(y,logLoss=.056)),dict(new,between=dict(y,ece=.1001))):
            self.assertFalse(m.thresholds(base,data,pair,keep)["calibration"])
        with self.assertRaises(ValueError):
            m.thresholds(base,dict(new,all=dict(y,eligible=9)),pair,keep)
