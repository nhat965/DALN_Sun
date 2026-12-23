"""Các hàng nhỏ minh họa kiểm báo cáo D14–D16, không dùng số liệu thật."""
from unittest import TestCase

from scripts.core2 import transfer_stress_report as check


class StressReportTest(TestCase):
    def test_full_population_not_redistributed(self):
        row = dict(reference="20",predicted="10",tp="9",fp="1",fn="11",idtp="6",idfp="4",idfn="14",
                   idf1="0.4",observed="21",projected="20")
        check.check_spatial(row)
        for key in ("idf1","idtp","tp","observed","reference"):
            self.assertRaises(ValueError,check.check_spatial,dict(row,**{key:"0"}))

    def test_paired_direction_independent_of_net_change(self):
        record = {"switches":"5","changesAfterGap":"5"}
        for label in ("adjacent","gap"):
            for key,value in dict(common=6,stopped=2,appeared=3,both=1,beforeOnlyChanges=3,
                                  afterOnlyChanges=1,reductionOnCommon=-1).items():
                record["ref_"+label+"_"+key] = str(value)
        base = {"switches":"6","changesAfterGap":"6"}
        args = (base,"ref",("switches","changesAfterGap"))
        check.check_pairs(record,*args)
        for key in ("ref_adjacent_common","ref_gap_both","ref_gap_reductionOnCommon","ref_adjacent_stopped"):
            self.assertRaises(ValueError,check.check_pairs,dict(record,**{key:"0"}),*args)

    def test_one_row_per_condition(self):
        a = {"case":"anchor","arm":"sim"}
        self.assertRaises(ValueError,check.index_by,[a,a],"case","arm")
        self.assertRaises(ValueError,check.index_by,[dict(a,precision=None)],"case","arm")
        rows = check.index_by([a,dict(a,arm="second")],"case","arm")
        self.assertEqual(len(rows),2)
