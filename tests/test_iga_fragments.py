import unittest
from packages.iga.contracts import Observation
from packages.iga.fragments import evidence, fragments


def point(i,t,x=0,local="L",q=.9):
    return Observation(str(i),"s","a",0,t,(x,0,x+20,60),q,local=local)


class Fragments(unittest.TestCase):
    def test_ambiguity_split(self):
        audit=[]
        self.assertEqual(len(fragments([point(1,0),point(2,.1),point(3,.1,1)],audit)),3)
        self.assertTrue(audit)

    def test_local_independent(self):
        self.assertEqual(len(fragments([point(1,0),point(2,.1,1,"new")],[])),1)
        self.assertEqual(len(fragments([point(1,0),point(2,.1,90)],[])),2)

    def test_missing_motion(self):
        left=(point(1,0),)
        e=evidence(left,(point(2,5),),10)
        self.assertFalse(e["supported"])
        self.assertIsNone(e["features"]["motion"])
        self.assertEqual(e["weights"]["motion"],0)
        self.assertIsNone(evidence(left,(point(3,11),),10))
