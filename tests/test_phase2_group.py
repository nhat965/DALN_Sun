"""Tranh chấp nguồn synthetic, không dùng tên camera của cửa hàng thật."""
import unittest

from packages.identity.pre_group import blocked,index,regroup


class TestBefore(unittest.TestCase):
    def test_conflict(self):
        a,b=(8,"x"),(9,"x")
        first,second=(12,"a"),(12,"b")
        sides=[(a,first),(b,second)]
        now=[(a,b),(first,),(second,)]
        series=index([sides,sides,now,sides,sides])
        self.assertFalse(blocked(now,series,2,15,"off"))
        self.assertTrue(blocked(now,series,2,15,"anchored"))
        self.assertFalse(blocked(now,series[:3],2,15,"bilateral"))
        self.assertTrue(blocked(now,series[:3],2,15,"past"))
        points=[(z,[x,0.],1.) for z,x in zip((a,b,first,second),(.3,.31,.1,.6))]
        self.assertEqual(len(regroup(points,.72,set())),2)
        self.assertEqual([set(k) for _,k in regroup(points,.72,blocked(now,series,2,15,"bilateral"))],
                         list(map(set,sides)))

    def test_transitive(self):
        a,b,c=(1,"a"),(2,"b"),(3,"c")
        points=[(k,[i/10,0],1.) for i,k in enumerate((a,b,c))]
        self.assertEqual(len(regroup(points,.72,{frozenset([a,c])})),2)
        with self.assertRaises(ValueError):
            index([[(a,b),(a,c)]])
