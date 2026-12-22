"""D11R. Kiểm độc lập việc tráo thời điểm, biên hộp và tái kích hoạt."""
from random import Random
from unittest import TestCase

from scripts.core2 import pair_index as a
from packages.core2 import witnesses


class PairIndexTests(TestCase):
    def test_gap_and_reactivation(self):
        rows = []
        for t in range(5):
            status = "PREDICTED" if t==2 else "OBSERVED"
            tracks = [["1",None,"ACTIVE",status,t==4]]
            observations = [] if t==2 else [dict(camera=3,local="1")]
            rows.append(dict(t=t,detector={"3":{"tracks":tracks}},observations=observations))
        series = a.independent_starts(rows)
        self.assertEqual([x.get((3,"1")) for x in series],[0,0,None,3,4])

    def test_counterexample_same_totals(self):
        p,q,r = (1,"0"),(2,"0"),(1,"1")
        rows = [[dict(id="a",sources=[p,q])],
                [dict(id="a",sources=[p]),dict(id="b",sources=[q,r])],
                [dict(id="a",sources=[p,q])]]
        clocks = [{p:0,q:0},{p:0,q:0,r:1},{p:0,q:0}]
        splits, rivals = a.periods(rows,clocks)
        h = witnesses.History(rows,clocks,15)
        a.assert_periods(splits,rivals,h)
        key = ((*p,0),(*q,0))
        self.assertEqual(rivals[key],[(1,(1,))])
        with self.assertRaisesRegex(ValueError,"giờ tách"):
            a.assert_periods({**splits,key:[2]},rivals,h)
        with self.assertRaisesRegex(ValueError,"đối thủ"):
            a.assert_periods(splits,{**rivals,key:[(1,(2,))]},h)
        votes = [{p:"a",q:"a"},{},{p:"b",q:"a"}]
        quality = [{z:"stable" for z in frame} for frame in votes]
        first = a.event_table(rows,clocks,votes,quality,splits)
        second = a.event_table(rows,clocks,list(reversed(votes)),quality,splits)
        self.assertNotEqual(a.digest(first),a.digest(second))

    def test_clipping_on_four_edges(self):
        rng = Random(71)
        for _ in range(500):
            x,y = rng.randrange(-25,653),rng.randrange(-30,365)
            b = (x,y,x+28,y+55)
            ref = (x+3,y-3,x+30,y+49)
            self.assertAlmostEqual(a._iou(a._rect(b),a._rect(ref)),a.score.metric.audit.overlap(b,ref))
        self.assertIsNone(a.mutual([.51,.42],[.1,.1]))
        self.assertIsNone(a.mutual([.75,.25],[.70,.1]))
        self.assertEqual(a.mutual([.75,.25],[.6,.1]),0)
