"""Các liên kết hai đầu trong video giả lập."""
from unittest import TestCase
from fractions import Fraction

from scripts.core2 import transfer_edge_review as edges


class EdgeReview(TestCase):
    def test_same_id_via_intermediate(self):
        pred = {"duel":[[["A"]],[["A"]],[["A"]]],
                "K14R":[[["B"]],[["D"]],[["B"]]],"K19":[[["C"]],[["D"]],[["G"]]]}
        a,b,c = ((0,0),(1,0)),((1,0),(2,0)),((0,0),(2,0))
        links = {"duel":{a,b},"K14R":{c},"K19":set()}
        items,selected = edges.inventory("sample",pred,links,2,{a:"S"},0)
        self.assertEqual(len(selected),2)
        all_items = edges.votes(items,"SS","K14R",False)
        focus = edges.votes(items,"SS","K14R",True)
        self.assertEqual((all_items["total"],all_items["sameEndpoints"],focus["total"]),(3,1,2))
        self.assertEqual((focus["forDuel"],focus["lower"],focus["upper"]),(2,-2,-2))

    def test_ambiguous_or_long(self):
        a,b = ((0,0),(1,0)),((1,0),(3,0))
        pred = {"duel":[[[str(k)]] for k in range(4)],"K14R":[[["A"]]]*4}
        items,selected = edges.inventory("sample",pred,{"duel":set(),"K14R":{a,b},"K19":set()},
                                         Fraction("19/10"),{b:"S"},0)
        self.assertEqual(selected,[a])
        m = edges.votes(items,"D","K14R",True)
        self.assertEqual((m["prior"],m["longGap"],m["index"],m["lower"],m["upper"]),(0,1,1,-2,0))
        self.assertRaises(ValueError,edges.votes,items,"X","K14R",True)
