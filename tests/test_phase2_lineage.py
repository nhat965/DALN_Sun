"""Dữ liệu synthetic cho truy vết nguồn."""
import unittest
from packages.identity import source_lineage as model


class TestLineage(unittest.TestCase):
    def test_order_and_namespaces(self):
        local={2:[[["1"]]],1:[[["1"]]]}
        self.assertEqual(list(model.ordered({1:None,2:None},local,1)),[1,2])
        local[1][0].append(["1"])
        with self.assertRaises(ValueError):
            model.ordered({1:None,2:None},local,1)

    def test_detection(self):
        a=[2,3,20,80,.93]
        states=model.replay_camera([(0,[[0,0,2,3,.01],a]),(1,[])],[[["1",*a]],[]],15)
        self.assertEqual(states[0]["tracks"][0][1],1)
        self.assertEqual(states[1]["tracks"][0][1:4],[None,"LOST","PREDICTED"])

    def test_desync(self):
        for stream in ([(0,[]),(0,[])],[(1,[]),(0,[])],[(0,[])]):
            with self.assertRaises(ValueError):
                model.replay_camera(stream,[[],[]],15)

    def test_collision(self):
        tokens={(1,"a"),(1,"b"),(2,"a")}
        for bad in ([[[1,"a"],[1,"b"]]], [[[1,"a"]],[[1,"a"]]], [[[3,"x"]]]):
            with self.assertRaises(ValueError):
                model.membership([dict(sources=r) for r in bad],tokens)
        self.assertEqual(len(model.membership([dict(sources=[[1,"a"],[2,"a"]])],tokens)),2)

    def test_leak(self):
        with self.assertRaises(ValueError):
            model.split_check(dict(development=["recording/0"],held_out=["recording/0"]))
