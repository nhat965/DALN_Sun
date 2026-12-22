"""D13R. Chống đổi phiếu dù quan hệ cùng/khác và tổng vẫn khớp."""
from collections import defaultdict
from types import SimpleNamespace
from unittest import TestCase
from scripts.core2 import vote_audit as r


class VoteIntegrity(TestCase):
    def test_swapped_votes_are_distinct(self):
        a,b = (1,"x"),(2,"x")
        starts = [{a:1,b:0}]
        refs = [[dict(id="a",x=1.,y=0.),dict(id="b",x=2.,y=0.)]]
        v,w = [{a:"a",b:"b"}],[{a:"b",b:"a"}]
        h = [{a:"stable",b:"stable"}]
        def proof(x):
            return r.vote_sha("one",starts,x,h,refs)
        self.assertNotEqual(proof(v),proof(w))
        self.assertNotEqual(r.vote_sha("other",starts,v,h,refs),proof(v))
        with self.assertRaisesRegex(ValueError,"Khác phiếu"):
            r.reconcile("one",starts,refs,v,w,h,h)
        self.assertEqual(r.reconcile("one",starts,refs,v,v,h,h),proof(v))

    def test_one_vote_per_source_and_level(self):
        stats = defaultdict(r.d13.Stats)
        seen = set()
        rec = ((1,"z"),((1.,0.),(2.,0.),(3.,0.)),"inferred_head",SimpleNamespace(center=(0.,0.,3.)),(1.,0.))
        for _ in range(3):
            r.add_unique(stats,seen,"same",*rec)
        r.add_unique(stats,seen,"separated",*rec)
        self.assertEqual(stats["same/inferred_head"].flags["n"],1)
        self.assertEqual(stats["separated"].flags["n"],1)
        r.add_unique(stats,set(),"same",*rec)
        self.assertEqual(stats["same/C1/inferred_head"].flags["n"],2)
