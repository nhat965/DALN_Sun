import unittest

from scripts.phase2_origins import mixed
from scripts.phase2_links import classify
from scripts.phase2_sensitivity import sweep,assessment


class TestV2(unittest.TestCase):
    def test_mixed_before_support(self):
        # Ca thu nhỏ theo cấu trúc 369–370, khóa synthetic.
        a,b,c=(1,"a"),(2,"a"),(5,"a")
        self.assertEqual(mixed([{a,b,c}],{a:"x",b:"y",c:"y"},{b,c}),[[1,2,5]])
        self.assertFalse(mixed([{a},{b,c}],{a:"x",b:"y",c:"y"},{b,c}))
        self.assertEqual(classify(["x",None,"x"]),"unknown")
        self.assertEqual(classify(["x",None,"y"]),"conflict")

    def test_phase(self):
        seq=[[dict(id="a")],[dict(id="b")],[dict(id="a")],[dict(id="a")]]
        before=sweep(seq,[{0:"z"}]*4,[{"z"}]*4,2)
        after=sweep([seq[0]]*4,[{0:"z"}]*4,[{"z"}]*4,2)
        self.assertEqual(assessment(before,after)["missing"]["negative"],2)
        self.assertEqual(sum(c["same"] for c in after),4)
