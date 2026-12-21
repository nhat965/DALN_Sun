"""Kiểm M09 với ba góc synthetic, không cần bản dựng thật."""
import unittest
import numpy as np
from scripts.shopmap_pair_stability import classify, evaluate


def mock_extract(xyz,labels,sources,w,h,step):
    ids=sorted(set(int(i) for i in sources))
    def box(name,views,x):
        return dict(id=name,views=[f"C{i+1}" for i in views],kind="shelf",rect=[x,0,x+1,1])
    data=[box("shared",ids,1)]
    if 0 in ids:
        data.append(box("single",[0],0))
    return data,None,None


class TestPairStability(unittest.TestCase):
    def test_disabled(self):
        self.assertIsNone(evaluate({},None,None))

    def test_counts_and_pair_coverage(self):
        cloud=(np.ones((3,3)),np.zeros(3),np.arange(3))
        scene=dict(width=2,depth=2,cameras=[dict(id=c) for c in ("C1","C2","C3")],
                   quality=dict(grid_m=.1),objects=mock_extract(*cloud,2,2,.1)[0])
        out=evaluate(scene,cloud,mock_extract,enabled=True)
        self.assertEqual(out["warnings"],dict(single=["single"],unstable=["single"]))
        self.assertEqual(len(out["folds"]),3)
        self.assertEqual(sum(r["shelves"]["single"]["flagLost"] for r in out["folds"]),2)
        self.assertEqual(sum(r["shelves"]["single"]["clearKept"] for r in out["folds"]),3)
        self.assertEqual(out["folds"][0]["shelves"]["footprintIoU"],.5)

    def test_empty_and_too_few_views(self):
        self.assertEqual(sum(classify([],{},[]).values()),0)
        with self.assertRaises(ValueError):
            evaluate(dict(cameras=[{},{}]),None,None,enabled=True)
