"""D22B. Kiểm riêng trường hợp cặp chưa biết cùng xuất hiện với FP mới."""
from collections import Counter, defaultdict
from unittest import TestCase
from scripts.core2 import proposal_quality as p


class ProposalQualityTest(TestCase):
    def test_replacement_needs_net(self):
        added = Counter(fp=1,unknown=1)
        z = p.replacement(Counter(fp=1),added)
        self.assertEqual(z["legacy"],1)
        self.assertEqual(z["netWithUnknown"],0)
        z = p.replacement(Counter(fp=2),added)
        self.assertEqual(z["netWithUnknown"],1)
        self.assertEqual(z["alsoAddsError"],1)
        self.assertEqual(p.replacement(Counter(fp=1),Counter(unknown=1))["noNewError"],1)
        self.assertEqual(p.replacement(Counter(fp=1),Counter(unknown=1,tp=1))["netWithUnknown"],0)

    def test_unduplicated_edges_by_step(self):
        a,b,c = (1,"a"),(2,"b"),(3,"c")
        pairs = [((a,b),.1),((b,c),.9)]
        op = [0,1,2,((a,),(b,c)),.8,.8]
        packet = dict(scores=pairs,base=[[a,b],[c]],proposals=[op+["wait"],op+["applied"]])
        by,ct = defaultdict(list),Counter()
        p.frame(packet,{a:1,b:2},by,ct)
        for name in p.LEVELS:
            self.assertEqual(by[name,"inside"],[(.1,0)])
            self.assertEqual(by[name,"between"],[(.9,None)])
        self.assertEqual(ct["netWithUnknown"],1)
        packet["proposals"][0][-1] = "applied"
        with self.assertRaises(ValueError):
            p.frame(packet,{},by,ct)
