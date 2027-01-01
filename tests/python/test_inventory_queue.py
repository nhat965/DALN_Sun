"""Only complete store prefixes with a matching source, builder and byte digest can resume."""
from contextlib import closing
import datetime as dt
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from packages.dataset_validation import inventory_index, inventory_queue as queue
from packages.dataset_validation.inventory_summary import pretty


class QueueBuildEvidence(unittest.TestCase):
    def test_updated_builder_preserves_all_published_frames_and_only_changes_the_view_address(self):
        root = Path(__file__).resolve().parents[2]
        reports = root / "reports/tasks/inventory_digital_twin_v1"
        build = json.loads((reports / "queue_build.json").read_bytes())
        study = json.loads((reports / "queue_rotation.json").read_bytes())
        reference = study["results"]
        previous = study["priorMeasurement"]
        self.assertEqual(previous["commit"], build["baselineCommit"])
        # Restore the original public report including all results, not only the old file hashes.
        archived = {k: v for k, v in study.items() if k not in {"priorMeasurement", "measurementSha256"}}
        archived["results"] = {k: {**v, **previous["results"][k]} for k, v in reference.items()}
        self.assertEqual(hashlib.sha256((pretty(archived) + "\n").encode()).hexdigest(),
                         "8ef95c9d31d554176758a1c052f62d79818ec6f8179d94ea4bc1619605cbdc02")
        self.assertEqual(previous["archivedReportSha256"], hashlib.sha256((pretty(archived) + "\n").encode()).hexdigest())
        for file, checksum in build["implementation"].items():
            self.assertEqual(hashlib.sha256((root / file).read_bytes().replace(b"\r\n", b"\n")).hexdigest(), checksum)
        self.assertEqual(set(build["results"]), set(reference))
        for dataset, before in archived["results"].items():
            result = build["results"][dataset]
            proof = result["frames"]
            self.assertEqual(result["source"], before["source"])
            self.assertEqual(result["orderedInput"], before["orderedInput"])
            self.assertEqual(proof["reference"], before["view"])
            self.assertEqual(proof["actual"], reference[dataset]["view"])
            self.assertEqual(proof["actual"], reference[dataset]["build"]["sha256"])
            self.assertEqual(proof["actual"], result["rebuilt"]["sha256"])
            self.assertEqual(proof["actual"], result["warm"]["sha256"])
            self.assertEqual(proof["referenceDigest"], proof["actualDigest"])
            self.assertEqual((proof["stores"], proof["days"], proof["due"], proof["changed"]),
                             (before["stores"], before["days"], before["jobs"], 0))
        self.assertEqual(build["interruption"]["fingerprintMatched"], build["results"]["set-c"]["frames"]["actual"])
        revised = json.loads((reports / "test_evidence.json").read_bytes())["cases"]["revised"]
        replay = build["results"]["set-d"]["frames"]
        self.assertEqual([revised["previousView"], revised["currentView"]], [replay["reference"], replay["actual"]])


class QueueResumeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.enterContext(patch.object(inventory_index, "study_root", return_value=self.root))
        self.enterContext(patch.object(inventory_index, "reserve"))
        self.stage = self.root / "queue-set-d-abcdefgh.part"
        self.pointer = self.root / "queue-set-d-progress.json"
        self.expected = dict(dataset="set-d", builder="a"*64, source="b"*64)
        self.stores = [("A", "2025-02-28", 2, 2), ("B", "2025-03-01", 2, 1)]
        self.last = dt.date(2025, 3, 1)
        with closing(sqlite3.connect(self.stage)) as db:
            db.executescript(queue.SCHEMA)
            with db:
                db.executemany("INSERT INTO frames VALUES(?,?,?)", [
                    ("A", "2025-02-28", b"first"), ("A", "2025-03-01", b"second")])
        queue.remember(self.pointer, self.stage, self.expected, 1, 2, 3)

    def resume(self, **changes):
        return queue.resume(self.pointer, {**self.expected, **changes}, self.stores, self.last)

    def test_reader_excludes_partial_store_after_interruption_and_preserves_separate_live_pointer(self):
        live = self.root / "queue-set-d.json"
        live.write_bytes(b"previously published immutable pointer")
        with closing(sqlite3.connect(self.stage)) as db:
            with self.assertRaises(TimeoutError):
                with db:
                    db.execute("INSERT INTO frames VALUES('B','2025-03-01',x'00')")
                    raise TimeoutError
        self.assertEqual(self.resume(), (self.stage, 1, 2, 3))
        self.assertIsNone(self.resume(source="f"*64))
        self.assertIsNone(self.resume(builder="e"*64))
        queue.remember(self.pointer, self.stage, self.expected, 2, 3, 3)
        self.assertIsNone(self.resume(), "The marker counts alone do not prove that B was committed")
        self.assertEqual(live.read_bytes(), b"previously published immutable pointer")

    def test_damaged_db_torn_marker_and_unexpected_path_do_not_authorize_writes(self):
        recorded = json.loads(self.pointer.read_bytes())
        self.pointer.write_bytes(b"{")
        self.assertIsNone(self.resume())
        for field, changed in (("part", "../queue-set-d-abcdefgh.part"), ("tasks", 5), ("completed", 0)):
            data = {**recorded, field: changed}
            del data["checksum"]
            self.pointer.write_text(json.dumps({**data, "checksum": queue.digest(data)}), "utf8")
            self.assertIsNone(self.resume())
        self.pointer.write_text(json.dumps(recorded), "utf8")
        with self.stage.open("ab") as out:
            out.write(b"damage")
        self.assertIsNone(self.resume())
        self.assertTrue(self.stage.read_bytes().endswith(b"damage"))
