"""Offline validation of forward NHI partitions, forecast lock and archive clocks."""
from copy import deepcopy
from datetime import datetime
import json
import unittest

from packages.dataset_manifest import inventory_nhi_transfer as transfer
from packages.dataset_validation import inventory_nhi_transfer as runner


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
