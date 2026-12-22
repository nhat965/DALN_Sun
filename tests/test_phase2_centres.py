import unittest

from scripts.phase2_centres import resolve,anchors


class TestCentres(unittest.TestCase):
    def test_ambiguity(self):
        def g(x,*k):
            return dict(x=x,y=0,sources=[[i,"a"] for i in k],logit=1)
        old=[g(0,1,2),g(1,3,4)]
        new=[g(.3,1,3),g(.7,2,4)]
        self.assertIsNone(resolve(old,new,{},{},"joint"))
        old=[g(0,1,2,5),g(1,3,4,6)]
        new=[g(.3,1,3,5),g(.7,2,4,6)]
        self.assertEqual(resolve(old,new,{},{},"joint"),new)
        self.assertEqual(resolve(old,new,{},{},"sources")[0]["x"],0)
        self.assertEqual(resolve(old,new,{},{},"position")[0]["sources"],old[0]["sources"])
        self.assertIsNone(resolve(old,new,anchors(old),anchors(old),"motion"))
        self.assertEqual(resolve(old,new,anchors(new),anchors(new),"motion"),new)
