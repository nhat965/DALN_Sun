from unittest import TestCase
from packages.core2 import witnesses as w


a, b, c, d = (1,"1"), (2,"1"), (1,"3"), (2,"3")


def split(u="A", v="B", rival=True):
    return [dict(id=u, sources=[a,d] if rival else [a]), dict(id=v, sources=[b,c] if rival else [b])]


def merged():
    return [dict(id="A", sources=[a,b])]


def tokens(n):
    return [{a:0,b:0,c:0,d:0} for _ in range(n)]


class TestWitness(TestCase):
    def test_recurrence_and_boundaries(self):
        hist = w.History([split(),merged(),split("B","A"),split()],tokens(4),1,2)
        p = hist.proof(1,b,a)
        self.assertEqual((p.left.tick,p.right.tick), (0,2))
        self.assertEqual(tuple(v.tick for v in p.bridge), (0,3))
        self.assertNotEqual(p.left.owners,p.right.owners)
        self.assertTrue(p.separate_past and p.separate_future)
        self.assertIsNone(w.History([split(),merged(),split("B","A"),split()],
                                    tokens(4),1,1).proof(1,a,b).bridge)

    def test_camera_witness_and_reactivation(self):
        hist = w.History([split(rival=False),merged(),split()],tokens(3),15)
        p = hist.proof(1,a,b)
        self.assertTrue(p.separate_past)
        self.assertIsNone(p.left)
        self.assertFalse(p.both)
        starts = tokens(3)
        starts[2][a] = 2
        p = w.History([split(), merged(), split()], starts,15).proof(1,a,b)
        self.assertFalse(p.separate_future or p.both or p.bridge)

    def test_deny_invalid_groups(self):
        with self.assertRaises(ValueError):
            w.History([merged()+merged()],tokens(1),15)
        with self.assertRaises(ValueError):
            w.History([[dict(id="A",sources=[a,c])]],tokens(1),15)
        with self.assertRaises(ValueError):
            w.History([split()],tokens(1),15).proof(0,a,b)
