"""Dữ liệu tổng hợp giả lập kiểm biên nhận. Không đọc bộ dữ liệu cửa hàng."""
from unittest import TestCase
from scripts.core2 import transfer_validate as bundle


class BundleTest(TestCase):
    def setUp(self):
        self.rec = dict(start="2026-12-23T15:00:00+07:00",stop="2026-12-23T15:00:02+07:00",
                        seconds=2,commit="7"*40,exit=0,command="t root root/EXT-D27a",log="a"*64)
        self.seal = dict(config="1"*64,seal="2"*64,metrics="3"*64)

    def test_keep_reference_intervention_separate(self):
        row = bundle.job("EXT-D27a",self.rec,"test",self.seal,False)
        self.assertEqual(row["status"],"đối chứng có nhãn")
        self.assertEqual(row["metricsSHA"],"3"*64)
        self.assertIn("đối chứng có nhãn".encode(),bundle.index_bytes([row]))
        self.assertNotIn(b"\r",bundle.index_bytes([row]))

    def test_no_failed_score_or_broken_receipt(self):
        for k,v in (("seconds",3),("exit",1),("command","other"),("stop",self.rec["start"]),
                    ("commit","z"*40),("log","x"*64)):
            self.assertRaises(ValueError,bundle.job,"EXT-D27a",dict(self.rec,**{k:v}),"test",self.seal,False)
        self.assertRaises(ValueError,bundle.job,"EXT-D27a",self.rec,"test",{},False)
        self.assertRaises(ValueError,bundle.job,"EXT-D27a",dict(self.rec,exit=1),"test",self.seal,True)
        self.assertEqual(bundle.job("EXT-D27a",dict(self.rec,exit=1),"test",{},True)["metricsSHA"],"")

    def test_prohibit_duplicate_run(self):
        rec = {"jobs":{"EXT-D27a":self.rec},"sessions":{"EXT-D27":self.seal},"release":False}
        self.assertRaises(ValueError,bundle.records,{"a":rec,"b":rec})
        self.assertRaises(ValueError,bundle.records,{"a":dict(rec,release=True)})
