"""Hai đường synthetic ở biên chuyển vai trò."""
from copy import deepcopy
import unittest

from packages.identity import lifted_relay as model


def clip():
    result = []
    for j in range(240):
        row = [dict(id="a" if j<120 else "b", x=1., y=0., sources=[[1,"u"],[2,"v"],[3,"w"]])]
        if j in (118,120):
            row.append(dict(id="b" if j<120 else "a", x=1.6, y=0., sources=[[4,"x"]]))
        result.append(row)
    return result


class Lifted(unittest.TestCase):
    def test_keep_both_paths(self):
        rows = clip()
        before = deepcopy(rows)
        for mode in model.MODES:
            output, log = model.refine(rows,10,mode=mode)
            self.assertEqual([row[0]["id"] for row in output], ["a"]*len(rows))
            self.assertEqual(len(log[0]["edges"]),2)
            self.assertTrue(all(len({p["id"] for p in row}) == len(row) for row in output))
            self.assertEqual(rows,before)

    def test_reject_intervening_track_and_protected_names(self):
        rows = clip()
        for mode in model.MODES:
            self.assertFalse(model.refine(rows,10,mode=mode,protected=["b"])[1])
        rows[119].append(dict(id="c",x=1.6,y=0.,sources=[[4,"x"]]))
        for mode in model.MODES:
            self.assertFalse(model.refine(rows,10,mode=mode)[1])

    def test_exclude_weak_votes_and_broken_sources(self):
        _, tracks = model.pair.boundary._ledger(clip())
        anchors = model._anchors(tracks, ("a","b"), 0, 10, {(1,"u"):[11]},10)
        self.assertEqual(anchors, {(2,"v"):"a", (3,"w"):"a"})
        self.assertFalse(model._anchors(tracks, ("a","b"), 0, 2, {},10))

    def test_no_effect_when_disabled(self):
        rows = clip()
        self.assertIs(model.refine(rows,0)[0],rows)
        with self.assertRaises(ValueError):
            model.refine(rows,10,mode="test")
