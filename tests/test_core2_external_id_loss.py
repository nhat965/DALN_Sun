"""Mẫu nhỏ tổng hợp. Vét cạn mọi gán khả thi để kiểm nghiệm đồng hạng."""
from itertools import product
from unittest import TestCase
import numpy as np
from scripts.core2 import transfer_id_loss as loss


def brute(a):
    bank = []
    n,m = a.shape
    for cols in product(range(-1,m),repeat=n):
        actual = [j for j in cols if j!=-1]
        if len(set(actual))==len(actual):
            bank.append([int(a[i,c]) if c!=-1 else 0 for i,c in enumerate(cols)])
    best = max(map(sum,bank))
    optimal = [x for x in bank if sum(x)==best]
    return (best,list(map(min,zip(*optimal,strict=True))),list(map(max,zip(*optimal,strict=True))),
            [max(sum(x)-x[i] for x in bank) for i in range(n)])


class LossTest(TestCase):
    def test_exact_even_with_ties_and_sparse_inputs(self):
        rng = np.random.default_rng(22012)
        for n,m in ((1,0),(3,1),(2,3),(3,2),(4,4)):
            for _ in range(8):
                a = rng.integers(0,4,size=(n,m))
                self.assertEqual(loss.bounds(a),brute(a))
        a = np.array([[3],[3]])
        self.assertEqual(loss.bounds(a),(3,[0,0],[3,3],[3,3]))

    def test_two_people_compete_for_one_code(self):
        original = [([k],["g"],[(0,0)]) for k in "AB"]
        proposed = [([k],[k],[(0,0)]) for k in "AB"]
        a = loss.analyze(original,(2,2,.5,1))
        b = loss.analyze(proposed,(2,2,1.,2))
        self.assertEqual(a[0]["competing"],1)
        self.assertEqual(a[0]["ambiguous"],2)
        self.assertEqual(loss.compare(a,b)["uncertain"],2)
        self.assertEqual(loss.compare(a,b)["minOmit"],0)
        self.assertRaises(ValueError,loss.analyze,original,(2,2,1.,2))

    def test_multiple_boxes_do_not_create_more_people(self):
        frames = [(["A"],["a","b"],[(0,0),(0,1)]),(["A"],[],[]),(["A"],["c"],[(0,0)])]
        info,_ = loss.analyze(frames,(3,3,1/3,1))
        self.assertEqual((info["unsupported"],info["scattered"],info["competing"]),(1,1,0))
        self.assertRaises(ValueError,loss.analyze,[(["A"],["a"],[(0,0),(0,0)])],(1,1,1,1))
