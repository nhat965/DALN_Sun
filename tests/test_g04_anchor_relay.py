"""T12/T13 · Giao neo trên dữ liệu synthetic trong một phiên."""
from copy import deepcopy
import unittest

from packages.identity import anchor_relay as a


def clip():
    rows=[]
    for t in range(80):
        group=[[1,"a"],[2,"b"]] if t<40 else [[2,"b"],[3,"c"]]
        if t==39:
            group.append([3,"c"])
        if t==40:
            group.append([1,"a"])
        rows.append([dict(id="A" if t<40 else "B",x=1.+t*.01,y=3.,sources=group)])
    return rows


class Relay(unittest.TestCase):
    def test_unchanged_when_off(self):
        f=clip()
        self.assertIs(a.refine(f,15)[0],f)

    def test_pair_change(self):
        for mode in ("component","original_edges","checked","checked_edges"):
            f=clip()
            original=deepcopy(f)
            out,logs=a.refine(f,15,mode=mode)
            self.assertEqual([(e["t"],e["linked"]) for e in logs],[(40,40)])
            self.assertEqual(out,[[dict(row[0],id="A")] for row in f])
            self.assertEqual(f,original)

    def test_gap_cut_and_protection(self):
        for kind in ("cut","gap","protected","motion"):
            f=clip()
            if kind=="gap":
                f[37][0]["sources"].pop()
            if kind=="motion":
                f[40][0]["x"]+=1.
            cuts=[dict(t=38,source=[2,"b"])] if kind=="cut" else []
            protected=["B"] if kind=="protected" else []
            self.assertEqual(a.refine(f,15,cuts,mode="checked",protected=protected),(f,[]))

    def test_length_before_ranking_and_unrelated_rival(self):
        def track(lo,hi,split):
            return {i:({(1,"b" if i>=split else "a")},(1.,1.)) for i in range(lo,hi)}
        tracks=dict(A=track(0,46,41),B=track(40,80,100),C=track(38,49,100))
        e=dict(t=40,old="A",new="B")
        too_short=dict(e,t=45)
        rival=dict(e,new="C")
        self.assertEqual(a._eligible([e,too_short,rival],tracks,15),[e,rival])
        far=dict(e,t=60)
        self.assertEqual(a._eligible([e,far],tracks,15),[e,far])

    def test_guard_uses_real_boxes_from_same_camera(self):
        f=clip()
        for mode in ("long","quorum"):
            self.assertFalse(a.refine(f,15,mode=mode)[1])
        with self.assertRaises(ValueError):
            a.refine(f,15,mode="boxes")
        local={c:[[[k,20,10,60,160,.9]] for _ in f] for c,k in enumerate("abc",1)}
        self.assertTrue(a.refine(f,15,mode="boxes",local=local)[1])
        for c in (1,2):
            local[c][39][0][4]=360
        self.assertFalse(a.refine(f,15,mode="boxes",local=local)[1])

    def test_invalid(self):
        for hz in (False,0,15.):
            with self.assertRaises(ValueError):
                a.refine(clip(),hz,mode="checked")
        with self.assertRaises(ValueError):
            a.refine(clip(),15,[dict(source=[7,"b"],t=1)],mode="checked")
