"""Kiểm quy ước trình bày và ngăn ghi sai đích. Không cần cài thư viện PDF."""
from pathlib import Path
from unittest import TestCase
from scripts.core2 import transfer_pdf as report


class VerificationPdfTest(TestCase):
    def test_number_and_proportion(self):
        self.assertEqual(report.pct("0.4219548091074366"),"42,20")
        self.assertEqual(report.num(1234), "1.234")
        self.assertEqual(report.num(-1234,True), "-1.234")
        self.assertEqual(report.num(1234,True), "+1.234")
        self.assertEqual(report.num(0,True), "0")

    def test_must_not_write_into_source_or_wrong_type(self):
        for path in ("scripts/core2/test.pdf","output/pdf/test.py"):
            with self.assertRaisesRegex(ValueError,"Chỉ xuất"):
                report.save(Path("unused"),"",report.runtime.ROOT/path,Path("."))
