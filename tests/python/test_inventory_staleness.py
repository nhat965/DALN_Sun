import datetime as dt
import json
import unittest

from packages.dataset_manifest.freshretail import REPO, sha
from packages.dataset_validation.inventory_staleness import summarize, calendar_group


class LapseSupport(unittest.TestCase):
    def test_confirmation_day_and_panel_boundary_both_matter(self):
        # Day eight is the last day of follow-up for a seven-day review at age one.
        for end, counts in [(8, (2, 1, 1)), (9, (3, 2, 0))]:
            start = dt.date(2024, 12, 28)
            day = lambda n: (start + dt.timedelta(days=n)).isoformat()
            episodes = [
                ("A", "1", "-", day(0), 1, 0, day(8)),
                ("A", "2", "-", day(0), 2, 2, None),
                ("B", "3", "-", day(1), 3, 1, day(3)),
            ]
            data = summarize(episodes, start + dt.timedelta(days=end))
            c = data["nextReport"]["age1_all"]
            self.assertEqual((c["complete7"], c["reportedWithin7"], c["shortFollowUp7"]), counts)
            self.assertEqual(data["sharedGroupsAtStart"], 1)
            self.assertEqual(data["episodes"]["internal"]["days"], 8)
            self.assertEqual(data["openings"]["lastSunday"], 2)
            self.assertEqual(calendar_group(dt.date(2024, 12, 22)), "otherSunday")

    def test_cross_check_against_ledger_and_linked_age_groups(self):
        root = REPO/"reports/tasks/inventory_digital_twin_v1"
        r = json.loads((root/"staleness.json").read_bytes())
        ledger = json.loads((root/"inventory_reconstruction_metrics.json").read_bytes())["tables"]["set-c"]
        self.assertEqual(r["use"], "POST_REVIEW_ONLY")
        self.assertEqual(r["implementation"], sha(REPO/"packages/dataset_validation/inventory_staleness.py"))
        self.assertEqual(r["index"], ledger["index"])
        self.assertEqual(r["betweenFirstAndLast"]["days"], ledger["states"])
        self.assertEqual(r["episodes"]["internal"]["days"], ledger["status"]["STALE_INVENTORY"])
        self.assertEqual(r["throughPanelClose"]["days"], ledger["states"] + r["episodes"]["rightCensored"]["days"])
        self.assertEqual(sum(x["missing"] for x in r["nextDayMissing"].values()),
                         sum(x["episodes"] for x in r["episodes"].values()))
        for age in (1, 28, 90):
            group = r["nextReport"]
            total = group[f"age{age}_all"]
            self.assertEqual(total["atRisk"], group[f"age{age}_shared"]["atRisk"] + group[f"age{age}_single"]["atRisk"])
            for h in (7, 28, 90):
                self.assertEqual(total[f"complete{h}"] + total.get(f"shortFollowUp{h}", 0), total["atRisk"])
                self.assertLessEqual(total[f"reportedWithin{h}"], total[f"complete{h}"])
