import unittest
from scripts.phase2_owner import apply


class TestOwner(unittest.TestCase):
    def test_young_owner(self):
        sources=[[1,"1"],[2,"1"]]
        def frame(key):
            return [dict(id=key,sources=sources)]
        for n,m in ((3,12),(12,3),(12,12)):
            rows=[frame("a")]*n+[frame("b")]*3+[frame("a")]*m
            e=dict(left=n-1,right=n+3,target="a",donor="b",sources=sources)
            output,changes=apply(rows,[e],15,"both")
            self.assertEqual(bool(changes),min(n,m)>=6)
            self.assertEqual(output[n][0]["id"],"a" if changes else "b")
            self.assertEqual(bool(apply(rows,[e],15,"before")[1]),n>=6)
            self.assertEqual(rows[n][0]["id"],"b")
