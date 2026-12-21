"""Các khe tổng hợp. Không dùng nhãn để ra quyết định."""
from copy import deepcopy
import unittest
from packages.identity.short_gap import refine


def clip(n=1):
    return [[dict(id="X" if 6<=t<6+n else "A",x=.01*t,y=1.,sources=[[1,"a"],[2,"b"]])]
            for t in range(12+n)]


class ShortGap(unittest.TestCase):
    def test_repair(self):
        for n in (1,2,3):
            f=clip(n)
            orig=deepcopy(f)
            self.assertIs(refine(f,15)[0],f)
            for mode in ("exclusive","majority"):
                rows,events=refine(f,15,mode=mode)
                self.assertEqual(rows,[[dict(row[0],id="A")] for row in f])
                self.assertEqual([(e["first"],e["last"]) for e in events],[(6,5+n)])
                self.assertEqual(f,orig)

    def test_veto(self):
        for bad in ("gap","move","duration","different","parallel","missing","conflict"):
            f=clip(4 if bad=="duration" else 1)
            if bad=="gap":
                f[5]=[]
            elif bad=="move":
                f[6][0]["x"]=2.
            elif bad=="different":
                f[6][0]["sources"][1][1]="d"
            elif bad=="parallel":
                f[5].append(dict(id="X",x=2.,y=1.,sources=[[3,"e"]]))
            elif bad=="missing":
                f[4][0]["sources"].pop()
            elif bad=="conflict":
                f[4][0]["id"]="Z"
            with self.subTest(reason=bad):
                self.assertEqual(refine(f,15,mode="majority"),(f,[]))

    def test_after_gap_caution(self):
        f=clip()
        f[1].append(dict(id="X",x=2,y=2.,sources=[[3,"k"]]))
        f[6][0]["sources"].append([3,"k"])
        self.assertTrue(refine(f,15,mode="majority")[1])
        for mode in ("strict","gap"):
            self.assertEqual(refine(f,15,mode=mode),(f,[]))
        f[1].pop()
        self.assertTrue(refine(f,15,mode="gap")[1])
        self.assertFalse(refine(f,15,mode="strict")[1])
        self.assertTrue(refine(clip(),15,mode="strict")[1])

    def test_malformed(self):
        f=clip()
        for hz in (0,False,15.):
            with self.assertRaises(ValueError):
                refine(f,hz,mode="majority")
        f[1].append(deepcopy(f[1][0]))
        with self.assertRaises(ValueError):
            refine(f,15,mode="majority")
