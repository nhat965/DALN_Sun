"""K10. Không điền khoảng trống khi không có hộp, không truyền phiếu từ nhóm vừa cứu."""
import copy
from unittest import TestCase
from packages.core2 import rescue


def simple(length=3, last="S1"):
    old, evidence, starts = [], [], []
    for t in range(length):
        sources = [[1, "7"]]
        ok = t == 0 or t == length-1
        old.append([dict(id=last if t else "S1", x=1., y=2., sources=sources)] if ok else [])
        evidence.append([[1.+(.2 if not ok else 0), 2., sources, 2. if ok else -2.]])
        starts.append({(1, "7"): 0})
    return old, evidence, starts


class TestRescue(TestCase):
    def test_real_observation_only_and_no_feedback(self):
        a, b, c = simple(5)
        b[2] = []
        old = copy.deepcopy((a,b,c))
        opt, stats = rescue.candidates(a, b, c, 15)
        self.assertEqual(stats["eligible"], 2)
        self.assertEqual((a,b,c), old)
        self.assertEqual(rescue.apply(a,b,opt,"control"), (a,b,[]))
        restored, logs, edits = rescue.apply(a,b,opt,"blend")
        self.assertEqual([len(f) for f in restored], [1, 1, 0, 1, 1])
        self.assertEqual(restored[1][0]["x"], 1.1)
        self.assertEqual(logs[1][0][3:5], [0., -2.])
        self.assertEqual([q["left"] for q in edits], [0, 0])
        self.assertEqual((a,b,c), old)

    def test_tracklet_reactivation_and_owner_change(self):
        a,b,c = simple(last="S2")
        self.assertEqual(rescue.candidates(a,b,c,15)[1]["owner_change"], 1)
        c[-1][1, "7"] = 2
        self.assertEqual(rescue.candidates(a,b,c,15)[1]["no_bracket"], 1)
        c[1] = {}
        c[-1][1, "7"] = 0
        with self.assertRaises(ValueError):
            rescue.candidates(a,b,c,15)

    def test_no_double_booking_or_near_competitor(self):
        a,b,c = simple()
        a[1].append(dict(id="S1",x=1.1,y=2.,sources=[[2,"7"]]))
        b[1].append([1.1,2.,[[2,"7"]],1.])
        c[1][2,"7"] = 1
        self.assertEqual(rescue.candidates(a,b,c,15)[1]["already_visible"],1)
        a[1][0]["id"] = "S2"
        opt, _ = rescue.candidates(a,b,c,15)
        self.assertEqual(len(rescue.apply(a,b,opt,"history")[2]),1)
        self.assertFalse(rescue.apply(a,b,opt,"isolated")[2])

    def test_competing_sources_and_missing_positive(self):
        a,b,c = simple()
        for t in range(3):
            c[t][2,"7"] = 0
            if t == 1:
                b[t].append([1.1,2.,[[2,"7"]],-2.])
            else:
                b[t][0][2].append([2,"7"])
        opt, counts = rescue.candidates(a,b,c,15)
        self.assertFalse(any(opt))
        self.assertEqual(counts["competing"],2)
        b[1][0][3] = 1.
        with self.assertRaises(ValueError):
            rescue.candidates(a,b,c,15)

    def test_bounds_and_direction(self):
        self.assertEqual(rescue.candidates(*simple(46), 15)[1]["eligible"],44)
        self.assertEqual(rescue.candidates(*simple(47), 15)[1]["eligible"],0)
        a,b,c = simple()
        b[1][0][0] = -1.
        self.assertEqual(rescue.candidates(a,b,c,15)[1]["kinematic"],1)
        a,b,c = simple(4)
        b[1][0][0], b[2][0][0] = 1.51, .49
        self.assertEqual(rescue.candidates(a,b,c,15)[1]["discontinuity"],2)
