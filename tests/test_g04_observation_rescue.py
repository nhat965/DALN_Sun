"""T06 · Thử nguồn có mặt trong hộp nhưng chưa lên sàn (synthetic)."""
from copy import deepcopy
import unittest
from packages.identity import observation_rescue as r


def scene():
    def p(k,x,z):
        return dict(id=k,x=x,y=2.,sources=[[c,key] for c,key in z])
    a = [(1,"a"),(2,"a"),(7,"a")]
    b = [(1,"b"),(2,"b"),(7,"b")]
    left = [p("A",1.,a),p("B",1.8,b)]
    middle = [p("C",1.35,[a[0],b[1]]),p("B",1.8,[b[0],b[2]])]
    right = [p("A",1.02,a),p("B",1.78,b)]
    local = {c:[[[k,x,5,x+50,200,.9] for k,x in (("a",35),("b",100))] for _ in range(3)]
             for c in (1,2,7)}
    return [left,middle,right],local


class Rescue(unittest.TestCase):
    def test_identity_and_ablation(self):
        f,l = scene()
        before = deepcopy(f)
        self.assertEqual(r.propose(f,l,15),[])
        e = r.propose(f,l,15,enabled=True)
        self.assertEqual(len(e),1)
        self.assertEqual(e[0]["added"],2)
        self.assertIs(r.apply(f,e),f)
        self.assertEqual(r.apply(f,e,ids=True)[1][0],dict(f[1][0],id="A"))
        self.assertEqual(r.apply(f,e,sources=True)[1][0]["sources"],f[0][0]["sources"])
        self.assertAlmostEqual(r.apply(f,e,position=True)[1][0]["x"],1.01)
        self.assertEqual(f,before)

    def test_vetoes(self):
        for kind in ("missing","score","edge","transfer","ambiguous","fast"):
            f,l=scene()
            if kind=="missing":
                l[7][1].pop(0)
            if kind=="score":
                l[2][1][0][-1]=.35
            if kind=="edge":
                l[7][1][0][1]=1
            if kind=="transfer":
                f[1].append(dict(id="D",x=4,y=2,sources=[[7,"a"]]))
            if kind=="ambiguous":
                f[1][1]["sources"]=[[1,"b"],[2,"a"]]
                f[1][1]["x"]=1.35
            if kind=="fast":
                f[2][0]["x"]=2
            with self.subTest(kind=kind):
                self.assertEqual(r.propose(f,l,15,enabled=True),[])

    def test_clipped_requires_independent_intact_camera(self):
        f,l = scene()
        for c in (1,2):
            for frame in l[c]:
                for box in frame:
                    box[4] = 359.
        self.assertEqual(r.propose(f,l,15,enabled=True),[])
        self.assertEqual(len(r.propose(f,l,15,enabled=True,clipped=True)),1)
        l[7][1][0][4]=359.
        self.assertEqual(r.propose(f,l,15,enabled=True,clipped=True),[])

    def test_invalid(self):
        f,l=scene()
        for hz in (True,0,15.):
            with self.assertRaises(ValueError):
                r.propose(f,l,hz,enabled=True)
        with self.assertRaises(ValueError):
            r.propose(f,l|{3:[]},15,enabled=True)
        with self.assertRaises(ValueError):
            r.propose(f,{},15,enabled=True)
        l[1][1].append(l[1][1][0])
        with self.assertRaises(ValueError):
            r.propose(f,l,15,enabled=True)
