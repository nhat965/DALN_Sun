"""Offline validation of forward NHI partitions, forecast lock and archive clocks."""
from copy import deepcopy
from datetime import datetime
import json
import hashlib
import unittest
import numpy as np

from packages.dataset_manifest import inventory_nhi_transfer as transfer
from packages.dataset_validation import inventory_nhi_transfer as runner
from packages.dataset_validation.inventory_nhi_report import score_bounds, verify_scores


class TransferStudy(unittest.TestCase):
    def test_registered_sessions_are_disjoint_and_deduplicated_on_the_source_clock(self):
        protocol = transfer.plan()
        doc, days = transfer.source()
        self.assertEqual(protocol["model"]["features"], runner.forecast.COLS)
        trained = protocol["model"]["cutoff"]
        self.assertEqual(list(days), [d["date"] for d in protocol["dates"]])
        self.assertEqual([datetime.fromisoformat(d).weekday() for d in days], [0, 5]*3)
        self.assertTrue(min(days) > "2020-03-28" > trained)
        self.assertNotEqual(doc["revision"], transfer.feed.source()["revision"])
        names = set()
        for date, rows in days.items():
            self.assertEqual(61, len(rows))
            self.assertEqual(len({r["instant"] for r in rows}), len(doc["days"][date]["files"]))
            for i, row in enumerate(rows):
                self.assertLessEqual(row["instant"], row["published"])
                if i == row["frame"]:
                    self.assertNotIn(row["projection"]["name"], names)
                    names.add(row["projection"]["name"])
                else:
                    first = rows[row["frame"]]
                    for key in ("instant", "commit", "projection", "sha256", "url"):
                        self.assertEqual(row[key], first[key])
        self.assertEqual(len(names), sum(len(day["files"]) for day in doc["days"].values()))

    def test_earlier_morning_cannot_be_relabelled_and_future_frames_cannot_be_borrowed(self):
        doc, days = transfer.source()
        date = min(days)
        session = doc["days"][date]
        spec = transfer.plan()["dates"][0]
        with self.assertRaises(ValueError):
            transfer.verify_day(max(days), session, spec)
        for target, name, value in (("publications", "frame", 1), ("publications", "commit", "a"*40),
                                    ("files", "instant", date+"T23:00:00Z"), ("files", "bytes", 950001),
                                    ("files", "sha256", "unknown")):
            with self.subTest(name=name), self.assertRaises(ValueError):
                altered = deepcopy(session)
                altered[target][0][name] = value
                transfer.verify_day(date, altered, spec)
        with self.assertRaises(ValueError):
            runner.output_folder("../../study", create=True)

    def test_unknown_outcomes_widen_precision_bounds_and_ties_share_one_threshold(self):
        chosen = np.ones((6, 3), dtype=bool)
        levels = np.ones((6, 3), dtype=int)
        levels[-1] = [0, 4, -1]
        measured = score_bounds(chosen, levels, np.full(chosen.shape, .5))
        self.assertEqual(measured, dict(inside=3, zero=1, missing=1, outside=15, predictedMean=.5,
                                        bounds=[1/3, 2/3]))
        verify_scores(np.array([True, False]), np.array([.5, .5]), {"prAuc": .5, "brier": .25, "ece": 0})
        with self.assertRaises(ValueError):
            verify_scores(np.array([True, False]), np.array([.5, .5]), {"prAuc": 1, "brier": .25, "ece": 0})

    def test_published_evidence_reconciles_both_clocks_work_and_frozen_ranking(self):
        root = transfer.feed.REPO
        report = json.loads((root/"reports/tasks/inventory_digital_twin_v1/intraday_transfer.json").read_bytes())
        doc, frames = transfer.source()
        self.assertEqual(report["manifest"], transfer.MANIFEST_PIN)
        self.assertEqual(report["protocol"], transfer.PIN)
        self.assertEqual(report["revision"], doc["revision"])
        self.assertEqual(report["model"], transfer.plan()["model"])
        self.assertEqual(list(report["days"]), list(frames))
        self.assertEqual(report["verifier"], transfer.sha(root/"packages/dataset_validation/inventory_nhi_report.py"))
        for path, sig in report["workCode"].items():
            self.assertEqual(hashlib.sha256((root/path).read_bytes().replace(b"\r\n", b"\n")).hexdigest(), sig)
        qualification = report["qualification"]
        self.assertEqual(sum(row["bytes"] for group in frames.values() for row in group),
                         qualification["rawTransferBytes"])
        for date, evidence in report["days"].items():
            with self.subTest(date=date):
                b, forecasts = evidence["build"], evidence["forecasts"]
                self.assertEqual(b["summary"]["frames"], len(doc["days"][date]["files"]))
                self.assertEqual(b["featurePrefixChecks"], b["summary"]["files"])
                self.assertLess(b["maxReconstructionError"], 1e-10)
                for item in forecasts.values():
                    self.assertEqual(item["origins"], item["evaluated"]+item["missing"]+item["rightCensored"])
                a = forecasts["all"]
                self.assertEqual(a["origins"], b["predictions"])
                for k in ("origins", "evaluated", "missing", "positives", "rightCensored"):
                    self.assertEqual(a[k], forecasts["heldFacilities"][k]+forecasts["remainingFacilities"][k])
                    self.assertEqual(a[k], forecasts["MASK-A"][k]+forecasts["MASK-C"][k])
                for pred in a["models"].values():
                    self.assertEqual(sum(row["n"] for row in pred["reliability"]), a["evaluated"])
                    self.assertTrue(0 <= pred["ece"] <= 1)
                model = a["models"]["lightgbm"]
                self.assertAlmostEqual(evidence["apDifference"], model["prAuc"]-a["models"]["bins"]["prAuc"])
                top = model["topOnePercent"]
                work = evidence["work"]
                self.assertEqual(evidence["workVerification"], dict(sessions=work["distinctCases"], paired=top["issued"]))
                self.assertEqual(work["postReviewIdentical"], b["explanations"])
                point = evidence["reminderRules"]["all"]["point"]
                self.assertEqual((top["issued"], top["tp"], top["fp"], top["unresolved"]),
                    (work["proposals"], point["zero"], point["positive"], point["missing"]+point["outside"]))
                bound = evidence["precisionBounds"]["all"]
                self.assertEqual(bound["inside"]+bound["outside"], top["issued"])
                self.assertAlmostEqual(bound["bounds"][1]-bound["bounds"][0], point["missing"]/bound["inside"])
                for clock in ("publications", "distinctReadings"):
                    ref = evidence["reminderRules"]["all"][clock]
                    for arm in evidence["reminderRules"].values():
                        self.assertEqual(arm[clock]["eligible"], ref["eligible"])
                        self.assertEqual(arm[clock]["hits"]+arm[clock]["lost"], ref["hits"])
                        self.assertLessEqual(arm[clock]["shortened"], arm[clock]["hits"])
        for k, n in report["totals"]["evaluation"].items():
            self.assertEqual(n, sum(day["forecasts"]["all"][k] for day in report["days"].values()))
