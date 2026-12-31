"""Run using .venv Python. Integration cases require the actual verified public release."""
import json
import os
import sqlite3
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest.mock import patch

import numpy as np

from packages.dataset_manifest.freshretail import DAY, DAYS, PAIRS, TRAIN, batches, public_root, sha, verify_file
from packages.dataset_validation.retail_profile import episode_counts


class TestPublicAdapter(unittest.TestCase):
    def test_quarantine(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "train.parquet"
            path.write_bytes(b"wrong")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                verify_file(path.parent, dict(TRAIN, bytes=5))
            self.assertEqual(path.read_bytes(), b"wrong")

    def test_reject_relative_or_unscoped_root(self):
        for path in ["./FreshRetailNet-50K", str(Path.cwd())]:
            with patch.dict(os.environ, SMARTSTORE_PUBLIC_RETAIL_ROOT=path):
                with self.assertRaises(ValueError):
                    public_root()

    def test_split_at_night(self):
        data = np.array([[0]*12 + [1]*4, [1]*3 + [0]*10 + [1, 0, 1]])
        counts, runs = episode_counts(data)
        self.assertEqual((counts["episodes"], counts["starts"], counts["repeated"]), (4, 3, 2))
        self.assertEqual((counts["recoveries"], counts["leftCensored"], counts["rightCensored"]), (2, 1, 2))
        self.assertEqual((runs[1], runs[3], runs[4]), (2, 1, 1))

    @unittest.skipUnless(os.getenv("SMARTSTORE_TEST_PUBLIC") == "1", "Public integration opt-in")
    def test_pinned_data_and_index(self):
        root = public_root()
        report = json.loads((root / "profile.json").read_text("utf8"))
        dbfile = root / report["index"]["name"]
        self.assertEqual(sha(dbfile), report["index"]["sha256"])
        db = sqlite3.connect(dbfile.as_uri()+"?mode=ro", uri=True)
        try:
            self.assertEqual(db.execute("select count(*) from series").fetchone()[0], PAIRS)
            off, ids, splits, _ = next(batches(root, size=3))
            for i in range(3):
                store, sku = int(ids[i, 1]), int(ids[i, 6])
                blob = db.execute("select days from series where store=? and product=?", (store, sku)).fetchone()[0]
                decoded = np.frombuffer(zlib.decompress(blob), dtype=DAY)
                self.assertEqual(len(decoded), DAYS)
                self.assertEqual(decoded.tobytes(), np.concatenate(splits, axis=1)[i].tobytes())
            self.assertEqual(splits[0]["stock"][0, 1, 20:22].tolist(), [0, 1])
            self.assertEqual(off, 0)
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
