"""Dữ liệu synthetic cho kiểm tra tách nguồn D05."""
import unittest
from scripts.g04_split_profile import profile, summary


def point(name, x, *sources):
    return dict(id=name, x=x, y=0, sources=sources)


class ProfileTests(unittest.TestCase):
    def test_consecutive_and_gaps(self):
        a, b = (1,"a"), (2,"b")
        rows = [point("p",0,a), point("q",1,b)]
        tags = {a:"x",b:"x"}
        rays = {a:(0.,0.),b:(.5,0.)}
        pair = profile([rows]*5,[tags,tags,{},tags,tags],[rays,{},rays,rays,{}],[1,2],2)["1-2"]
        self.assertEqual(pair["runs"], dict(n=2,median=2,p95=2))
        self.assertEqual(pair["ticksAtLeastSecond"],4)
        self.assertEqual(pair["counts"]["cleanFar"],4)
        self.assertEqual(pair["feetSplit"],dict(n=2,median=.5,p95=.5))

    def test_conflict_ambiguity_duplicates_and_agreement(self):
        a, b, c = (1,"a"), (2,"b"), (3,"c")
        row = [point("p",0,a,c),point("q",.82,b)]
        xy = {a:"x",b:"x"}
        agree = [point("p",0,a,b)]
        tags = [xy, {**xy,c:"y"}, {**xy,c:"x"}, {**xy,(1,"other"):"x"}, xy]
        sample = profile([row]*4+[agree],tags,[{}]*5,[1,2,3],15)["1-2"]
        self.assertEqual(sample["counts"], dict(same=1,split=3,clean=1,cleanNear=1,
                cleanFew=1,cleanFar=0,sharedCamera=0,mixed=1,uncertain=1))
        self.assertIsNone(sample["feetTogether"]["median"])
        self.assertEqual(sample["longest"],3)

    def test_duplicate_third_vote_is_not_a_confirmed_conflict(self):
        a,b,c = (1,"a"),(2,"b"),(3,"c")
        rows = [[point("p",0,a,c),point("q",.3,b)]]
        tags = {a:"x",b:"x",c:"y",(3,"extra"):"y"}
        pair = profile(rows,[tags],[{}],[1,2,3],15)["1-2"]
        self.assertEqual(pair["counts"]["uncertain"],1)
        self.assertEqual(pair["counts"]["mixed"],0)

    def test_same_camera_in_both_groups(self):
        a, b, c, d = (1,"a"),(2,"b"),(3,"c"),(3,"d")
        row = [point("p",0,a,c),point("q",.1,b,d)]
        pair = profile([row],[{a:"x",b:"x"}],[{}],[1,2,3],15)["1-2"]
        self.assertEqual(pair["counts"]["sharedCamera"],1)
        self.assertEqual(pair["counts"]["uncertain"],1)

    def test_reject_bad_clock_and_empty_distributions(self):
        with self.assertRaises(ValueError):
            profile([[]],[],[],[1,2],15)
        self.assertIsNone(summary([])["p95"])
