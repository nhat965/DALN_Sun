"""T15 · Chuyển hai vai trò trên các phiên synthetic."""
import unittest
from copy import deepcopy

from packages.identity import paired_relay as p


def clip():
    result=[]
    for t in range(240):
        row=[dict(id="a" if t<120 else "b",x=1.,y=0.,sources=[[1,"u"],[2,"v"],[3,"w"]])]
        if t in (118,120):
            row.append(dict(id="b" if t<120 else "a",x=1.6,y=0.,sources=[[4,"x"]]))
        result.append(row)
    return result


class Paired(unittest.TestCase):
    def test_original(self):
        f=clip()
        self.assertIs(p.refine(f,10)[0],f)
        for mode in ("bad",None):
            with self.assertRaises(ValueError):
                p.refine(f,10,mode=mode)

    def test_swap_records_both_edges_and_no_new_id(self):
        for mode in ("swap","flow"):
            f=clip()
            original=deepcopy(f)
            rows,events=p.refine(f,10,mode=mode)
            self.assertEqual(f,original)
            self.assertEqual([row[0]["id"] for row in rows],["a"]*len(rows))
            self.assertEqual(rows[120][1]["id"],"b")
            self.assertEqual(len(events),1)
            self.assertEqual(len(events[0]["edges"]),2)
            self.assertEqual({tuple(e["before"]) for e in events[0]["edges"]},{(118,"b"),(119,"a")})
            self.assertLess(events[0]["score"],events[0]["control"])

    def test_refuse_weak_reverse(self):
        for mode in ("swap","flow"):
            for kind in ("missing","far","reset","late"):
                f=clip()
                cuts=[]
                if kind=="missing":
                    f[120][1]["sources"]=[[4,"y"]]
                if kind=="far":
                    f[120][1]["x"]+=2.
                if kind=="reset":
                    cuts=[dict(t=120,source=[4,"x"])]
                if kind=="late":
                    f[100].append(f[118].pop())
                self.assertEqual(p.refine(f,10,cuts,mode=mode),(f,[]))

    def test_intervening_owner_breaks_new_link(self):
        f=clip()
        f[119].append(dict(id="third",x=1.6,y=0.,sources=[[4,"x"]]))
        for mode in ("swap","flow"):
            _,log=p.refine(f,10,mode=mode)
            self.assertFalse(log)

    def test_protection(self):
        f=clip()
        self.assertEqual(p.refine(f,10,mode="flow",protected=("a",)),(f,[]))
        self.assertEqual(p.refine(f,10,mode="flow",warnings=[dict(t=120,source=[1,"u"])]),(f,[]))

    def test_flow_restores_alternating_names(self):
        f=clip()
        for j in (124,127):
            f[j][0]["id"]="a"
        rows,events=p.refine(f,10,mode="flow")
        self.assertTrue(events)
        self.assertEqual([row[0]["id"] for row in rows],["a"]*len(rows))
        self.assertEqual(len(events[0]["edges"]),6)

    def test_source_order(self):
        f=clip()
        _,logs=p.refine(f,10,mode="flow")
        for row in f:
            for person in row:
                person["sources"].reverse()
            row.reverse()
        self.assertEqual(logs,p.refine(f,10,mode="flow")[1])
