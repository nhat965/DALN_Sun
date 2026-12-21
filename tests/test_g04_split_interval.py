"""Dữ liệu synthetic, kiểm biên và quyền sở hữu nguồn T21."""
from copy import deepcopy
import unittest

from packages.identity.split_interval import refine


def p(name,x,*cams):
    return dict(id=name,x=x,y=0.,sources=[[c,str(c)] for c in cams])


def sample(duration=3):
    return deepcopy([[p("a",0,1,2,3)] for _ in range(3)] +
                    [[p("b",.6,3),p("a",0,1,2)] for _ in range(duration)] +
                    [[p("a",0,1,2,3)] for _ in range(3)])


class SplitInterval(unittest.TestCase):
    def test_off_and_many_do_not_merge_three_views(self):
        rows = sample()
        self.assertIs(refine(rows,15)[0],rows)
        self.assertEqual(refine(rows,15,mode="many"),(rows,[]))

    def test_three_views_keep_anchor_and_mass(self):
        rows = sample()
        initial = deepcopy(rows)
        fixed, log = refine(rows,15,mode="anchor")
        self.assertEqual(rows,initial)
        self.assertEqual(len(log),3)
        self.assertTrue(all(row == initial[0] for row in fixed))
        averaged, _ = refine(rows,15,mode="average")
        self.assertAlmostEqual(averaged[4][0]["x"],.2)

    def test_missing_tick_or_other_owner_breaks_proof(self):
        for t in range(9):
            rows = sample()
            rows[t][-1]["id"] = "else"
            self.assertEqual(refine(rows,15,mode="anchor"),(rows,[]))
            rows = sample()
            rows[t] = []
            self.assertEqual(refine(rows,15,mode="anchor"),(rows,[]))

    def test_preexisting_rival_or_extra_camera(self):
        for t in (1,3,4,7):
            rows = sample()
            if t in (1,7):
                rows[t].append(p("b",1.,5))
            else:
                rows[t][1]["sources"].append([3,"other"])
            self.assertEqual(refine(rows,15,mode="average"),(rows,[]))

    def test_distant_or_overlong_or_bad_clock(self):
        rows = sample()
        rows[4][0]["x"] = .821
        self.assertEqual(refine(rows,15,mode="anchor"),(rows,[]))
        rows = sample(31)
        self.assertEqual(refine(rows,15,mode="anchor"),(rows,[]))
        with self.assertRaises(ValueError):
            refine(rows,0,mode="anchor")
        rows[0].append(p("z",1.,1))
        with self.assertRaises(ValueError):
            refine(rows,15,mode="anchor")

    def test_competing_segments_are_rejected(self):
        rows = sample()
        for t,row in enumerate(rows):
            if 3<=t<=5:
                row.append(p("c",.2,4))
            else:
                row[0]["sources"].append([4,"4"])
        self.assertEqual(refine(rows,15,mode="anchor"),(rows,[]))
