"""Chỉ mục đối chứng, kiểm mã băm và không chọn nhánh tốt nhất."""
import csv
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import summarize_overnight_evidence as export


class TestSummary(unittest.TestCase):
    def test_group(self):
        with TemporaryDirectory() as d:
            folder=Path(d)
            source=folder/"log.txt"
            source.write_bytes(b"ok")
            details=folder/"rows.csv"
            with details.open("w",encoding="utf8",newline="") as f:
                w=csv.DictWriter(f,fieldnames=export.COLUMNS)
                w.writeheader()
                for switches in (101,9,13):
                    w.writerow(dict(id="T46",scope="64am-retail_1",switches=switches,
                                    start="2026-12-22T01:00:00Z",commit="a",exit=0,
                                    evidence=source.name,sha256=export.digest(source)))
            item,=export.collect(folder,details)
            self.assertEqual((item["min"],item["max"],item["rows"]),("9","101",3))
            source.write_bytes(b"edit")
            with self.assertRaisesRegex(ValueError,"dấu"):
                export.collect(folder,details)

    def test_gate(self):
        self.assertEqual(export.decision("T47","0"),"không thay mốc")
        self.assertEqual(export.decision("B01","1"),"lỗi đã lưu")
        self.assertEqual(export.decision("T19",""),"chưa có mã thoát")
