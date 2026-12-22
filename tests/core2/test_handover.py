"""O12. Tách đoạn theo chuỗi camera, cổng thời gian và cận đã bỏ đỉnh 0."""
from itertools import combinations
from random import Random
from unittest import TestCase

from scripts.core2 import handover_oracle as model
from packages.core2 import handover as h
from packages.core2.trajectory import Anchor


def p(t,*tracks):
    return Anchor(t,0,(0.,0.),frozenset(tracks),tuple(tracks))


def block(k,*points):
    return h.intervals.Interval(k,points)


class TestHandover(TestCase):
    def test_chain(self):
        section = block("g",p(0,1),p(1,1,2),p(2,2),p(3,2,3),p(4,4))
        expected = dict(whole=[0],handover=[0,4],witness=[0,2,4],clock=[0,3])
        for cut in h.CUTS:
            parts = h.split(section,cut,3)
            self.assertEqual([v.first for v in parts],expected[cut])
            self.assertEqual(tuple(z for v in parts for z in v.points),section.points)
        with self.assertRaises(ValueError):
            h.split(block("g",p(2,1),p(2,1)),"whole",15)

    def test_edge_limit(self):
        chunks = [block("a",p(0,1)),block("b",p(45,2)),block("c",p(46,3)),block("a",p(99,1))]
        self.assertEqual(h.candidates(chunks,15),[(0,1),(0,3),(1,2)])
        with self.assertRaises(ValueError):
            h.candidates(chunks[::-1],15)
        with self.assertRaises(ValueError):
            h.old_edges([chunks[0],chunks[0]])

    def test_pruning_zero_reward_vertices(self):
        rng = Random(342)
        for _ in range(65):
            blocks = [block(i,p(i,1),p(i+rng.randrange(1,4),1)) for i in range(8)]
            all_arcs = [(i,j) for i,j in combinations(range(len(blocks)),2) if blocks[i].last<blocks[j].first]
            matrix = [[rng.randrange(5) if rng.random()<.45 else 0 for _ in blocks] for _ in range(3)]
            small = model.any_delay(blocks,matrix)
            complete = model.dag.bounds(matrix,all_arcs)
            out = model.solve(matrix,small)
            self.assertTrue(complete["exact"] and out["exact"])
            self.assertEqual(complete["lower"],out["lower"])
            self.assertEqual(complete["relaxed"],sum(out["individualUpper"]))
