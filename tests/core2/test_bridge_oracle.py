"""O13. Cầu có phiếu, cầu mâu thuẫn và phép chọn đường có cùng lợi ích."""
from itertools import combinations
from random import Random
from unittest import TestCase

from scripts.core2 import bridge_oracle as model


class BridgeOracleTest(TestCase):
    def test_bridge_policy(self):
        e = model.Evidence
        adjacent = [[],[0],[1]]
        for middle,levels in ((e(0,0,0,0,1),[False,True,True,True]),
                              (e(0,0,0,3,0),[False,False,True,True]),
                              (e(0,1,0,0,0),[False,False,False,True]),
                              (e(0,0,1,0,0),[False,False,False,True])):
            records = [e(5,0,0,0,5),middle,e(6,0,0,0,6)]
            for mode,ok in zip(model.MODES,levels,strict=True):
                path = model.optimize(records,adjacent,mode)
                self.assertEqual(path,(0,1,2) if ok else (2,))

    def test_lexicographic_optimum(self):
        rng = Random(72)
        for k in range(30):
            v = [model.Evidence(*(rng.randrange(3) for _ in range(5))) for _ in range(7)]
            edges = {(a,b) for a,b in combinations(range(len(v)),2) if rng.random()<.5}
            inc = model.dag.graph(len(v),sorted(edges))
            def score(path):
                fields = [sum(v[i][j] for i in path) for j in range(4)]
                return (fields[0],-fields[1],-fields[2],-fields[3],-len(path))
            for mode in model.MODES:
                paths = [p for m in range(len(v)+1) for p in combinations(range(len(v)),m)
                         if all(model.eligible(v[i],mode) for i in p)
                         and all(a in inc[b] for a,b in zip(p,p[1:]))]
                self.assertEqual(score(model.optimize(v,inc,mode)),max(map(score,paths)))
