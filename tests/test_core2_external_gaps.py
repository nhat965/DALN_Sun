"""Cặp nguồn tổng hợp. Không cần ảnh hoặc checkpoint."""
import unittest

from scripts.core2 import transfer_gap_events as e


class Events(unittest.TestCase):
    def test_visible_bridge_and_dropout(self):
        hit = lambda c,k,stable=True: {"p":((c,k),stable)}
        hits = [{1:hit(1,"a"),2:hit(2,"b")},{1:{},2:hit(2,"b",False)},
                {1:{},2:hit(2,"b")},{1:hit(1,"c"),2:hit(2,"b")}]
        refs = [{1:{"p":1},2:{"p":1}} for _ in hits]
        refs[2][1].clear()
        index = e.groups(e.pairs(hits,refs))
        z, = index["full","gap","total","all"]
        self.assertEqual((z.local,z.support,z.bridge,z.present),("changed","all",True,False))
        y, = index["stable","gap","total","all"]
        self.assertEqual((y.local,y.support,y.bridge),("changed","some",False))
        self.assertEqual(len(index["stable","adjacent","total","all"]),1)
        self.assertEqual(len(index["stable","gap","camera","2"]),0)
        bank = [{(1,"a"):1,(2,"b"):1},{(2,"b"):1},{(2,"b"):2},{(1,"c"):1,(2,"b"):2}]
        other = [*bank[:-1],{(1,"c"):2,(2,"b"):2}]
        rows = e.comparison(index,bank,other,(1,2),True)
        self.assertEqual(e.diff([z],bank,other)["appeared"],1)
        self.assertEqual(e.diff([z],other,bank)["stopped"],1)
        self.assertEqual(e.diff([z],other,bank)["improved"],1)
        self.assertTrue(any(row["axis"]=="omit" and row["opportunities"]==0 for row in rows))

    def test_no_shared_view_and_bad_key(self):
        hits = [{1:{1:((1,"k"),True)}},{1:{}},{1:{1:((1,"k"),True)}}]
        refs = [{1:{1:None}}]*3
        a,b = list(e.pairs(hits,refs))
        self.assertEqual((a.local,a.support,b.bridge,b.present),("kept","none",False,True))
        hits[1][1][1] = ((2,"k"),True)
        with self.assertRaises(ValueError):
            list(e.pairs(hits,refs))
