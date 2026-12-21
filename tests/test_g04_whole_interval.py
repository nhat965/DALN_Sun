"""T18 · Cả khoảng trống phải thỏa kiểm tra hai biên."""
from unittest import TestCase
from copy import deepcopy
from test_g04_parallel_anchors import clip, T, HZ
from packages.identity import whole_interval as study


def data():
    f=clip(span=2)
    for row in f:
        for i,p in enumerate(row):
            p["id"]=str(i)
    return f


class Whole(TestCase):
    def test_off(self):
        rows=data()
        self.assertIs(study.refine(rows,HZ)[0],rows)

    def test_segment(self):
        rows=data()
        original=deepcopy(rows)
        for mode in ("flank","clear","strict"):
            result,events=study.refine(rows,HZ,mode=mode)
            self.assertEqual(len(events),2)
            self.assertEqual(set(map(len,result)),{2})
            self.assertEqual(rows,original)
            self.assertTrue(all({p["id"] for p in r}=={"0","1"} for r in result))

    def test_abstain_when_partner_id_changes(self):
        for t in (T-1,T+1,T+2):
            rows=data()
            rows[t][1]["id"]="other"
            self.assertFalse(study.refine(rows,HZ,mode="flank")[1])

    def test_history(self):
        rows=data()
        rows[T-2][1]["id"]="interloper"
        self.assertTrue(study.refine(rows,HZ,mode="clear")[1])
        self.assertFalse(study.refine(rows,HZ,mode="strict")[1])

    def test_surviving_origin(self):
        rows=data()
        rows[T-1].append(dict(id="2",x=4.,y=1.,sources=[[42,"x"]]))
        self.assertTrue(study.refine(rows,HZ,mode="flank")[1])
        self.assertFalse(study.refine(rows,HZ,mode="clear")[1])

    def test_cannot_steal_anchor_name_at_both_boundaries(self):
        f=data()
        # Mở rộng ngữ cảnh để hai phía vẫn có đủ phiếu.
        f=[deepcopy(f[0]) for _ in range(4)]+f+[deepcopy(f[-1]) for _ in range(4)]
        first=T+4
        for t in (first-1,first+2):
            owner=f[t][0]
            z=owner["sources"].pop()
            owner["id"]="renamed"
            f[t].append(dict(id="0",x=2.3,y=2.,sources=[z]))
        self.assertTrue(study.anchors.partition(f,HZ,enabled=True)[1])
        for mode in ("flank","strict","clear"):
            out,logs=study.refine(f,HZ,mode=mode)
            self.assertFalse(logs)
            self.assertEqual(f,out)

    def test_collision(self):
        rows=data()
        rows[T][1]["id"]="0"
        with self.assertRaises(ValueError):
            study.refine(rows,HZ,mode="strict")
