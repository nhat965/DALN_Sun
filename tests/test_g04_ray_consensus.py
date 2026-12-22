"""Điểm chân synthetic và hai người cạnh nhau."""
from copy import deepcopy
from unittest import TestCase
from packages.identity import ray_consensus as model


def example():
    a = dict(id="a",x=1.,y=1.,sources=[[1,"u"],[2,"v"]])
    b = dict(id="b",x=1.6,y=1.,sources=[[3,"w"]])
    combined = dict(a,sources=a["sources"]+b["sources"])
    feet = {(1,"u"):(1.,1.),(2,"v"):(1.,1.),(3,"w"):(1.1,1.)}
    return deepcopy([[combined],[a,b],[b,a],[combined]]), [dict(feet) for _ in range(4)]


class Consensus(TestCase):
    def test_short_restores_whole_interval_even_with_reordered_boxes(self):
        frames, feet = example()
        old = deepcopy(frames)
        for mode in model.MODES:
            out, changes = model.refine(frames,feet,15,mode=mode)
            self.assertEqual(len(changes),2)
            self.assertEqual(out, [frames[0]]*4)
            self.assertEqual(frames,old)

    def test_missing_ray_or_rival_stops_entire_interval(self):
        for fault in ("lost","far","nan","rival"):
            frames, feet = example()
            if fault=="rival":
                frames[1].append(dict(id="c",x=1.3,y=1.,sources=[[4,"new"]]))
                feet[1][4,"new"] = (1.,1.)
            else:
                feet[1][1,"u"] = dict(lost=None,far=(4.,1.),nan=(float("nan"),1.))[fault]
            self.assertFalse(model.refine(frames,feet,15,mode="rays")[1])

    def test_both_sides_and_disabled(self):
        frames, feet = example()
        self.assertIs(model.refine(frames,None,0)[0],frames)
        self.assertFalse(model.refine(frames[1:],feet[1:],15,mode="two_sides")[1])
        self.assertEqual(len(model.refine(frames[1:],feet[1:],15,mode="one_side")[1]),2)
        self.assertFalse(model.refine(frames[1:3],feet[1:3],15,mode="one_side")[1])
