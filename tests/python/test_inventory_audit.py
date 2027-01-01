"""Independent timing comparisons must not assume ambiguous net amounts are clean sales."""
from contextlib import closing
import sqlite3
import unittest

from packages.dataset_validation.inventory_index import SQL
from packages.dataset_validation.inventory_source_audit import interval_identity


class IntervalSalesAudit(unittest.TestCase):
    def test_exclude_whole_day_when_an_ambiguous_line_is_present(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript(SQL)
            for product, lines in enumerate([
                    [(0, 3)], [(-1, 3)], [(0, 2), (-1, 1)], [(0, 5), (1, -2)], [(0, 4), (0, -1)],
                    [(0, 1), (0, 2)], [(0, 3), (-1, 0)]]):
                for line, (flag, units) in enumerate(lines):
                    db.execute("INSERT INTO activity VALUES('s',?,'a','2024-01-02',?,'cat',?,?,NULL,NULL,NULL,NULL)",
                               (str(product), line, units, flag))
                for day, stock in [("2024-01-01", 8), ("2024-01-02", 5), ("2024-01-03", 2)]:
                    db.execute("INSERT INTO spans VALUES('s',?,'a',?,1,'cat',?,?)",
                               (str(product), day, day, stock))
            result = interval_identity(db, "2024-01-03")
        self.assertEqual(result["cleanPositive"], 3)
        self.assertEqual(result["matched"], 3)
        self.assertEqual(result["signedSensitivity"]["matched"], 7)
        self.assertEqual(result["fixedSupport"]["both"], 3)
