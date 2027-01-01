"""The weekly publication and the later annual CSV are two views of one publisher."""
import datetime as dt
import hashlib
import json
import os
import unittest
from zipfile import ZipFile
from io import BytesIO

from packages.dataset_manifest import inventory_commercial as src
from packages.dataset_validation import inventory_commercial as flow


class CommercialSourceTests(unittest.TestCase):
    def test_archived_results_reconcile_to_the_checked_code_and_distinct_windows(self):
        doc, plan = src.register()
        path = src.REPO / "reports/tasks/inventory_digital_twin_v1/commercial_flows.json"
        result = json.loads(path.read_bytes())
        self.assertEqual(result["inputs"], flow.contract(doc))
        self.assertEqual(result["evidence"], "RETROSPECTIVE_ONLY")
        self.assertEqual(result["controlsStatus"], "SIMULATION_ONLY")
        for filename, expected in result["implementations"].items():
            code = (src.REPO / filename).read_bytes().replace(b"\r\n", b"\n")
            self.assertEqual(hashlib.sha256(code).hexdigest(), expected, filename)
        coverage, replay = result["coverage"], result["reduction"]
        pairs = coverage["regions"] * coverage["commodities"]
        self.assertEqual(coverage["matchedCells"], 3 * 52 * pairs)
        self.assertEqual(coverage["matchedCells"], replay["uniqueObservations"])
        self.assertEqual(result["crosschecked"], replay["replayedWithDuplicates"])
        self.assertEqual(result["crosschecked"], 53 * pairs)
        self.assertEqual(result["combinedDefinition"], plan["calendarSensitivity"])
        self.assertEqual(result["combined"]["eligibleWeeks"], [52])
        self.assertEqual(result["ordinary"]["eligibleWeeks"], [*range(2, 48), 50])
        self.assertEqual(result["ordinary"]["comparisons"]["HOLD_FOR_REVIEW"], 3 * pairs)
        self.assertEqual(replay["scenarioChecks"], 48 * pairs)
        for kind in ("ordinary", "combined"):
            block = result[kind]
            sample = block["eligible"]
            self.assertEqual(sum(block["comparisons"].values()), block["projected"])
            self.assertEqual(sample["n"], len(block["eligibleWeeks"]) * pairs)
            self.assertEqual(sample["n"], sum(sample[k] for k in ("exact", "withinNonzero", "above", "below")))
            self.assertEqual(sample["above"] + sample["below"], block["comparisons"]["OUTSIDE_ROUNDING"])
            for groups in [*block["by"].values(), {k: block[k] for k in ("positiveMovement", "noReportedMovement")}]:
                for field in ("n", "exact", "above", "below", "withinNonzero", "sumAbsolute", "sumSigned"):
                    self.assertEqual(sum(record[field] for record in groups.values()), sample[field])
            controls = block["controls"]["all"]
            net = controls["netChangeOnly"]["sumSigned"]
            self.assertEqual(controls["bothReported"]["sumSigned"], sample["sumSigned"])
            self.assertEqual(controls["withoutDispatch"]["sumSigned"] + controls["withoutReceipts"]["sumSigned"],
                             net + sample["sumSigned"])
            for paired in block["pairedAbsolute"].values():
                self.assertEqual(sum(paired.values()), sample["n"])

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
