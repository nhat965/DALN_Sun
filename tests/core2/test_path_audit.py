"""Đối chiếu mốc có nhãn, phiếu thiếu, xung đột và tác động cá nhân."""
from unittest import TestCase
from scripts.core2 import path_audit as pa


def point(z):
    return dict(id=z,sources=[[1,z],[2,z]],x=0.,y=1.)


class Audit(TestCase):
    def test_partial_and_wrong(self):
        a,b = point("x"),point("y")
        original = [[a],[],[b]]
        changed = [[a],[],[dict(b,id="x")]]
        moves = pa.edits.delta(original,changed,15,pa.lifted.Config())
        votes = [{(1,"x"):"A"},{},{(1,"y"):"A"}]
        for end,kind in [({0:"A"},"samePartial"),({0:"B"},"differentConflict"),({},"unknownPartial")]:
            data = pa.verify_links(original,changed,moves,[{0:"A"},{},end],votes,15)
            self.assertEqual(data["added"]["counts"][kind],1)
            self.assertEqual(data["added"]["counts"]["gap"],1)
        votes[0].clear()
        self.assertEqual(1,pa.inspect(original,moves["added"],[{0:"A"},{},{0:"A"}],votes)
                         ["counts"]["sameInsufficient"])
        with self.assertRaises(ValueError):
            pa.verify_links(original,changed,{},[{0:"A"},{},{0:"B"}],votes,15)

    def test_gain_must_not_depend_on_one_track(self):
        fields = "tp fp fn strictMixed twoVotes mae p95 switches changesAfterGap known_other known_missing"
        metrics = dict.fromkeys((fields+" duplicateTicks other missing fragments issued").split(),0)
        def example(a,b):
            return dict(metrics=dict(metrics,idtp=a+b,idf1=(a+b)/200.),association={},extra={},
                        trajectories=[dict(trajectory=t,idtp=v,referenceTicks=100) for t,v in zip("ab",[a,b])])
        def check(x,y):
            return pa.compare(pa.gate.R1,example(x,y),example(1,1),dict(added=dict(counts={})),
                              dict(lostStarts=0,newStarts=0,anyWorse=0))
        self.assertFalse(check(4,1)["passed"])
        self.assertTrue(check(3,3)["passed"])
