from itertools import product
from random import Random
from unittest import TestCase

from scripts.core2 import runtime
runtime.bootstrap()
from packages.core2 import ownership as o, lifted


class TestOwnership(TestCase):
    def test_compare_enumeration(self):
        rng=Random(1213)
        for n in range(1,9):
            for _ in range(25):
                costs=[(rng.random()*3,rng.random()*3) for _ in range(n)]
                penalty=rng.random()*2
                def score(seq):
                    return sum(r[k] for r,k in zip(costs,seq,strict=True))+penalty*sum(a!=b for a,b in zip(seq,seq[1:]))
                total,path=o.viterbi(costs,penalty)
                self.assertAlmostEqual(total,score(path))
                self.assertAlmostEqual(total,min(map(score,product((0,1),repeat=n))))
        with self.assertRaises(ValueError):
            o.viterbi([(1,float("nan"))],.3)

    def test_single_outlier_and_retrieval(self):
        x=[(0.,.1),(0.,25.),(0.,.1)]
        self.assertEqual(o.policy(x,[1,1,1],"stable")[0],(1,1,1))
        self.assertEqual(o.policy(x,[1,1,1],"block")[0],(0,0,0))
        self.assertEqual(o.policy([(1.,20.)]*4,[1]*4,"stable")[0],(0,)*4)

    def test_removed_middle_creates_illegal_edge(self):
        rows=[[dict(id="A",x=x,y=0.)] for x in (1.,1.55,2.1)]
        keep,blocked=o.safe(rows,[({(1,0):"B"}, {})],15,lifted.Config())
        self.assertEqual(blocked,{0})
        self.assertEqual(keep,rows)

    def test_collision_and_chronology(self):
        points=[[dict(id=name,x=1.,y=0.) for name in ("A","B")]]
        keep,bad=o.safe(points,[({(0,0):"B"}, {})],15,lifted.Config())
        self.assertEqual(bad,{0})
        self.assertEqual(keep,points)
        row=dict(tick=0,slot=0,owners=["A","B"],left=0,right=0,prior="A")
        with self.assertRaises(ValueError):
            list(o.sequences(points,[row]))
