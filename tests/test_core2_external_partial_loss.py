"""Ranh giới nửa ảnh và khôi phục đúng hộp gốc của D24."""
from unittest import TestCase

from scripts.core2 import transfer_partial_loss as loss


class PartialLossTest(TestCase):
    def test_half_plane_at_center_and_interleaved_indices(self):
        row = [[x-1,1,x+1,9,.6] for x in (49,50,25,70)]
        frames = [row, row, [], row]
        left,a,l = loss.restrict(frames,[(1,3)],100,"left")
        right,b,r = loss.restrict(frames,[(1,3)],100,"right")
        self.assertEqual(a[1],[1,3])
        self.assertEqual(b[1],[0,2])
        self.assertEqual(l["hiddenBoxes"]+r["hiddenBoxes"],4)
        self.assertEqual(l["affected"],1)
        self.assertEqual((left[0],right[-1]),(row,row))
        restored = loss.remap([[2],[1,0],[],[2]],a)
        self.assertEqual(restored,[[2],[3,1],[],[2]])
        self.assertEqual(len(row),4)

    def test_no_invalid_crosswalk(self):
        self.assertRaises(ValueError,loss.remap,[[0,0]],[[3,4]])
        self.assertRaises(ValueError,loss.remap,[[1]],[[0]])
        self.assertRaises(ValueError,loss.restrict,[[]],[(0,2)],10,"whole")
        self.assertRaises(ValueError,loss.restrict,[[]],[(0,1)],10,"other")
