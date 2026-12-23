"""Kiểm hộp nhiều camera bằng dữ liệu giả lập."""
from collections import Counter
from unittest import TestCase

from scripts.core2 import transfer_boxes as boxes


class Multiview(TestCase):
    def test_partial_and_unmatched(self):
        for gt,pred,table,expected in (
                ({1:3,2:1},{"a":2,"b":1},{(1,"a"):2,(1,"b"):1,(2,"a"):1},2),
                ({1:2},{},{},0),({},{1:3},{},0),({},{},{},0),
                ({1:1,2:2},{"a":2},{(1,"a"):1,(2,"a"):2},2)):
            r = boxes.assignment(Counter(table),Counter(gt),Counter(pred),True)
            self.assertEqual(r["IDTP"],expected)
        self.assertRaises(ValueError,boxes.assignment,Counter({(1,1):2}),Counter({1:1}),Counter({1:1}))

    def test_mismatch_between_cameras(self):
        row = [["local",0,0,12,20,.9]]
        local = {1:([row,row],None),2:([row,row],None)}
        refs = [{1:{"p":[0,0,12,20]},2:{"p":[0,0,12,20]}}]*2
        subset = [{(1,"local"),(2,"local")}]*2
        correct = [dict(id="x",sources=[[1,"local"],[2,"local"]])]
        split = [dict(id=str(c),sources=[[c,"local"]]) for c in local]
        r = boxes.measure({"same":[correct]*2,"split":[split]*2},local,refs,subset)
        self.assertEqual(r["same"]["IDF1"],1.)
        self.assertEqual(r["split"]["viewIDF1"],1.)
        self.assertEqual(r["split"]["IDF1"],.5)
        self.assertEqual(r["local_all"]["IDF1"],.5)
        self.assertEqual(r["split"]["IDSW"],0)
        self.assertEqual(r["split"]["excludeInScoring"][1]["IDF1"],1.)

    def test_reject_duplicate_or_missing(self):
        self.assertRaises(ValueError,boxes.keys,[[dict(id="k",sources=[[1,"x"],[1,"x"]])]], [{(1,"x")}])
        self.assertRaises(ValueError,boxes.keys,[[dict(id="k",sources=[[1,"x"]])]], [{(1,"x"),(2,"x")}])
        self.assertRaises(ValueError,boxes.keys,[[dict(id="k",sources=[[1,"x"],[1,"z"]])]],
                          [{(1,"x"),(1,"z")}])

    def test_gate_boundary_and_gap(self):
        self.assertEqual(boxes.tally(boxes.xyxy([[0,0,20,20]]),boxes.xyxy([[0,0,10,20],[0,0,9,20]])),[(0,0)])
        frame = [["x",0,0,12,20,.9]]
        ref = {1:{"p":[0,0,12,20]}}
        raw = boxes.prepare(1,[frame,[],frame],[ref]*3,[None]*3)
        r,_ = boxes.camera(raw,[{(1,"x"):"a"},{},{(1,"x"):"b"}])
        self.assertEqual((r["adjacentChanges"],r["gapChanges"],r["IDSW"]),(0,1,1))
        self.assertEqual(r["IDTP"],1)
