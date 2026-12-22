"""O11. Kiểm toàn bộ cách phân hai nhóm và phản ví dụ về support phụ thuộc khung."""
from dataclasses import replace
from itertools import combinations,product
from random import Random
from unittest import TestCase

from packages.core2 import exchange as e
from scripts.core2 import exchange_oracle as oracle


def partitions(a,b):
    points = tuple(sorted(a+b))
    found = set()
    for bits in product((0,1),repeat=len(points)-1):
        x,y = [points[0]],[]
        for z,flag in zip(points[1:],bits,strict=True):
            (y if flag else x).append(z)
        if not y or tuple(x) in (a,b):
            continue
        if all(len({v[0] for v in group})==len(group) for group in (x,y)):
            found.add(tuple(sorted((tuple(x),tuple(y)))))
    return found


class ExchangeTest(TestCase):
    def test_exhaustive_cuts(self):
        for n in range(1,6):
            for m in range(1,n+1):
                for overlap in range(m+1):
                    a = tuple((j+1,"a") for j in range(n))
                    b = tuple((j+1,"b") for j in range(n-overlap,n-overlap+m))
                    actual = list(e.enumerate_cuts(0,1,a,b))
                    known = partitions(a,b)
                    self.assertEqual(len(actual),len(known))
                    self.assertEqual({tuple(sorted(c.after)) for c in actual},known)
                    for c in actual:
                        self.assertEqual(e.apply((a,b),(c,)),c.after)

    def test_invalid(self):
        a = ((1,"x"),(2,"a"))
        b = ((1,"y"),(2,"b"))
        swap, = e.enumerate_cuts(0,1,a,b)
        self.assertEqual(swap.rank,1)
        with self.assertRaises(ValueError):
            list(e.enumerate_cuts(0,1,a,a))
        with self.assertRaises(ValueError):
            list(e.enumerate_cuts(0,1,a,b,limit=1))
        for plan in ((swap,swap),(replace(swap,rank=2),),(replace(swap,after=(a,b)),)):
            with self.assertRaises(ValueError):
                e.apply((a,b),plan)
        for val in (0,-1,False,float("inf")):
            with self.assertRaises(ValueError):
                e.select([(swap,val)])

    def test_conditional_maximum(self):
        groups = tuple(((1,str(j)),(2,str(j))) for j in range(4))
        a,b,c,d = [next(e.enumerate_cuts(i,j,groups[i],groups[j]))
                   for i,j in ((0,1),(2,3),(1,2),(0,3))]
        ranked = [(a,7),(b,3),(c,6),(d,3)]
        self.assertEqual(e.select(ranked),(10,(a,b)))
        # Hai thay đổi chỉ bị từ chối khi áp dụng đồng thời.
        self.assertEqual(e.select(ranked,lambda plan: {a,b}!=set(plan)),(9,(d,c)))
        self.assertEqual(e.select(ranked,lambda plan: len(plan)==1),(7,(a,)))
        self.assertEqual(e.select(ranked,lambda plan: False),(0,()))

    def test_pairs_with_partial_truth(self):
        a = ((1,"x"),(2,"a"))
        b = ((1,"y"),(2,"b"))
        members = (a,b)
        ballots = {a[0]:"A",b[1]:"A",a[1]:"B",b[0]:"B"}
        options = list(oracle.options(members,[0,1],set(),ballots))
        (op,n,legal), = options
        self.assertFalse(legal)
        self.assertEqual(n,2)
        self.assertEqual(list(oracle.options(members,[0,1],op.pairs("after"),ballots)),[(op,2,True)])
        self.assertFalse(list(oracle.options(members,[0],op.pairs("after"),ballots)))
        self.assertFalse(list(oracle.options(members,[0,1],op.pairs("after"),{a[0]:"A"})))

    def test_compare_exhaustively_with_combinations(self):
        rng = Random(191)
        groups = tuple(((1,str(j)),(2,str(j)),(3,str(j))) for j in range(6))
        pool = [c for i,j in combinations(range(len(groups)),2)
                for c in e.enumerate_cuts(i,j,groups[i],groups[j])]
        for _ in range(80):
            cases = [(c,rng.randrange(1,18)) for c in rng.sample(pool,10)]
            rejected = set(rng.sample([p[0] for p in cases],3))
            def accept(plan):
                return not set(plan)&rejected and (len(plan)<2 or sum(op.left for op in plan)%3!=1)
            gold = 0
            for size in (1,2,3):
                for choice in combinations(cases,size):
                    edits,values = zip(*choice,strict=True)
                    if len({v for c in edits for v in (c.left,c.right)})==2*size and accept(edits):
                        gold = max(gold,sum(values))
            best,plan = e.select(cases,accept)
            self.assertEqual(best,gold)
            self.assertTrue(accept(plan))
            self.assertEqual(sum(dict(cases)[op] for op in plan),best)
            e.apply(groups,plan)
