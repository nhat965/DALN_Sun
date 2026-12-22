"""T46 · Chuỗi synthetic thay tên toàn bộ Global ID theo từng mốc."""
from copy import deepcopy
import unittest

from packages.identity.cycle_segments import refine, MODES


def layout():
    def point(i, x, sources):
        return dict(id=i, x=x, y=0, sources=sources)
    x, y = [1, "a"], [2, "b"]
    rows = []
    for t in range(9):
        a = point("a"+str(t), 0, [[2,"a"],[3,"a"]])
        b = point("b"+str(t), 1, [[1,"b"],[3,"b"]])
        if t != 4:
            a["sources"].append(x)
            b["sources"].append(y)
            rows.append([a,b])
        else:
            rows.append([a,b,point("c", .5, [x,y])])
    return rows


class TestCycles(unittest.TestCase):
    def test_no_history_vote(self):
        rows = layout()
        before = deepcopy(rows)
        self.assertIs(refine(rows, 15)[0], rows)
        for mode in ("once", "one_side", "island", "island_once"):
            out, events = refine(rows, 15, mode=mode)
            self.assertEqual([e["t"] for e in events], [4])
            self.assertEqual(len(out[4]), 2)
            self.assertEqual(out[4][0]["sources"], [[1,"a"],[2,"a"],[3,"a"]])
        self.assertEqual(rows, before)

    def test_no_crossing(self):
        rows = layout()
        rows[4][1]["x"] = .49
        self.assertFalse(refine(rows, 15, mode="once")[1])

    def test_no_lock(self):
        rows = layout()
        rows[5][1]["sources"].pop()
        self.assertFalse(refine(rows, 15, mode="once")[1])

    def test_whole_segment(self):
        rows = layout()
        rows.insert(4, deepcopy(rows[4]))
        output, events = refine(rows, 15, mode="island_once")
        self.assertEqual([e["t"] for e in events], [4,5])
        self.assertEqual(len(output[5]), 2)
        rows[4][0]["x"] = -.6
        self.assertFalse(refine(rows, 15, mode="once")[1])

    def test_one_side(self):
        rows = layout()[:5]
        self.assertFalse(refine(rows, 15, mode="island")[1])
        self.assertTrue(refine(rows, 15, mode="one_side")[1])

    def test_edge(self):
        rows = layout()
        rows[5][0]["id"] = "c"
        self.assertTrue(refine(rows, 15, mode="once")[1])
        self.assertFalse(refine(rows, 15, mode="island_once")[1])

    def test_both_anchors(self):
        rows = layout()
        self.assertFalse(refine(rows, 15, mode="covered")[1])
        for row in rows:
            row[0]["id"], row[1]["id"] = "a","b"
        for mode in MODES:
            self.assertTrue(refine(rows, 15, mode=mode)[1])

    def test_protect_full_segment_across_owner_change(self):
        rows = layout()
        for row in rows:
            row[0]["id"], row[1]["id"] = "a", "b"
        rows.insert(4, deepcopy(rows[4]))
        rows[5][2]["id"] = "d"
        self.assertEqual([e["t"] for e in refine(rows,15,mode="covered")[1]], [4,5])
        rows[6].append(dict(id="d",x=2,y=0,sources=[[4,"q"]]))
        for mode in ("covered", "island", "island_once"):
            out, events = refine(rows,15,mode=mode)
            self.assertEqual(events, [])
            self.assertEqual(out, rows)

    def test_support_cannot_be_another_plans_target(self):
        rows = layout()
        for t,row in enumerate(rows):
            a,b = row[:2]
            a["id"], b["id"] = "a","b"
            a["sources"].append([5,"a"])
            b["sources"].append([4,"b"])
            x,y = [4,"a"],[5,"b"]
            if t==5:
                row.append(dict(id="d",x=.5,y=0,sources=[x,y]))
            if t>5:
                a["sources"].append(x)
                b["sources"].append(y)
        # Đoạn đầu cần hai neo ở 5. Đoạn sau chỉ dùng khung 6–8.
        _,events = refine(rows,15,mode="covered")
        self.assertEqual([e["t"] for e in events],[5])
        self.assertEqual(events[0]["moves"][0]["supportTicks"],[6,7,8])

    def test_invalid(self):
        rows = layout()
        rows[4][1]["sources"].append([1,"a"])
        with self.assertRaises(ValueError):
            refine(rows, 15, mode="island")
