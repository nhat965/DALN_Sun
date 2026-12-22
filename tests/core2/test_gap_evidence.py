"""D25. Không đánh đồng thiếu nhãn với mất bám, kiểm biên 3 giây và chồng lấn."""
from unittest import TestCase

from scripts.core2 import gap_evidence as gap


class TestGapEvidence(TestCase):
    def test_priority(self):
        a,b = (1,"id"),(2,"id")
        votes = {a:5,b:5}
        self.assertEqual(gap.explain(5,set(),votes,{a:True}),"noReference")
        self.assertEqual(gap.explain(5,{5},{a:7},{a:True}),"noVote")
        self.assertEqual(gap.explain(5,{5},votes,{}),"outside")
        self.assertEqual(gap.explain(5,{5},votes,{a:False}),"support")
        self.assertEqual(gap.explain(5,{5},votes,{a:False,b:True}),"floor")

    def test_boundaries(self):
        owners = {7:{"person"},8:{"person","other"}}
        def sample(frame):
            return gap.describe(0,frame,7,8,owners,{7:{0:(1.,0.),1:(1.,0.)},8:{frame:(1.,0.)}},
                                "person",gap.lifted.Config(),15,100)
        self.assertEqual(sample(1)["band"],"adjacent")
        self.assertTrue(sample(1)["overlap"])
        self.assertFalse(sample(1)["ordered"])
        self.assertTrue(sample(45)["feasible"])
        self.assertTrue(sample(45)["usedByOther"])
        self.assertFalse(sample(46)["feasible"])
        self.assertEqual(sample(16)["band"],"short")
        self.assertEqual(sample(151)["band"],"medium")
        self.assertEqual(sample(152)["band"],"long")
        with self.assertRaises(ValueError):
            sample(0)
