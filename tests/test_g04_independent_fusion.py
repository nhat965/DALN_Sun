"""T25 · Nhóm độc lập và phản ví dụ dùng lại khóa, dữ liệu synthetic."""
from copy import deepcopy
import unittest
from packages.identity.independent_fusion import combine


def packet():
    row = [dict(id=str(i), x=1.,y=1.,sources=[[i+1,"a"]]) for i in range(4)]
    events = [dict(t=0,origin=i,moves=[dict(source=[i+1,"a"],target=i+1)]) for i in (0,2)]
    return [row],[events[0]],[events[1]]


class Combined(unittest.TestCase):
    def test_off_and_independent(self):
        frames,a,b = packet()
        self.assertIs(combine(frames,a,b)[0],frames)
        old = deepcopy(frames)
        rows,log = combine(frames,a,b,enabled=True)
        self.assertEqual(frames,old)
        self.assertEqual(log,a+b)
        self.assertEqual([len(p["sources"]) for p in rows[0]],[2,2])

    def test_same_and_later_conflict(self):
        frames,a,b = packet()
        self.assertEqual(combine(frames,a,a,enabled=True),(frames,[]))
        frames += deepcopy(frames)
        b = deepcopy(a)
        b[0]["t"] = 1
        self.assertEqual(combine(frames,a,b,enabled=True),(frames,[]))

    def test_missing_input(self):
        frames,a,b = packet()
        b[0]["moves"] = []
        with self.assertRaises(ValueError):
            combine(frames,a,b,enabled=True)
