"""Đoạn hai nhóm, thử synthetic."""
from unittest import TestCase
from packages.identity import paired_tracks as model


class Tracks(TestCase):
    def test_unordered_rows_preserve_pairs_and_anchors(self):
        a = dict(id="a",x=0.,y=0.,sources=[[1,"a"],[2,"b"]])
        b = dict(id="b",x=.3,y=.4,sources=[[3,"c"]])
        merged = dict(a,sources=a["sources"]+b["sources"])
        frames = [[merged],[a,b],[b,a],[merged]]
        segment, = model.runs(frames)
        self.assertEqual(segment,[(1,0,1),(2,1,0)])
        self.assertEqual(model.geometry(frames,segment),(.5,0.))
        self.assertEqual(model.support(frames,segment,2),(1,1))

    def test_disjoint_cameras_and_no_bridge(self):
        a = dict(id="a",x=0.,y=0.,sources=[[1,"a"]])
        b = dict(id="b",x=.3,y=.4,sources=[[2,"b"]])
        self.assertEqual(len(list(model.runs([[a,b],[],[a,b]]))),2)
        self.assertFalse(list(model.runs([[a,dict(b,sources=[[1,"b"]])]])))
        with self.assertRaises(ValueError):
            list(model.runs([[a,a]]))
