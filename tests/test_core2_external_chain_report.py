"""Bảng tổng hợp giả lập D27, phân biệt bắt buộc phép dùng nhãn."""
from unittest import TestCase
from scripts.core2 import transfer_chain_report as report


class FootpointReportTest(TestCase):
    def test_intervention_uses_fixed_source_set(self):
        rows = []
        for axis in report.chain.foot.AXES:
            for a in report.chain.ARMS:
                r = dict(axis=axis,arm=a,oracle="1",eligible="0",observed=30000,projected=25776,
                         ticks=400,reference=9518,commonSources=18384,people=313,tp=10,fp=1,fn=9508,
                         idtp=9,idfn=9509,idfp=2,predicted=11,idf1=18/9529,switches=0,changesAfterGap=0)
                r.update({k:0 for k in report.cam.TP+report.cam.FP})
                r.update(agrees=10,alreadyHit=1)
                for p in ("duel","original"):
                    for kind in ("adjacent","gap"):
                        suffix = p+"_"+kind+"_"
                        r.update({suffix+z:0 for z in ("common","appeared","stopped","both","beforeOnlyChanges",
                                  "afterOnlyChanges","reductionOnCommon","improved","worse","unchanged",
                                  "beforeOnly","afterOnly")})
                        r[suffix+"noOpportunity"] = 313
                rows.append(r)
        def run(sequence):
            return report.check_tables({report.NAMES[0]:sequence})
        self.assertEqual(run(rows),28)
        for field in ("eligible","commonSources","oracle","alreadyHit","people","projected","idtp",
                      "original_gap_noOpportunity","duel_adjacent_stopped","reference"):
            self.assertRaises(ValueError,run,[dict(rows[0],**{field:"2"}),*rows[1:]])
        self.assertRaises(ValueError,run,rows[:-1])
        self.assertRaises(ValueError,run,rows+[rows[0]])
