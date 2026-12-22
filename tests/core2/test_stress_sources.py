"""D29. Bắt mất nguồn hợp lệ, sai ca và sai đoạn dù mọi token còn lại đều hợp lệ."""
from unittest import TestCase

from scripts.core2 import stress_sources as s
from packages.core2.observations import Scope, Sample
from packages.core2.perturb import Intervention


def event(cam,t):
    return Sample(cam,t,"1",(0.,0.,4.,9.),.9,None,None,0.)


class TestLineage(TestCase):
    def setUp(self):
        self.scope = Scope("s","a","k","xy",(1,2),15,10,asset="synthetic")
        self.rows = [[event(c,t) for c in (1,2)] for t in range(3)]
        self.mapping = [{(c,"1"):(t,False) for c in (1,2)} for t in range(3)]
        self.source = [[[t,c,"1",t] for c in (1,2)] for t in range(3)]

    def check(self,case=Intervention()):
        return s.audit_sources(self.rows,self.scope,case,self.source,self.mapping)

    def test_missing(self):
        self.assertEqual(self.check()["stats"]["read"],6)
        self.source[1].pop(1)
        # Kiểm ngược token đơn lẻ không bắt được việc bỏ một nguồn.
        s.trial.clocks(self.source,self.mapping,Intervention())
        with self.assertRaises(ValueError):
            self.check()

    def test_repeat_and_id(self):
        self.source[1][0][2] = "2"
        with self.assertRaises(ValueError):
            self.check()
        self.source[1][0][2] = "1"
        self.source[1].append(self.source[1][0])
        with self.assertRaises(ValueError):
            self.check()

    def test_unexpected(self):
        case = Intervention(off=(2,))
        with self.assertRaises(ValueError):
            self.check(case)
        self.source = [row[:1] for row in self.source]
        self.assertEqual(self.check(case)["stats"]["off"],3)
        self.mapping[1][1,"1"] = (1,True)
        with self.assertRaises(ValueError):
            self.check(case)

    def test_clock(self):
        case = Intervention(camera=1,shift=1)
        for t in reversed(range(3)):
            self.source[t][:1] = self.source[t-1][:1] if t else []
        self.assertEqual(self.check(case)["stats"]["read"],5)

    def test_no_denominator_and_gap(self):
        rows = [[dict(id=z)] for z in ("a","b","c","d")]
        labels = [{0:"same"}, {}, {0:"same"}, {0:"same"}]
        x = s.adjacent(rows,labels,dict(tp=3,switches=1))
        self.assertEqual((x["adjacent"],x["conditionalPer1000"]),(1,1000.))
        self.assertIsNone(s.adjacent(rows[:3],labels[:3],dict(tp=2,switches=0))["conditionalPer1000"])
