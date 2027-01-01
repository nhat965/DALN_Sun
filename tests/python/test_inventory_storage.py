"""Only designated project directories contribute to the public storage evidence."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from packages.dataset_manifest import inventory_storage as storage


class InventoryStorageTest(unittest.TestCase):
    def test_staged_indexes_and_model_files_are_not_counted_twice_as_public_inputs(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            for name, n in (("train.parquet", 7), ("eval.parquet", 2), ("models.json", 3),
                            ("observations.sqlite", 11), ("failed.part", 13)):
                (root/name).write_bytes(b"x"*n)
            row = storage.scan(root, set(), lambda *_: 4096)
            roles = storage.by_role({"50K": row, "models": {"logical": 17}, "staging": {"logical": 4}})
            self.assertEqual((roles["publicDatasetAreas"], roles["generatedAndProcessed"]), (9, 27))
            self.assertEqual((row["model"], row["staging"], sum(roles.values())), (3, 13, 57))
            with self.assertRaisesRegex(ValueError, "accounting role"):
                storage.by_role({"unassigned": row})

    def test_multiple_links_are_charged_per_path_but_allocated_once(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            one = root/"model.lgb.txt"
            one.write_bytes(b"model")
            os.link(one, root/"model.part")
            (root/"private").mkdir()
            (root/"private"/"excluded").write_bytes(b"test")
            row = storage.scan(root, set(), lambda *_: 4096)
            self.assertEqual((row["files"], row["logical"], row["allocated"], row["sharedEntries"]),
                             (2, 10, 4096, 1))
            self.assertEqual((row["model"], row["staging"], row["skipped"]), (5, 5, 1))

    def test_unknown_allocation_does_not_erase_logical_usage(self):
        def denied(*_):
            raise PermissionError

        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            (root/"included").write_bytes(b"123")
            (root/"other").write_bytes(b"other")
            row = storage.scan(root, set(), denied, {"included"})
            self.assertEqual((row["skipped"], row["logical"], row["allocated"], row["allocUnknown"],
                              row["unknownLogical"]), (1, 3, 0, 1, 3))

    def test_usage_includes_sibling_logs_and_snapshots_and_never_lowers_floor(self):
        with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, {"SMARTSTORE_STORAGE_WORKSPACE": "",
                                                                         "SMARTSTORE_INVENTORY_PRIOR_BYTES": "45000000000"}):
            data = Path(d).resolve()/"SmartStore-v3"
            data.mkdir()
            study = data.parent/"inventory-digital-twin-v1"/"study"
            study.mkdir(parents=True)
            (data/"inventory.csv").write_bytes(b"12")
            (study/"ledger.sqlite").write_bytes(b"345")
            (study.parent/"run.log").write_bytes(b"6")
            with patch.object(storage, "daily_root", return_value=data), patch.object(storage, "study_root", return_value=study):
                result = storage.usage()
                self.assertEqual((result["charged"], result["remaining"]), (6, 4_999_999_994))
                self.assertEqual(result["allocationUnavailableFiles"], 0)
                (study/"private").mkdir()
                with self.assertRaisesRegex(ValueError, "Incomplete"):
                    storage.usage()
