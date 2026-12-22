"""D19 · Tách lượt chuyển khỏi số quỹ đạo được lợi."""
from collections import Counter
import unittest
from scripts.g04_impact_stress import summarize,distribution


class TestDistribution(unittest.TestCase):
    def test_private(self):
        s=summarize([Counter({"secret":10}),Counter({"secret":4,"other":1}),Counter()])
        self.assertEqual(s,dict(trials=3,nonempty=2,distinct=2,multiple=1,total=15))

    def test_changes(self):
        frames=[[dict(x=0.,y=0.,id=i,sources=[[1,"s"]])] for i in "aba"]
        truth=[[dict(x=0.,y=0.,id="1")]]*3
        expected=dict(id5_gap=dict(tp=3,switches=2,changesAfterGap=0),
                      covered=dict(tp=3,switches=0,changesAfterGap=0),
                      adjacent=dict(removed=2,introduced=0))
        a,b=distribution([frames,[frames[0]]*3],truth,expected)
        self.assertEqual((len(a),sum(a.values()),len(b)),(1,2,0))
        expected["adjacent"]["introduced"]=1
        with self.assertRaisesRegex((RuntimeError,ValueError),"đổi mới"):
            distribution([frames,[frames[0]]*3],truth,expected)
