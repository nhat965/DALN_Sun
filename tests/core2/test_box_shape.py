"""D27. Kiểm biên hai chiều và dấu của đáy bằng dữ liệu tổng hợp."""
from unittest import TestCase
from scripts.core2 import box_shape as audit


class TestShape(TestCase):
    def test_sign_clipping(self):
        target = [-10,0,40,100]
        x = [0,0,40,45,.6]
        v = audit.shape(target,x)
        self.assertAlmostEqual(v["iou"],.45)
        self.assertAlmostEqual(v["bottom"],-.55)
        self.assertAlmostEqual(v["inside"],1)
        self.assertAlmostEqual(v["height"],.45)
        self.assertAlmostEqual(v["width"],1.)
        t = audit.Stats()
        t.add(target,x,True,False,True,.5)
        counts = t.report()["count"]
        self.assertEqual((counts["near"],counts["bottomHigh"],counts["clipped"]),(1,1,1))
        with self.assertRaises(ValueError):
            audit.shape(target,[0,0,0,1])

    def test_two_margins(self):
        ref = {"a":[0,0,100,100],"b":[0,0,40,100]}
        boxes = [[0,0,42,100,.2],[0,0,38,100,.9]]
        j,iou,x,y = audit.select("a",ref,boxes)
        self.assertEqual(j,0)
        self.assertLess(x,0)
        self.assertAlmostEqual(y,.04)
        self.assertAlmostEqual(iou,.42)
        self.assertIsNone(audit.select("a",ref,[]))
        self.assertIsNone(audit.select("a",ref,[[110,0,120,120,.9]]))
