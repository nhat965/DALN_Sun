from unittest import TestCase
from scripts.core2 import duel_comparison as d


class CommonPairs(TestCase):
    def test_switch_cannot_be_saved_by_not_matching(self):
        a = {("p",0,1):True, ("p",1,2):True, ("q",1,2):False}
        b = {("q",1,2):True, ("p",1,2):False, ("q",0,1):True}
        result = d.by_actor(a,b,{"p":"P01","q":"P02"})
        x = result["total"]
        self.assertEqual((x["common"],x["reductionOnCommon"]), (2,0))
        self.assertEqual((x["beforeOnlyChanges"],x["afterOnlyChanges"]), (1,1))
        self.assertEqual(result["people"]["P01"]["stopped"],1)
        self.assertEqual(result["people"]["P02"]["appeared"],1)
        with self.assertRaises(ValueError):
            d.by_actor(a,b,{"p":"P01"})

    def test_match_same_reentry_different_start_excluded(self):
        a = {("p",0,4):True}
        b = {("p",1,4):True}
        self.assertEqual(d.comparison(a,b)["common"],0)
        rows = [[dict(id="a")],[],[dict(id="b")]]
        matches = [{0:"p"},{},{0:"p"}]
        with self.assertRaises(ValueError):
            d.transitions(rows,matches,{(2,"p","adjacent")})
        self.assertEqual(d.transitions(rows,matches,{(2,"p","gap")})["gap"],{("p",0,2):True})
