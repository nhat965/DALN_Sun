"""Các ràng buộc mẫu số và độ nhạy khi kiểm cửa sổ."""
from unittest import TestCase
from scripts.core2 import transfer_window_report as check


class WindowReportTest(TestCase):
    def test_unknowns_never_become_scored_matches(self):
        row = {k:0 for k in check.VISUAL}
        row.update(origins=9,visible=5,agrees=2,broken=1,other=1,missingSource=1,
                   noTarget=1,unknown=3,ties=4)
        check.check_visual(row,row)
        for name in ("unknown","agrees","ties","IDF1","missingSource","other","noTarget"):
            self.assertRaises(ValueError,check.check_visual,dict(row,**{name:8}),row)
        new = dict(row,agrees=3,broken=0,ties=3,wins=1,unknownDisagree=3)
        check.check_visual(new,row)

    def test_micro_denominators(self):
        values = [dict(IDTP=1,IDFP=0,IDFN=0),dict(IDTP=1,IDFP=10,IDFN=6)]
        total = check.score_sum(values,("IDTP","IDFP","IDFN"))
        self.assertAlmostEqual(check.micro(total),.2)
        self.assertRaises(ValueError,check.micro,dict(IDTP=0,IDFP=0,IDFN=0))

    def test_sensitivity_recomputes_each_clip(self):
        rows = []
        for s in ("fixed","changed"):
            for a in check.gap.ARMS:
                improved = int(a=="K19" and s=="changed")
                rows.append(dict({k:0 for k in check.VISUAL},session=s,arm=a,scenario="clean",
                                 agrees=improved,wins=improved,unknownDisagree=1))
        values = check.sensitivity(rows,"MP4",["clean"])
        estimates = {r["omitted"]:r for r in values if r["arm"]=="K19"}
        self.assertEqual(estimates["-"]["lower"],-1)
        self.assertEqual(estimates["fixed"]["deltaSame"],1)
        self.assertEqual(estimates["changed"]["deltaSame"],0)
