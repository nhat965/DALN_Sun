"""The weekly publication and the later annual CSV are two views of one publisher."""
import datetime as dt
import os
import unittest
from zipfile import ZipFile
from io import BytesIO

from packages.dataset_manifest import inventory_commercial as src
from packages.dataset_validation import inventory_commercial as flow


class CommercialSourceTests(unittest.TestCase):
    def test_schedule_identity_and_mass_precision(self):
        doc, plan = src.register()
        ends = [dt.date.fromisoformat(row["ending"]) for row in doc["weeks"]]
        self.assertEqual([(b-a).days for a, b in zip(ends, ends[1:])], [7]*50+[4])
        self.assertEqual(plan["calendarSensitivity"]["openingWeek"], 50)
        self.assertEqual(flow.tonnes("0"), 0)
        self.assertIsNone(flow.tonnes(""))
        self.assertEqual(flow.tonnes("2.2000000000000002", workbook=True), 2200)
        for text in ("0.01", "NaN", "-1.2", "1e3", "1.0001", "2,3"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                flow.tonnes(text, workbook=True)

    def test_expansion_guard_precedes_xml_loading(self):
        _, plan = src.register()
        with ZipFile(BytesIO(), "w") as example:
            example.writestr("xl/workbook.xml", b"<example/>")
            bounds = {**plan["archiveCheck"], "maxMemberBytes": 5}
            with self.assertRaises(ValueError):
                src.check_members(example, {"items": 1, "unpacked": 10}, bounds)

    @unittest.skipUnless(os.getenv("SMARTSTORE_TEST_CGC") == "1", "Requires the 53 pinned public files")
    def test_week_48_keeps_both_dates_and_week_51_keeps_deferral(self):
        doc, plan, paths, _ = src.inputs()
        dates, claims, counts = flow.annual(paths[doc["file"]["name"]], doc)
        self.assertEqual(counts["selected"], 9360)
        self.assertEqual(dates[48], "2025-06-07")
        for w, start, end in ((48, "2025-06-30", "2025-07-06"),
                              (51, "2025-07-21", "2025-07-27"), (52, "2025-07-21", "2025-07-31")):
            row = doc["weeks"][w-1]
            window, deferred, data = flow.weekly(paths[row["name"]], row, doc, plan)
            self.assertEqual(window, (start, end))
            self.assertEqual(deferred, w == 51)
            self.assertEqual(len(data), 180)
            self.assertTrue(all(claims[k][1] == value for k, (_, value) in data.items()))
