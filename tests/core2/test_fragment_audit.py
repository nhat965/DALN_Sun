"""D24. Mã phụ trùng thời gian, ngắt đoạn cục bộ và hòa độ dài."""
from unittest import TestCase
from scripts.core2 import fragment_audit as audit


class TestFragment(TestCase):
    def test_overlap_and_restart(self):
        def p(source,x=0):
            return dict(x=x,y=0,sources=[(1,source)])
        rows = [{7:p("a")},{7:p("a")},{8:p("a"),7:p("b",.2)},{},{8:p("a")}]
        owners = [{7:"actor"},{7:"actor"},{8:"actor",7:"other"},{},{8:"actor"}]
        trace = {0:7,1:7,2:8,4:8}
        tags = [{(1,"a"):"actor",(1,"b"):"other"}]*5
        starts = [{(1,"a"):k,(1,"b"):2} for k in (0,0,0,3,4)]
        result = audit.summarize("actor",trace,rows,owners,tags,starts,2,100)
        self.assertEqual(result["primary"],2)
        self.assertEqual(result["strata"],dict(underWindow=2))
        self.assertEqual(result["parts"][0]["start"],102)
        self.assertEqual(result["count"]["mainAbsent"],1)
        self.assertEqual(result["count"]["mainUsesOther"],1)
        self.assertEqual(result["count"]["mainOtherVote"],1)
        self.assertEqual(result["count"]["bothVote"],0)
        self.assertEqual(result["events"][0]["sharedCameras"],[1])
        self.assertEqual(result["events"][0]["span"],3)
        self.assertEqual(result["events"][0]["following"],2)
        starts[2][1,"a"] = 2
        again = audit.summarize("actor",trace,rows,owners,tags,starts,2,100)
        self.assertEqual(again["events"][0]["sharedCameras"],[])

    def test_gap_and_empty(self):
        p = dict(x=0,y=0,sources=[(1,"x")])
        args = ([{5:p},{},{4:p}],[{5:"x"},{},{4:"x"}],[{}]*3,[{(1,"x"):0},{},{(1,"x"):2}],2,10)
        self.assertEqual(audit.summarize("x",{},*args)["loss"],0)
        out = audit.summarize("x",{0:5,2:4},*args)
        self.assertEqual(out["count"]["gap"],1)
        self.assertEqual(out["events"][0]["gap"],1)
        self.assertEqual(out["count"]["neverOverlap"],1)
        self.assertEqual(out["parts"][0]["rank"],2)
