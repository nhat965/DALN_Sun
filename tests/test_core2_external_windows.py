"""Ca giả lập cho phép rà soát ẩn ID EXT-D4."""
from fractions import Fraction
from unittest import TestCase

from scripts.core2 import transfer_windows as windows


class Windows(TestCase):
    def test_independent_time_strata(self):
        for n,hz in ((1452,Fraction("13093/1000")),(450,10)):
            result = windows.select("demo",n,hz)
            self.assertEqual(result,windows.select("demo",n,hz))
            self.assertEqual(len(result),6)
            for i,steps in enumerate(result.values()):
                self.assertGreaterEqual(steps[0],n*i//6)
                self.assertLess(steps[-1],n*(i+1)//6)
                self.assertEqual(len(set(steps)),9)
                self.assertEqual(steps[-1]-steps[0],round(3*hz))
        self.assertRaises(ValueError,windows.select,"demo",10,25)

    def test_shared_multiple_missing_and_boundary(self):
        boxes = [[1,0,0,15,20],[2,10,0,25,20]]
        points = [(5,10),(9,10),(11,10),(30,10)]
        self.assertEqual(windows.indices(boxes,points),["shared","shared","multiple","none"])
        base,stable = windows.visible(boxes,[(9,10),(20,10)])
        self.assertEqual(base,[0,1])
        # Khi điểm thứ nhất đi vào cả hai hộp thì hộp thứ hai cũng mất tính duy nhất.
        self.assertEqual(stable,["unstable","unstable"])
        self.assertEqual(windows.visible(boxes,[(2,10),(20,10)])[1],["unstable",1])
        self.assertRaises(ValueError,windows.checked,[[[1,2],[1,2],[0,0]]])

    def test_rebound_and_swapped_endpoints(self):
        times = list(range(9))
        arms = {key:[[[1,0,0,20,20],[2,30,0,50,20]] for _ in times] for key in windows.ARMS}
        arms["duel"][4][0][0] = 3
        arms["K14R"][-1][0][0] = 2
        arms["K14R"][-1][1][0] = 1
        marks = [[[10,10]]*3,[[40,10]]*3]
        unique = windows.examine(arms,times,marks)["stable"]
        self.assertEqual(unique["orderedPairs"],2)
        self.assertEqual(unique["arms"]["duel"]["rebound"],1)
        self.assertEqual(unique["arms"]["K14R"]["falseEnd"],2)
        self.assertEqual(unique["arms"]["K14R"]["worse"],1)
        self.assertEqual(unique["arms"]["K01R"]["improved"],1)
        self.assertEqual(windows.examine(arms,times,[])["unique"]["eligible"],0)
