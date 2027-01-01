import csv
import io
import json
import unittest

from packages.dataset_validation import inventory_apparel as a


class ApparelProjectionTest(unittest.TestCase):
    def one(self, parties=("TEST_BUYER", "TEST_SOURCE"), qty=1):
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerow(a.HEADERS["sales.csv"])
        writer.writerow(["EXAMPLE", "8/12/2024", parties[0], json.dumps({str(k): qty for k in a.SIZES}),
                         parties[1], "8/11/2024", "8/10/2024"])
        return a.project("sales.csv", stream.getvalue().encode())

    def test_minimum_projection_ignores_parties_and_trace_dates(self):
        original = self.one()
        self.assertEqual(original, self.one(("OTHER_BUYER", "OTHER_SOURCE")))
        row, = json.loads(original)
        self.assertRegex(row[0], r"^A-[A-F0-9]{14}$")
        self.assertEqual(row[1:], ["2024-08-12", 2, *[1]*8])
        self.assertNotIn(b"TEST", original)
        self.assertNotIn(b"EXAMPLE", original)
        self.assertEqual(json.loads(self.one(qty=-2))[0][3:], [-2]*8)
        self.assertEqual(a.contract()["configuration"]["balance"], "UNOBSERVED")

    def test_malformed_and_duplicate_sizes_cannot_be_aggregated(self):
        with self.assertRaises(ValueError):
            self.one(qty=True)
        with self.assertRaises(ValueError):
            a.columns([("40", 1), ("40", 2)])
        with self.assertRaises(ValueError):
            a.project("sales.csv", b"article,date,sizes\n")
        with self.assertRaises(ValueError):
            a.retrieve({"url": "https://example.invalid"})
