"""D25. Chỉ đối chiếu sai lệch trên giao của cả bốn phép chiếu."""
from unittest import TestCase
from scripts.core2 import transfer_footpoint as foot


class FootpointTest(TestCase):
    def test_horizontal_and_vertical(self):
        ref = (10,5,20,40)
        self.assertEqual(foot.feet((12,3,28,50),ref),((20.,50),(15.,50),(20.,40),(15.,40)))
        self.assertIsNone(foot.feet((12,3,28,358),ref))
        for cropped in ((2,5,20,40),(5,5,638,40),(5,5,20,358)):
            self.assertEqual(foot.feet(ref,cropped),())

    def test_shared_cases(self):
        items = [(.8,.4,.9,.5),(.4,.5,.6,.8),(.2,.3,None,.7)]
        a,b,c,d = foot.quantify(items,5,2,"stable")
        self.assertEqual((a["cropped"],a["eligible"],a["common"]),(2,3,2))
        self.assertEqual((b["entered"],b["left"],b["share"]),(1,0,1))
        self.assertEqual((c["valid"],c["left"],c["share"]),(2,1,0))
        self.assertEqual((d["entered"],d["left"],d["share"]),(1,1,.5))
        self.assertIsNone(foot.quantify([],0,1,"full")[0]["p50"])
        self.assertRaises(ValueError,foot.quantify,[(1,1,-1,1)],1,1,"full")
