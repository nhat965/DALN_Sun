"""Independent timing comparisons must not assume ambiguous net amounts are clean sales."""
from contextlib import closing
import sqlite3
import unittest

from packages.dataset_validation.inventory_index import SQL
from packages.dataset_validation.inventory_source_audit import gap_balance, gap_review, interval_identity


class IntervalSalesAudit(unittest.TestCase):
    def test_sales_gaps_keep_the_known_prefix_and_separate_incomplete_followup(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript(SQL)
            for line, (day, units, flag) in enumerate([(1, 2, 0), (1, 1, 0), (2, 1, 0), (3, 2, 0),
                                                       (4, -1, 1), (5, 1, 0), (6, 1, 0), (15, 2, 0)]):
                db.execute("INSERT INTO activity VALUES('s','x','c',?,?,'cat',?,?,NULL,NULL,NULL,NULL)",
                           (f"2024-01-{day:02}", line, units, flag))
            for channel, start, end, stock in [('c', 3, 3, -1), ('c', 12, 14, 0), ('d', 1, 16, 8)]:
                db.execute("INSERT INTO spans VALUES('s','x',?,?,1,'cat',?,?)",
                           (channel, f"2024-01-{start:02}", f"2024-01-{end:02}", stock))
            result = gap_review(db, "2024-01-16")
            first, after = (result["groups"][k] for k in ("no-prior", "interrupted"))
            self.assertEqual((result["missing"], result["withoutPositiveSale"]), (6, 1))
            self.assertEqual((first["keys"], first["distinctGaps"], first["repeatedKeys"]), (2, 1, 1))
            self.assertEqual((after["keys"], after["distinctGaps"], after["priorSign"]), (3, 2, {"negative": 2, "zero": 1}))
            self.assertEqual(after["postReview"]["full"], {"keys": 2, "days4to7": 2, "zero": 2})
            self.assertEqual(after["postReview"]["truncated"], {"keys": 1, "noneObserved": 1})
            db.execute("INSERT INTO spans VALUES('s','x','c','2024-01-14',2,'cat','9999-12-31',20)")
            with self.assertRaisesRegex(ValueError, "Overlaps"):
                gap_review(db, "2024-01-16")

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
            comparison = gap_balance(db)["byClosingObservation"]
            # Only the single sale and the two clean positive lines pass this stricter support.
            self.assertEqual(comparison["positive"], [2, 0, 0])
            db.execute("DELETE FROM spans WHERE start='2024-01-02'")
            db.execute("UPDATE spans SET stock=3 WHERE start='2024-01-01'")
            self.assertEqual(gap_balance(db)["byClosingObservation"]["missing"], [0, 2, 0])
        self.assertEqual(result["cleanPositive"], 3)
        self.assertEqual(result["matched"], 3)
        self.assertEqual(result["signedSensitivity"]["matched"], 7)
        self.assertEqual(result["fixedSupport"]["both"], 3)
