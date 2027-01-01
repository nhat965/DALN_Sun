"""Interrupt publication on temporary synthetic panels, then resume using the real index builders."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from packages.dataset_validation import inventory_balance_features as balances
from packages.dataset_validation import inventory_capacity_index as capacity
from packages.dataset_validation import inventory_grocery as grocery
from packages.dataset_validation import inventory_index as idx


class MeasurementRecovery(unittest.TestCase):
    def test_interrupted_capacity_build_keeps_the_published_index_and_other_scratch_files(self):
        previous = {"contract": {"revision": "original"}}

        def project(db, _):
            db.execute("CREATE TABLE metadata(doc TEXT NOT NULL) STRICT")
            db.execute("INSERT INTO metadata VALUES (?)", (json.dumps(previous),))
            db.commit()
            return previous

        with patch.object(capacity, "materialize", side_effect=project):
            doc, path = capacity.build_projection(self.root, {})
        marker = self.root / (capacity.NAME + ".json")
        marker.write_text(json.dumps(doc), "utf8")
        (self.root / "earlier.part").write_bytes(b"unrelated")
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}

        def interrupt(db, _):
            project(db, {})
            raise KeyboardInterrupt

        with patch.object(capacity, "materialize", side_effect=interrupt), self.assertRaises(KeyboardInterrupt):
            capacity.build_projection(self.root, {})
        self.assertEqual({p.name: p.read_bytes() for p in self.root.iterdir()}, before)
        self.assertEqual(idx.checked_artifact(self.root, capacity.NAME, previous), (doc, path))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        for module in (idx, grocery, balances):
            self.enterContext(patch.object(module, "study_root", return_value=self.root))
            self.enterContext(patch.object(module, "reserve"))
        self.enterContext(patch.object(grocery, "guard"))

    def test_missing_workbook_measurement_is_rebuilt_but_valid_one_is_unchanged(self):
        master = [("class", str(i)) for i in range(24)]
        terms = [(sku, "3", "7") for _, sku in master]
        cells = [(str(44805+d), sku, "0") for d in range(91) for _, sku in master]
        self.enterContext(patch.object(grocery, "verified", return_value=(None, False)))
        self.enterContext(patch.object(grocery, "check"))
        self.enterContext(patch.object(grocery, "sheets", return_value=(master, terms, cells)))
        report = self.root / "bhagwati-build.json"
        first = grocery.build()
        self.assertFalse(first["timing"]["remeasured"])
        self.assertTrue(grocery.build()["reused"])
        report.unlink()
        retry = grocery.build()
        self.assertTrue(retry["timing"]["remeasured"])
        self.assertEqual(first["sha256"], retry["sha256"])
        report.write_text(json.dumps({**retry, "salesZero": 1}), "utf8")
        self.assertEqual(grocery.build()["salesZero"], 2184)
        payload = report.read_bytes()
        self.assertTrue(grocery.build()["reused"])
        self.assertEqual(payload, report.read_bytes())

    def test_interval_publication_failure_and_torn_measurement_recover(self):
        index = self.root / "balance-features.json"
        report = self.root / "balance-extraction.json"
        checked = idx.checked_artifact

        def reader(root, name, spec):
            if name == balances.DATASET:
                return {"sha256": "1"*64}, None
            return checked(root, name, spec)

        def extract(db, source):
            db.execute("CREATE TABLE metadata(doc TEXT NOT NULL) STRICT")
            return dict(source=source["sha256"], keys=5, accepted=2, wallSeconds=1, cpuSeconds=1, peakRss=1)

        def interrupt(path, value):
            if path == index:
                self.assertTrue(report.exists())
                raise TimeoutError("before pointer")
            idx.publish(path, value)

        self.enterContext(patch.object(balances, "checked_artifact", side_effect=reader))
        stream = self.enterContext(patch.object(balances, "extract", side_effect=extract))
        with patch.object(balances, "publish", side_effect=interrupt):
            with self.assertRaises(TimeoutError):
                balances.materialize()
        self.assertFalse(index.exists())
        first = balances.materialize()
        report.write_bytes(b"{")
        self.assertEqual(balances.materialize(), first)
        self.assertTrue(json.loads(report.read_bytes())["remeasured"])
        self.assertEqual(balances.materialize(), first)
        self.assertEqual(stream.call_count, 3)
