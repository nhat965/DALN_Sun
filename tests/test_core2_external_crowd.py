"""Kiểm tra D16 bằng hộp giả lập. Không đọc dữ liệu ảnh hay phiên thật."""
from unittest import TestCase

from scripts.core2 import transfer_crowd as crowd


class CrowdTest(TestCase):
    def test_cannot_reorder_change_box_or_reuse_id(self):
        frame = [["x",0.,2.,3.,5.,.9],["y",4.,6.,7.,9.,.8]]
        mask = [(["p"],[0],[[.9]])]
        valid = [[["a",*frame[0][1:]],["b",*frame[1][1:]]]]
        self.assertEqual(crowd.comparisons(valid,[frame],mask),[(["p"],["a"],[[.9]])])
        for wrong in (frame[::-1], frame[:1], [frame[0], ["x",*frame[1][1:]]],
                      [frame[0], ["y",*frame[1][1:-1],.7]]):
            self.assertRaises(ValueError,crowd.comparisons,[wrong],[frame],mask)
        self.assertRaises(ValueError,crowd.comparisons,[],[frame],mask)

    def test_protect_true_match_and_freeze_ignore_mask(self):
        crowd.runtime.bootstrap()
        from scripts import dense_mot_eval as scorer
        first = (10.,12.,40.,42.)
        hidden = (52.,54.,62.,64.)
        refs = {1:{1:(first,1,1,1.),2:(first,0,7,.2),3:(hidden,1,1,0.)}}
        frames = [[["a",*first,.9],["b",*hidden,.9],["c",80.,90.,95.,100.,.9]]]
        mask,hits,people = crowd.population(scorer,refs,frames)
        self.assertEqual(mask[0][1],[0,2])
        self.assertEqual(mask[0][2].tolist(),[[1.,0.]])
        self.assertEqual(hits,[{0:1}])
        self.assertEqual(people,{1:0})
        self.assertRaises(ValueError,crowd.population,scorer,{1:{3:(hidden,1,1,0.)}},frames)
        self.assertRaises(ValueError,crowd.population,scorer,{**refs,2:refs[1]},frames)

    def test_result_folder_outside_cache_fails_before_gpu_load(self):
        self.assertRaises(ValueError,crowd.run,crowd.runtime.ROOT,crowd.runtime.ROOT/"reports")
