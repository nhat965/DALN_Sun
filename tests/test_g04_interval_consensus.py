"""T24 · Không sửa nửa đoạn, kể cả khi bằng chứng sụt ở khung sau."""
from copy import deepcopy
from unittest.mock import patch
import unittest

from packages.identity import interval_consensus as model
from test_g04_coobserved_edges import fixture


class IntervalConsensus(unittest.TestCase):
    def test_all_and_off(self):
        rows = fixture()
        self.assertIs(model.refine(rows,15)[0],rows)
        for mode in model.MODES:
            out,log = model.refine(rows,15,mode=mode)
            self.assertEqual(len(log),1)
            self.assertEqual(len(out[11]),2)
            self.assertEqual(len(rows[11]),3)

    def test_protect_entire_interval(self):
        rows = fixture()
        rows[12] = deepcopy(rows[11])
        _,proof = model.coobserved_edges.refine(rows,15,mode="protected")
        self.assertEqual(len(proof),2)
        with patch.object(model.coobserved_edges,"refine",return_value=(rows,proof[:1])):
            self.assertEqual(model.refine(rows,15,mode="protected"),(rows,[]))

    def test_reject_previous_owner_tie(self):
        rows = fixture()
        for t in (*range(7),*range(17,23)):
            rows[t][0]["id"] = "extra"
        for m in ("plurality","dominant"):
            self.assertEqual(model.refine(rows,15,mode=m),(rows,[]))
