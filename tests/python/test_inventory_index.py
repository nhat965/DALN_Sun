"""Offline recovery checks on disposable synthetic files. Never open a project dataset."""
import io
import json
import os
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from packages.dataset_manifest import inventory as source
from packages.dataset_validation import inventory_index as idx


def fixture(db, dataset, paths, stats):
    meta = {"contract": idx.contract(dataset), "summary": {"stores": 1}}
    db.execute("CREATE TABLE metadata(doc TEXT NOT NULL) STRICT")
    db.execute("INSERT INTO metadata VALUES (?)", (json.dumps(meta),))
    db.commit()
    return meta


class SharedBudget(unittest.TestCase):
    def test_disappearing_file_restarts_complete_scan_and_continued_churn_blocks(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            (base / "old").write_bytes(b"123")
            nested = base / "nested"
            nested.mkdir()
            (nested / "current").write_bytes(b"12345")
            original = Path.iterdir
            visited = []

            def race(folder):
                if folder == nested and not visited:
                    visited.append(folder)
                    (base / "new").write_bytes(b"ab")
                    return iter([nested / "disappeared"])
                return original(folder)

            with patch.object(Path, "iterdir", race):
                self.assertEqual(source.measure(base), 10)
            with patch.object(Path, "iterdir", side_effect=FileNotFoundError) as attempts:
                with self.assertRaisesRegex(ValueError, "changed repeatedly"):
                    source.measure(base)
                self.assertEqual(attempts.call_count, 3)

    def test_prior_floor_cannot_be_lowered_or_consume_more_than_the_project_cap(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(source, "study_root", return_value=Path(temp)), \
                patch.object(source, "daily_root", return_value=Path(temp).parent / "external"), \
                patch.object(source, "reserve_addition", return_value=10), patch.object(source, "hold_writer"):
            with patch.dict(os.environ, SMARTSTORE_INVENTORY_PRIOR_BYTES="0"):
                self.assertGreaterEqual(source.reserve(0)["prior"], 40_000_000_000)
            with patch.dict(os.environ, SMARTSTORE_INVENTORY_PRIOR_BYTES="49999999980"):
                self.assertEqual(source.reserve(10)["remaining"], 10)
                with self.assertRaises(ValueError):
                    source.reserve(11)


    def test_independent_process_cannot_spend_an_active_reservation(self):
        code = ("from packages.dataset_manifest.inventory import reserve; "
                "reserve(1); print('ready',flush=True); input()")
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve()
            env = dict(os.environ, SMARTSTORE_INVENTORY_ROOT=str(base/"study"),
                       SMARTSTORE_V3_ROOT=str(base/"SmartStore-v3"), SMARTSTORE_INVENTORY_PRIOR_BYTES="0")
            command = [sys.executable, "-B", "-c", code]
            with subprocess.Popen(command, env=env, stdin=subprocess.PIPE, text=True, stdout=subprocess.PIPE) as first:
                try:
                    self.assertEqual(first.stdout.readline().strip(), "ready")
                    other = subprocess.run(command, env=env, text=True, input="\n", capture_output=True, timeout=15)
                    self.assertNotEqual(other.returncode, 0)
                    self.assertIn("Inventory storage busy", other.stderr)
                finally:
                    first.communicate("\n", timeout=15)
            self.assertEqual(first.returncode, 0)
            retry = subprocess.run(command, env=env, text=True, input="\n", capture_output=True, timeout=15)
            self.assertEqual(retry.returncode, 0, retry.stderr)


    def test_warm_cache_report_reserves_before_staging(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve()
            root = base / "study"
            root.mkdir()
            target = root / "development-diagnostics.json"
            content = {"note": "Dữ liệu để thử"}
            target.write_bytes(b"{}")
            with patch.object(idx, "study_root", return_value=root), \
                    patch.object(idx, "reserve", side_effect=ValueError("Shared budget exceeded")) as check:
                with self.assertRaisesRegex(ValueError, "Shared budget exceeded"):
                    idx.publish(target, content)
                check.assert_called_once_with(len(json.dumps(content, indent=2).encode("utf8")))
                with self.assertRaisesRegex(ValueError, "Unexpected study output"):
                    idx.publish(base / "outside.json", content)
            self.assertEqual(target.read_bytes(), b"{}")
            self.assertEqual(list(root.glob("*.part")), [])


class InventoryRecovery(unittest.TestCase):
    def test_reported_stock_is_separate_from_sales(self):
        daily = idx.contract("set-c")["configuration"]
        self.assertEqual(daily["salesUnit"], "selling-unit")
        self.assertEqual(daily["stockUnit"], "reported-stock-unit")
        self.assertIsNone(daily["conversion"])
        self.assertEqual(idx.contract("set-d")["configuration"]["quantity"], "publisher-selling-unit")

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.marker = self.root / "set-a.json"
        self.enterContext(patch.object(idx, "study_root", return_value=self.root))
        self.enterContext(patch.object(idx, "reserve"))
        self.enterContext(patch.object(idx, "populate", side_effect=fixture))

    def build(self):
        return idx.partition("set-a", {}, self.root)

    def read(self):
        return idx.checked_artifact(self.root, "set-a", {"contract": idx.contract("set-a")})

    def test_torn_marker_stale_metadata_and_interruption(self):
        first = self.build()
        self.assertTrue(self.build()["reused"])
        file = self.read()[1]
        original = file.read_bytes()
        for corruption in ["summary", "contract", "sha256", "torn"]:
            doc, _ = self.read()
            doc[corruption] = {"stores": 99}
            self.marker.write_text("{" if corruption == "torn" else json.dumps(doc), "utf8")
            with self.assertRaises(ValueError):
                self.read()
            self.assertFalse(self.build()["reused"])
            self.assertEqual(self.read()[0]["sha256"], first["sha256"])
        self.marker.unlink()
        with patch.object(idx, "populate", side_effect=TimeoutError("test interruption")):
            with self.assertRaises(TimeoutError):
                self.build()
        self.assertFalse(self.marker.exists())
        part = next(self.root.glob("*.part"))
        self.assertEqual(self.build()["sha256"], first["sha256"])
        self.assertTrue(part.exists())
        self.assertEqual(file.read_bytes(), original)

    def test_damage_at_deterministic_address_is_preserved(self):
        first = self.build()
        file = self.read()[1]
        file.write_bytes(b"synthetic damaged index")
        with self.assertRaisesRegex(ValueError, "Changed index"):
            self.read()
        result = self.build()
        self.assertTrue(result["repaired"])
        self.assertNotEqual(result["sha256"], first["sha256"])
        doc, fresh = self.read()
        self.assertEqual(doc["recovery"], [{"expected": first["sha256"], "damaged": idx.sha(file)}])
        self.assertNotEqual(file, fresh)
        self.assertEqual(file.read_bytes(), b"synthetic damaged index")
        self.assertTrue(self.build()["reused"])

    def test_linked_or_missing_storage_is_not_a_replacement_target(self):
        with self.assertRaises(ValueError):
            idx.checked_artifact(self.root, "../index", {})
        with self.assertRaisesRegex(ValueError, "Invalid checkpoint"):
            self.read()

    def test_integrity_failure_quarantines_incomplete_payload(self):
        spec = source.FILES["set-a/articles.parquet"]
        path = self.root / "new.parquet"
        def attempt(*args, **kwargs):
            self.assertEqual(kwargs["timeout"], 45)
            stream = io.BytesIO(b"truncated")
            stream.url = "https://example.org/synthetic"
            return stream
        with patch.object(source, "reserve"), patch.object(source.time, "sleep"), \
                patch.object(source.urllib.request, "urlopen", side_effect=attempt) as http:
            with self.assertRaisesRegex(ValueError, "quarantine"):
                source.download(path, spec)
            self.assertEqual(http.call_count, 3)
        self.assertFalse(path.exists())
        self.assertEqual(len(list(self.root.glob("quarantine-*.part"))), 3)
        path.write_bytes(b"unverified")
        with self.assertRaises(ValueError):
            source.check(path, spec)
        self.assertEqual(path.read_bytes(), b"unverified")
