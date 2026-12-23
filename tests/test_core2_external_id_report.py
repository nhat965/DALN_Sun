"""Kiểm bộ tổng hợp D26 bằng số liệu giả lập, tách lỗi sàn, hộp và đồng hạng."""
from unittest import TestCase

from scripts.core2 import transfer_id_report as report


def sample(**args):
    row = dict(session="CITIC-Y9",metric="Spatial IDF1",reference=10,predicted=9,supported=8,
               independent=7,IDTP=6,IDF1=12/19,people=3,ambiguous=0,none=0,noCredit=1,issued=4,
               unsupported=2,scattered=1,competing=1)
    row.update(args)
    return {k:str(v) for k,v in row.items()}


class IdentityLossReportTest(TestCase):
    def test_budget_and_bounds(self):
        row = sample()
        report.check_component(row)
        for k in ("unsupported","scattered","competing","noCredit","IDF1","IDTP","metric"):
            self.assertRaises(ValueError,report.check_component,dict(row,**{k:"12"}))
        self.assertRaises(ValueError,report.check_component,sample(ambiguous=3))

    def test_one_box_can_qualify_for_several_labels(self):
        row = sample(predicted=7,IDF1=12/17)
        self.assertRaises(ValueError,report.check_component,row)
        report.check_component(dict(row,session="MOT20-A",metric="IDF1 hộp"))

    def test_signs_and_denominator(self):
        before = sample()
        after = sample(predicted=10,IDTP=7,IDF1=.7,competing=0)
        row = dict(metric="Spatial IDF1",improved=1,worse=0,tied=2,uncertain=0,saved_competing=1,
                   saved_scattered=0,saved_unsupported=0,deltaIDTP=1,deltaIDF1=.7-12/19,minOmit=0,maxOmit=1)
        report.check_contrast(row,before,after)
        for k in ("uncertain","deltaIDTP","saved_competing","deltaIDF1","minOmit","improved","metric"):
            self.assertRaises(ValueError,report.check_contrast,dict(row,**{k:9}),before,after)
        for k in ("session","reference","people"):
            self.assertRaises(ValueError,report.check_contrast,row,before,dict(after,**{k:"0"}))
        self.assertRaises(ValueError,report.check_contrast,dict(row,tied=1,uncertain=1),before,after)
        report.check_contrast(dict(row,tied=1,uncertain=1),before,dict(after,ambiguous=1))
