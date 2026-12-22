import unittest
from packages.identity.gap_consensus import recover


def frame(key="a",n=2):
    return [dict(id=key,x=0,y=0,sources=[(i,"1") for i in range(1,n+1)])]


class BridgeTest(unittest.TestCase):
    def test_bridge(self):
        rows=[frame(),frame("b"),frame("b"),frame()]
        for mode in ("one","two","closed"):
            self.assertEqual(recover(rows,2,mode)[0],[frame()]*4)
        self.assertFalse(recover(rows,1,"one")[1])
        self.assertEqual(rows[1][0]["id"],"b")
        self.assertIs(recover(rows,1)[0],rows)
        rows[1]=frame("b",3)
        self.assertFalse(recover(rows,2,"closed")[1])
        rows[1]=[]
        self.assertFalse(recover(rows,2,"one")[1])

    def test_conflicts(self):
        self.assertFalse(recover([frame(),frame("b"),frame(),frame("b")],2,"one")[1])
        self.assertFalse(recover([frame(),frame("b",1),frame()],1,"two")[1])
        extra=dict(id="b",x=1,y=0,sources=[(3,"1")])
        self.assertFalse(recover([frame()+[extra],frame("b"),frame()],2,"one")[1])
        mid=[dict(id="x",sources=[(1,"1")]),dict(id="y",sources=[(2,"1")])]
        self.assertFalse(recover([frame(),mid,frame()],2,"one")[1])
