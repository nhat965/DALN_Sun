"""Dữ liệu synthetic cho T23."""
import unittest

from packages.identity.coobserved_edges import refine, MODES


def fixture():
    rows = []
    for t in range(23):
        first = dict(id="left", x=0., y=0., sources=[[2,"l"],[3,"l"]])
        other = dict(id="right", x=1., y=0., sources=[[1,"r"],[3,"r"]])
        row = [first,other]
        if t==11:
            row.append(dict(id="extra",x=.5,y=0.,sources=[[1,"l"],[2,"r"]]))
        else:
            first["sources"].append([1,"l"])
            other["sources"].append([2,"r"])
        rows.append(row)
    return rows


class Coobserved(unittest.TestCase):
    def test_off_and_all_modes_preserve_sources(self):
        rows = fixture()
        self.assertIs(refine(rows,15)[0],rows)
        for mode in MODES:
            clean,events = refine(rows,15,mode=mode)
            self.assertEqual(len(events),1)
            self.assertEqual(len(clean[11]),2)
            self.assertEqual(clean[11][0]["sources"],[[1,"l"],[2,"l"],[3,"l"]])
            self.assertEqual(len(rows[11]),3)

    def test_nearby_or_switch_at_anchor(self):
        for t in (10,11,12):
            rows=fixture()
            rows[t][1]["x"]=.49
            self.assertEqual(refine(rows,15,mode="context"),(rows,[]))
            rows=fixture()
            rows[t][1]["id"]="detour"
            self.assertEqual(refine(rows,15,mode="context"),(rows,[]))

    def test_evidence_has_to_be_continuous(self):
        rows=fixture()
        rows[13][0]["sources"].pop()
        for mode in MODES:
            self.assertEqual(refine(rows,15,mode=mode),(rows,[]))

    def test_longer_owner_is_protected(self):
        rows=fixture()
        for t in (*range(7),*range(16,23)):
            rows[t][0]["id"]="extra"
        self.assertEqual(len(refine(rows,15,mode="context")[1]),1)
        self.assertEqual(len(refine(rows,15,mode="protected")[1]),0)
