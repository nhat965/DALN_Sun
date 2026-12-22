"""D26. Thời điểm đầu ghi hình khác 0, không tính lặp và không lẫn nhãn giả."""
from collections import Counter
from unittest import TestCase

from scripts.core2 import gap_boxes as boxes


class TestGapBoxes(TestCase):
    def test_boundaries_and_samples(self):
        event = dict(gap=3,frame=1610,start=1614,changed=True,reasons={"noVote":2,"floor":1},band="short")
        index,events = boxes.new_table({"P01":[event]},1600)
        self.assertEqual(sorted(index),[(t,"P01") for t in (11,12,13)])
        z = events[0]
        z["total"] = Counter(lowIoU=1,unassigned=1)
        z["clearTicks"] = [11]
        result = boxes.summarize(events)
        self.assertEqual(result["summary"]["change_short"]["usable"],1)
        with self.assertRaises(ValueError):
            boxes.new_table({"P01":[event,event]},1600)

    def test_streak_and_iou(self):
        self.assertEqual(boxes.span([8,9,11,15,16,17]),3)
        self.assertEqual(boxes.span([]),0)
        with self.assertRaises(ValueError):
            boxes.span([4,4])
        truth = {"p":[-1,0,100,30]}
        self.assertIsNone(boxes.best_view("p",truth,[]))
        self.assertEqual(boxes.best_view("p",truth,[[200,0,300,30,.8],[0,0,30,30,.2]]),("partial","low"))
        self.assertEqual(boxes.best_view("p",truth,[[0,0,100,30,.1]]),("pass","boundary"))
