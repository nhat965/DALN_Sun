"""So chênh lệch trên cùng các lô synthetic."""
import unittest
from scripts.g04_stress_report import summary, MEASURES


def sample(added=1):
    control = dict.fromkeys(MEASURES,10)
    result = dict(control, switches=9, tp=11, missing=11, idtp=9,
                  switchDelta=dict(adjacent=dict(introduced=added,removed=2),
                                   gap=dict(introduced=0,removed=0)),
                  moves=dict(conflict=0,incomplete=1),
                  lineage=dict(lost=1,gained=2,collapsed=0,reassigned=0,splitMatched=2),
                  issues=["duplicateTicks","missing"])
    return 3,control,result


class StressReport(unittest.TestCase):
    def test_event_regression_despite_net_improvement(self):
        row = summary([sample()])
        self.assertEqual(row["difference"]["switches"]["median"],-1)
        self.assertEqual(row["cases"]["adjacent_introduced"],1)
        self.assertEqual(row["cases"]["adjacent_removed"],1)
        self.assertEqual(row["totals"]["adjacent_removed"],2)
        for field in ("switchesBetter","idtpWorse","tpBetter","missingWorse","equalDuplicateFlag"):
            self.assertEqual(row["cases"][field],1)
        self.assertEqual(row["cases"]["duplicateTicksWorse"],0)

    def test_reject_repeated_seed_and_bad_counts(self):
        with self.assertRaises(ValueError):
            summary([sample(),sample()])
        with self.assertRaises(ValueError):
            summary([sample(2)])
