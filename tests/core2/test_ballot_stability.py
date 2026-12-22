"""D11. Dữ liệu tổng hợp, hộp giả lập ở 640 × 360."""
from unittest import TestCase
from scripts.core2 import ballot_stability as d


class TestBallot(TestCase):
    def test_margin_and_change_vs_absent(self):
        box = (50, 20, 60, 40)
        self.assertEqual(d.shifted(box, {"x": box}, [], "x"), "stable")
        self.assertEqual(d.shifted(box, {"x": (51,20,61,40)}, [], "x"), "unstable")
        self.assertEqual(d.shifted(box, {"x": box, "y": (53,20,63,40)}, [], "x"), "changed")
        with self.assertRaisesRegex(ValueError, "phiếu gốc"):
            d.shifted(box, {"x": box}, [box], "x")
        self.assertIsNone(d.ballot(box, {"x":box, "y":box}, []))
        self.assertIsNone(d.ballot(box, {}, []))

    def test_two_sources_at_one_other_camera(self):
        a, b, c, e, f = [(i, str(j)) for i, j in ((1,0),(2,0),(3,0),(3,1),(4,0))]
        tags = {a:"x", b:"y", c:"x", f:"y"}
        count = d.orientation(a,b,tags,[c])
        self.assertEqual((count["thirdBoth"],count["thirdEach"],count["insideOne"]),(0,1,1))
        tags[e] = "y"
        self.assertEqual(d.orientation(a,b,tags,[c])["thirdBoth"],1)

    def test_floor_and_absence(self):
        a,b = (1,"1"),(2,"1")
        votes = {a:"x",b:"y"}
        stable = {a:"stable",b:"stable"}
        proj = {a:(0.,0.), b:(.5,.0)}
        ref = {"x":(0.,0.),"y":(1.5,0.)}
        result = d.Aggregate()
        for who, floor in ((None,{}),("x",ref)):
            result.add(*d.pair_flags(a,b,{a,b},who,votes,stable,floor,proj,{b}))
        info = result.report()
        self.assertEqual((info["count"],info["bothFloor"],info["trackChange"],info["groupNoFloor"]),(2,1,2,1))
        self.assertEqual((info["far"],info["bothNear"],info["ownNearest"]),(1,0,0))
        self.assertEqual(info["median"]["maximumError"],1.)
