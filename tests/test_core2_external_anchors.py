"""Lịch lựa chọn, phiếu ẩn mã và mất luồng trên nguồn giả lập."""
from fractions import Fraction
from unittest import TestCase

from scripts.core2 import transfer_anchors as anchor


class AnchorTest(TestCase):
    def test_windows_are_disjoint_and_in_range(self):
        for key,n,hz,m in (("retail-a",1452,"13093/1000",16),("retail-b",1810,"30/1",16),("cav",295,25,2)):
            pairs = list(anchor.anchors(key,n,hz))
            self.assertEqual(len(pairs),m)
            self.assertEqual(pairs,list(anchor.anchors(key,n,hz)))
            self.assertTrue(all(u < v for (_,u),(v,_) in zip(pairs,pairs[1:])))
            for t,u in pairs:
                self.assertLess(u,n-4)
                self.assertLessEqual(abs(u-t-3*Fraction(hz)),.5)
                ticks = anchor.ticks(t,u)
                self.assertEqual((ticks[0],ticks[-1],len(set(ticks))),(t,u,8))
        self.assertRaises(ValueError,list,anchor.anchors("retail-short",500,25))

    def test_no_removed_endpoints_or_changed_source(self):
        items = [[i] for i in range(295)]
        for seconds,expected in ((Fraction(1,2),26),(1,50)):
            changed,n = anchor.blank("short",items,25,seconds)
            self.assertEqual(n,expected)
            self.assertEqual(len(changed),len(items))
            self.assertEqual(sum(not r for r in changed),n)
            self.assertTrue(all(items))
            for t,u in anchor.anchors("short",len(items),25):
                self.assertEqual([changed[t],changed[u]],[[t],[u]])
                self.assertEqual(sum(not r for r in changed[t:u]),n//2)

    def test_labels_are_permutations_without_model_or_repeated_destination(self):
        p = anchor.order("sim",4,9)
        self.assertEqual(sorted(p),list(range(9)))
        self.assertNotEqual(p,anchor.order("sim",5,9))
        self.assertEqual(anchor.parse("C?-BA",5,3),[2,"?","-",1,0])
        self.assertEqual(anchor.parse("",0,0),[])
        for invalid in ("AAB","A-","D?-","aBC"):
            self.assertRaises(ValueError,anchor.parse,invalid,3,3)
