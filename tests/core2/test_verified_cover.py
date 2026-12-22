"""R29. Phản ví dụ hòa do thứ tự mã, thời gian vượt rào và nhật ký một phía."""
from itertools import combinations, product
from random import Random
from unittest import TestCase

from scripts.core2 import runtime

runtime.bootstrap()
from packages.core2 import path_consensus as old, verified_cover as new, lifted


def point(name,*sources,x=1.):
    return dict(id=name,x=x,y=1.,sources=[[c,str(c)] for c in sources])


def starts(rows):
    return [{tuple(z):0 for p in f for z in p["sources"]} for f in rows]


class Gate(TestCase):
    def test_tied_crossover(self):
        arcs = []
        for a,b in [("C","D"),("D","C")]:
            rows = [[point("A",1,2),point("B",3,4)],[point(a,1,4),point(b,3,2)]]
            history = starts(rows)
            before,change,_ = old.refine(rows,history,15,"consensus")
            self.assertNotEqual(before,rows)
            arcs.append({(d["i"],d["j"]) for d in change["added"]})
            after,delta,report = new.refine(rows,history,15)
            self.assertFalse(delta["added"])
            self.assertEqual(after,rows)
            self.assertEqual([p["rejected"] for p in report["plans"]],["ambiguous","ambiguous"])
        self.assertNotEqual(*arcs)

    def test_wide_horizon(self):
        a,b = point("a",1,2),point("b",3,4)
        rows = [[a]]+[[] for _ in range(45)]+[[b]]
        wide = lifted.Config(horizon=4)
        self.assertTrue(old.refine(rows,starts(rows),15,"consensus",wide)[1]["added"])
        for cfg in (wide,lifted.Config(slack=.9),lifted.Config(speed=3.)):
            with self.assertRaises(ValueError):
                new.refine(rows,starts(rows),15,cfg=cfg)
        self.assertFalse(new.refine(rows,starts(rows),15)[1]["added"])
        rows.pop(1)
        self.assertTrue(new.refine(rows,starts(rows),15)[1]["added"])

    def test_secondary_only(self):
        rows = [[point("A",1,2)],[point("B",1,2,x=1.25),point("C",3,4)]]
        changes,log = new.refine(rows,starts(rows),15)[1:]
        self.assertFalse(changes["added"])
        self.assertEqual(log["exclusive"],[dict(edge=(0,2),operation="add",rejected="motionOnly")])

    def test_margins_against_all_matchings(self):
        rng = Random(19002)
        tested = 0
        for n in range(2,6):
            for _ in range(26):
                arcs = list(combinations(range(n),2))
                costs = {e:rng.randrange(6) for e in arcs}
                prior = {(i,i+1) for i in range(n-1) if rng.random()<.35}
                chosen = old.solve(n,costs,prior)
                best = sum(costs[e] for e in chosen)
                for forbid in chosen-prior:
                    opt = 0
                    for mask in product(range(2),repeat=len(arcs)):
                        subset = {a for a,y in zip(arcs,mask,strict=True) if y}
                        if (forbid not in subset and
                                len(subset)==len(dict(subset))==len(set(dict(subset).values()))):
                            opt = max(opt,sum(costs[x] for x in subset))
                    self.assertEqual(best-opt,new.loss_without(n,costs,prior,chosen,forbid))
                    tested += 1
        self.assertGreater(tested,80)
