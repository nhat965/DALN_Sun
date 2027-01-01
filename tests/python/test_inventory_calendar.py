"""Synthetic calendar boundaries and eligibility for the exploratory Set C diagnostic."""
from collections import Counter
import sqlite3
import unittest
from contextlib import closing

from packages.dataset_validation.inventory_index import SQL
from packages.dataset_validation.inventory_calendar import (
    NON_SELLING, calendar_cohorts, closing_day, increment, nonselling,
)


class CalendarDiagnostic(unittest.TestCase):
    def test_strictly_later_last_weekday_across_year_and_leap_year(self):
        self.assertEqual(closing_day("2025-01-24"), ("otherDay", (1, 2, 1, 3, 7)))
        self.assertEqual(closing_day("2025-01-26")[:1], ("lastSunday",))
        self.assertEqual(closing_day("2025-01-26")[1][1], 28)
        self.assertEqual(closing_day("2023-12-31")[1][1:], (28, 27, 29, 31))
        self.assertEqual(closing_day("2024-02-29")[1][1:], (31, 30, 25, 31))
        self.assertEqual(closing_day("2024-02-25")[1][1], 35)
        self.assertIn("4WeeksBefore", calendar_cohorts("2025-01-26", "lastSunday", 28))

    def test_counter_keeps_comparator_failures_and_abstentions(self):
        c = Counter()
        for sales, drop, other in ((1, 2, 2), (2, 2, 2), (1, 2, None), (2, -4, 2)):
            increment(c, sales, drop, closing_day("2025-01-24")[1], other)
        self.assertEqual([c[r] for r in ("eligible", "gained", "lost", "common", "sundayOnCommon", "peers")],
                         [4, 2, 1, 3, 1, 1])

    def test_zero_sales_require_observed_adjacent_rows_without_return(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript(SQL)
            for day, sold, flag, stock in ((1, 0, -1, 10), (2, 0, -1, 0), (3, 0, 1, 10),
                                           (4, 2, 0, 8), (6, 0, 0, 6), (7, 0, 0, 7)):
                db.execute("INSERT INTO activity VALUES('a','b','-',?,?,'c',?,?,?,0,0,NULL)",
                           (f"2025-01-{day:02d}", day, sold, flag, stock))
            c = Counter()
            for _, _, before, close in db.execute(NON_SELLING):
                nonselling(c, before, close)
            self.assertEqual([c[r] for r in ("eligible", "changed", "toZero", "absoluteChange", "signedChange")],
                             [2, 2, 1, 11, -9])
