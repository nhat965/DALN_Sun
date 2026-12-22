import unittest
from packages.identity.interval_exchange import interval


class ExchangeTest(unittest.TestCase):
    @staticmethod
    def frame(swap):
        return [dict(id=k,x=int(swap)^i,y=0,sources=[(1,str(int(swap)^i))]) for i,k in enumerate("ab")]

    def test_switches(self):
        rows=list(map(self.frame,[0,1,1,0]))
        result,events=interval(rows,15,"continuous")
        self.assertEqual(len(events),1)
        self.assertEqual([sorted((p["id"],p["x"]) for p in v) for v in result],[[("a",0),("b",1)]]*4)
        self.assertEqual(rows[1][0]["id"],"a")
        self.assertFalse(interval(rows,1,"motion")[1])
        self.assertFalse(interval(rows,15,"off")[1])
        self.assertFalse(interval(rows[:2]+[[]]+rows[2:],15,"votes")[1])

    def test_ambiguity(self):
        rows=list(map(self.frame,[0,1,0,1]))
        self.assertFalse(interval(rows,15,"motion")[1])
        rows.pop()
        for frame in rows:
            for p in frame:
                p["sources"]=[(1,p["id"])]
        self.assertTrue(interval(rows,15,"motion")[1])
        self.assertFalse(interval(rows,15,"votes")[1])
        with self.assertRaises(ValueError):
            interval([rows[0]*2],15,"motion")
