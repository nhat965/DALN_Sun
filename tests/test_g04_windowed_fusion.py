"""Dữ liệu synthetic cho cửa sổ hậu xử lý."""
import unittest
from unittest.mock import patch
from packages.identity import windowed_fusion as layer


class Windowed(unittest.TestCase):
    def test_all_offsets_cover_timeline_once(self):
        for n in (0,1,5,14,15,16,80):
            rows=[[] for _ in range(n)]
            for phase in range(15):
                result,events=layer.refine(rows,[{}]*n,15,phase=phase,enabled=True)
                self.assertEqual((result,events),(rows,[]))
                schedule=layer.chunks(n,15,3,1,phase)
                self.assertEqual([t for _,l,r,_ in schedule for t in range(l,r)],list(range(n)))

    def test_future_cannot_leak_and_evidence_is_in_global_ticks(self):
        def spy(rows,feet,hz):
            self.assertEqual(rows,feet)
            return [rows[-1]]*len(rows),[dict(t=i,moves=[dict(left=0,right=len(rows)-1,
                   supportTicks=[0,len(rows)-1])]) for i in range(len(rows))]
        with patch.object(layer,"apply",side_effect=spy):
            rows=list(range(16))
            out,log=layer.refine(rows,rows,4,past=1,lookahead=1,enabled=True)
            self.assertEqual(out[:8],[7]*4+[11]*4)
            self.assertEqual(log[9]["moves"][0]["supportTicks"],[4,15])
            self.assertEqual([e["t"] for e in log],rows)
            out,_=layer.refine(rows,rows,4,lookahead=0,enabled=True)
            self.assertEqual(out[:4],[3]*4)

    def test_off_and_bad_parameters(self):
        rows=[]
        self.assertIs(layer.refine(rows,None,0)[0],rows)
        with self.assertRaises(ValueError):
            layer.refine(rows,[{}],2,enabled=True)
        for kw in (dict(phase=15),dict(lookahead=-1),dict(past=True)):
            with self.assertRaises(ValueError):
                layer.refine(rows,[],15,enabled=True,**kw)
